import { Low } from "lowdb";
import { JSONFile } from "lowdb/node";
import path from "path";
import fs from "fs";
import { randomUUID } from "crypto";
import { getDataPaths, getPanelProgramDir } from "../utils/paths.js";
import { registerHostFolderSource } from "../utils/sanitize.js";
import { checkAndExitIfOwnershipBlocked } from "../utils/firstRunOwnershipCheck.js";
import { createLogger } from "../utils/logger.js";
import { normalizeMemoryGb, normalizeMinMemoryGb } from "../utils/memory.js";
import { ErrorCode } from "../utils/errorCodes.js";
import { findDuplicateLocalServer } from "../utils/serverDuplicate.js";
import { parseClampedInteger } from "../utils/queryNumbers.js";
import { uniqueGroupName } from "../utils/modGroups.js";
import {
  rehydrateRconSecrets,
  redactRconSecretsForWrite,
  deleteServerSecret,
} from "../utils/serverRconSecrets.js";
import { redactRconCommandSecrets } from "../utils/rconCommandRedaction.js";
import { readUiSecretFile, writeUiSecretFile } from "../utils/uiSecretFile.js";
import {
  assignSftpConnection,
  claimSftpConnectionForFirstServer,
  migrateSftpConnections,
  mirrorSftpConnection,
  redactSftpConnectionPasswordsForWrite,
  rehydrateSftpConnectionPasswords,
  removeSftpConnection,
  SFTP_CONNECTIONS_KEY,
  setSftpConnection,
} from "../utils/sftpConnections.js";
import {
  restrictExistingSecretFiles,
  restrictSecretFile,
  restrictSecretFileSync,
  secretFileAclsEnabled,
} from "../utils/secretFileAcl.js";
import { isPidAlive } from "../utils/pidLiveness.js";
import { BRIDGE_ARGS_MAX_DEPTH, bridgeArgsNestingDepth } from "../utils/bridgeCommandArgs.js";
const log = createLogger("DB");

// ============================================
// PanelBridge SFTP password — same shape as rconPassword above, not the
// discordBotToken/steamSessionId shape. rconPassword's rehydrate/redact
// pair lives in serverRconSecrets.js because it also owns per-server RCON
// secrets. This setting is only the copy an older panel version reads; each
// server's own SFTP password is handled in utils/sftpConnections.js.
//
// 2026-08-29: panelBridgeSftpPassword was the one settings-field credential
// that never got moved out to its own file the way discordBotToken,
// steamSessionId/steamLoginSecure and rconPassword all were -- db.json's
// own two backup paths (this file's createBackup() below, and the #122
// pre-update snapshot in panelUpdateChecker.js) both copy db.json as a raw
// file, so it was riding along in every one of those in plaintext.
// ============================================

/**
 * Run on every load, same as rehydrateRconSecrets() -- not schema-version-
 * gated, because db.json never carries this value again once a single
 * write has happened (see redactPanelBridgeSftpPasswordForWrite below), so
 * it has to be re-attached in memory on every restart, not just once at an
 * upgrade. Guarded on the value already being absent: if an operator
 * restores an OLDER db.json that still has the plaintext, this leaves that
 * restored value alone rather than overwriting it with a stale (or
 * missing) secret file -- the next flush redacts whatever is actually in
 * memory, which is the just-restored value.
 */
export function rehydratePanelBridgeSftpPassword(data, log) {
  if (!data.settings) data.settings = {};
  if (!data.settings.panelBridgeSftpPassword) {
    const fromFile = readUiSecretFile("panelBridgeSftpPassword", log);
    if (fromFile) data.settings.panelBridgeSftpPassword = fromFile;
  }
  return data;
}

/**
 * Called inside flushWrites() alongside redactRconSecretsForWrite() -- see
 * that function's doc comment for why `data` itself is never mutated, only
 * the object being serialized. Chained after redactRconSecretsForWrite()
 * (order between the two doesn't matter, they touch different settings
 * keys), so this receives an already-cloned object and returns another
 * clone rather than mutating its input.
 */
export function redactPanelBridgeSftpPasswordForWrite(data) {
  // An emptied password ("") goes on to writeUiSecretFile(), which removes the
  // file; kept, it would come back at the next start.
  if (data.settings?.panelBridgeSftpPassword === undefined) return data;
  writeUiSecretFile("panelBridgeSftpPassword", data.settings.panelBridgeSftpPassword);
  const { panelBridgeSftpPassword: _panelBridgeSftpPassword, ...restSettings } =
    data.settings;
  return { ...data, settings: restSettings };
}

// ============================================
// Database Configuration
// ============================================

const RETENTION = {
  command_history: 500,
  // player_logs holds two kinds of rows, capped separately (see
  // capPlayerLogs): the automatic connect / disconnect / death rows
  // (player_logs) and every deliberate panel action, i.e. kicks, bans,
  // access-level changes, whitelist edits and so on (moderation_logs).
  player_logs: 1000,
  moderation_logs: 5000,
  server_events: 500,
  schedule_history: 500,
  // 24h at 60-sec intervals. Keep this in sync with the perf polling interval
  // in index.js: every snapshot rewrites the whole db.json, so this array's
  // length is what sets the panel's steady-state disk write volume — and that
  // disk is usually the one PZ is saving chunks to.
  performance_history: 1440,
  player_sessions: 50, // per player
  bridge_logs: 500,
  file_audit: 1000,
};

const WRITE_DEBOUNCE_MS = 500; // Coalesce rapid writes
const BACKUP_INTERVAL_MS = 6 * 3600000; // Auto-backup every 6 hours
const MAX_BACKUPS = 5;

// ============================================
// Paths
// ============================================

const paths = getDataPaths();
const dataDir = paths.dataDir;
const dbPath = paths.dbPath;
const backupDir = path.join(dataDir, "backups");

// Ensure directories exist with restrictive perms (POSIX). Mode is ignored on Windows.
// 0o700 — these dirs hold db.json, its rotating backups, and the sibling
// secret files (jwt.secret, discordBotToken.secret, rconPassword.secret,
// server-secrets/*.secret, ...) that keep those values out of db.json
// itself — see utils/jwtSecret.js, utils/uiSecretFile.js,
// utils/serverRconSecrets.js.
for (const dir of [dataDir, backupDir]) {
  if (!fs.existsSync(dir)) {
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    } catch (err) {
      // Defense-in-depth for the root-first-run trap (2026-08-29): the
      // preflight in server/utils/firstRunOwnershipCheck.js (imported
      // first in server/index.js, ahead of this module) is the primary
      // guard and normally catches this before dataDir/backupDir are even
      // reached. This second check exists for the narrower case it can't
      // see coming -- dataDir itself is fine, but a stray root run only
      // touched backupDir (e.g. an operator who deletes just the backups
      // folder, then happens to restart once via sudo before switching
      // back). Same consolidated diagnostic either way, never a raw
      // uncaught EACCES stack trace with no path/account context.
      if (
        (err.code === "EACCES" || err.code === "EPERM") &&
        checkAndExitIfOwnershipBlocked([dataDir, backupDir])
      ) {
        throw err; // unreachable: checkAndExitIfOwnershipBlocked() exits the process
      }
      throw err; // not an ownership problem (e.g. disk full) -- preserve prior behavior
    }
  }
  try {
    fs.chmodSync(dir, 0o700);
  } catch (_) {
    /* best-effort: Windows / network shares */
  }
}

// ============================================
// Default Schema
// ============================================

const defaultData = {
  command_history: [],
  scheduled_tasks: [],
  schedule_history: [],
  player_logs: [],
  server_events: [],
  tracked_mods: [],
  ignored_mods: [],
  ignored_mod_pairs: [],
  servers: [],
  player_notes: [],
  player_stats: [],
  mod_presets: [],
  mod_groups: [],
  mod_notes: [],
  mod_order_rules: [],
  user_templates: [],
  steamid_bans: [],
  performance_history: [],
  bridge_logs: [],
  file_audit: [],
  discord_webhooks: [],
  users: [],
  roles: [],
  settings: {},
  // The scanned item and vehicle lists (routes/panelBridge.js), null until a scan.
  itemCatalog: null,
  vehicleCatalog: null,
  _schemaVersion: 1,
};

// ============================================
// Schema Migrations
// ============================================

const CURRENT_SCHEMA_VERSION = 5;

// Migration 2 seed: a SNAPSHOT of what every requireRole(...) call site in
// the app actually granted at the moment this migration was written --
// upgrade day must be a zero-behaviour-change event, so this seed follows
// reality rather than making policy. Kept as its own local copy rather than
// imported from services/permissions.js's DEFAULT_ROLE_CAPABILITIES to
// avoid a circular import between this file and that one (permissions.js
// imports getDb/getRoles/etc. from here); server/tests/
// rolesMigrationMatchesSeed.test.js asserts the two copies stay identical,
// so a future edit to one that isn't mirrored to the other fails loudly
// instead of silently drifting.
const MIGRATION_V2_TECHNICIAN_CAPABILITIES = [
  "backups.manage",
  "backups.download",
  "server.control",
  "server.install",
  "server.configure",
  "server.world_events",
  "rcon.execute",
  "servers.manage",
  "templates.manage",
  "bridge.setup",
  "bridge.diagnostics",
  "players.moderate",
  "players.gm_tools",
  "players.view",
  "mods.manage",
  "automation.manage",
  "integrations.manage",
  "docker.manage",
  "chunks.manage",
  "serverfiles.manage",
];
const MIGRATION_V2_MODERATOR_CAPABILITIES = [
  "players.moderate",
  "players.gm_tools",
  "players.view",
  "server.world_events",
];
const MIGRATION_V2_ADMIN_CAPABILITIES = [
  "users.manage",
  "roles.manage",
  "backups.manage",
  "backups.download",
  "backups.restore",
  "server.control",
  "server.install",
  "server.configure",
  "server.wipe",
  "server.world_events",
  "rcon.execute",
  "servers.manage",
  "servers.discover",
  "templates.manage",
  "bridge.setup",
  "bridge.diagnostics",
  "bridge.command",
  "players.moderate",
  "players.gm_tools",
  "players.view",
  "players.endanger_or_impersonate",
  "mods.manage",
  "automation.manage",
  "integrations.manage",
  "docker.manage",
  "chunks.manage",
  "serverfiles.manage",
  "files.manage",
  "diagnostics.manage",
  "panel.settings",
];

/**
 * Run any pending schema migrations.
 * Add new migrations as sequential `if (version < N)` blocks.
 * Each migration must be idempotent — safe to re-run if the write after
 * bumping the version failed.
 * Exported for direct testing against a plain object (see
 * server/tests/rolesMigration.test.js) -- getDb()'s dataDir is resolved
 * once from paths.config.json and memoized process-wide (see
 * vitest.globalSetup.mjs), so exercising a specific pre-migration db.json
 * through the real getDb() singleton isn't practical from an individual
 * test file; this function has no I/O of its own and needs none of that.
 */
export function runMigrations(data) {
  const version = data._schemaVersion || 0;
  if (version >= CURRENT_SCHEMA_VERSION) return data;

  log.info(`Running DB migrations: v${version} → v${CURRENT_SCHEMA_VERSION}`);

  // Migration 1: stamp initial schema version (no data changes needed)

  if (version < 2) {
    if (!data.roles) data.roles = [];

    const seedRole = (id, name, capabilities) => {
      if (data.roles.some((r) => r.id === id)) return; // idempotent re-run
      data.roles.push({
        id,
        name,
        capabilities: [...capabilities],
        isSeeded: true,
        createdAt: new Date().toISOString(),
      });
    };
    seedRole("role-admin", "admin", MIGRATION_V2_ADMIN_CAPABILITIES);
    seedRole("role-technician", "technician", MIGRATION_V2_TECHNICIAN_CAPABILITIES);
    seedRole("role-moderator", "moderator", MIGRATION_V2_MODERATOR_CAPABILITIES);

    // Dual-write: set roleId alongside the existing role string, which
    // stays untouched and remains what requirePermission() resolves
    // against today (see services/permissions.js). roleId is forward
    // compatible for when auth.js's request-auth path starts resolving by
    // id instead of by name -- not read by anything yet.
    const roleIdByName = Object.fromEntries(data.roles.map((r) => [r.name, r.id]));
    for (const user of data.users || []) {
      if (!user.roleId && roleIdByName[user.role]) {
        user.roleId = roleIdByName[user.role];
      }
    }
  }

  // Migration 3: backups.download was split out of backups.manage after
  // GET /api/backup/download/:name went from having no gate at all to
  // requiring its own capability (see routes/backup.js). The v2 seed
  // above already grants backups.download to a FRESH v1-install's admin
  // and technician roles directly, but that only helps an install that
  // migrates today -- an install that already passed through v2 before
  // this split existed has its roles frozen at whatever v2 seeded them
  // with, and never re-runs that step. Without this, every existing
  // technician role would silently lose an ability it already had
  // (the route was unguarded, so it could always download) the moment
  // this build shipped, with no explanation and nothing to click.
  // Backfill rule, applied uniformly to every role -- seeded or a custom
  // one an operator built themselves, since both are equally "existed
  // before the split": whatever already held backups.manage keeps the
  // same trust level it always had by also getting backups.download.
  // Anything that never held backups.manage (a bare custom role, or
  // moderator) gets nothing here -- that gap is the fix Finding 2 asked
  // for, not a bug in this migration.
  if (version < 3) {
    for (const role of data.roles || []) {
      if (
        Array.isArray(role.capabilities) &&
        role.capabilities.includes("backups.manage") &&
        !role.capabilities.includes("backups.download")
      ) {
        role.capabilities.push("backups.download");
      }
    }
  }

  // Migration 4: players.endanger_or_impersonate was split out of the
  // existing world-event permissions after schema v3 shipped. Fresh admin
  // seeds already include it, but existing role-admin rows do not.
  if (version < 4) {
    for (const role of data.roles || []) {
      if (
        role.id === "role-admin" &&
        Array.isArray(role.capabilities) &&
        !role.capabilities.includes("players.endanger_or_impersonate")
      ) {
        role.capabilities.push("players.endanger_or_impersonate");
      }
    }
  }

  // Migration 5: files.manage (Server Files) is new in v1.4.1 and goes to role-admin only.
  if (version < 5) {
    for (const role of data.roles || []) {
      if (role.id === "role-admin" && Array.isArray(role.capabilities) && !role.capabilities.includes("files.manage")) {
        role.capabilities.push("files.manage");
      }
    }
  }

  data._schemaVersion = CURRENT_SCHEMA_VERSION;
  log.info(`DB migrated to schema v${CURRENT_SCHEMA_VERSION}`);
  return data;
}

// ============================================
// Write Queue (debounced, crash-safe)
// ============================================

let db = null;
let _writeTimer = null;
let _writePromise = null;
let _dirty = false;
let _writeRetries = 0;
const MAX_WRITE_RETRIES = 5;
// Exponential backoff between failed flushes: 1s, 2s, 4s, 8s, 16s (capped).
const WRITE_BACKOFF_BASE_MS = 1000;
const WRITE_BACKOFF_MAX_MS = 16_000;
// Circuit breaker: once tripped, refuse to schedule further writes for a cooldown.
let _writeCircuitOpenUntil = 0;
const CIRCUIT_OPEN_MS = 60_000;
// State surfaced read-only via getCircuitBreakerStatus() below — purely
// observational, never read by the write path itself, so adding these
// doesn't change any circuit-breaker behavior.
let _lastWriteError = null;
let _circuitFailCount = 0;
let _backupTimer = null;
let _shutdownRegistered = false;

/**
 * Mark the database as dirty and schedule a debounced write.
 * Multiple rapid mutations coalesce into a single disk write.
 */
function scheduleWrite() {
  _dirty = true;

  // Circuit breaker: if recent writes have been failing hard, defer.
  if (Date.now() < _writeCircuitOpenUntil) return;

  // If there's already a pending timer, let it handle the write
  if (_writeTimer) return;

  // Apply exponential backoff if we're currently retrying after failures.
  const delay =
    _writeRetries > 0
      ? Math.min(
          WRITE_BACKOFF_BASE_MS * Math.pow(2, _writeRetries - 1),
          WRITE_BACKOFF_MAX_MS,
        )
      : WRITE_DEBOUNCE_MS;

  _writeTimer = setTimeout(async () => {
    _writeTimer = null;
    await flushWrites();
  }, delay);
}

/**
 * Immediately flush all pending writes to disk.
 * Safe to call multiple times — deduplicates concurrent flushes.
 */
export async function flushWrites() {
  if (!db) return;
  if (!_dirty) {
    // A caller about to exit must not cut off a write that is under way.
    await _writePromise;
    return;
  }
  _dirty = false;

  // If a write is already in progress, chain after it
  if (_writePromise) {
    try {
      await _writePromise;
    } catch {
      /* swallow */
    }
  }

  // Declared outside the try block (rather than `const` inside it, its
  // original scope) purely so the catch block below can reference the tmp
  // path a failed rename leaves behind -- same value, same assignment
  // point, not a behavior change to the write itself. tmpWriteSucceeded
  // narrows the catch block's cleanup to specifically a failed RENAME (the
  // diagnosed live leak: a complete, valid tmp file with nowhere to go) --
  // NOT a failed writeFileSync, which linuxDbFileModes.test.js's own crash
  // fault-injection deliberately leaves in place as forensic proof its
  // interception actually engaged (a half-written, invalid-JSON casualty
  // file). Cleaning up an INTENTIONALLY-preserved half-write would silence
  // that test's own positive control -- this fix targets the complete-tmp
  // leak that was actually observed live, not every possible failure.
  let tmpPath;
  let tmpWriteSucceeded = false;
  _writePromise = (async () => {
    try {
      // Atomic write: write to temp file first, then rename
      // This prevents corruption on NFS/SMB mounts or if process is killed mid-write
      // mode 0o600 — db.json still holds bcrypt password hashes and other
      // settings that don't warrant world-readability, even though the JWT
      // secret, rconPassword, and the Discord/Steam credentials have all
      // moved to their own files (see the dataDir comment above).
      // We chmod the tmp file BEFORE rename because writeFileSync's `mode` option
      // is ignored when the file already exists (e.g. orphaned tmp from prior crash).
      // Unique tmp name per write — when two panel instances overlap (e.g.
      // systemd restart racing the previous process's shutdown), a shared
      // `.tmp` suffix causes the second rename to fail with ENOENT after the
      // first instance consumed it. PID + random suffix isolates them.
      tmpPath = `${dbPath}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
      // rconPassword (per server, plus the legacy settings mirror) is
      // persisted to its own file and stripped from what actually lands on
      // disk here — see utils/serverRconSecrets.js. db.data itself is
      // never mutated by this call, only the object being serialized.
      const data = JSON.stringify(
        redactPanelBridgeSftpPasswordForWrite(
          redactSftpConnectionPasswordsForWrite(redactRconSecretsForWrite(db.data)),
        ),
        null,
        2,
      );
      fs.writeFileSync(tmpPath, data, { encoding: "utf-8", mode: 0o600 });
      tmpWriteSucceeded = true;
      try {
        fs.chmodSync(tmpPath, 0o600);
      } catch (_) {
        /* best-effort: Windows */
      }
      // The Windows equivalent (utils/secretFileAcl.js), on the temporary
      // file: the rename keeps its ACL, so db.json never has its folder's.
      if (secretFileAclsEnabled()) await restrictSecretFile(tmpPath);
      fs.renameSync(tmpPath, dbPath);
      // After this folder's own write: a failure here never costs the panel its
      // current database, and is retried like any other failed write.
      if (movedDbPath && movedDbPath === getDataPaths().dbPath) {
        await writeMovedDatabase(movedDbPath, data);
      }
      _writeRetries = 0; // Reset on success
      _lastWriteError = null;
      _circuitFailCount = 0;
      log.debug(`DB flushed (${Math.round(data.length / 1024)}KB)`);
    } catch (err) {
      // Best-effort cleanup of THIS attempt's own tmp file (same pattern as
      // writeFileAtomic/cleanupOrphanBackupTemps) -- a failed rename left it
      // behind, and nothing else will ever clean it up while this process
      // stays alive: sweepOrphanedTmpFiles() is deliberately dead-pid-only,
      // so a live process's own retry loop leaking one tmp per failure was
      // previously unbounded for as long as renames kept failing. Isolated
      // in its own try/catch that swallows everything, INCLUDING an error
      // from the unlink itself (e.g. the same contention that just failed
      // the rename) -- this must never be able to skip or alter anything
      // below it. A tidied-up temp file is not worth the retry counter, the
      // backoff, or the circuit breaker that feeds the operator-facing
      // storage-health banner.
      if (tmpWriteSucceeded) {
        try {
          fs.unlinkSync(tmpPath);
        } catch {
          /* best-effort -- may not exist, may be locked by the same contention that failed the rename */
        }
      }
      _writeRetries++;
      _lastWriteError = err.message;
      if (_writeRetries >= MAX_WRITE_RETRIES) {
        log.error(
          `DB write failed ${_writeRetries} times, opening circuit breaker for ${CIRCUIT_OPEN_MS / 1000}s: ${err.message}`,
        );
        // Open the circuit — stop scheduling writes for a cooldown so we don't pin the event loop.
        _circuitFailCount = _writeRetries;
        _writeCircuitOpenUntil = Date.now() + CIRCUIT_OPEN_MS;
        _writeRetries = 0;
        _dirty = true; // Keep dirty; next scheduleWrite after cooldown will retry.
      } else {
        log.error(
          `Write error (attempt ${_writeRetries}/${MAX_WRITE_RETRIES}): ${err.message}`,
        );
        _dirty = true; // Re-mark dirty so next scheduleWrite retries (with backoff)
        // Proactively schedule a retry so we don't depend on external scheduleWrite calls.
        if (!_writeTimer) {
          const delay = Math.min(
            WRITE_BACKOFF_BASE_MS * Math.pow(2, _writeRetries - 1),
            WRITE_BACKOFF_MAX_MS,
          );
          _writeTimer = setTimeout(async () => {
            _writeTimer = null;
            await flushWrites();
          }, delay);
        }
      }
    }
  })();

  await _writePromise;
  _writePromise = null;
}

// The db.json in the folder the data was moved to, until the restart that
// opens it (see followMovedDatabase()).
let movedDbPath = null;

/**
 * Called once Debug has copied the data folder to its new place. This process
 * keeps its database in the folder it started with, and the next one opens the
 * copy: without this, everything changed in between was missing after the
 * restart. Every write from here on lands in both.
 */
export async function followMovedDatabase() {
  const target = getDataPaths().dbPath;
  movedDbPath = target === dbPath ? null : target;
  await commitNow();
}

async function writeMovedDatabase(target, data) {
  const tmp = `${target}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  try {
    fs.writeFileSync(tmp, data, { encoding: "utf-8", mode: 0o600 });
    if (secretFileAclsEnabled()) await restrictSecretFile(tmp);
    fs.renameSync(tmp, target);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

/**
 * Read-only snapshot of the write circuit breaker's current state, for
 * surfacing storage health to the UI. `failCount` reflects the consecutive
 * failures that most recently tripped the breaker while it's open (the
 * write path resets its own retry counter on open — see flushWrites above),
 * and the live retry count once it's closed again.
 */
export function getCircuitBreakerStatus() {
  const open = Date.now() < _writeCircuitOpenUntil;
  return {
    open,
    lastError: _lastWriteError,
    failCount: open ? _circuitFailCount : _writeRetries,
    cooldownEndsAt: open
      ? new Date(_writeCircuitOpenUntil).toISOString()
      : null,
  };
}

/**
 * Immediately persist the in-memory DB to disk, bypassing the debounce timer.
 *
 * `db.write()` (lowdb's default) does a plain, non-atomic `writeFile` straight
 * onto `db.json` — no temp-file+rename, no retry/circuit-breaker, and no
 * coordination with the debounced `flushWrites()` above. Calling it directly
 * (as some routes/services used to) risks corrupting `db.json` on a crash
 * mid-write, and can race a concurrent debounced flush clobbering each other.
 * Use this instead of `db.write()` anywhere a write needs to land on disk
 * right away (e.g. auth: password/session changes, JWT secret) — it reuses
 * the same atomic temp-file+rename path as the debounced writer.
 */
export async function commitNow() {
  _dirty = true;
  await flushWrites();
}

// ============================================
// Orphaned Temp File Cleanup
// ============================================

// A hard kill between writeFileSync and the rename in flushWrites() above
// leaves `db.json.<pid>.<rand>.tmp` behind forever — a complete copy of
// what flushWrites() serializes (the JWT secret, rconPassword and the
// Discord/Steam credentials are already redacted out of that by this
// point, but bcrypt password hashes and other settings are still in
// there). Nothing else reads or removes these, so an unswept crash leaks
// that file indefinitely.
const TMP_FILE_RE = /^db\.json\.(\d+)\.[0-9a-z]+\.tmp$/i;

// Extra margin beyond pid-liveness before a tmp file is touched: no real
// write of this file takes anywhere near this long, so a file this old
// cannot still be an in-progress write even in a pid-reuse edge case.
// Belt-and-suspenders alongside the pid check below, not a substitute for it.
const MIN_ORPHAN_AGE_MS = 60_000;

/**
 * Remove orphaned write-temp files left by a crash, but only ones provably
 * dead. Two panel processes can legitimately share a data dir for a moment
 * during a restart — that's exactly why the tmp name is pid-qualified — so
 * deleting one out from under a still-writing process would turn a harmless
 * leak into the rename-ENOENT crash pidLock.js exists to prevent. If either
 * check can't establish a file is safe to remove, it is left alone: an
 * orphaned file is far cheaper than a corrupted write.
 */
export function sweepOrphanedTmpFiles() {
  let entries;
  try {
    entries = fs.readdirSync(dataDir);
  } catch (err) {
    log.debug(`Tmp sweep: could not read ${dataDir}: ${err.message}`);
    return;
  }

  for (const name of entries) {
    const match = TMP_FILE_RE.exec(name);
    if (!match) continue;

    const pid = parseInt(match[1], 10);
    if (isPidAlive(pid)) continue; // may still be mid-write — leave it

    const filePath = path.join(dataDir, name);
    try {
      const stat = fs.statSync(filePath);
      if (Date.now() - stat.mtimeMs < MIN_ORPHAN_AGE_MS) continue; // too fresh to be sure
      fs.unlinkSync(filePath);
      log.warn(`Removed orphaned tmp file from dead pid ${pid}: ${name}`);
    } catch (err) {
      log.debug(`Tmp sweep: could not inspect/remove ${name}: ${err.message}`);
    }
  }
}

// ============================================
// Backup System
// ============================================

// Timestamp always ends in literal "Z" (see BACKUP_COLLISION_SUFFIX_RE's own
// comment below) and is always this exact fixed-digit-width shape, so this
// reliably captures just the timestamp component regardless of what label
// or collision suffix follows it.
const TIMESTAMP_PREFIX_RE = /^db-(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z)/;

function createBackup(label = "") {
  try {
    if (!fs.existsSync(dbPath)) return null;

    // 2026-09-09 (dbRecoveryMissingFileAndEmptyRing.test.js item #3 --
    // flaky on a clean Linux CI clone, never locally, where disk latency
    // happens to exceed 1ms): two backups with DIFFERENT labels landing in
    // the same millisecond -- getDb()'s own "startup" snapshot immediately
    // followed by a caller's "manual"/"auto" one -- used to sort by
    // comparing the whole "timestamp-label" string once the timestamps
    // tied, which falls through to comparing LABEL TEXT alphabetically
    // ("manual" < "startup") -- nothing to do with which was actually
    // written first, and reliably ranked the OLDER backup as "newest" on
    // any filesystem fast enough for two sequential synchronous writes to
    // land in the same millisecond. Advancing past any millisecond ALREADY
    // used by another backup -- any label, not just the same one -- keeps
    // every backup's timestamp itself the sole source of ordering truth, so
    // sortBackupFilenamesNewestFirst()'s lexicographic string comparison
    // needs no change: it was always correct for distinct timestamps, only
    // wrong once they collided.
    let existingTimestamps;
    try {
      existingTimestamps = new Set(
        fs
          .readdirSync(backupDir)
          .map((f) => f.match(TIMESTAMP_PREFIX_RE)?.[1])
          .filter(Boolean),
      );
    } catch (_) {
      existingTimestamps = new Set(); // backupDir may not be readable yet on first run
    }
    let timestampMs = Date.now();
    let timestamp = new Date(timestampMs).toISOString().replace(/[:.]/g, "-");
    while (existingTimestamps.has(timestamp)) {
      timestampMs++;
      timestamp = new Date(timestampMs).toISOString().replace(/[:.]/g, "-");
    }
    const suffix = label ? `-${label}` : "";
    // Second, narrower safety net -- the timestamp-advance above already
    // keeps this millisecond free of every OTHER backup, any label,
    // read at the top of this call. This loop only still matters for a
    // TRUE concurrent writer landing on the exact same (timestamp, label)
    // in the gap between that read and this fs.existsSync check. Same
    // collision-suffix convention as utils/configBackup.js's createBackup()
    // (2026-08-27/29 fix, "backups: the pruner still deletes the newest
    // backup on Linux") -- reproduced live (2026-09-05, backup-restore-
    // round-trip hunt) before the timestamp-advance existed: a plain
    // sequential 8-call loop with no concurrency at all collided repeatedly
    // on real Linux (WSL/ext4), silently overwriting several of the 8
    // backups via fs.copyFileSync, reported success:true on every call, no
    // error, no warning. -2, -3, ... on an actual collision; the first
    // backup at a given (timestamp, label) keeps the old, unsuffixed name.
    // pruneBackups()/listBackupsNewestFirst() below are updated to parse
    // and sort by this suffix too -- a raw string sort would put "-2.json"
    // before ".json" ('-' < '.'), the same misordering configBackup.js's
    // pruner had before its own fix.
    let backupFile = path.join(backupDir, `db-${timestamp}${suffix}.json`);
    for (let collision = 2; fs.existsSync(backupFile); collision++) {
      backupFile = path.join(
        backupDir,
        `db-${timestamp}${suffix}-${collision}.json`,
      );
    }

    fs.copyFileSync(dbPath, backupFile);
    // Backups contain the same secrets as db.json — tighten perms.
    try {
      fs.chmodSync(backupFile, 0o600);
    } catch (_) {
      /* best-effort: Windows */
    }
    restrictSecretFileSync(backupFile); // the Windows equivalent (utils/secretFileAcl.js)
    pruneBackups();
    return backupFile;
  } catch (err) {
    log.error(`Backup failed: ${err.message}`);
    return null;
  }
}

// Same (timestampKey, collisionSuffix)-parsing convention as
// utils/configBackup.js's listBackupsFor()/parseBackupName() -- see
// createBackup()'s own comment above for why a raw filename string sort
// isn't safe here: "-2.json" sorts BEFORE ".json" ('-' < '.'), which would
// treat a collision's later duplicate as older than the original it
// collided with. Collision suffixes are always digits and neither the
// timestamp (always ends in literal "Z") nor any real label
// (auto/manual/startup/shutdown, always alphabetic) can produce a trailing
// all-digit segment, so a plain trailing "-<digits>" is unambiguous.
const BACKUP_COLLISION_SUFFIX_RE = /^(.*)-(\d+)$/;

function sortBackupFilenamesNewestFirst(filenames) {
  return filenames
    .map((name) => {
      const withoutExt = name.slice(0, -".json".length);
      const match = withoutExt.match(BACKUP_COLLISION_SUFFIX_RE);
      return match
        ? { name, key: match[1], suffix: parseInt(match[2], 10) }
        : { name, key: withoutExt, suffix: 1 };
    })
    .sort((a, b) => {
      if (a.key !== b.key) return a.key < b.key ? 1 : -1; // newest first
      return b.suffix - a.suffix; // higher collision suffix = created later
    })
    .map((c) => c.name);
}

function pruneBackups() {
  try {
    const files = sortBackupFilenamesNewestFirst(
      fs
        .readdirSync(backupDir)
        .filter((f) => f.startsWith("db-") && f.endsWith(".json")),
    );

    for (const file of files.slice(MAX_BACKUPS)) {
      fs.unlinkSync(path.join(backupDir, file));
    }
  } catch (err) {
    log.debug(`Backup pruning error: ${err.message}`);
  }
}

// Newest-first, full paths. Recovery below needs to fall through past a
// corrupt "latest" backup to the next-older one rather than giving up --
// see the recovery loop in getDb() for why a single bad candidate must not
// mean the whole ring is abandoned.
function listBackupsNewestFirst() {
  try {
    const files = fs
      .readdirSync(backupDir)
      .filter((f) => f.startsWith("db-") && f.endsWith(".json"));
    return sortBackupFilenamesNewestFirst(files).map((f) =>
      path.join(backupDir, f),
    );
  } catch {
    log.debug(`No backups found to list`);
    return [];
  }
}

function startBackupSchedule() {
  if (_backupTimer) clearInterval(_backupTimer);
  _backupTimer = setInterval(async () => {
    // Flush any pending debounced write first -- createBackup() copies
    // whatever is CURRENTLY ON DISK via fs.copyFileSync, which does not see
    // an in-memory change until scheduleWrite()'s up-to-500ms (or longer,
    // under write-retry backoff) debounce actually lands. Without this, an
    // auto-backup landing inside that window silently omits the change that
    // triggered it -- see createDatabaseBackup()'s identical fix below and
    // its comment for the full reasoning (2026-09-05, backup-restore-round-trip
    // hunt: proven with vi.setSystemTime(), not just read).
    await flushWrites();
    createBackup("auto");
  }, BACKUP_INTERVAL_MS);
  if (_backupTimer.unref) _backupTimer.unref();
}

// ============================================
// Graceful Shutdown
// ============================================

// A running process's flushWrites() failure is fine to leave for later: it
// re-marks _dirty and schedules its own setTimeout retry, and the process
// will still be alive when that timer fires. A process that is EXITING is
// not still going to be alive for that timer -- index.js's gracefulShutdown()
// calls httpServer.close(() => process.exit(0)) on its own, independent
// SIGTERM/SIGINT listener, unsynchronized with this module's shutdown()
// below, and with no lingering connections (the normal case on a clean
// stop) that close() callback can fire before even flushWrites()'s own 1s
// minimum backoff elapses -- abandoning the scheduled retry and silently
// dropping whatever config change was still pending. flushForShutdown()
// exists so a caller that is about to exit can wait out a few real retries
// instead of relying on a timer that will never get to fire, bounded so a
// write that can never succeed (e.g. a full disk) turns into "shutdown
// proceeds anyway after a short, fixed wait", never "shutdown never
// happens" -- matching this file's own existing tradeoff for a failed
// write (log and move on, don't hang the process) rather than inventing a
// new one.
const SHUTDOWN_FLUSH_MAX_ATTEMPTS = 3;
const SHUTDOWN_FLUSH_RETRY_DELAY_MS = 200;

export async function flushForShutdown() {
  if (_writeTimer) {
    clearTimeout(_writeTimer);
    _writeTimer = null;
  }
  for (let attempt = 1; attempt <= SHUTDOWN_FLUSH_MAX_ATTEMPTS; attempt++) {
    await flushWrites();
    if (!_dirty) return true; // nothing pending, or this attempt landed it
    if (attempt < SHUTDOWN_FLUSH_MAX_ATTEMPTS) {
      await new Promise((resolve) =>
        setTimeout(resolve, SHUTDOWN_FLUSH_RETRY_DELAY_MS),
      );
    }
  }
  // Gave it real, waited-for retries and it's still failing -- give up and
  // let shutdown proceed. Whatever's pending stays only in memory; the
  // circuit-breaker/retry state flushWrites() already tracked is unchanged
  // by any of this, so the storage-health banner still reflects it.
  return !_dirty;
}

function registerShutdownHandlers() {
  if (_shutdownRegistered) return;
  _shutdownRegistered = true;

  const shutdown = async (signal) => {
    log.info(`${signal} received — flushing writes...`);
    if (_backupTimer) {
      clearInterval(_backupTimer);
      _backupTimer = null;
    }
    await flushForShutdown();
    createBackup("shutdown");
  };

  // Only flush writes — do NOT call process.exit() here.
  // The main index.js gracefulShutdown handler manages the exit sequence.
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("beforeExit", () => shutdown("beforeExit"));
}

// ============================================
// Startup & Initialization
// ============================================

/**
 * Validate and repair the database structure.
 * Ensures all collections exist and have the correct type.
 */
export function validateData(data) {
  const repaired = { ...defaultData };
  // Collections that existed but had the WRONG TYPE (not merely absent) get
  // silently replaced with an empty default below. Since db.json is
  // hand-editable and can be restored from an older backup, a subtly
  // malformed file could otherwise quietly lose e.g. all `servers` or
  // `users` with no warning. Track what got replaced so we can log loudly
  // and snapshot the pre-repair file for forensics/recovery.
  const replacedKeys = [];

  for (const [key, defaultValue] of Object.entries(defaultData)) {
    if (Array.isArray(defaultValue)) {
      if (Array.isArray(data?.[key])) {
        repaired[key] = data[key];
      } else {
        repaired[key] = defaultValue;
        if (data?.[key] !== undefined) replacedKeys.push(key);
      }
    } else if (typeof defaultValue === "object" && defaultValue !== null) {
      if (
        typeof data?.[key] === "object" &&
        !Array.isArray(data?.[key]) &&
        data?.[key] !== null
      ) {
        repaired[key] = data[key];
      } else {
        repaired[key] = defaultValue;
        if (data?.[key] !== undefined) replacedKeys.push(key);
      }
    } else {
      repaired[key] = data?.[key] ?? defaultValue;
    }
  }

  if (replacedKeys.length > 0) {
    log.error(
      `DB validation found wrong-typed collection(s) and replaced them with empty defaults, discarding their contents: ${replacedKeys.join(", ")}`,
    );
    try {
      const baseSnapshotPath = path.join(
        backupDir,
        `pre-repair-${new Date().toISOString().replace(/[:.]/g, "-")}.json`,
      );
      // This writer is currently unreachable twice in the same millisecond
      // -- getDb()'s `if (!db)` guard means the whole init sequence this
      // sits inside runs at most once per process, and nothing in this file
      // ever resets `db` back to null to re-enter it. Defense-in-depth
      // anyway, same counter-suffix convention as every other timestamped
      // backup in this codebase: this snapshot is forensic evidence of the
      // FIRST corruption, taken specifically because something already went
      // wrong. A collision here would silently destroy the one thing a
      // future repair path (a retry, an admin-triggered re-validation) or a
      // careless refactor of the guard above could still make reachable --
      // and unlike an ordinary backup, there is no other copy of what this
      // one recorded.
      let snapshotPath = baseSnapshotPath;
      for (let collision = 2; fs.existsSync(snapshotPath); collision++) {
        snapshotPath = baseSnapshotPath.replace(/\.json$/, `-${collision}.json`);
      }
      fs.writeFileSync(snapshotPath, JSON.stringify(data, null, 2), {
        encoding: "utf-8",
        mode: 0o600,
      });
      restrictSecretFileSync(snapshotPath); // Windows (utils/secretFileAcl.js)
      log.warn(
        `Saved a snapshot of the pre-repair file for recovery: ${snapshotPath}`,
      );
    } catch (snapErr) {
      log.error(`Could not snapshot pre-repair data: ${snapErr.message}`);
    }
  }

  return repaired;
}

/**
 * Append an item to a size-capped collection.
 *
 * This DB layer uses two conventions depending on how a collection is
 * consumed: `newest: true` (default) unshifts the new item to the front and
 * caps by dropping from the end — used by command_history, bridge_logs,
 * server_events, schedule_history (player_logs follows the same order but
 * has its own two-kind cap, capPlayerLogs), all of whose readers do
 * `.slice(0, limit)` expecting newest-first order. `newest: false` pushes to
 * the end and caps by dropping from the front — used by
 * performance_history, whose reader does `.slice(-limit)` expecting
 * chronological (oldest-first) order for charts. The two conventions aren't
 * interchangeable (see B18 in the backend audit) — this single helper
 * replaces what used to be hand-rolled unshift/push+slice at each call site,
 * so any new capped collection has one obvious place to reach for instead of
 * re-deriving the pattern.
 */
// Rows the game or the bridge produce on their own, many per hour on a busy
// server. Everything else in player_logs is something a moderator did.
const ROUTINE_PLAYER_LOG_ACTIONS = new Set(["connect", "disconnect", "death"]);

/**
 * Cap a newest-first player_logs array. Kicks, bans and the other moderator
 * actions used to share one 1000-row ring with every connect, disconnect and
 * death row, so on a busy server a ban from a few days earlier was evicted by
 * join/leave traffic. The two kinds are capped independently now: the newest
 * RETENTION.player_logs routine rows and the newest RETENTION.moderation_logs
 * moderator rows are kept, interleaved in their original order. Rows already
 * stored stay as they are, which is also the migration: the first cap after
 * an upgrade simply stops evicting the moderator rows still in the ring.
 * Returns the same array when nothing needs to go.
 */
export function capPlayerLogs(logs) {
  if (!Array.isArray(logs) || logs.length <= RETENTION.player_logs) return logs;
  let routine = 0;
  let moderation = 0;
  const kept = [];
  for (const row of logs) {
    if (ROUTINE_PLAYER_LOG_ACTIONS.has(row?.action)) {
      if (routine < RETENTION.player_logs) {
        routine++;
        kept.push(row);
      }
    } else if (moderation < RETENTION.moderation_logs) {
      moderation++;
      kept.push(row);
    }
  }
  return kept.length === logs.length ? logs : kept;
}

function appendCapped(arr, item, max, { newest = true } = {}) {
  if (newest) {
    arr.unshift(item);
    if (arr.length > max) arr.length = max;
  } else {
    arr.push(item);
    if (arr.length > max) arr.splice(0, arr.length - max);
  }
  return arr;
}

function redactCommandHistoryRow(row) {
  if (!row || typeof row !== "object") return row;
  const command = redactRconCommandSecrets(row.command);
  const response = redactRconCommandSecrets(row.response);
  return command === row.command && response === row.response
    ? row
    : { ...row, command, response };
}

/**
 * Apply retention policies to trim oversized collections.
 */
function compactData(data) {
  const trimArray = (arr, max) => {
    if (Array.isArray(arr) && arr.length > max) return arr.slice(0, max);
    return arr;
  };
  const trimArrayEnd = (arr, max) => {
    if (Array.isArray(arr) && arr.length > max) return arr.slice(-max);
    return arr;
  };

  data.command_history = trimArray(
    data.command_history,
    RETENTION.command_history,
  );
  // SECURITY (audit R1-8): rows logged before the redaction covered
  // setpassword and unquoted arguments still hold the password.
  if (Array.isArray(data.command_history)) {
    data.command_history = data.command_history.map(redactCommandHistoryRow);
  }
  data.player_logs = capPlayerLogs(data.player_logs);
  data.server_events = trimArray(data.server_events, RETENTION.server_events);
  data.schedule_history = trimArray(
    data.schedule_history,
    RETENTION.schedule_history,
  );
  data.bridge_logs = trimArray(data.bridge_logs || [], RETENTION.bridge_logs);
  data.file_audit = trimArray(data.file_audit || [], RETENTION.file_audit);
  data.performance_history = trimArrayEnd(
    data.performance_history,
    RETENTION.performance_history,
  );

  if (Array.isArray(data.player_stats)) {
    for (const stat of data.player_stats) {
      if (
        Array.isArray(stat.sessions) &&
        stat.sessions.length > RETENTION.player_sessions
      ) {
        stat.sessions = stat.sessions.slice(0, RETENTION.player_sessions);
      }
    }
  }

  return data;
}

// Shared by both getDb() recovery triggers below (a corrupt-read AND a
// missing-file-beside-an-intact-ring) so the newest-first candidate walk
// exists in exactly one place. Assumes `db` is already constructed and
// mutates `db.data` in place via db.read() on success, same as its two
// former inline copies did.
async function attemptRecoveryFromBackups(backups) {
  for (const backup of backups) {
    log.warn(`Attempting recovery from ${path.basename(backup)}...`);
    try {
      fs.copyFileSync(backup, dbPath);
      await db.read();
      log.info(`Database recovery successful from ${path.basename(backup)}!`);
      return true;
    } catch (recoverErr) {
      log.error(
        `Recovery from ${path.basename(backup)} failed: ${recoverErr.message}`,
      );
    }
  }
  return false;
}

export async function getDb() {
  if (!db) {
    // Sweep secret-bearing tmp files orphaned by a prior crash before doing
    // anything else. See sweepOrphanedTmpFiles() above for the dead-pid rule.
    sweepOrphanedTmpFiles();

    // Tighten permissions on existing files left behind by prior installs that
    // wrote with the default umask (typically 0o644 on Linux). Idempotent.
    if (fs.existsSync(dbPath)) {
      try {
        fs.chmodSync(dbPath, 0o600);
      } catch (_) {
        /* best-effort: Windows */
      }
    }
    try {
      for (const f of fs.readdirSync(backupDir)) {
        if (f.startsWith("db-") && f.endsWith(".json")) {
          try {
            fs.chmodSync(path.join(backupDir, f), 0o600);
          } catch (_) {
            /* ignore */
          }
        }
      }
    } catch (_) {
      /* backupDir may not be readable yet on first run */
    }
    // The Windows equivalent, for db.json, the *.secret files and the
    // backups an earlier version left with their folder's ACL.
    void restrictExistingSecretFiles(dataDir);

    const adapter = new JSONFile(dbPath);
    db = new Low(adapter, defaultData);

    // Checked BEFORE db.read() -- a missing file and a genuinely-corrupt
    // one both need the recovery path below, but db.read() only THROWS for
    // the latter (lowdb's JSONFile adapter returns null for a missing file
    // and Low.read() quietly substitutes defaultData, no exception). See
    // the dbPathExistedBeforeRead check after the try/catch.
    const dbPathExistedBeforeRead = fs.existsSync(dbPath);

    let loadedCleanly = false;
    try {
      await db.read();
      loadedCleanly = true;
    } catch (err) {
      log.error(`Failed to read database: ${err.message}`);

      // A permission failure is NOT corruption -- it means db.json is still
      // sitting there, intact, just unreadable by this account (root-
      // first-run trap, 2026-08-29: dataDir/logsDir themselves can be
      // fine, pzuser-owned, while db.json specifically was recreated
      // root-owned by one stray sudo restart -- e.g. renameSync() below
      // silently self-heals ownership on its NEXT successful write, so a
      // dataDir-level check alone can look clean while db.json itself is
      // still blocked). Falling through to "no backup found, starting
      // fresh" here would silently discard a real, recoverable database
      // and replace it with empty defaults on the very next flush --
      // strictly worse than refusing to start. Refuse loudly instead.
      if (err.code === "EACCES" || err.code === "EPERM") {
        checkAndExitIfOwnershipBlocked([dataDir, dbPath, backupDir]);
        // Falls through only if checkAndExitIfOwnershipBlocked() found
        // every one of those paths genuinely readable/writable by THIS
        // process (fs.accessSync agrees) -- so db.read()'s EACCES/EPERM
        // came from something access() itself can't see (a permissions
        // change mid-flight between the check and the read, an exotic
        // mandatory-access-control layer, an immutable file attribute).
        // The existing corruption-recovery path below is still the right
        // fallback for that case.
      }

      // Preserve the corrupt file for forensics ONCE, before trying any
      // candidate or giving up entirely -- OUTSIDE the rotation ring so
      // pruneBackups never touches it. Runs regardless of whether a backup
      // ring exists to recover from -- it used to run only inside the
      // `backups.length > 0` branch below, so a corrupt db.json next to an
      // EMPTY ring hit the "no backup found" branch and had its only copy
      // silently overwritten by the fresh empty database a few lines down,
      // with zero forensic trace left anywhere (bug hunt 2026-09-05, sweep
      // item #4).
      try {
        const baseCorruptPath = path.join(
          backupDir,
          `corrupt-${new Date().toISOString().replace(/[:.]/g, "-")}.json`,
        );
        // Same defense-in-depth reasoning as validateData()'s pre-repair
        // snapshot above: unreachable twice per process today (this whole
        // block runs at most once, guarded by getDb()'s `if (!db)`), but
        // this is the ONLY surviving evidence of the FIRST corruption -- a
        // collision would silently destroy exactly the record a user asking
        // "what happened to my database" needs, so it gets the same
        // counter-suffix convention as every other timestamped backup here
        // rather than relying on that guard never changing.
        let corruptPath = baseCorruptPath;
        for (let collision = 2; fs.existsSync(corruptPath); collision++) {
          corruptPath = baseCorruptPath.replace(/\.json$/, `-${collision}.json`);
        }
        fs.copyFileSync(dbPath, corruptPath);
        try {
          fs.chmodSync(corruptPath, 0o600);
        } catch (_) {
          /* best-effort */
        }
        restrictSecretFileSync(corruptPath); // the Windows equivalent (utils/secretFileAcl.js)
      } catch (_) {
        /* best-effort */
      }

      // Attempt recovery from backup, newest first, falling through to the
      // next-older candidate if one is also unreadable. A single corrupted
      // "latest" backup must not mean the whole ring is abandoned in favour
      // of a full reset -- pruneBackups only evicts past MAX_BACKUPS, so
      // several older, structurally-independent backups usually still exist
      // (2026-09-03, destructive-paths-sweep: the previous single-candidate
      // version fell straight to defaultData -- discarding every setting,
      // server and user -- the moment that one backup also failed to read,
      // even when an older good one was sitting right next to it).
      const backups = listBackupsNewestFirst();
      if (backups.length > 0) {
        const recovered = await attemptRecoveryFromBackups(backups);
        if (!recovered) {
          log.error("All backups failed to recover — starting fresh");
          db.data = { ...defaultData };
        }
      } else {
        log.warn("No backup found, starting with fresh database.");
        db.data = { ...defaultData };
      }
    }

    // A missing db.json is NOT a fresh install if an intact backup ring
    // exists right next to it. db.read() above does not throw for a
    // missing file (see dbPathExistedBeforeRead's comment), so this used to
    // look identical to a genuine first boot and silently keep empty
    // defaultData -- the "startup" snapshot a few lines below then
    // persisted that empty state into the SAME backup ring, and
    // pruneBackups() eventually rotated the real, recoverable backups out
    // in favour of it. bug hunt 2026-09-05 (sweep item #3): the recovery
    // path destroyed what it should have recovered from. Reaches the exact
    // same newest-first candidate walk the corrupt-read branch above uses,
    // just triggered by a different signal (file absent, not unreadable).
    if (loadedCleanly && !dbPathExistedBeforeRead) {
      const backups = listBackupsNewestFirst();
      if (backups.length > 0) {
        log.warn(
          "db.json is missing but an existing backup ring was found — recovering from backup instead of starting fresh.",
        );
        const recovered = await attemptRecoveryFromBackups(backups);
        if (!recovered) {
          log.error("All backups failed to recover — starting fresh");
          db.data = { ...defaultData };
        }
      }
    }

    // Validate structure and compact
    db.data = validateData(db.data);
    db.data = runMigrations(db.data);
    db.data = compactData(db.data);
    // Runs on EVERY load, unlike runMigrations() above (schema-version
    // gated, only ever runs once) — db.json itself never carries
    // rconPassword again once a single write has happened, so it has to be
    // re-attached in memory on every restart, not just once at an upgrade.
    db.data = rehydrateRconSecrets(db.data, log);
    db.data = rehydratePanelBridgeSftpPassword(db.data, log);
    db.data = rehydrateSftpConnectionPasswords(db.data, log);
    db.data = migrateSftpConnections(db.data, log);

    // Use the atomic tmp+rename path instead of lowdb's non-atomic
    // adapter.write(). A crash during the startup write would otherwise
    // corrupt the file we just recovered/migrated.
    _dirty = true;
    await flushWrites();

    // Snapshot only AFTER the DB loaded and wrote successfully. This prevents
    // a corrupt file from being captured as a "good" backup at boot.
    if (loadedCleanly && fs.existsSync(dbPath)) {
      createBackup("startup");
    }

    // Start periodic backups and register shutdown handlers
    startBackupSchedule();
    registerShutdownHandlers();

    const stats = getDatabaseStatsSync();
    log.info(
      `Loaded — ${stats.totalRecords} records, ${stats.fileSizeKB}KB, ${stats.backupCount} backups`,
    );
  }
  return db;
}

export async function initDatabase() {
  await getDb();
  return db;
}

// ============================================
// Database Health & Stats
// ============================================

function getDatabaseStatsSync() {
  const data = db?.data || defaultData;
  let fileSize = 0;
  try {
    fileSize = fs.statSync(dbPath).size;
  } catch (e) {
    log.debug(`DB file stat failed (may not exist yet): ${e.message}`);
  }

  let backupCount = 0;
  try {
    backupCount = fs
      .readdirSync(backupDir)
      .filter((f) => f.startsWith("db-") && f.endsWith(".json")).length;
  } catch (e) {
    log.debug(`Backup dir read failed: ${e.message}`);
  }

  return {
    fileSizeBytes: fileSize,
    fileSizeKB: Math.round((fileSize / 1024) * 10) / 10,
    backupCount,
    collections: {
      command_history: data.command_history?.length ?? 0,
      scheduled_tasks: data.scheduled_tasks?.length ?? 0,
      schedule_history: data.schedule_history?.length ?? 0,
      player_logs: data.player_logs?.length ?? 0,
      server_events: data.server_events?.length ?? 0,
      tracked_mods: data.tracked_mods?.length ?? 0,
      servers: data.servers?.length ?? 0,
      player_notes: data.player_notes?.length ?? 0,
      player_stats: data.player_stats?.length ?? 0,
      mod_presets: data.mod_presets?.length ?? 0,
      mod_groups: data.mod_groups?.length ?? 0,
      mod_notes: data.mod_notes?.length ?? 0,
      mod_order_rules: data.mod_order_rules?.length ?? 0,
      user_templates: data.user_templates?.length ?? 0,
      performance_history: data.performance_history?.length ?? 0,
      bridge_logs: data.bridge_logs?.length ?? 0,
      file_audit: data.file_audit?.length ?? 0,
      discord_webhooks: data.discord_webhooks?.length ?? 0,
    },
    totalRecords: Object.values(data).reduce(
      (sum, v) => sum + (Array.isArray(v) ? v.length : 0),
      0,
    ),
    settingsCount: Object.keys(data.settings || {}).length,
  };
}

export async function getDatabaseStats() {
  await getDb();
  return getDatabaseStatsSync();
}

export async function createDatabaseBackup() {
  // createBackup() copies whatever is CURRENTLY ON DISK (fs.copyFileSync) --
  // it has no visibility into db.data or the pending debounced write
  // scheduleWrite() may have queued (WRITE_DEBOUNCE_MS=500, longer under
  // retry backoff). Proven live (2026-09-05, backup-restore-round-trip
  // hunt): setSetting() then an immediate createDatabaseBackup() call, with
  // no flush between them, snapshotted db.json with settings STILL EMPTY --
  // reported success:true, with no warning that the change just made wasn't
  // in it. flushForShutdown()'s shutdown handler already gets this right
  // (flushes before its own createBackup("shutdown") call, see
  // registerShutdownHandlers above); this path never did.
  await flushWrites();
  const file = createBackup("manual");
  return file
    ? { success: true, file: path.basename(file) }
    : { success: false };
}

export async function compactDatabase() {
  const db = await getDb();
  const before = getDatabaseStatsSync();
  db.data = compactData(db.data);
  scheduleWrite();
  await flushWrites();
  const after = getDatabaseStatsSync();
  return {
    before: before.totalRecords,
    after: after.totalRecords,
    removed: before.totalRecords - after.totalRecords,
  };
}

// ============================================
// ID Generation
// ============================================

function generateId() {
  return randomUUID();
}

function generateNumericId(collection) {
  const maxExisting = Array.isArray(collection)
    ? collection.reduce(
        (max, item) => Math.max(max, typeof item.id === "number" ? item.id : 0),
        0,
      )
    : 0;
  // Date.now() as a floor guarantees the new id is always higher than any id
  // ever issued, even one that was later deleted. The old max(currentIds)+1
  // scheme only looked at IDs currently present, so deleting the
  // highest-numbered task and creating a new one reused that freed id —
  // which could then collide with a dangling schedule_history.task_id
  // reference to the deleted task. Date.now() is monotonic across process
  // restarts too, unlike the in-memory max.
  return Math.max(maxExisting + 1, Date.now());
}

// ============================================
// Command History
// ============================================

// continuous-bug-hunt round 22 (closing round 21's own named limitation):
// `serverId` is optional and defaults to getActiveServerId() -- the shared
// RconService singleton (acting on whichever server is active) never
// passes it and keeps working exactly as before. RconService.execute()
// now passes its OWN this.serverId explicitly (set for real by
// loadConfig(), see that method's comment), which is the task's true
// target for a throwaway instance scheduler.js's _resolveServicesForTask()
// creates for a task targeting a server OTHER than the active one -- that
// was the "known, accepted limitation" round 21 named and left open.
export async function logCommand(command, response, success = true, serverId = undefined) {
  const db = await getDb();
  // Redact BEFORE persisting, not on read -- see rconCommandRedaction.js
  // for what this catches and why. Applied to both fields: `command` is
  // the confirmed leak (adduser embeds the password directly), `response`
  // is defense-in-depth in case a verbose RCON reply ever echoes the
  // command it's replying to.
  const redactedCommand = redactRconCommandSecrets(command);
  const redactedResponse = redactRconCommandSecrets(response);
  const truncatedResponse =
    redactedResponse && redactedResponse.length > 4096
      ? redactedResponse.substring(0, 4096) + "... [truncated]"
      : redactedResponse;

  const entry = {
    id: generateId(),
    server_id: serverId !== undefined ? serverId : await getActiveServerId(),
    command: redactedCommand,
    response: truncatedResponse,
    success: success ? 1 : 0,
    executed_at: new Date().toISOString(),
  };

  appendCapped(db.data.command_history, entry, RETENTION.command_history);
  scheduleWrite();
  return entry;
}

// serverId optional and undefined by default so every existing caller
// (Console.tsx's own history view is the only one today, but this mirrors
// getPerformanceHistory()'s own round-20 contract for any future one)
// keeps its current behavior unless it explicitly opts in.
export async function getCommandHistory(limit = 100, serverId = undefined) {
  const db = await getDb();
  const safeLimit = parseClampedInteger(limit, 100, 1, RETENTION.command_history);
  const source =
    serverId === undefined
      ? db.data.command_history
      : db.data.command_history.filter(
          (entry) => entry.server_id == null || entry.server_id === serverId,
        );
  return source.slice(0, safeLimit);
}

// ============================================
// Bridge Logs (PanelBridge command history)
// ============================================

// continuous-bug-hunt round 21 (other per-server data kept in one global
// store): PanelBridge is a single module-level singleton tied to whatever
// server is currently active (it has no per-server instancing, unlike
// RconService's throwaway-instance escape hatch -- see scheduler.js's own
// "bridge: actions only support the currently active server" comment), so
// getActiveServerId() is an exact match for every REACHABLE caller today,
// not just a proxy. round 22: `serverId` is optional and defaults to
// getActiveServerId() anyway, for symmetry with logCommand()'s identical
// contract and in case a future caller (a per-server PanelBridge instance,
// should that ever exist) needs to override it.
// SECURITY (2026-10-28): the args are whatever the caller sent, and this
// used to keep the caller's object itself. Large args grew db.json by up to
// 1 MB per entry (500 entries are kept), and args nested deeper than
// JSON.stringify can go made every later db.json write fail. A copy is kept
// when it nests at most 32 deep and serializes to 4 KB or less; otherwise
// only the first 20 key names.
const BRIDGE_LOG_ARGS_MAX_CHARS = 4096;
function boundedBridgeLogArgs(args) {
  if (args === undefined || args === null) return {};
  const keys = () => (typeof args === "object" && !Array.isArray(args)
    ? Object.keys(args).slice(0, 20).map((key) => key.slice(0, 64))
    : []);
  if (bridgeArgsNestingDepth(args) > BRIDGE_ARGS_MAX_DEPTH) return { truncated: true, keys: keys() };
  let text;
  try {
    text = JSON.stringify(args);
  } catch {
    return { truncated: true };
  }
  if (typeof text !== "string") return {};
  if (text.length <= BRIDGE_LOG_ARGS_MAX_CHARS) return JSON.parse(text);
  return { truncated: true, keys: keys() };
}

export async function logBridgeCommand(
  action,
  args,
  result,
  success = true,
  durationMs = 0,
  serverId = undefined,
) {
  const db = await getDb();
  if (!db.data.bridge_logs) db.data.bridge_logs = [];

  const truncatedResult = (() => {
    try {
      const s = JSON.stringify(result);
      return s && s.length > 4096
        ? JSON.parse(s.substring(0, 4096) + '..."}}')
        : result;
    } catch {
      return { truncated: true };
    }
  })();

  const entry = {
    id: generateId(),
    server_id: serverId !== undefined ? serverId : await getActiveServerId(),
    action,
    args: boundedBridgeLogArgs(args),
    result: truncatedResult,
    success: success ? 1 : 0,
    duration_ms: durationMs,
    executed_at: new Date().toISOString(),
  };

  appendCapped(db.data.bridge_logs, entry, RETENTION.bridge_logs);
  scheduleWrite();
  return entry;
}

export async function getBridgeLogs(limit = 100, serverId = undefined) {
  const db = await getDb();
  if (!db.data.bridge_logs) return [];
  let logs = db.data.bridge_logs;
  if (serverId !== undefined) {
    logs = logs.filter((e) => e.server_id == null || e.server_id === serverId);
  }
  const safeLimit = parseClampedInteger(limit, 100, 1, RETENTION.bridge_logs);
  return logs.slice(0, safeLimit);
}

// ============================================
// Server Files audit (file_audit)
// ============================================

// One row per file-manager mutation, download or denial (see
// services/fileManagerAudit.js, which builds the entry and also writes the
// same row to the sealed winston log). Newest first, capped at
// RETENTION.file_audit. Never throws: the caller writes the row from a
// `finally` block, and a failed audit append must not turn a completed file
// operation into an error response.
export async function appendFileAudit(entry) {
  try {
    if (!entry || typeof entry !== "object") return null;
    const db = await getDb();
    if (!Array.isArray(db.data.file_audit)) db.data.file_audit = [];
    const row = {
      ...entry,
      id: entry.id || generateId(),
      at: entry.at || new Date().toISOString(),
    };
    appendCapped(db.data.file_audit, row, RETENTION.file_audit);
    scheduleWrite();
    return row;
  } catch (err) {
    log.warn(`File audit append failed: ${err?.message || err}`);
    return null;
  }
}

export async function getFileAudit({ profileId, limit } = {}) {
  const db = await getDb();
  let rows = Array.isArray(db.data.file_audit) ? db.data.file_audit : [];
  // An omitted filter lists all profiles. A null filter selects unassigned rows.
  if (profileId !== undefined) {
    rows = rows.filter((e) => (e.profileId ?? null) === profileId);
  }
  const safeLimit = parseClampedInteger(limit, 100, 1, RETENTION.file_audit);
  return rows.slice(0, safeLimit);
}

// ============================================
// Scheduled Tasks
// ============================================

// Returns ALL scheduled tasks across every server, unfiltered — the
// Scheduler needs to register a cron job for every task on startup
// regardless of which server is currently active in the UI. Callers that
// want to display/scope by server (the Scheduler UI) filter client-side
// using each task's server_id.
export async function getScheduledTasks() {
  const db = await getDb();
  const tasks = db.data.scheduled_tasks || [];

  // Legacy migration: a task saved before server_id existed gets the
  // currently-active server as a best guess (matches how it already
  // behaved — it always ran against whatever was active).
  const activeServerId = await getActiveServerId();
  if (activeServerId) {
    let migrated = false;
    for (const task of tasks) {
      if (!task.server_id) {
        task.server_id = activeServerId;
        migrated = true;
      }
    }
    if (migrated) scheduleWrite();
  }

  return tasks;
}

// Far more than any server's schedule (a task already repeats on its cron);
// a panel saved over it by an older version keeps its tasks, it only can't
// add more.
export const MAX_SCHEDULED_TASKS = 500;

export async function createScheduledTask(
  name,
  cronExpression,
  command,
  serverId = null,
) {
  const db = await getDb();
  if (!Array.isArray(db.data.scheduled_tasks)) db.data.scheduled_tasks = [];

  const resolvedServerId = serverId || (await getActiveServerId());

  // SECURITY: each task is a cron job kept and re-armed at every start, and
  // nothing limited how many could be created. Checked here, after the last
  // await, so two requests at once can't both slip under it.
  if (db.data.scheduled_tasks.length >= MAX_SCHEDULED_TASKS) {
    throw Object.assign(new Error(`Too many scheduled tasks (max ${MAX_SCHEDULED_TASKS})`), {
      code: "SCHEDULER_TOO_MANY_TASKS",
      max: MAX_SCHEDULED_TASKS,
    });
  }

  const task = {
    id: generateNumericId(db.data.scheduled_tasks),
    name,
    cron_expression: cronExpression,
    command,
    server_id: resolvedServerId,
    enabled: 1,
    last_run: null,
    created_at: new Date().toISOString(),
  };

  db.data.scheduled_tasks.push(task);
  scheduleWrite();
  return task;
}

export async function updateScheduledTask(
  id,
  name,
  cronExpression,
  command,
  enabled,
  serverId,
) {
  const db = await getDb();
  const index = db.data.scheduled_tasks.findIndex((t) => t.id === id);
  if (index === -1) return null;

  const task = db.data.scheduled_tasks[index];
  if (name !== undefined) task.name = name;
  if (cronExpression !== undefined) task.cron_expression = cronExpression;
  if (command !== undefined) task.command = command;
  if (enabled !== undefined) task.enabled = enabled ? 1 : 0;
  if (serverId !== undefined) task.server_id = serverId;
  scheduleWrite();
  return task;
}

export async function deleteScheduledTask(id) {
  const db = await getDb();
  const index = db.data.scheduled_tasks.findIndex((t) => t.id === id);
  if (index === -1) return false;

  db.data.scheduled_tasks.splice(index, 1);
  scheduleWrite();
  return true;
}

export async function updateTaskLastRun(id) {
  const db = await getDb();
  const task = db.data.scheduled_tasks.find((t) => t.id === id);
  if (task) {
    task.last_run = new Date().toISOString();
    scheduleWrite();
  }
}

// ============================================
// Schedule History
// ============================================

// task_name is overloaded: for a real scheduled task it's whatever the user
// typed (correctly left untranslated, it's their content) -- but for the two
// system-triggered restarts (server/routes/server.js, server/routes/
// scheduler.js's Restart Now, and services/scheduler.js's own Auto Restart
// default) it's always one of these two closed, hardcoded English labels.
// Mapping THOSE specific literal values here, in the one place every
// call site already funnels through, translates them for free without
// touching any of the three producers -- see client/src/pages/Scheduler.tsx's
// executionHistory render, which resolves task_name_key via i18next
// (defaultValue: task_name) when set and falls back to the raw task_name
// otherwise, the same key+defaultValue convention as capabilities.<key>.label.
const SYSTEM_TASK_NAME_KEYS = {
  "Manual restart": "manualRestart",
  "Auto Restart": "autoRestart",
};

// continuous-bug-hunt round 21 (other per-server data kept in one global
// store): schedule_history had no server identity at all. A NAMED task
// (taskId given) already has its own true server_id on the scheduled_tasks
// row itself (round 17-adjacent server_id field) -- reusing THAT is more
// accurate than a proxy, since a task can legitimately target a server
// other than the one currently active (its own throwaway RconService/
// ServerManager instance, see executeTask()'s _resolveServicesForTask()).
// taskId===null entries (AUTO_RESTART_CRON, the scheduled backup job) have
// no task row to read from, but both of those always run against whichever
// server is currently active (setupAutoRestart()/setupBackupSchedule()'s
// cron callbacks never pass an override), so getActiveServerId() is the
// correct answer for exactly those two, not just a fallback proxy.
//
// messageKey/messageParams: for the few messages the panel writes as prose
// of its own rather than passing on a raw error (a scheduled backup given up
// on because a restart looked stuck) -- the client renders
// backups:scheduledAttempt.<messageKey> with messageParams in the
// operator's language, and `message` stays the English original for the
// logs and for any client that doesn't know the key. Same key-beside-text
// convention as task_name_key above.
export async function logScheduleExecution(
  taskId,
  taskName,
  command,
  success,
  message = null,
  duration = null,
  // serverId: the server a row with no task is about (another server's
  // scheduled backup or restart); the active server otherwise.
  { messageKey = null, messageParams = null, serverId: forServerId = null } = {},
) {
  const db = await getDb();
  if (!db.data.schedule_history) db.data.schedule_history = [];

  let serverId = forServerId ?? null;
  if (serverId == null && taskId != null) {
    const task = db.data.scheduled_tasks?.find((t) => t.id === taskId);
    serverId = task?.server_id ?? null;
  }
  if (serverId == null) {
    serverId = await getActiveServerId();
  }

  const entry = {
    id: generateId(),
    server_id: serverId,
    task_id: taskId,
    task_name: taskName,
    task_name_key: SYSTEM_TASK_NAME_KEYS[taskName] ?? null,
    command,
    success: success ? 1 : 0,
    message,
    message_key: messageKey,
    message_params: messageParams,
    duration,
    executed_at: new Date().toISOString(),
  };

  appendCapped(db.data.schedule_history, entry, RETENTION.schedule_history);
  scheduleWrite();
  return entry;
}

export async function getScheduleHistory(limit = 100, taskId = null, serverId = undefined) {
  const db = await getDb();
  if (!db.data.schedule_history) return [];

  let history = db.data.schedule_history;
  if (taskId !== null) {
    history = history.filter((h) => h.task_id === taskId);
  }
  if (serverId !== undefined) {
    history = history.filter((h) => h.server_id == null || h.server_id === serverId);
  }
  const safeLimit = parseClampedInteger(limit, 100, 1, RETENTION.schedule_history);
  return history.slice(0, safeLimit);
}

export async function clearScheduleHistory() {
  const db = await getDb();
  db.data.schedule_history = [];
  scheduleWrite();
}

/**
 * Newest schedule_history entry for a given `command` value (the third
 * argument to logScheduleExecution above) -- used by backupService.js to
 * surface whether the LAST scheduled attempt of a given kind succeeded.
 * getScheduleHistory()'s own taskId filter can't isolate this: the
 * scheduled backup job and auto-restart both log with taskId=null, so
 * filtering by taskId alone conflates them. schedule_history is
 * newest-first (see appendCapped's doc comment above), so the first match
 * is the most recent.
 */
// `serverId`, when given, reads that server's rows only -- the scheduled
// backup can run for several servers, and the Dashboard's "scheduled backup
// failing" is about the server it shows.
export async function getLatestScheduleExecutionByCommand(command, serverId = undefined) {
  const db = await getDb();
  const history = db.data.schedule_history || [];
  return (
    history.find(
      (h) =>
        h.command === command &&
        (serverId === undefined || String(h.server_id ?? "") === String(serverId ?? "")),
    ) || null
  );
}

// ============================================
// Player Logs
// ============================================

// continuous-bug-hunt round 21 (other per-server data kept in one global
// store): every kick/ban/access-level/whitelist action a moderator takes
// used to land in one global player_logs array with no server identity at
// all -- switching the active server never scoped this audit trail, so
// GET /activity mixed moderation history from every managed server
// together. Tagged with getActiveServerId() (same proxy tracked_mods/
// ignored_mods already use) at write time; filtered at read time, tolerant
// of pre-fix untagged rows. `serverId` overrides the active server for a
// caller that knows which server the action happened on (PanelBridge's
// player connect/disconnect, see recordPlayerSession()).
// SECURITY (2026-10-28, audit R2-6): `actor` names the panel account behind a
// deliberate action (routes/players.js), so the trail shows which moderator
// granted an access level or banned someone. Absent on automatic rows, on
// rows from before this change, and while panel logins are off.
export async function logPlayerAction(playerName, action, details = null, serverId = undefined, actor = null) {
  const db = await getDb();
  const entry = {
    id: generateId(),
    server_id: serverId !== undefined ? serverId : await getActiveServerId(),
    player_name: playerName,
    action,
    details,
    ...(typeof actor === "string" && actor ? { actor } : {}),
    logged_at: new Date().toISOString(),
  };

  db.data.player_logs.unshift(entry);
  db.data.player_logs = capPlayerLogs(db.data.player_logs);
  scheduleWrite();
  return entry;
}

export async function getPlayerLogs(playerName = null, limit = 100, serverId = undefined) {
  const db = await getDb();
  let logs = db.data.player_logs;
  if (playerName) {
    // Case-insensitive, like notes and playtime: the game's names are.
    const wanted = String(playerName).toLowerCase();
    logs = logs.filter((l) => String(l.player_name ?? "").toLowerCase() === wanted);
  }
  if (serverId !== undefined) {
    logs = logs.filter((l) => l.server_id == null || l.server_id === serverId);
  }
  const safeLimit = parseClampedInteger(limit, 100, 1, RETENTION.player_logs);
  return logs.slice(0, safeLimit);
}

// ============================================
// Server Events
// ============================================

export async function logServerEvent(eventType, message = null, { serverId = null } = {}) {
  // Several callers fire this without awaiting; an unhandled rejection here
  // reaches process.on("unhandledRejection") and kills the panel.
  try {
    const db = await getDb();
    const entry = {
      id: generateId(),
      // continuous-bug-hunt round 21 (other per-server data kept in one
      // global store): same fix as command_history/player_logs -- tagged
      // with getActiveServerId() at write time so GET /debug/activity can
      // scope this feed to the currently active server instead of showing
      // every managed server's events mixed together. An event about
      // another server (the server watch's) names that one instead.
      server_id: serverId ?? (await getActiveServerId()),
      event_type: eventType,
      message,
      created_at: new Date().toISOString(),
    };

    appendCapped(db.data.server_events, entry, RETENTION.server_events);
    scheduleWrite();
    return entry;
  } catch (error) {
    log.warn(`Could not record server event ${eventType}: ${error.message}`);
    return null;
  }
}

// serverId optional and undefined by default, same contract as
// getCommandHistory()/getPlayerLogs() -- existing direct db.data.server_events
// readers (the support-bundle collector) are unaffected until they opt in.
export async function getServerEvents(limit = 100, serverId = undefined) {
  const db = await getDb();
  if (!db.data.server_events) return [];
  let events = db.data.server_events;
  if (serverId !== undefined) {
    events = events.filter((e) => e.server_id == null || e.server_id === serverId);
  }
  const safeLimit = parseClampedInteger(limit, 100, 1, RETENTION.server_events);
  return events.slice(0, safeLimit);
}

// ============================================
// Tracked Mods (per-server scoped)
// ============================================

/** Get the active server's ID for scoping tracked mods */
async function getActiveServerId() {
  const db = await getDb();
  const active = db.data.servers.find((s) => s.isActive) || db.data.servers[0];
  return active ? String(active.id) : null;
}

export async function getTrackedMods() {
  const db = await getDb();
  const serverId = await getActiveServerId();
  if (!serverId) return db.data.tracked_mods; // no servers yet → return all (legacy)
  return db.data.tracked_mods.filter((m) => m.server_id === serverId);
}

// Every Workshop id some server tracks (legacy rows without a server_id
// included) -- the ones whose thumbnails routes/mods.js keeps on disk.
export async function getAllTrackedWorkshopIds() {
  const db = await getDb();
  return new Set((db.data.tracked_mods || []).map((m) => String(m.workshop_id)));
}

export async function addTrackedMod(workshopId, name = null) {
  const db = await getDb();
  const serverId = await getActiveServerId();
  // Duplicate check scoped to active server
  const existing = db.data.tracked_mods.find(
    (m) =>
      m.workshop_id === workshopId &&
      (m.server_id === serverId || !m.server_id),
  );
  if (existing) {
    existing.name = name || existing.name;
    if (!existing.server_id && serverId) existing.server_id = serverId; // migrate legacy
    scheduleWrite();
    return existing;
  }

  const mod = {
    id: generateId(),
    workshop_id: workshopId,
    name,
    server_id: serverId,
    last_updated: null,
    last_checked: null,
    update_available: 0,
    preview_url: null,
    created_at: new Date().toISOString(),
  };
  db.data.tracked_mods.push(mod);
  scheduleWrite();
  return mod;
}

export async function setModPreviewUrl(workshopId, previewUrl) {
  const db = await getDb();
  const serverId = await getActiveServerId();
  const mod = db.data.tracked_mods.find(
    (m) =>
      m.workshop_id === workshopId &&
      (m.server_id === serverId || !m.server_id),
  );
  if (mod && mod.preview_url !== previewUrl) {
    mod.preview_url = previewUrl || null;
    scheduleWrite();
  }
}

export async function updateModTimestamp(workshopId, lastUpdated) {
  const db = await getDb();
  const serverId = await getActiveServerId();
  const mod = db.data.tracked_mods.find(
    (m) =>
      m.workshop_id === workshopId &&
      (m.server_id === serverId || !m.server_id),
  );
  if (mod) {
    mod.last_updated = lastUpdated;
    mod.last_checked = new Date().toISOString();
    if (!mod.server_id && serverId) mod.server_id = serverId; // migrate legacy
    scheduleWrite();
  }
}

export async function setModUpdateAvailable(workshopId, available) {
  const db = await getDb();
  const serverId = await getActiveServerId();
  const mod = db.data.tracked_mods.find(
    (m) =>
      m.workshop_id === workshopId &&
      (m.server_id === serverId || !m.server_id),
  );
  if (mod) {
    mod.update_available = available ? 1 : 0;
    if (!mod.server_id && serverId) mod.server_id = serverId; // migrate legacy
    scheduleWrite();
  }
}

/**
 * Batch-mark mods as just-checked.
 * - Sets `last_checked = now()` for every workshop_id in `checkedIds`.
 * - Sets `update_available` from the `updatesById` map (workshopId -> 0|1).
 *   Mods present in `checkedIds` but not in `updatesById` are cleared (0).
 * - Mods not in `checkedIds` are left untouched (e.g. Steam API failures).
 */
export async function markModsChecked(checkedIds, updatesById = new Map()) {
  if (!checkedIds || checkedIds.size === 0) return;
  const db = await getDb();
  const serverId = await getActiveServerId();
  const now = new Date().toISOString();
  let touched = 0;
  for (const mod of db.data.tracked_mods) {
    if (mod.server_id !== serverId && mod.server_id) continue;
    if (!checkedIds.has(mod.workshop_id)) continue;
    mod.last_checked = now;
    mod.update_available = updatesById.get(mod.workshop_id) ? 1 : 0;
    if (!mod.server_id && serverId) mod.server_id = serverId; // migrate legacy
    touched++;
  }
  if (touched > 0) scheduleWrite();
}

export async function removeTrackedMod(workshopId) {
  const db = await getDb();
  const serverId = await getActiveServerId();
  const index = db.data.tracked_mods.findIndex(
    (m) =>
      m.workshop_id === workshopId &&
      (m.server_id === serverId || !m.server_id),
  );
  if (index === -1) return false;

  db.data.tracked_mods.splice(index, 1);
  scheduleWrite();
  return true;
}

export async function clearModUpdates() {
  const db = await getDb();
  const serverId = await getActiveServerId();
  db.data.tracked_mods.forEach((m) => {
    if (m.server_id === serverId || !m.server_id) {
      m.update_available = 0;
    }
  });
  scheduleWrite();
}

// ============================================
// Ignored Mods (prevent auto-re-tracking)
// ============================================

export async function getIgnoredMods() {
  const db = await getDb();
  if (!db.data.ignored_mods) db.data.ignored_mods = [];
  const serverId = await getActiveServerId();
  if (!serverId) return db.data.ignored_mods;
  return db.data.ignored_mods.filter(
    (m) => m.server_id === serverId || !m.server_id,
  );
}

export async function addIgnoredMod(workshopId, name = null) {
  const db = await getDb();
  if (!db.data.ignored_mods) db.data.ignored_mods = [];
  const serverId = await getActiveServerId();
  const existing = db.data.ignored_mods.find(
    (m) =>
      m.workshop_id === workshopId &&
      (m.server_id === serverId || !m.server_id),
  );
  if (existing) return existing;
  const entry = {
    workshop_id: workshopId,
    name,
    server_id: serverId,
    ignored_at: new Date().toISOString(),
  };
  db.data.ignored_mods.push(entry);
  scheduleWrite();
  return entry;
}

export async function removeIgnoredMod(workshopId) {
  const db = await getDb();
  if (!db.data.ignored_mods) db.data.ignored_mods = [];
  const serverId = await getActiveServerId();
  const index = db.data.ignored_mods.findIndex(
    (m) =>
      m.workshop_id === workshopId &&
      (m.server_id === serverId || !m.server_id),
  );
  if (index === -1) return false;
  db.data.ignored_mods.splice(index, 1);
  scheduleWrite();
  return true;
}

// Take several mods off the active server's ignored list in one pass
// (the Mod Manager's multi-select). Same scoping as removeIgnoredMod: this
// server's entries plus legacy entries with no server id.
export async function removeIgnoredMods(workshopIds) {
  const db = await getDb();
  if (!db.data.ignored_mods) db.data.ignored_mods = [];
  const serverId = await getActiveServerId();
  const wanted = new Set(Array.from(workshopIds || [], String));
  const before = db.data.ignored_mods.length;
  db.data.ignored_mods = db.data.ignored_mods.filter(
    (m) =>
      !(
        wanted.has(String(m.workshop_id)) &&
        (m.server_id === serverId || !m.server_id)
      ),
  );
  const removed = before - db.data.ignored_mods.length;
  if (removed > 0) scheduleWrite();
  return removed;
}

export async function clearAllIgnoredMods() {
  const db = await getDb();
  if (!db.data.ignored_mods) db.data.ignored_mods = [];
  const serverId = await getActiveServerId();
  const before = db.data.ignored_mods.length;
  db.data.ignored_mods = db.data.ignored_mods.filter(
    (m) => m.server_id && m.server_id !== serverId,
  );
  const removed = before - db.data.ignored_mods.length;
  if (removed > 0) scheduleWrite();
  return removed;
}

export async function isModIgnored(workshopId) {
  const db = await getDb();
  if (!db.data.ignored_mods) return false;
  const serverId = await getActiveServerId();
  return db.data.ignored_mods.some(
    (m) =>
      m.workshop_id === workshopId &&
      (m.server_id === serverId || !m.server_id),
  );
}

// ============================================
// Ignored Mod Conflict Pairs (false-positive dismissals on the
// Advanced tab's variant detector — e.g. a shared library + dependant
// being mis-flagged as two variants of the same mod).
// ============================================

function _normalizePair(modIdA, modIdB) {
  const a = String(modIdA || "").trim();
  const b = String(modIdB || "").trim();
  if (!a || !b || a === b) return null;
  return a < b ? [a, b] : [b, a];
}

export async function getIgnoredModPairs() {
  const db = await getDb();
  if (!db.data.ignored_mod_pairs) db.data.ignored_mod_pairs = [];
  const serverId = await getActiveServerId();
  if (!serverId) return db.data.ignored_mod_pairs;
  return db.data.ignored_mod_pairs.filter(
    (p) => p.server_id === serverId || !p.server_id,
  );
}

export async function addIgnoredModPair(modIdA, modIdB, reason = null) {
  const pair = _normalizePair(modIdA, modIdB);
  if (!pair) return null;
  const db = await getDb();
  if (!db.data.ignored_mod_pairs) db.data.ignored_mod_pairs = [];
  const serverId = await getActiveServerId();
  const existing = db.data.ignored_mod_pairs.find(
    (p) =>
      p.mod_a === pair[0] &&
      p.mod_b === pair[1] &&
      (p.server_id === serverId || !p.server_id),
  );
  if (existing) return existing;
  const entry = {
    mod_a: pair[0],
    mod_b: pair[1],
    reason: reason || null,
    server_id: serverId,
    ignored_at: new Date().toISOString(),
  };
  db.data.ignored_mod_pairs.push(entry);
  scheduleWrite();
  return entry;
}

export async function removeIgnoredModPair(modIdA, modIdB) {
  const pair = _normalizePair(modIdA, modIdB);
  if (!pair) return false;
  const db = await getDb();
  if (!db.data.ignored_mod_pairs) db.data.ignored_mod_pairs = [];
  const serverId = await getActiveServerId();
  const before = db.data.ignored_mod_pairs.length;
  db.data.ignored_mod_pairs = db.data.ignored_mod_pairs.filter(
    (p) =>
      !(
        p.mod_a === pair[0] &&
        p.mod_b === pair[1] &&
        (p.server_id === serverId || !p.server_id)
      ),
  );
  const removed = before - db.data.ignored_mod_pairs.length;
  if (removed > 0) scheduleWrite();
  return removed > 0;
}

// ============================================
// Settings
// ============================================

export async function getSetting(key) {
  const db = await getDb();
  return db.data.settings[key] ?? null;
}

export async function setSetting(key, value) {
  const db = await getDb();
  db.data.settings[key] = value;
  scheduleWrite();
}

export async function getAllSettings() {
  const db = await getDb();
  return db.data.settings;
}

// ============================================
// Server Configurations (Multi-server)
// ============================================

// Falls back to the docker-compose PZ_SERVER_PATH / PZ_SAVE_PATH env vars when
// a stored server profile has no path configured. isRemote is inferred from
// whether the resolved paths exist on this host ONLY for legacy records that
// predate the isRemote field (server.isRemote is genuinely undefined/null —
// every server created via POST /api/servers since 94c5520e always stores an
// explicit boolean). A stored isRemote, true or false, always wins: it is the
// operator's choice, and fs.existsSync() at read time is not — a local server
// whose install hasn't run yet (or whose drive is momentarily unmounted) must
// not be silently reclassified as remote on every read.
export function normalizeServerMemory(server) {
  if (!server) return server;
  const installPath = server.installPath || process.env.PZ_SERVER_PATH || "";
  const zomboidDataPath =
    server.zomboidDataPath || process.env.PZ_SAVE_PATH || null;

  const pathsConfigured = Boolean(installPath || zomboidDataPath);
  const pathsExistLocally =
    Boolean(installPath && fs.existsSync(installPath)) ||
    Boolean(zomboidDataPath && fs.existsSync(zomboidDataPath));
  const hasStoredIsRemote =
    server.isRemote !== undefined && server.isRemote !== null;

  return {
    ...server,
    installPath,
    zomboidDataPath,
    isRemote: hasStoredIsRemote
      ? server.isRemote
      : pathsConfigured
        ? !pathsExistLocally
        : false,
    lifecycleProvider: ["systemd", "openrc"].includes(server.lifecycleProvider)
      ? server.lifecycleProvider
      : "direct",
    minMemory: normalizeMinMemoryGb(server.minMemory, 4),
    maxMemory: normalizeMemoryGb(server.maxMemory, 8),
  };
}

export async function getServers() {
  const db = await getDb();
  return (db.data.servers || []).map(normalizeServerMemory);
}

// Synchronous, best-effort peek at a server's display name for a spot that
// cannot await a DB read -- lifecycleInProgressResponse() (lifecycleCoordinator.js)
// needs to turn a held lock's server DB id back into a name at MESSAGE-BUILD
// time, and that function's 13 read call sites (every lifecycle route's 409
// refusal) can't all go async for it. Reads the module-level `db` directly,
// not through getDb() -- by the time any lifecycle lock can exist, the app
// has already booted and touched the DB many times, so `db` is populated;
// if it somehow isn't (or the id matches no server, e.g. a deleted one),
// returns null and the caller falls back to its existing generic wording.
// Never triggers the lazy first-load getDb() does -- this is a peek at
// whatever is already in memory, not a read.
export function peekServerDisplayName(serverId) {
  if (!serverId || !db?.data?.servers) return null;
  const server = db.data.servers.find((s) => String(s.id) === String(serverId));
  return server?.name || server?.serverName || null;
}

// SECURITY (2026-10-05, H1): the host folders sanitizeError()
// (utils/sanitize.js) redacts by exact text, ahead of its generic path
// patterns: the panel's data, backups, logs and program folders, and every
// folder-shaped server field and setting (installPath, zomboidDataPath,
// serverConfigPath, steamcmdPath, the legacy copies in settings, ...). A
// server's backups go to <zomboidDataPath>/backups, which its data folder
// covers. A path naming a file (a custom launcher's start.bat, an .ini)
// adds its folder too. Synchronous and read from memory only, the same way
// peekServerDisplayName() above is: sanitizeError() can't await, and before
// the first getDb() there are no servers or settings to list yet.
const HOST_FOLDER_KEY_RE = /(?:Path|Dir)$/;
const FILE_NAME_RE = /[\\/][^\\/]+\.[A-Za-z0-9]{1,8}$/;

function pushHostFolder(folders, value) {
  if (typeof value !== "string" || !value.trim()) return;
  const trimmed = value.trim();
  folders.push(trimmed);
  if (FILE_NAME_RE.test(trimmed)) folders.push(trimmed.replace(/[\\/]+[^\\/]*$/, ""));
}

export function peekHostFolders() {
  const folders = [dataDir, backupDir, paths.logsDir, getPanelProgramDir()];
  const current = getDataPaths();
  folders.push(current.dataDir, current.logsDir);
  for (const server of db?.data?.servers || []) {
    for (const [key, value] of Object.entries(server || {})) {
      if (HOST_FOLDER_KEY_RE.test(key)) pushHostFolder(folders, value);
    }
  }
  const connections = db?.data?.settings?.[SFTP_CONNECTIONS_KEY];
  for (const source of [
    db?.data?.settings,
    connections?.unassigned,
    ...Object.values(connections?.byServer || {}),
  ]) {
    for (const [key, value] of Object.entries(source || {})) {
      if (HOST_FOLDER_KEY_RE.test(key)) pushHostFolder(folders, value);
    }
  }
  return folders;
}

registerHostFolderSource(peekHostFolders);

export async function getServer(id) {
  const db = await getDb();
  return normalizeServerMemory(
    db.data.servers.find((s) => String(s.id) === String(id)) || null,
  );
}

export async function getActiveServer() {
  const db = await getDb();
  return normalizeServerMemory(
    db.data.servers.find((s) => s.isActive) || db.data.servers[0] || null,
  );
}

export async function createServer(serverConfig) {
  const db = await getDb();
  if (!db.data.servers) db.data.servers = [];

  // Adding the same server twice (a retry after a request that looked like it
  // failed, a double click) used to leave two identical cards. Checked here,
  // in the same tick as the push below, so two concurrent requests cannot
  // both pass it.
  const duplicate = findDuplicateLocalServer(db.data.servers, serverConfig);
  if (duplicate) {
    const existingName = duplicate.name || duplicate.serverName;
    const error = new Error(
      `A server called ${existingName} that uses this data folder is already on the list.`,
    );
    error.code = ErrorCode.SERVER_ALREADY_EXISTS;
    error.status = 409;
    error.params = { name: existingName };
    throw error;
  }

  const isFirst = db.data.servers.length === 0;

  const server = {
    id: generateId(),
    name: serverConfig.name || serverConfig.serverName,
    serverName: serverConfig.serverName,
    installPath: serverConfig.installPath || "",
    zomboidDataPath: serverConfig.zomboidDataPath || null,
    serverConfigPath: serverConfig.serverConfigPath || null,
    // Same class as adminPassword below, caught in the same pass: this
    // literal is missing anything not on its hardcoded list, silently, with
    // no error to notice by. servers.js's POST / forwards this correctly
    // (from the Add/Register Server dialog, not the SteamCMD wizard) -- a
    // Docker-managed server created that way never got its container name
    // persisted, which would have made every provider-aware fix elsewhere
    // in the app (the status badge, dashboard headline, sidebar dot) read a
    // container name that was never there.
    dockerContainerName: serverConfig.dockerContainerName || null,
    branch: serverConfig.branch || "stable",
    rconHost: serverConfig.rconHost || "127.0.0.1",
    rconPort: serverConfig.rconPort || 27015,
    rconPassword: serverConfig.rconPassword || "",
    serverPort: serverConfig.serverPort || 16261,
    minMemory: normalizeMinMemoryGb(serverConfig.minMemory, 4),
    maxMemory: normalizeMemoryGb(serverConfig.maxMemory, 8),
    useNoSteam: serverConfig.useNoSteam || false,
    useDebug: serverConfig.useDebug || false,
    // Same shape again: never on this list at all, and (per a same-night
    // audit of every wizard field) not even in ALLOWED_SERVER_UPDATE_FIELDS
    // or read anywhere server-side -- unlike adminPassword, there was no
    // edit-screen workaround for this one either, because there was no edit
    // path and no read path, only a write to a global legacy setting that
    // nothing consulted. Both closed together: this field now exists on the
    // record, servers.js's create/update routes both accept it, and
    // /install writes the actual UPnP= line into the server's own .ini
    // (what PZ itself reads), matching what /configure-network already did
    // for an existing server.
    useUpnp: serverConfig.useUpnp !== false,
    isRemote: serverConfig.isRemote || false,
    lifecycleProvider: "direct",
    startCommand: serverConfig.startCommand || "",
    extraJvmArgs: serverConfig.extraJvmArgs || "",
    // 2026-08-26, two real users: this field-by-field literal never named
    // adminPassword, so servers.js's POST / forwarding it correctly made no
    // difference -- it was dropped right here, on every single server ever
    // created through the panel. A brand-new server's admin account never
    // gets created because PZ never receives -adminpassword on first boot,
    // it falls back to prompting on a stdin the panel doesn't provide, and
    // the process dies before the world exists. updateServer() below never
    // had this bug (it spreads `updates` generically instead of naming
    // fields), which is why re-saving the admin password after the fact was
    // the only thing that ever worked.
    adminPassword: serverConfig.adminPassword || "",
    isActive: isFirst,
    createdAt: new Date().toISOString(),
  };

  db.data.servers.push(server);

  if (isFirst) {
    syncServerToSettings(db, server);
    claimSftpConnectionForFirstServer(db.data, server.id);
  }

  scheduleWrite();
  return normalizeServerMemory(server);
}

export async function updateServer(id, updates) {
  const db = await getDb();
  const index = db.data.servers.findIndex((s) => String(s.id) === String(id));
  if (index === -1) return null;

  db.data.servers[index] = {
    ...db.data.servers[index],
    ...updates,
    id,
    updatedAt: new Date().toISOString(),
  };
  db.data.servers[index].minMemory = normalizeMinMemoryGb(
    db.data.servers[index].minMemory,
    4,
  );
  db.data.servers[index].maxMemory = normalizeMemoryGb(
    db.data.servers[index].maxMemory,
    8,
  );
  // The flat settings still mirror the active server for what reads them.
  const edited = db.data.servers[index];
  if (edited.isActive) {
    const { zomboidDataPath, serverConfigPath } = db.data.settings;
    syncServerToSettings(db, edited);
    // A local server without folders of its own runs on these two: renaming
    // it must not take them away.
    if (!edited.isRemote) {
      if (!edited.zomboidDataPath) db.data.settings.zomboidDataPath = zomboidDataPath;
      if (!edited.serverConfigPath) db.data.settings.serverConfigPath = serverConfigPath;
    }
  }
  scheduleWrite();
  return normalizeServerMemory(db.data.servers[index]);
}

export async function deleteServer(id) {
  const db = await getDb();
  const index = db.data.servers.findIndex((s) => String(s.id) === String(id));
  if (index === -1) return false;

  const wasActive = db.data.servers[index].isActive;
  const serverId = String(db.data.servers[index].id);
  db.data.servers.splice(index, 1);

  // Clean up tracked mods for the deleted server
  db.data.tracked_mods = db.data.tracked_mods.filter(
    (m) => m.server_id !== serverId,
  );

  if (wasActive && db.data.servers.length > 0) {
    db.data.servers[0].isActive = true;
    syncServerToSettings(db, db.data.servers[0]);
  }

  // The password file is keyed by server id and outlives the record
  // otherwise — nothing else ever removes it.
  deleteServerSecret(serverId);
  removeSftpConnection(db.data, serverId);

  // Nor would the boot auto-start's list of servers to start, or the
  // server watch's list of servers to restart when they go down.
  for (const key of ["autoStartServerIds", "restartOnCrashServerIds", "backupServerIds"]) {
    const ids = db.data.settings?.[key];
    if (Array.isArray(ids)) {
      db.data.settings[key] = ids.filter((id) => String(id) !== serverId);
    }
  }

  scheduleWrite();
  return true;
}

export async function setActiveServer(id) {
  const db = await getDb();
  const server = db.data.servers.find((s) => String(s.id) === String(id));
  if (!server) return null;

  db.data.servers.forEach((s) => {
    s.isActive = String(s.id) === String(id);
  });

  syncServerToSettings(db, server);
  mirrorSftpConnection(db.data);
  scheduleWrite();
  return server;
}

/**
 * Change the SFTP connection of one server (utils/sftpConnections.js), named by
 * the caller so that a switch in the meantime can't put it on another one.
 * False when the server is gone. null: there is no server yet.
 */
export async function saveServerSftpConnection(serverId, patch) {
  const db = await getDb();
  const noServer = serverId === null || serverId === undefined;
  if (!noServer && !db.data.servers.some((s) => String(s.id) === String(serverId))) return false;
  setSftpConnection(db.data, serverId, patch);
  scheduleWrite();
  return true;
}

/** Give the connection without a known server to this one. */
export async function assignUnassignedSftpConnection(serverId) {
  const db = await getDb();
  const assigned = assignSftpConnection(db.data, serverId);
  if (assigned) scheduleWrite();
  return assigned;
}

export async function deleteUnassignedSftpConnection() {
  const db = await getDb();
  const deleted = removeSftpConnection(db.data, null);
  if (deleted) scheduleWrite();
  return deleted;
}

/** Sync active server config to legacy flat settings */
function syncServerToSettings(db, server) {
  const normalizedServer = normalizeServerMemory(server);
  db.data.settings.serverPath = server.installPath;
  db.data.settings.serverName = server.serverName;
  db.data.settings.rconHost = server.rconHost;
  db.data.settings.rconPort = server.rconPort;
  db.data.settings.rconPassword = server.rconPassword;
  db.data.settings.serverPort = server.serverPort;
  db.data.settings.minMemory = normalizedServer.minMemory;
  db.data.settings.maxMemory = normalizedServer.maxMemory;
  // SECURITY (2026-10-05, PATHS-1 verifier pass 2): these two are what the
  // panel falls back to when the active record has no data folder of its
  // own (the console-log routes, mods, /configure-rcon, the log tailer,
  // ...). They were copied from every server activated, a remote one's
  // included -- whose data folder is never judged when saved, since it
  // names a folder on its own host -- so activating a remote server, then
  // making it local with no data folder, left any folder here as the one
  // those features used. A remote server's folders are not copied: nothing
  // of its is on this computer. (The features that use the legacy folder
  // also hold it to the data-folder rule, services/zomboidDataPath.js, for
  // a copy made before this.)
  const isRemote = Boolean(normalizedServer.isRemote);
  db.data.settings.zomboidDataPath = isRemote ? null : server.zomboidDataPath;
  db.data.settings.serverConfigPath = isRemote ? null : server.serverConfigPath;
}

// ============================================
// Roles & Capabilities
// ============================================
// Data-access layer only -- capability catalogue, requirePermission
// middleware, default-seed content and lockout-rule enforcement all live in
// services/permissions.js, which calls the functions below rather than
// touching db.data.roles directly, matching every other collection in this
// file.

export async function getRoles() {
  const db = await getDb();
  return db.data.roles || [];
}

export async function getRoleById(id) {
  const db = await getDb();
  return (db.data.roles || []).find((r) => String(r.id) === String(id)) || null;
}

export async function getRoleByName(name) {
  if (!name) return null;
  const db = await getDb();
  return (db.data.roles || []).find((r) => r.name === name) || null;
}

export async function insertRole(role) {
  const db = await getDb();
  if (!db.data.roles) db.data.roles = [];
  db.data.roles.push(role);
  scheduleWrite();
  return role;
}

export async function replaceRoleById(id, updatedRole) {
  const db = await getDb();
  const roles = db.data.roles || [];
  const index = roles.findIndex((r) => String(r.id) === String(id));
  if (index === -1) return null;
  roles[index] = updatedRole;
  scheduleWrite();
  return updatedRole;
}

export async function removeRoleById(id) {
  const db = await getDb();
  const roles = db.data.roles || [];
  const index = roles.findIndex((r) => String(r.id) === String(id));
  if (index === -1) return false;
  roles.splice(index, 1);
  scheduleWrite();
  return true;
}

/**
 * Every user currently resolving to `role` -- by roleId if set, otherwise
 * by name for a seeded default role (matches how requirePermission()
 * resolves a role today, since user records don't carry a live roleId
 * until auth.js's login/role-change paths are updated to set one).
 */
export async function getUsersForRole(role) {
  const db = await getDb();
  const users = db.data.users || [];
  return users.filter(
    (u) => u.roleId === role.id || (role.isSeeded && u.role === role.name),
  );
}

// Read-only, minimal shape (id, username, role, roleId) for lockout-rule
// counting in services/permissions.js -- not the full user record (no
// password hash or session state), since that's authService's territory.
export async function getUsersForRoleAccounting() {
  const db = await getDb();
  return (db.data.users || []).map((u) => ({
    id: u.id,
    username: u.username,
    role: u.role,
    roleId: u.roleId,
  }));
}

/** Move every member of `fromRole` onto `toRole`. Used by role deletion's reassignTo. */
export async function reassignRoleMembers(fromRole, toRole) {
  const db = await getDb();
  let count = 0;
  for (const user of db.data.users || []) {
    const matches =
      user.roleId === fromRole.id || (fromRole.isSeeded && user.role === fromRole.name);
    if (!matches) continue;
    user.roleId = toRole.id;
    // No isSeeded condition: requirePermission() resolves capabilities via
    // getRoleByName(req.user.role) -- roleId is dual-written but read by
    // nothing yet (see the migration's own comment). Only updating .role
    // for a seeded target left it stale for a custom one, so every request
    // from a reassigned user kept authorizing against their OLD role
    // indefinitely -- fail-open on the one operation whose entire purpose
    // is taking access away. Found by Kevin reading this function; the fix
    // is that .role always becomes the target's exact .name, seeded or not.
    user.role = toRole.name;
    count++;
  }
  if (count > 0) scheduleWrite();
  return count;
}

// ============================================
// Player Notes & Tags
// ============================================

export async function getPlayerNotes() {
  const db = await getDb();
  if (!db.data.player_notes) db.data.player_notes = [];
  return db.data.player_notes;
}

export async function getPlayerNote(playerName) {
  const db = await getDb();
  if (!db.data.player_notes) db.data.player_notes = [];
  return (
    db.data.player_notes.find(
      (p) => p.player_name.toLowerCase() === playerName.toLowerCase(),
    ) || null
  );
}

// SECURITY (2026-10-28, audit R1-9): player notes had no count, tag or total
// size bound, so the role that writes them could grow db.json (rewritten in
// full on every flush) without limit, one new player name per request. New
// names are refused past MAX_PLAYER_NOTES, and any note that would grow the
// total past MAX_PLAYER_NOTES_CHARS; a note can always be shortened or
// deleted. Refused rather than evicted: the oldest notes are other staff's
// records.
export const MAX_PLAYER_NOTES = 5000;
export const MAX_PLAYER_NOTE_TAGS = 20;
const MAX_PLAYER_NOTES_CHARS = 5_000_000;

export class PlayerNotesFullError extends Error {
  constructor() {
    super("Player notes are full");
    this.name = "PlayerNotesFullError";
  }
}

function playerNoteChars(entry) {
  const tags = Array.isArray(entry?.tags) ? entry.tags : [];
  return (
    String(entry?.note ?? "").length +
    tags.reduce((sum, tag) => sum + String(tag ?? "").length, 0)
  );
}

// Strings only, no blank or repeated tag, at most MAX_PLAYER_NOTE_TAGS.
export function normalizePlayerNoteTags(tags) {
  if (!Array.isArray(tags)) return [];
  const unique = [];
  for (const tag of tags) {
    if (typeof tag !== "string" || tag.trim() === "" || unique.includes(tag)) continue;
    unique.push(tag);
  }
  return unique.slice(0, MAX_PLAYER_NOTE_TAGS);
}

export async function upsertPlayerNote(playerName, note, tags = []) {
  const db = await getDb();
  if (!db.data.player_notes) db.data.player_notes = [];

  const existingIndex = db.data.player_notes.findIndex(
    (p) => p.player_name.toLowerCase() === playerName.toLowerCase(),
  );

  const entry = {
    player_name: playerName,
    note: note || "",
    tags: normalizePlayerNoteTags(tags),
    updated_at: new Date().toISOString(),
  };

  if (existingIndex === -1 && db.data.player_notes.length >= MAX_PLAYER_NOTES) {
    throw new PlayerNotesFullError();
  }
  const previousChars =
    existingIndex === -1 ? 0 : playerNoteChars(db.data.player_notes[existingIndex]);
  const nextChars = playerNoteChars(entry);
  if (nextChars > previousChars) {
    const totalChars = db.data.player_notes.reduce(
      (sum, existing) => sum + playerNoteChars(existing),
      0,
    );
    if (totalChars - previousChars + nextChars > MAX_PLAYER_NOTES_CHARS) {
      throw new PlayerNotesFullError();
    }
  }

  if (existingIndex !== -1) {
    db.data.player_notes[existingIndex] = {
      ...db.data.player_notes[existingIndex],
      ...entry,
    };
  } else {
    entry.id = generateId();
    entry.created_at = new Date().toISOString();
    db.data.player_notes.push(entry);
  }

  scheduleWrite();
  return entry;
}

export async function deletePlayerNote(playerName) {
  const db = await getDb();
  if (!db.data.player_notes) return false;

  const index = db.data.player_notes.findIndex(
    (p) => p.player_name.toLowerCase() === playerName.toLowerCase(),
  );
  if (index === -1) return false;

  db.data.player_notes.splice(index, 1);
  scheduleWrite();
  return true;
}

// ============================================
// Player Stats (playtime tracking)
// ============================================

// worker-pz-playtime-per-server, 2026-09-18 (operator decision: notes stay
// shared across servers, playtime does not): `serverId` is optional and
// undefined by default, same opt-in contract as getCommandHistory()/
// getPlayerLogs() -- an existing caller that doesn't pass it keeps seeing
// every row, unfiltered. When a caller opts in, a pre-fix row with no
// `server_id` (recordPlayerSession() only started tagging this round) is
// treated as that player's ONLY known figures until they reconnect and earn
// a row tagged for a specific server -- it is never rewritten or merged, so
// it keeps reading correctly for every server until then, and a tagged row
// for the requested server (once one exists) always wins over it.
export async function getPlayerStats(serverId = undefined) {
  const db = await getDb();
  if (!db.data.player_stats) db.data.player_stats = [];
  if (serverId === undefined) return db.data.player_stats;

  const byName = new Map();
  for (const stat of db.data.player_stats) {
    if (stat.server_id != null && stat.server_id !== serverId) continue;
    const key = stat.player_name.toLowerCase();
    const existing = byName.get(key);
    if (!existing || (existing.server_id == null && stat.server_id === serverId)) {
      byName.set(key, stat);
    }
  }
  return Array.from(byName.values());
}

export async function getPlayerStat(playerName, serverId = undefined) {
  const db = await getDb();
  if (!db.data.player_stats) db.data.player_stats = [];
  const matches = db.data.player_stats.filter(
    (p) => p.player_name.toLowerCase() === playerName.toLowerCase(),
  );
  if (serverId === undefined) return matches[0] || null;
  return (
    matches.find((p) => p.server_id === serverId) ||
    matches.find((p) => p.server_id == null) ||
    null
  );
}

// 2026-09-06, host-suspend-resume sweep (operator-decided shape): this used
// to compute duration as pure wall clock (`sessionEnd - sessionStart`), so a
// host suspend (laptop sleep, VM pause) while a player was connected got the
// entire suspended window credited to them as playtime on their next real
// disconnect -- distinct from a genuine game-server crash/offline (which
// panelBridge.js's handleStatusFailure()/stop() already close out via a
// synthetic disconnect). PanelBridge's own heartbeat (checkHeartbeat())
// detects a suspend by the wall-clock gap between its ticks and calls
// applySuspendGapToInFlightSessions() below, which shifts every currently
// open session's start forward by the detected gap -- so THIS function's own
// `sessionEnd - sessionStart` arithmetic naturally excludes the suspended
// time once the player eventually disconnects. The session row stays one
// contiguous session; only its computed duration is corrected.
// worker-pz-playtime-per-server, 2026-09-18 (operator decision: player
// NOTES stay shared across servers, PLAYTIME does not): `serverId` is
// optional and defaults to getActiveServerId() -- PanelBridge is the same
// single active-server-tied singleton logPlayerAction()/logBridgeCommand()
// already tag this way, so the default is an exact match for every
// reachable caller today, not just a proxy. Matched strictly by
// (player_name, server_id): a pre-fix row with no server_id is NEVER
// reused or rewritten for a tagged session -- doing so would silently
// reassign that player's whole prior playtime history to whichever server
// happens to be active on their next connect. Instead a fresh row is
// started for each (player, server) pair going forward; the untagged row
// stays exactly as it was, still readable via getPlayerStat()/
// getPlayerStats() as that player's figures until a tagged row exists.
//
// SECURITY (2026-10-20): a row was added for every distinct name that ever
// connected, never removed, and found with a scan of every row: a client
// joining under endless made-up names grew db.json (rewritten whole on each
// write) and every connect's lookup without bound. Rows are now found
// through an index, and each server keeps at most
// PLAYER_STATS_LIMITS.maxRowsPerServer of them (see evictPlayerStats()).
export const PLAYER_STATS_LIMITS = Object.freeze({ maxRowsPerServer: 5000 });

// server_id (null for an untagged row) -> lower-cased name -> the first row
// with that pair, as the old .find() returned. Rebuilt whenever the array is
// not the one indexed or changed length behind its back (a restore or an
// import replaces db.data).
let playerStatIndex = null;

function playerStatServerKey(serverId) {
  return serverId ?? null;
}

function getPlayerStatIndex(rows) {
  if (playerStatIndex?.rows === rows && playerStatIndex.length === rows.length) {
    return playerStatIndex;
  }
  const byServer = new Map();
  for (const row of rows) {
    const serverKey = playerStatServerKey(row.server_id);
    let byName = byServer.get(serverKey);
    if (!byName) byServer.set(serverKey, (byName = new Map()));
    const nameKey = String(row.player_name).toLowerCase();
    if (!byName.has(nameKey)) byName.set(nameKey, row);
  }
  playerStatIndex = { rows, length: rows.length, byServer };
  return playerStatIndex;
}

// Makes room for one more row of `serverId`: drops the server's rows seen
// longest ago until it holds fewer than the cap. Never a player with a
// session open (they are online). Players with under an hour of playtime go
// first, so a flood of made-up names makes room among its own rows rather
// than the regulars', and players with a moderator note go last (the note
// itself lives in player_notes and is kept either way; the row is only
// playtime).
const PLAYER_STATS_ESTABLISHED_SECONDS = 3600;

function evictPlayerStats(db, index, serverId) {
  const byName = index.byServer.get(playerStatServerKey(serverId));
  const cap = PLAYER_STATS_LIMITS.maxRowsPerServer;
  if (!byName || byName.size < cap) return;
  const noted = new Set(
    (db.data.player_notes || []).map((note) => String(note.player_name).toLowerCase()),
  );
  const candidates = [];
  for (const [nameKey, row] of byName) {
    if (row.last_session_start) continue;
    candidates.push({
      nameKey,
      row,
      noted: noted.has(nameKey),
      established: (Number(row.total_playtime_seconds) || 0) >= PLAYER_STATS_ESTABLISHED_SECONDS,
    });
  }
  candidates.sort(
    (left, right) =>
      Number(left.noted) - Number(right.noted) ||
      Number(left.established) - Number(right.established) ||
      String(left.row.last_seen ?? "").localeCompare(String(right.row.last_seen ?? "")),
  );
  const evicted = new Set();
  for (const { nameKey, row } of candidates.slice(0, byName.size - cap + 1)) {
    byName.delete(nameKey);
    evicted.add(row);
  }
  if (evicted.size === 0) return;
  // In place, so a caller holding the array (getPlayerStats()) sees it too.
  const rows = db.data.player_stats;
  let kept = 0;
  for (const row of rows) {
    if (evicted.has(row)) continue;
    rows[kept++] = row;
  }
  rows.length = kept;
  playerStatIndex = null;
}

// `keepOpenSession`: a connect that finds a session already open leaves it
// running instead of starting it over -- the players watch's first look at a
// server other than the active one, whose players may be mid-session already.
export async function recordPlayerSession(
  playerName,
  action,
  serverId = undefined,
  { keepOpenSession = false } = {},
) {
  const db = await getDb();
  if (!db.data.player_stats) db.data.player_stats = [];

  const targetServerId = serverId !== undefined ? serverId : await getActiveServerId();

  let index = getPlayerStatIndex(db.data.player_stats);
  const nameKey = String(playerName).toLowerCase();
  let playerStat = index.byServer.get(playerStatServerKey(targetServerId))?.get(nameKey);

  const now = new Date().toISOString();

  if (!playerStat) {
    evictPlayerStats(db, index, targetServerId);
    index = getPlayerStatIndex(db.data.player_stats);
    playerStat = {
      id: generateId(),
      player_name: playerName,
      server_id: targetServerId,
      total_playtime_seconds: 0,
      session_count: 0,
      first_seen: now,
      last_seen: now,
      last_session_start: null,
      sessions: [],
      pending_suspend_adjustment_seconds: 0,
    };
    db.data.player_stats.push(playerStat);
    const serverKey = playerStatServerKey(targetServerId);
    if (!index.byServer.has(serverKey)) index.byServer.set(serverKey, new Map());
    index.byServer.get(serverKey).set(nameKey, playerStat);
    index.length = db.data.player_stats.length;
  }

  if (action === "connect" && keepOpenSession && playerStat.last_session_start) {
    playerStat.last_seen = now;
  } else if (action === "connect") {
    playerStat.last_session_start = now;
    playerStat.last_seen = now;
    playerStat.session_count++;
    playerStat.pending_suspend_adjustment_seconds = 0;
  } else if (action === "disconnect" && playerStat.last_session_start) {
    const sessionStart = new Date(playerStat.last_session_start);
    const sessionEnd = new Date(now);
    const sessionDuration = Math.floor((sessionEnd - sessionStart) / 1000);

    playerStat.total_playtime_seconds += sessionDuration;
    playerStat.last_seen = now;

    if (!playerStat.sessions) playerStat.sessions = [];
    // suspended_seconds is a diagnostic annotation only -- sessionDuration
    // above is already correct on its own, because applySuspendGapToInFlightSessions()
    // shifted last_session_start forward at detection time. This just makes
    // that correction visible on the session row instead of a duration that
    // looks unremarkable but silently excludes a multi-hour gap.
    const suspendedSeconds = playerStat.pending_suspend_adjustment_seconds || 0;
    playerStat.sessions.unshift({
      start: playerStat.last_session_start,
      end: now,
      duration_seconds: sessionDuration,
      ...(suspendedSeconds > 0 ? { suspended_seconds: suspendedSeconds } : {}),
    });
    if (playerStat.sessions.length > RETENTION.player_sessions) {
      playerStat.sessions = playerStat.sessions.slice(
        0,
        RETENTION.player_sessions,
      );
    }

    playerStat.last_session_start = null;
    playerStat.pending_suspend_adjustment_seconds = 0;
  }

  scheduleWrite();
  return playerStat;
}

// Called by PanelBridge's heartbeat (checkHeartbeat()) the moment it detects
// a host suspend/pause -- shifts every currently-open session's start
// forward by the detected gap so the eventual disconnect's own
// `sessionEnd - sessionStart` naturally excludes the suspended window,
// rather than crediting it as playtime. Applies to EVERY in-flight session
// at once (not just one), since a host suspend freezes the whole process,
// every connected player alike. The session row itself is never split --
// only its future duration computation is affected, plus a diagnostic
// `suspended_seconds` annotation recorded on it at disconnect (see
// recordPlayerSession() above).
export async function applySuspendGapToInFlightSessions(gapMs) {
  if (!(gapMs > 0)) return { adjustedPlayers: [] };

  const db = await getDb();
  if (!db.data.player_stats) return { adjustedPlayers: [] };

  const adjustedPlayers = [];
  const gapSeconds = Math.round(gapMs / 1000);
  for (const playerStat of db.data.player_stats) {
    if (!playerStat.last_session_start) continue;
    const shifted = new Date(playerStat.last_session_start).getTime() + gapMs;
    playerStat.last_session_start = new Date(shifted).toISOString();
    playerStat.pending_suspend_adjustment_seconds =
      (playerStat.pending_suspend_adjustment_seconds || 0) + gapSeconds;
    adjustedPlayers.push(playerStat.player_name);
  }

  if (adjustedPlayers.length > 0) scheduleWrite();
  return { adjustedPlayers };
}

// ============================================
// Performance History
// ============================================

export async function recordPerformanceSnapshot(snapshot) {
  const db = await getDb();
  if (!db.data.performance_history) db.data.performance_history = [];

  const entry = {
    timestamp: new Date().toISOString(),
    ...snapshot,
    id: generateId(),
  };

  appendCapped(
    db.data.performance_history,
    entry,
    RETENTION.performance_history,
    { newest: false },
  );

  scheduleWrite();
  return entry;
}

// continuous-bug-hunt round 20 (charts mixing samples from two servers
// after a switch): `serverId` is optional and undefined by default so
// every EXISTING caller (the support-bundle export in particular, which
// legitimately wants the full unfiltered history for offline diagnosis)
// keeps its current behavior unchanged. When a caller passes it (the
// operator-facing GET /debug/performance-history route does, scoped to
// whichever server is active at request time), rows are filtered to that
// server's own tagged snapshots -- a pre-fix legacy row with no `serverId`
// field at all (recordPerformanceSnapshot() only started setting it this
// round) is treated as "unknown, don't exclude" rather than vanishing the
// instant this fix ships, since there is no way to retroactively know
// which server an old untagged sample belonged to.
export async function getPerformanceHistory(limit = 60, serverId = undefined, since = undefined) {
  const db = await getDb();
  if (!db.data.performance_history) return [];
  const safeLimit = parseClampedInteger(
    limit,
    60,
    1,
    RETENTION.performance_history,
  );
  const source =
    serverId === undefined
      ? db.data.performance_history
      : db.data.performance_history.filter(
          (entry) => entry.serverId == null || entry.serverId === serverId,
        );
  const history = since === undefined ? source : source.filter((entry) => Date.parse(entry.timestamp) >= since);
  return history.slice(-safeLimit);
}

/**
 * Explicitly clear all recorded performance history. NOT called
 * automatically on startup (see index.js) — retention already caps this
 * collection at RETENTION.performance_history entries, so a restart no
 * longer needs to wipe it to bound its size, and keeping it means a
 * monitoring chart can show data spanning a restart/update-apply. Exposed
 * here for any explicit user-triggered "reset performance history" action.
 */
export async function clearPerformanceHistory() {
  const db = await getDb();
  db.data.performance_history = [];
  scheduleWrite();
}

// ============================================
// Mod Presets
// ============================================

export async function getModPresets() {
  const db = await getDb();
  if (!db.data.mod_presets) db.data.mod_presets = [];
  return db.data.mod_presets;
}

export async function createModPreset(
  name,
  description,
  mods,
  workshopIds,
  maps,
) {
  const db = await getDb();
  if (!db.data.mod_presets) db.data.mod_presets = [];

  const preset = {
    id: generateId(),
    name,
    description: description || "",
    mods: mods || [],
    workshop_ids: workshopIds || [],
    maps: maps || [],
    created_at: new Date().toISOString(),
  };

  db.data.mod_presets.push(preset);
  scheduleWrite();
  return preset;
}

export async function updateModPreset(id, updates) {
  const db = await getDb();
  if (!db.data.mod_presets) return null;

  const index = db.data.mod_presets.findIndex((p) => p.id === id);
  if (index === -1) return null;

  db.data.mod_presets[index] = {
    ...db.data.mod_presets[index],
    ...updates,
    updated_at: new Date().toISOString(),
  };
  scheduleWrite();
  return db.data.mod_presets[index];
}

export async function deleteModPreset(id) {
  const db = await getDb();
  if (!db.data.mod_presets) return false;

  const index = db.data.mod_presets.findIndex((p) => p.id === id);
  if (index === -1) return false;

  db.data.mod_presets.splice(index, 1);
  scheduleWrite();
  return true;
}

// ============================================
// Mod Groups (panel-wide, shared by every admin)
// ============================================
// A group is a named, ordered list of mod IDs: the list order is the load
// order those mods must keep in Mods= (utils/modGroups.js). Validation of the
// fields lives with the routes; these only store.

export async function getModGroups() {
  const db = await getDb();
  if (!db.data.mod_groups) db.data.mod_groups = [];
  return db.data.mod_groups;
}

/**
 * Stores a new group. Returns null (nothing stored) when `maxGroups` groups
 * exist already -- checked here, in the same synchronous step as the push, so
 * two requests cannot both pass a limit check made before the first push.
 * `uniqueName` renames the group "name (2)", "name (3)"... when another group
 * has that name (used by import).
 */
export async function createModGroup(
  { name, description, modIds, color = null, keepTogether = false, placement = null },
  { maxGroups = Infinity, uniqueName = false } = {},
) {
  const db = await getDb();
  if (!db.data.mod_groups) db.data.mod_groups = [];
  if (db.data.mod_groups.length >= maxGroups) return null;

  const now = new Date().toISOString();
  const group = {
    id: generateId(),
    name: uniqueName
      ? uniqueGroupName(
          name,
          db.data.mod_groups.map((g) => g.name),
        )
      : name,
    description: description || "",
    modIds: [...modIds],
    color: color ?? null,
    keepTogether: keepTogether === true,
    placement: placement === "first" || placement === "last" ? placement : null,
    createdAt: now,
    updatedAt: now,
  };

  db.data.mod_groups.push(group);
  scheduleWrite();
  return group;
}

/**
 * Changes only the given fields (name, description, modIds, color,
 * keepTogether, placement). Null when the group does not exist.
 */
export async function updateModGroup(id, updates) {
  const db = await getDb();
  const group = db.data.mod_groups?.find((g) => g.id === id);
  if (!group) return null;

  let changed = false;
  for (const key of ["name", "description", "modIds", "color", "keepTogether", "placement"]) {
    if (updates[key] === undefined) continue;
    group[key] = key === "modIds" ? [...updates[key]] : updates[key];
    changed = true;
  }
  if (changed) {
    group.updatedAt = new Date().toISOString();
    scheduleWrite();
  }
  return group;
}

export async function deleteModGroup(id) {
  const db = await getDb();
  if (!db.data.mod_groups) return false;

  const index = db.data.mod_groups.findIndex((g) => g.id === id);
  if (index === -1) return false;

  db.data.mod_groups.splice(index, 1);
  scheduleWrite();
  return true;
}

// The keys of the group suggestions an admin dismissed (GET
// /api/mods/groups/suggestions leaves them out). Kept in a setting, newest
// last, at most `max`: the oldest go first.
const DISMISSED_SUGGESTIONS_SETTING = "modGroupSuggestionsDismissed";

export async function getDismissedModGroupSuggestions() {
  const db = await getDb();
  const keys = db.data.settings[DISMISSED_SUGGESTIONS_SETTING];
  return Array.isArray(keys) ? keys.filter((key) => typeof key === "string") : [];
}

/** Adds `key` (read, change and store in one synchronous step after getDb). */
export async function dismissModGroupSuggestion(key, { max = 500 } = {}) {
  const db = await getDb();
  const current = db.data.settings[DISMISSED_SUGGESTIONS_SETTING];
  const keys = (Array.isArray(current) ? current : []).filter((k) => typeof k === "string" && k !== key);
  keys.push(key);
  db.data.settings[DISMISSED_SUGGESTIONS_SETTING] = keys.slice(-max);
  scheduleWrite();
}

// ============================================
// Mod Notes (panel-wide, one per Workshop item)
// ============================================
// { workshopId, text, updatedAt, updatedBy }: a note an admin keeps on a
// Workshop item. Validation (digits-only id, text length) lives with the
// routes; these only store.

export async function getModNotes() {
  const db = await getDb();
  if (!db.data.mod_notes) db.data.mod_notes = [];
  return db.data.mod_notes;
}

/**
 * Creates or replaces the note of `workshopId`. Returns the stored note, or
 * null (nothing stored) when it would be a new note and `maxNotes` notes
 * exist already -- checked in the same synchronous step as the push.
 */
export async function setModNote(workshopId, text, { updatedBy = null, maxNotes = Infinity } = {}) {
  const db = await getDb();
  if (!db.data.mod_notes) db.data.mod_notes = [];
  const note = { workshopId, text, updatedAt: new Date().toISOString(), updatedBy: updatedBy || null };
  const index = db.data.mod_notes.findIndex((n) => n?.workshopId === workshopId);
  if (index === -1) {
    if (db.data.mod_notes.length >= maxNotes) return null;
    db.data.mod_notes.push(note);
  } else {
    db.data.mod_notes[index] = note;
  }
  scheduleWrite();
  return note;
}

/** Removes the note of `workshopId`; false when there was none. */
export async function deleteModNote(workshopId) {
  const db = await getDb();
  if (!db.data.mod_notes) return false;
  const index = db.data.mod_notes.findIndex((n) => n?.workshopId === workshopId);
  if (index === -1) return false;
  db.data.mod_notes.splice(index, 1);
  scheduleWrite();
  return true;
}

// ============================================
// Mod Order Rules (panel-wide, like mod groups)
// ============================================
// { id, before, after, note, source, createdBy, createdAt }: "load `before`
// before `after`", pinned by an admin (utils/modOrderRules.js). Validation
// lives with the routes; these only store.

export async function getModOrderRules() {
  const db = await getDb();
  if (!db.data.mod_order_rules) db.data.mod_order_rules = [];
  return db.data.mod_order_rules;
}

/**
 * Stores a new rule. `check(existingRules)` runs in the same synchronous step
 * as the push (before the limit check), so two requests cannot both pass a
 * check made before the other's push; it returns a refusal (any truthy
 * value, returned as { refused }) or null. Returns { rule } or { limit: true }
 * or { refused }. `replaceIds` are removed in that same step (a rule the new
 * one replaces).
 */
export async function createModOrderRule(
  { before, after, note = "", source = "manual", createdBy = null },
  { maxRules = Infinity, check = null, replaceIds = [] } = {},
) {
  const db = await getDb();
  if (!db.data.mod_order_rules) db.data.mod_order_rules = [];
  const rules = db.data.mod_order_rules;
  const replacing = new Set(replaceIds);
  const kept = rules.filter((r) => !replacing.has(r?.id));
  const refused = check ? check(kept) : null;
  if (refused) return { refused };
  if (kept.length >= maxRules) return { limit: true };
  const rule = {
    id: generateId(),
    before,
    after,
    note: note || "",
    source,
    createdBy: createdBy || null,
    createdAt: new Date().toISOString(),
  };
  db.data.mod_order_rules = [...kept, rule];
  scheduleWrite();
  return { rule };
}

/** Removes a rule; false when there was none. */
export async function deleteModOrderRule(id) {
  const db = await getDb();
  if (!db.data.mod_order_rules) return false;
  const index = db.data.mod_order_rules.findIndex((r) => r?.id === id);
  if (index === -1) return false;
  db.data.mod_order_rules.splice(index, 1);
  scheduleWrite();
  return true;
}

// ============================================
// Simulation Templates (user-created; built-ins live under server/data/templates)
// ============================================

export async function getUserTemplates() {
  const db = await getDb();
  if (!db.data.user_templates) db.data.user_templates = [];
  return db.data.user_templates;
}

export async function getUserTemplate(id) {
  const db = await getDb();
  if (!db.data.user_templates) db.data.user_templates = [];
  return db.data.user_templates.find((t) => t.meta?.id === id) || null;
}

export async function saveUserTemplate(template) {
  const db = await getDb();
  if (!db.data.user_templates) db.data.user_templates = [];

  const index = db.data.user_templates.findIndex(
    (t) => t.meta?.id === template.meta?.id,
  );
  if (index === -1) {
    db.data.user_templates.push(template);
  } else {
    db.data.user_templates[index] = template;
  }
  scheduleWrite();
  return template;
}

export async function deleteUserTemplate(id) {
  const db = await getDb();
  if (!db.data.user_templates) return false;

  const index = db.data.user_templates.findIndex((t) => t.meta?.id === id);
  if (index === -1) return false;

  db.data.user_templates.splice(index, 1);
  scheduleWrite();
  return true;
}

// ============================================
// SteamID Ban Tracking
// ============================================

// continuous-bug-hunt round 21 (other per-server data kept in one global
// store): this was a single flat list keyed on steamId ALONE, shared
// across every managed server -- not just a display-mixing issue like the
// log collections above, a real FUNCTIONAL one: banning the same Steam
// account on a second managed server silently did nothing to this record,
// because addSteamIdBan()'s own duplicate check (`.some(b => b.steamId ===
// steamId)`) fired globally, and the panel's own GET /steamid-bans list
// (players.js) is this table's only reader -- an operator running two
// distinct servers (say a PVE box and a PVP box) who bans a griefer's
// SteamID on each would see only ONE entry either way, indistinguishable
// from "banned everywhere" when it might only be banned on one. Same
// server_id + legacy-migrate-on-touch pattern as getTrackedMods()/
// addTrackedMod() above.
export async function getSteamIdBans() {
  const db = await getDb();
  if (!db.data.steamid_bans) db.data.steamid_bans = [];
  const serverId = await getActiveServerId();
  if (!serverId) return db.data.steamid_bans; // no servers yet -> return all (legacy)
  return db.data.steamid_bans.filter(
    (b) => b.server_id === serverId || !b.server_id,
  );
}

export async function addSteamIdBan(steamId, reason = null) {
  const db = await getDb();
  if (!db.data.steamid_bans) db.data.steamid_bans = [];
  const serverId = await getActiveServerId();

  // Don't add a duplicate for THIS server -- the same steamId can
  // legitimately be banned on one managed server and not another.
  const existing = db.data.steamid_bans.find(
    (b) => b.steamId === steamId && (b.server_id === serverId || !b.server_id),
  );
  if (existing) {
    if (!existing.server_id && serverId) existing.server_id = serverId; // migrate legacy
    scheduleWrite();
    return;
  }

  db.data.steamid_bans.push({
    steamId,
    server_id: serverId,
    reason: reason || null,
    banned_at: new Date().toISOString(),
  });
  scheduleWrite();
}

export async function removeSteamIdBan(steamId) {
  const db = await getDb();
  if (!db.data.steamid_bans) return false;
  const serverId = await getActiveServerId();

  const index = db.data.steamid_bans.findIndex(
    (b) => b.steamId === steamId && (b.server_id === serverId || !b.server_id),
  );
  if (index === -1) return false;

  db.data.steamid_bans.splice(index, 1);
  scheduleWrite();
  return true;
}

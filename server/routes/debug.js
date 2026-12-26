import { parseClampedInteger } from "../utils/queryNumbers.js";
import express from "express";
import os from "os";
import v8 from "v8";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { execFile } from "child_process";
import { fileURLToPath } from "url";
import { ZipArchive } from "archiver";
import { createLogger } from "../utils/logger.js";
import { escapeLogText } from "../utils/logText.js";
import { getDiskFree } from "../utils/diskSpace.js";
import {
  launchesPanelStartScript,
  managedStartupScriptName,
  resolveLaunchMode,
} from "../services/serverManager.js";
import { scanWorkshopFailures } from "../utils/workshopLogScan.js";
import { resolveInstallDir } from "../services/panelBridgeInstaller.js";
import { compareModVersions } from "../utils/embeddedLua.js";
import { detectWorkshopItem, listLooseBridgeFiles } from "../services/bridgeDisk.js";
import { describeDelivery } from "../services/bridgeDelivery.js";
import { BRIDGE_MOD_ID } from "../services/bridgeDeliveryContract.js";
import {
  acquireLifecycleLock,
  lifecycleInProgressResponse,
} from "../services/lifecycleCoordinator.js";
const log = createLogger("API:Debug");
import { getDataPaths, setDataPaths } from "../utils/paths.js";
import { isLockProtectionDisabled } from "../utils/pidLock.js";
import {
  getPerformanceHistory,
  recordPerformanceSnapshot,
  getDatabaseStats,
  createDatabaseBackup,
  compactDatabase,
  getCommandHistory,
  getBridgeLogs,
  getPlayerLogs,
  getServerEvents,
  getFileAudit,
  getDb,
  getActiveServer,
  getServers,
  getScheduledTasks,
  getTrackedMods,
  getAllSettings,
  getCircuitBreakerStatus,
  getRoleByName,
  followMovedDatabase,
} from "../database/init.js";
import { sanitizeError, sanitizeErrorParams, SENSITIVE_FIELD_RE } from "../utils/sanitize.js";
import { ErrorCode } from "../utils/errorCodes.js";
import { serverConfigDirOf } from "../utils/serverConfigPath.js";
import { untrustedFolderReason } from "../utils/untrustedFolder.js";
import { checkSandboxBraceBalance } from "./serverFiles.js";
import { validateSandboxLua } from "../utils/sandboxLua.js";
import panelBridgeService from "../services/panelBridge.js";
import { redactLeaderboardDiagnostics } from "../services/leaderboardDiagnostics.js";
import { getLeaderboardSamplerStatus } from "../services/leaderboardSampler.js";
import authService from "../services/auth.js";
import { listBackupRecords } from "../services/backupRecords.js";
import {
  getOidcSettings,
  getOidcEnvOverrides,
  isOidcConfigured,
} from "../services/oidc.js";
import {
  PZ_TILES_ROOT,
  getB42Dir,
  getB42TopFormat,
  getB42ResolutionStatus,
} from "./mapProxy.js";
import { getActiveServerPaths, getSanitizedIniPath, getThumbnailResolutionStatus } from "./mods.js";
import { scanServerProblems } from "../services/serverProblems.js";
import {
  getCandidateZomboidPaths,
  inspectZomboidPath,
} from "../utils/zomboidPaths.js";
import {
  detectLeftoverNativeLibraries,
  listLoadedNativeLibraryFolders,
  resolveGameDirForNativeCheck,
} from "../utils/nativeLibraryPaths.js";
import { requirePermission, listRolesWithMemberCounts } from "../services/permissions.js";
import { getDockerClient, resolveDockerHostSignal } from "../services/managedContainer.js";
import { isUnmanagedRemoteServer, resolveProvider } from "../utils/serverStatusModel.js";
import { resolveObservedServerRunning } from "../utils/serverStatus.js";
import { DEFAULT_GAME_PORT } from "../services/serverPortPlan.js";
import { splitModIdList } from "../utils/modIni.js";
import { bridgeFolderName } from "../utils/bridgeFolderName.js";
import { settingsForServer, unassignedConnectionView } from "../utils/sftpConnections.js";
import { modStorageBridgePath } from "../utils/modStoragePath.js";
import {
  getLifecycleServiceName,
  isManagedLifecycleProvider,
} from "../services/linuxServiceLifecycle.js";
import { redactRconCommandSecrets } from "../utils/rconCommandRedaction.js";
import {
  collectKnownSecretValues,
  redactKnownSecrets,
} from "../utils/discordMessageRedaction.js";
import { getSteamApiKey } from "../services/steamApiKey.js";
import { hasActiveSteamOperation } from "../services/activeSteamOperations.js";
import { modInfoEntries, readModInfoText } from "../utils/modInfoText.js";
import { redactGameLogSecrets } from "../utils/gameLogSecrets.js";
import { Transform, pipeline } from "stream";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const router = express.Router();

// Every endpoint in this file is admin-only (requirePermission("diagnostics.manage") is
// applied to each route below), with one deliberate exception:
// POST /client-errors is client-side crash/error telemetry, and it is fully
// UNAUTHENTICATED — no login required at all, not even "any logged-in
// role". A frontend crash can happen before the client has authenticated,
// most notably on the login page itself, where there is no token to attach
// and no req.user to check — requiring login here would silently delete
// exactly the crash reports an operator most needs to see. What protects it
// instead: a per-IP rate limit, plus the fact that it only ever logs a
// message and mutates/exposes nothing sensitive. See the comment directly
// above that route for the full reasoning.
//
// This was previously the whole file's exposure: behind the central login
// gate only, so ANY authenticated role — including a moderator — could
// trigger a database backup, compact the database, or clear stale locks.

// In-memory log buffer for real-time streaming
const logBuffer = [];
const MAX_BUFFER_SIZE = 500;

// Hook into Winston to capture logs for streaming
export function addLogToBuffer(level, message, source = "server") {
  const entry = {
    id: crypto.randomUUID(),
    level,
    message,
    timestamp: new Date().toISOString(),
    source,
  };

  logBuffer.push(entry);
  if (logBuffer.length > MAX_BUFFER_SIZE) {
    logBuffer.shift();
  }

  return entry;
}

// Get system RAM info for auto-configuration
router.get("/ram", requirePermission("diagnostics.manage"), async (req, res) => {
  try {
    const totalMemBytes = os.totalmem();
    const freeMemBytes = os.freemem();
    const totalMemGB = Math.floor(totalMemBytes / (1024 * 1024 * 1024));
    const freeMemGB = Math.floor(freeMemBytes / (1024 * 1024 * 1024));

    // Calculate recommended settings
    // Reserve ~4GB for OS/other apps, use 50-75% of remaining for server
    const availableForServer = Math.max(1, totalMemGB - 4);
    const recommendedMax = Math.max(1, Math.min(Math.floor(availableForServer * 0.75), 16)); // Cap at 16GB
    const recommendedMin = Math.max(1, Math.floor(recommendedMax * 0.5)); // Min is 50% of max

    res.json({
      totalGB: totalMemGB,
      freeGB: freeMemGB,
      recommendedMin,
      recommendedMax,
    });
  } catch (error) {
    log.error(`Failed to get RAM info: ${error.message}`);
    res.status(500).json({ error: sanitizeError(error.message) });
  }
});

// Get system information
router.get("/system", requirePermission("diagnostics.manage"), async (req, res) => {
  try {
    const paths = getDataPaths();

    // Redact full filesystem paths to relative/basename for security
    const redactPath = (p) => {
      if (!p) return "Not configured";
      // Show only the last 2 path segments (e.g., "data/db.json")
      const segments = p.replace(/\\/g, "/").split("/").filter(Boolean);
      return segments.length > 2
        ? ".../" + segments.slice(-2).join("/")
        : segments.join("/");
    };

    res.json({
      nodeVersion: process.version,
      platform: process.platform,
      uptime: process.uptime(),
      memoryUsage: process.memoryUsage(),
      dbPath: fs.existsSync(paths.dbPath)
        ? redactPath(paths.dbPath)
        : "Not found",
      logsPath: fs.existsSync(paths.logsDir)
        ? redactPath(paths.logsDir)
        : "Not found",
      dataDir: redactPath(paths.dataDir),
      pathsConfigurable: true,
      env: {
        NODE_ENV: process.env.NODE_ENV || "development",
        PORT: process.env.PORT || 3001,
        LOG_LEVEL: process.env.LOG_LEVEL || "info",
      },
    });
  } catch (error) {
    log.error(`Failed to get system info: ${error.message}`);
    res.status(500).json({ error: "Failed to get system info" });
  }
});

// Get recent logs from buffer
router.get("/logs", requirePermission("diagnostics.manage"), async (req, res) => {
  try {
    const limit = parseClampedInteger(req.query.limit, 200, 1, 2000);
    res.json({
      logs: logBuffer.slice(-limit),
      total: logBuffer.length,
    });
  } catch (error) {
    log.error(`Failed to get logs: ${error.message}`);
    res.status(500).json({ error: sanitizeError(error.message) });
  }
});

// What GET /logs/files lists, and so all GET /logs/download/:filename
// serves: a regular file (not a link) directly in the logs folder whose name
// ends in ".log".
function isListedLogEntry(entry) {
  return entry.isFile() && entry.name.endsWith(".log");
}

// Read-only, refusing a link swapped in at the final name and never blocking
// on a FIFO swapped in after a check (POSIX; Windows has neither flag).
const CHECKED_READ_FLAGS =
  fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0);
// Read-only and never blocking on a FIFO, for a game log the panel only scans.
const SCAN_READ_FLAGS = fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK ?? 0);

// realTarget is realDir or below it (both real paths).
function isWithinRealDir(realDir, realTarget) {
  const rel = path.relative(realDir, realTarget);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

// realFile is directly inside realDir (both real paths).
function isDirectlyInRealDir(realDir, realFile) {
  const rel = path.relative(realDir, realFile);
  return Boolean(rel) && rel !== ".." && !rel.includes(path.sep) && !path.isAbsolute(rel);
}

// A log file the panel reads from a folder another OS account may own (the
// install folder) is a regular file with one name: a hard link to the
// panel's own jwt.secret is a regular file too, and its real path is the
// link's own.
function isSingleLinkFile(stats) {
  return stats.isFile() && !(stats.nlink > 1);
}

// Where an opened file really is. On Linux /proc/self/fd names the file the
// descriptor holds, so a folder link swapped in and out around the checks
// can't hide it; elsewhere it is the path's real path now, while that is
// still the opened file. null when neither can tell.
async function openedFileRealPath(handle, filePath, opened) {
  try {
    const viaProc = await fs.promises.readlink(`/proc/self/fd/${handle.fd}`);
    if (path.isAbsolute(viaProc)) return viaProc;
  } catch {
    // No /proc (Windows, macOS).
  }
  try {
    const real = await fs.promises.realpath(filePath);
    const now = await fs.promises.stat(real);
    return now.ino === opened.ino && now.dev === opened.dev ? real : null;
  } catch {
    return null;
  }
}

// Opens a log file the listing shows, or returns null. The name must be one
// readdir() returns (exact spelling: no case alias, trailing dot, short name
// or ":stream" suffix), a regular file with one name whose real path is
// directly inside the folder's real path, and the file opened must be the
// one checked. isListedEntry is the listing's own rule (GET /logs/files by
// default, GET /crash-logs for crash logs). With `within`, the folder's
// real path must also be inside that folder's: a <server>/logs link to
// another folder (the panel's data folder) is not read.
async function openListedLogFile(logsDir, filename, isListedEntry = isListedLogEntry, { within = null } = {}) {
  let entries;
  try {
    entries = await fs.promises.readdir(logsDir, { withFileTypes: true });
  } catch {
    return null;
  }
  const entry = entries.find((candidate) => candidate.name === filename);
  if (!entry || !isListedEntry(entry)) return null;
  const filePath = path.join(logsDir, entry.name);
  let handle = null;
  try {
    const checked = await fs.promises.lstat(filePath);
    if (!isSingleLinkFile(checked)) return null;
    const realDir = await fs.promises.realpath(logsDir);
    if (within && !isWithinRealDir(await fs.promises.realpath(within), realDir)) return null;
    if (!isDirectlyInRealDir(realDir, await fs.promises.realpath(filePath))) return null;
    handle = await fs.promises.open(filePath, CHECKED_READ_FLAGS);
    const opened = await handle.stat();
    if (!isSingleLinkFile(opened) || opened.ino !== checked.ino || opened.dev !== checked.dev) {
      await handle.close();
      return null;
    }
    const openedReal = await openedFileRealPath(handle, filePath, opened);
    if (!openedReal || !isDirectlyInRealDir(realDir, openedReal)) {
      await handle.close();
      return null;
    }
    return handle;
  } catch {
    if (handle) await handle.close().catch(() => {});
    return null;
  }
}

async function getAvailableLogFiles(logsDir) {
  const entries = await fs.promises.readdir(logsDir, { withFileTypes: true });

  const files = (
    await Promise.all(
      entries
        .filter(isListedLogEntry)
        .map(async (entry) => {
          try {
            const filePath = path.join(logsDir, entry.name);
            const stats = await fs.promises.stat(filePath);
            // Listed only when GET /logs/download/:filename would serve it.
            if (!isSingleLinkFile(stats)) return null;
            return {
              name: entry.name,
              size: stats.size,
              modified: stats.mtime.toISOString(),
            };
          } catch (error) {
            log.debug(
              `Stat failed for log file ${entry.name}: ${error.message}`,
            );
            return null;
          }
        }),
    )
  )
    .filter((file) => file !== null)
    // display-order-tie-breaks-nine-sites-cosmetic, 2026-09-09: on a tie
    // this fell through to readdir order, which has no ordering meaning
    // -- name is at least deterministic across platforms.
    .sort(
      (a, b) =>
        new Date(b.modified).getTime() - new Date(a.modified).getTime() ||
        b.name.localeCompare(a.name),
    );

  return files;
}

const SUPPORT_LOG_FILE_RE = /\.(log|txt|out|err|trace)$/i;
const CRASH_FILE_RE =
  /^(hs_err_pid.*|.*(?:crash|error|exception).*)\.(log|txt|out|err|trace)$/i;

async function resolveSearchRoot(candidate) {
  if (!candidate) return null;

  const resolved = path.resolve(candidate);

  try {
    const stats = await fs.promises.stat(resolved);
    return stats.isDirectory() ? resolved : path.dirname(resolved);
  } catch {
    return path.extname(resolved) ? path.dirname(resolved) : resolved;
  }
}

// People post the support bundle on Discord, which takes 10 MB: the last week
// of logs only, limits on raw text per folder (it zips to roughly a tenth) and
// the start and end of a long file (createTrimmingLogStream).
const BUNDLE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const BUNDLE_FOLDER_MAX_BYTES = 5 * 1024 * 1024;
const BUNDLE_MAIN_LOG_MAX_BYTES = 15 * 1024 * 1024;
const BUNDLE_FILE_HEAD_BYTES = 512 * 1024;
const BUNDLE_FILE_TAIL_BYTES = 4 * 1024 * 1024;

// Newest files first, until maxFiles, maxBytes or maxAgeMs. The newest file
// always goes in: a server that has been down for a month still has a log.
async function collectBundleFilesFromDir(
  dir,
  matcher,
  archivePrefix,
  entries,
  seenFiles,
  {
    maxDepth = 0,
    skipDirectories = [],
    maxFiles = 500,
    maxBytes = BUNDLE_FOLDER_MAX_BYTES,
    maxAgeMs = BUNDLE_MAX_AGE_MS,
    within = null,
  } = {},
) {
  if (!dir) return { addedFiles: 0, skippedFiles: 0, visitedDirectories: 0 };

  // The folder is scanned at its real path. With `within` (a logs folder
  // below the install, server or SteamCMD folder, which another OS account
  // may own), that real path must be inside within's: `<install>/logs` as a
  // link to the panel's data folder is not scanned. Every file must stay
  // inside `realBase` until it is opened (openBundleEntry). Subfolder links
  // are never followed (a link's Dirent is not a directory).
  let realRoot;
  let realBase;
  try {
    realRoot = await fs.promises.realpath(dir);
    realBase = within ? await fs.promises.realpath(within) : realRoot;
  } catch {
    return { addedFiles: 0, skippedFiles: 0, visitedDirectories: 0 };
  }
  if (!isWithinRealDir(realBase, realRoot)) {
    log.warn(`Support bundle: not scanning ${dir}, a link to a folder outside ${within}`);
    return { addedFiles: 0, skippedFiles: 0, visitedDirectories: 0 };
  }

  const skipped = new Set(skipDirectories.map((name) => name.toLowerCase()));
  const found = [];
  let visitedDirectories = 0;

  const visit = async (currentDir, relativeParts, depth) => {
    let dirEntries;
    try {
      dirEntries = await fs.promises.readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    visitedDirectories += 1;

    for (const entry of dirEntries) {
      const filePath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        if (depth < maxDepth && !skipped.has(entry.name.toLowerCase())) {
          await visit(filePath, [...relativeParts, entry.name], depth + 1);
        }
        continue;
      }
      if (!entry.isFile() || !matcher(entry.name)) continue;

      const dedupeKey = path.resolve(filePath).toLowerCase();
      if (seenFiles.has(dedupeKey)) continue;

      // A hard link (to jwt.secret, say) is a regular file too: one name only.
      let stats;
      try {
        stats = await fs.promises.lstat(filePath);
      } catch {
        continue;
      }
      if (!isSingleLinkFile(stats)) continue;

      found.push({
        dedupeKey,
        size: Math.min(stats.size, BUNDLE_FILE_HEAD_BYTES + BUNDLE_FILE_TAIL_BYTES),
        mtimeMs: stats.mtimeMs,
        entry: {
          filePath,
          archivePath: `${archivePrefix}/${[...relativeParts, entry.name].join("/")}`,
          realBase,
          dev: stats.dev,
          ino: stats.ino,
        },
      });
    }
  };

  await visit(realRoot, [], 0);
  found.sort((a, b) => b.mtimeMs - a.mtimeMs);
  let addedFiles = 0;
  let addedBytes = 0;
  const oldest = Date.now() - maxAgeMs;
  for (const file of found) {
    if (addedFiles >= maxFiles) break;
    if (addedFiles > 0 && file.mtimeMs < oldest) break;
    if (addedFiles > 0 && addedBytes + file.size > maxBytes) continue;
    seenFiles.add(file.dedupeKey);
    entries.push(file.entry);
    addedFiles += 1;
    addedBytes += file.size;
  }
  return { addedFiles, skippedFiles: found.length - addedFiles, visitedDirectories };
}

// Opens a file collectBundleFilesFromDir listed, or returns null: still a
// regular file with one name (not a link, FIFO or hard link swapped in at
// the name since the scan), the same file the scan saw, and really inside
// the folder the scan was held to.
async function openBundleEntry(entry) {
  let handle = null;
  try {
    handle = await fs.promises.open(entry.filePath, CHECKED_READ_FLAGS);
    const opened = await handle.stat();
    if (isSingleLinkFile(opened) && opened.ino === entry.ino && opened.dev === entry.dev) {
      const openedReal = await openedFileRealPath(handle, entry.filePath, opened);
      if (openedReal && isWithinRealDir(entry.realBase, openedReal)) return handle;
    }
  } catch {
    // Gone, swapped for a link (ELOOP) or unreadable since the scan.
  }
  if (handle) await handle.close().catch(() => {});
  return null;
}

// ───────────────────────────────────────────────────────────────────────
// Support-bundle diagnostic collectors — every helper below is best-effort
// and must never throw, so the zip download keeps working even on bad data.
// ───────────────────────────────────────────────────────────────────────

// Shared with server/utils/sanitize.js (maskSensitiveObject) so every
// secret-shaped field — settings, server records, and this bundle — is
// masked by the same pattern instead of drifting out of sync.
const CREDENTIAL_HEADER_RE = /^(?:proxy-authorization|authorization|(?:x-)?api-key)$/i;
const ENV_VALUE_ALLOWLIST = [
  "NODE_ENV",
  "PORT",
  "LOG_LEVEL",
  "HTTPS",
  "FORCE_HSTS",
  "CORS_ORIGINS",
  "CORS_ALLOW_PRIVATE_NETWORKS",
  "CORS_ALLOW_ALL",
  "TZ",
  "LANG",
  "LC_ALL",
  "PUID",
  "PGID",
  "NODE_VERSION",
  "PATH_PREFIX",
  "TRUST_PROXY",
  "PWD",
];
const ENV_PRESENCE_ONLY = [
  "HOME",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "JWT_SECRET",
  "RCON_PASSWORD",
  "DISCORD_TOKEN",
  "STEAM_API_KEY",
  "PANEL_PASSWORD",
  "ADMIN_PASSWORD",
];

/** Mask credential fields before serializing. Optionally scrub log text too. */
function sanitizeForBundle(value, knownSecrets, depth = 0) {
  if (typeof value === "string" && knownSecrets) return redactRawLogText(value, knownSecrets);
  if (value == null || typeof value !== "object") return value;
  // A Date has no entries of its own and would come out as {}.
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  // Never pass an uninspected subtree through at the traversal limit.
  if (depth > 8) return "[TRUNCATED]";
  if (Array.isArray(value))
    return value.map((v) => sanitizeForBundle(v, knownSecrets, depth + 1));

  const out = Object.create(null);
  for (const [k, v] of Object.entries(value)) {
    const key = knownSecrets ? redactRawLogText(k, knownSecrets) : k;
    // Keep presence flags, but never enumerate e.g. a list of recovery codes.
    if ((SENSITIVE_FIELD_RE.test(k) || CREDENTIAL_HEADER_RE.test(k)) &&
        v != null && v !== "" && typeof v !== "boolean") {
      out[key] = "••••";
    } else {
      out[key] = sanitizeForBundle(v, knownSecrets, depth + 1);
    }
  }
  return out;
}

// ───────────────────────────────────────────────────────────────────────
// Raw-log redaction (support-bundle-2026-08-30 follow-up, operator ruling):
// sanitizeForBundle() above only ever runs on structured data this route
// itself builds. Files and supervisor output need a separate text pass.
// The operator's ruling was to redact ALL raw logs in the
// bundle uniformly (the four pre-existing filesystem categories AND the
// two container/service-log files added earlier tonight), biased toward
// false positives, but never at the cost of destroying the exact kind of
// evidence (a stack trace, a file path) this bundle exists to preserve --
// see redactRawLogText's own header for the two-layer design and the
// regression test built from the literal line that motivated this feature.
// ───────────────────────────────────────────────────────────────────────

// Discord bot tokens are three base64url segments joined by literal dots --
// a shape distinctive enough that it will not collide with a file path,
// stack trace, or ordinary log line. This is what lets it catch a ROTATED
// token that is no longer any server's *current* configured value (and so
// can't be caught by the known-secret-value scrub below).
const RAW_LOG_DISCORD_TOKEN_RE =
  /\b[A-Za-z0-9_-]{23,28}\.[A-Za-z0-9_-]{6,7}\.[A-Za-z0-9_-]{27,40}\b/g;

// The one place this panel ever puts a Steam Web API key on a line that
// could end up logged: GetServerList's own request URL (serverFinder.js,
// both call sites), built as `...?key=<key>&filter=...`. Anchored to the
// query-param shape, not a bare hex/alnum run, so it can't collide with an
// unrelated identifier that merely happens to be 16-64 characters long.
const RAW_LOG_STEAM_KEY_QUERY_RE = /([?&]key=)[0-9A-Za-z]{16,64}/g;
// A supervisor may retain first-run console output after setup is complete.
const RAW_LOG_SETUP_TOKEN_RE = /(SETUP TOKEN required to complete first-run setup:)[^\r\n]*/gi;
const RAW_LOG_CREDENTIAL_HEADER_RE =
  /(\b(?:authorization|proxy-authorization|(?:x-)?api-key|cookie|set-cookie):)[^\r\n]*/gi;

/**
 * Support-bundle-specific superset of discordMessageRedaction.js's own
 * known-secret list: everything that list already covers (RCON/join/admin
 * passwords across every server profile, the Discord bot token, the
 * PanelBridge SFTP password, Steam session cookies) plus the effective
 * OIDC client secret and Steam Web API key. The Steam query rule above
 * also covers an old API key after rotation.
 */
async function collectBundleKnownSecrets() {
  const values = new Set(await collectKnownSecretValues().catch(() => []));
  try {
    const { clientSecret } = await getOidcSettings();
    if (clientSecret) values.add(clientSecret);
  } catch {
    /* An unavailable provider setting must not drop other credentials. */
  }
  try {
    const apiKey = await getSteamApiKey();
    if (apiKey) values.add(String(apiKey));
  } catch {
    /* best-effort, matches collectKnownSecretValues' own precedent */
  }
  values.delete("");
  // A shorter credential can also be a prefix of another profile's value.
  return [...values].sort((a, b) => b.length - a.length);
}

/**
 * Match known log formats before replacing configured values. A short
 * password such as "admin" can itself be part of a format marker. Replacing
 * it first would hide the marker from the rule for an old password.
 *
 * MUST NOT touch ordinary diagnostic text -- proven by the regression test
 * built from the exact "Text file busy" .NET stack trace that motivated
 * tonight's Docker/systemd log capture in the first place. A scrubber that
 * mangled that line would have destroyed the one piece of evidence that
 * made the feature useful.
 */
function redactRawLogText(text, knownSecrets) {
  if (typeof text !== "string" || !text) return text;
  let out = text.replace(RAW_LOG_SETUP_TOKEN_RE, "$1 [REDACTED]");
  out = out.replace(RAW_LOG_CREDENTIAL_HEADER_RE, "$1 [REDACTED]");
  // The game's own lines that carry a secret (utils/gameLogSecrets.js): the
  // "Command line admin password:" line, the admin log's passwords and the
  // -debug RCON packet trace. First, so a packet body is redacted inside
  // its quotes and the rest of the line stays as written.
  out = redactGameLogSecrets(out);
  out = redactRconCommandSecrets(out);
  out = out.replace(RAW_LOG_DISCORD_TOKEN_RE, "[REDACTED-DISCORD-TOKEN]");
  out = out.replace(RAW_LOG_STEAM_KEY_QUERY_RE, "$1[REDACTED]");
  return redactKnownSecrets(out, knownSecrets);
}

// One in-memory log buffer entry (addLogToBuffer) with every string field
// redacted like a raw log line. Scrub structured messages before converting
// them to JSON so field names and quoted command arguments are still intact.
function redactLogBufferEntry(entry, knownSecrets) {
  if (!entry || typeof entry !== "object") return entry;
  const out = {};
  for (const [key, value] of Object.entries(entry)) {
    if (typeof value === "string") {
      out[key] = redactRawLogText(value, knownSecrets);
    } else if (value !== null && typeof value === "object") {
      out[key] = JSON.stringify(sanitizeForBundle(value, knownSecrets));
    } else {
      out[key] = value;
    }
  }
  return out;
}

/**
 * Wraps a raw log file's read stream so each COMPLETE line is redacted
 * before it reaches the zip, without ever holding the whole file in
 * memory -- PZ's own server-console.txt is not rotated and can grow large
 * over a long uptime, unlike the panel's own winston-rotated combined.log/
 * error.log (10-25MB, capped). Buffers only the current (possibly partial)
 * line across chunk boundaries; every secret shape redactRawLogText
 * matches is expected to appear on a single line.
 */
// Passes the first headBytes and the last tailBytes of a log, in whole lines,
// with a note between them. It goes after createRedactingLogStream, so a cut
// can never split a secret the redaction would have recognized.
function createTrimmingLogStream(
  headBytes = BUNDLE_FILE_HEAD_BYTES,
  tailBytes = BUNDLE_FILE_TAIL_BYTES,
) {
  let headLeft = headBytes;
  let tail = [];
  let tailSize = 0;
  let dropped = 0;
  const shrinkTail = () => {
    let joined = Buffer.concat(tail);
    if (joined.length > tailBytes) {
      const cut = joined.length - tailBytes;
      const lineEnd = joined.indexOf(10, cut - 1);
      const start = lineEnd === -1 ? cut : lineEnd + 1;
      dropped += start;
      joined = joined.subarray(start);
    }
    tail = [joined];
    tailSize = joined.length;
  };
  return new Transform({
    // The redacting stream pushes one whole line at a time.
    transform(chunk, _enc, callback) {
      if (headLeft > 0) {
        headLeft -= chunk.length;
        this.push(chunk);
      } else {
        tail.push(chunk);
        tailSize += chunk.length;
        if (tailSize > tailBytes * 2) shrinkTail();
      }
      callback();
    },
    flush(callback) {
      shrinkTail();
      if (dropped > 0) {
        this.push(`\n[... ${(dropped / (1024 * 1024)).toFixed(1)} MB left out of this support bundle ...]\n\n`);
      }
      if (tailSize > 0) this.push(tail[0]);
      callback();
    },
  });
}

function createRedactingLogStream(knownSecrets) {
  let carry = "";
  // One decoder for the whole stream: a character whose UTF-8 bytes straddle
  // a 64 KB read boundary decoded chunk by chunk came out as two U+FFFD (and
  // a secret containing it no longer matched the exact-value redaction).
  // ignoreBOM: true keeps a leading BOM, as Buffer#toString did.
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
  const pushLines = (stream, text) => {
    carry += text;
    const lines = carry.split("\n");
    carry = lines.pop() ?? "";
    for (const line of lines) {
      stream.push(redactRawLogText(line, knownSecrets) + "\n");
    }
  };
  return new Transform({
    transform(chunk, _enc, callback) {
      pushLines(
        this,
        typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true }),
      );
      callback();
    },
    flush(callback) {
      pushLines(this, decoder.decode());
      if (carry) this.push(redactRawLogText(carry, knownSecrets));
      callback();
    },
  });
}

async function readPanelVersion() {
  if (typeof PANEL_VERSION !== "undefined" && PANEL_VERSION) {
    return String(PANEL_VERSION);
  }
  const candidates = [
    path.join(__dirname, "..", "..", "package.json"),
    path.join(process.cwd(), "package.json"),
    process.execPath
      ? path.join(path.dirname(process.execPath), "package.json")
      : null,
  ].filter(Boolean);
  for (const p of candidates) {
    try {
      const txt = await fs.promises.readFile(p, "utf8");
      const pkg = JSON.parse(txt);
      if (pkg?.version) return pkg.version;
    } catch {
      /* try next */
    }
  }
  return "unknown";
}

async function safeStatfs(target) {
  if (!target || typeof fs.promises.statfs !== "function") return null;
  try {
    const s = await fs.promises.statfs(target);
    const totalBytes = Number(s.blocks) * Number(s.bsize);
    const freeBytes = Number(s.bavail) * Number(s.bsize);
    return {
      totalBytes,
      freeBytes,
      totalGB: +(totalBytes / 1024 ** 3).toFixed(2),
      freeGB: +(freeBytes / 1024 ** 3).toFixed(2),
      percentFree:
        totalBytes > 0 ? +((freeBytes / totalBytes) * 100).toFixed(1) : null,
    };
  } catch (e) {
    return { error: e.message };
  }
}

// The bundle-download request is the only place the panel's UI language
// reaches the server -- otherwise it lives only in the reporting browser's
// localStorage (see buildBundleReadme). Treated as untrusted input: bounded
// length and checked against a generic BCP-47-shaped pattern, not a
// hardcoded list of languages this build currently ships (client/src/i18n's
// LANGUAGE_CODES), which would go stale as languages are added without a
// server change. MUST degrade to "not reported" rather than guessing "en"
// for an older client, a direct curl request, or a garbage/oversized value
// -- a support artefact that guesses and is wrong is worse than one that
// admits it doesn't know.
const UI_LANGUAGE_HEADER = "x-ui-language";
const UI_LANGUAGE_MAX_LENGTH = 35; // BCP 47 language tags top out around here
const UI_LANGUAGE_RE = /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{1,8}){0,4}$/;

function resolveReportedUiLanguage(req) {
  const raw = req?.headers?.[UI_LANGUAGE_HEADER];
  if (typeof raw !== "string") return "not reported";
  const value = raw.trim();
  if (!value || value.length > UI_LANGUAGE_MAX_LENGTH) return "not reported";
  if (!UI_LANGUAGE_RE.test(value)) return "not reported";
  return value;
}

async function buildSystemInfo(activeServer, serverManager, uiLanguage = "not reported", rconService = null) {
  const version = await readPanelVersion();
  const isPkg = typeof process.pkg !== "undefined";
  const paths = getDataPaths();
  const cpus = os.cpus();

  // Whether the dedicated server process was running at the moment this
  // bundle was generated -- nothing else in the bundle answered this before.
  // Distinguishes a confirmed-stopped server from "detection itself failed"
  // (scanFailed) the same way getServerProcessDetails()'s other callers do,
  // rather than collapsing an unknown state into a false "not running".
  // There is no PERSISTED "a config edit is pending a restart" flag anywhere
  // in the panel to report instead (config-guard's warning is computed fresh
  // per-request and never stored) -- this live snapshot is the closest
  // available substitute for "what state was the server actually in".
  let serverProcess = { checked: false };
  if (!runsOnThisHost(activeServer)) {
    serverProcess = {
      checked: true,
      ...(await getActiveServerState(activeServer, serverManager, rconService)),
    };
  } else if (typeof serverManager?.getServerProcessDetails === "function") {
    try {
      const details = await serverManager.getServerProcessDetails();
      serverProcess = {
        checked: true,
        running: Boolean(details.running),
        scanFailed: Boolean(details.scanFailed),
      };
    } catch (e) {
      serverProcess = { checked: true, error: e.message };
    }
  }

  return {
    panel: {
      version,
      isPkg,
      execPath: process.execPath,
      cwd: process.cwd(),
      // Arguments from a wrapper or service manager may include credentials.
      argumentCount: Math.max(0, process.argv.length - 1),
      uptimeSeconds: Math.round(process.uptime()),
      pid: process.pid,
      memoryUsage: process.memoryUsage(),
    },
    runtime: {
      nodeVersion: process.version,
      v8Version: process.versions.v8,
      openssl: process.versions.openssl,
    },
    os: {
      platform: process.platform,
      arch: process.arch,
      release: os.release(),
      type: os.type(),
      hostname: os.hostname().replace(/[^a-zA-Z0-9._-]/g, "?"),
      uptimeSeconds: Math.round(os.uptime()),
      totalMemBytes: os.totalmem(),
      freeMemBytes: os.freemem(),
      totalMemGB: +(os.totalmem() / 1024 ** 3).toFixed(2),
      freeMemGB: +(os.freemem() / 1024 ** 3).toFixed(2),
      loadavg: os.loadavg(),
      cpu: cpus[0]?.model || "unknown",
      cpuCount: cpus.length,
      tmpdir: os.tmpdir(),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
    disk: {
      panelDataDir: await safeStatfs(paths.dataDir),
      zomboidDataDir: await safeStatfs(activeServer?.zomboidDataPath || null),
      installDir: await safeStatfs(activeServer?.installPath || null),
    },
    serverProcess,
    uiLanguage,
  };
}

async function buildEnvironmentReport() {
  const lines = [
    "# Environment variables (allow-listed)",
    "# Only values for explicitly safe vars are shown.",
    "# Other entries report PRESENCE ONLY (no value).",
    "",
  ];
  for (const key of ENV_VALUE_ALLOWLIST) {
    if (process.env[key] !== undefined) {
      lines.push(`${key}=${process.env[key]}`);
    }
  }
  lines.push("");
  lines.push("# Presence-only (value redacted)");
  for (const key of ENV_PRESENCE_ONLY) {
    lines.push(
      `${key}=${process.env[key] !== undefined ? "<set>" : "<unset>"}`,
    );
  }
  lines.push("");
  lines.push("# All other env var NAMES present (no values)");
  const known = new Set([...ENV_VALUE_ALLOWLIST, ...ENV_PRESENCE_ONLY]);
  const others = Object.keys(process.env)
    .filter((k) => !known.has(k))
    .sort();
  for (const k of others) {
    lines.push(`${k}=<redacted>`);
  }
  return lines.join("\n") + "\n";
}

async function buildPanelConfig(activeServer) {
  let settings = {};
  let servers = [];
  let scheduledTasks = [];
  let trackedMods = [];
  try {
    settings = await getAllSettings();
  } catch (e) {
    settings = { _error: e.message };
  }
  try {
    const db = await getDb();
    servers = db?.data?.servers || [];
  } catch (e) {
    servers = [{ _error: e.message }];
  }
  try {
    scheduledTasks = await getScheduledTasks();
  } catch (e) {
    scheduledTasks = [{ _error: e.message }];
  }
  try {
    trackedMods = await getTrackedMods();
  } catch (e) {
    trackedMods = [{ _error: e.message }];
  }

  return {
    activeServerId: activeServer?.id || null,
    activeServerName: activeServer?.name || activeServer?.serverName || null,
    settings,
    servers,
    scheduledTasks,
    trackedMods,
  };
}

const SUPPORT_INI_KEYS = [
  "DefaultPort",
  "RCONPort",
  "Public",
  "Open",
  "PauseEmpty",
  "MaxPlayers",
  "MaxAccountsPerUser",
  "SteamVAC",
  "DoLuaChecksum",
  "Mods",
  "WorkshopItems",
  "UsernameDisguises",
  "HideDisguisedUserName",
  "AntiCheatProtectionType",
];

const SANDBOX_DIAGNOSTIC_MAX_LOG_BYTES = 512 * 1024;
const SANDBOX_DIAGNOSTIC_MAX_EXCERPTS = 8;
const SANDBOX_DIAGNOSTIC_MAX_MODS = 500;
// PanelBridge releases in this range read every enum's labels from index 0.
// Build 42 enum labels run 1..N (EnumConfigOption is an IntegerConfigOption
// with min 1), so getValueTranslationByIndexOrNull(0) threw
// ArrayIndexOutOfBoundsException on every getAllSandboxOptions call, with or
// without mods installed. 1.7.40 and older called a getValueName method that
// doesn't exist, behind a field test that never passed, so they never read
// labels at all. Later bridges read 1..N only.
const SANDBOX_ENUM_INDEX_ZERO_FIRST_BRIDGE = "1.7.45";
const SANDBOX_ENUM_INDEX_ZERO_LAST_BRIDGE = "1.7.70";

// Opened first and checked through the descriptor, not stat-then-open: a FIFO
// put at this name can't block the open (and a libuv thread with it), and
// the size read is the size of the file actually open. Exported for tests.
export async function readTailText(filePath, maxBytes = SANDBOX_DIAGNOSTIC_MAX_LOG_BYTES) {
  let handle = null;
  try {
    handle = await fs.promises.open(filePath, SCAN_READ_FLAGS);
    const stats = await handle.stat();
    if (!stats.isFile()) return null;
    const length = Math.min(stats.size, maxBytes);
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, stats.size - length);
    return buffer.subarray(0, bytesRead).toString("utf8");
  } catch {
    return null;
  } finally {
    if (handle) await handle.close().catch(() => {});
  }
}

function parseModInfoMetadata(content, infoPath, fallbackName) {
  const fields = {};
  const ids = [];
  for (const raw of String(content || "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith(";")) continue;
    const separator = line.indexOf("=");
    if (separator <= 0) continue;
    const key = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();
    if (key === "id" && value) ids.push(value);
    if (["name", "modversion", "pzversion", "require"].includes(key)) fields[key] = value;
  }
  if (ids.length === 0 && fallbackName) ids.push(fallbackName);
  return {
    path: infoPath,
    ids,
    name: fields.name || null,
    modversion: fields.modversion || null,
    pzversion: fields.pzversion || null,
    require: fields.require || null,
  };
}

async function inspectModDirectory(modDir, fallbackName, source, workshopId, configuredMods) {
  const roots = [modDir];
  for (const child of (await safeReaddir(modDir)) || []) {
    const childPath = path.join(modDir, child);
    const stats = await safeStat(childPath);
    if (stats?.isDirectory()) roots.push(childPath);
  }

  const records = [];
  for (const root of roots) {
    const infoPath = path.join(root, "mod.info");
    const infoStats = await safeStat(infoPath);
    if (!infoStats?.isFile()) continue;
    let metadata;
    try {
      metadata = parseModInfoMetadata(
        await readModInfoText(infoPath),
        infoPath,
        fallbackName,
      );
    } catch {
      continue;
    }

    const sandboxOptionFiles = [];
    const mediaPath = path.join(root, "media");
    for (const name of (await safeReaddir(mediaPath)) || []) {
      if (!/sandbox/i.test(name)) continue;
      const candidate = path.join(mediaPath, name);
      const stats = await safeStat(candidate);
      if (stats?.isFile()) sandboxOptionFiles.push(candidate);
    }

    records.push({
      source,
      workshopId: workshopId || null,
      folder: fallbackName,
      configuredIds: metadata.ids.filter((id) => configuredMods.has(id)),
      ...metadata,
      sandboxOptionFiles,
    });
  }
  return records;
}

async function collectSandboxModMetadata(activeServer, ini) {
  const configuredMods = new Set(ini?.Mods || []);
  const records = [];
  const inspectRoot = async (root, source, workshopId = null) => {
    for (const name of (await safeReaddir(root)) || []) {
      if (records.length >= SANDBOX_DIAGNOSTIC_MAX_MODS) break;
      const modDir = path.join(root, name);
      const stats = await safeStat(modDir);
      if (!stats?.isDirectory()) continue;
      records.push(...await inspectModDirectory(
        modDir,
        name,
        source,
        workshopId,
        configuredMods,
      ));
    }
  };

  // installPath may name a custom launcher file; the game is in its folder.
  const installDir = resolveInstallDir({ installPath: activeServer?.installPath });
  if (installDir) {
    const workshopBase = path.join(
      installDir,
      "steamapps",
      "workshop",
      "content",
      "108600",
    );
    for (const workshopId of ini?.WorkshopItems || []) {
      if (!/^\d+$/.test(workshopId)) continue;
      await inspectRoot(
        path.join(workshopBase, workshopId, "mods"),
        "workshop",
        workshopId,
      );
      if (records.length >= SANDBOX_DIAGNOSTIC_MAX_MODS) break;
    }
  }

  if (activeServer?.zomboidDataPath && records.length < SANDBOX_DIAGNOSTIC_MAX_MODS) {
    for (const directoryName of ["mods", "Mods"]) {
      await inspectRoot(
        path.join(activeServer.zomboidDataPath, directoryName),
        "local",
      );
      if (records.length >= SANDBOX_DIAGNOSTIC_MAX_MODS) break;
    }
  }
  return records.slice(0, SANDBOX_DIAGNOSTIC_MAX_MODS);
}

// SECURITY (2026-10-05, PATHS-2): the support bundle reads the server's
// .ini out of its config folder, which is used only while it is inside the
// server's own data folder (utils/serverConfigPath.js) -- the folder Server
// Files and the services agree on -- and while that data folder meets the
// data-folder rule (PATHS-1 verifier pass 2). A record without a config
// folder of its own uses <data folder>/Server.
function supportConfigDir(activeServer) {
  const { dir, refused } = serverConfigDirOf(activeServer);
  return { configDir: dir, refused };
}

async function buildSandboxOptionsDiagnostics(activeServer, knownSecrets = []) {
  if (!activeServer?.zomboidDataPath) {
    return { available: false, reason: "Active server paths are not configured" };
  }
  const { configDir } = supportConfigDir(activeServer);
  if (!configDir) {
    return { available: false, reason: "The server config folder is outside the Zomboid data folder" };
  }

  const serverName = activeServer.serverName || activeServer.name || null;
  const ini = serverName
    ? await parseServerIni(path.join(configDir, `${serverName}.ini`))
    : null;
  const logPath = path.join(activeServer.zomboidDataPath, "server-console.txt");
  const logText = await readTailText(logPath);
  const lines = logText ? logText.split(/\r?\n/) : [];
  const signature = /ArrayIndexOutOfBoundsException|SandboxOptions\$EnumSandboxOption\.getValueTranslationByIndexOrNull/;
  const exceptionCount = lines.filter((line) => /ArrayIndexOutOfBoundsException/.test(line)).length;
  const actionCount = lines.filter((line) => /getAllSandboxOptions/.test(line)).length;
  const excerpts = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (!signature.test(lines[index])) continue;
    const excerpt = lines.slice(Math.max(0, index - 4), index + 8).join("\n");
    const redacted = redactRawLogText(excerpt, knownSecrets);
    if (!excerpts.some((entry) => entry.excerpt === redacted)) {
      excerpts.push({ path: logPath, excerpt: redacted });
    }
    if (excerpts.length >= SANDBOX_DIAGNOSTIC_MAX_EXCERPTS) break;
  }

  const installedMods = await collectSandboxModMetadata(activeServer, ini);
  // No "=" in the version: with [^\s]+ a line of "version=version=..." (a
  // mod can print one) rescanned the rest of the line from every match start.
  const pzVersion = logText?.match(/\bversion=([^\s=]+)\s+b[0-9a-f]+/i)?.[1] || null;
  const bridgeVersion = logText?.match(/\[PanelBridge\]\s+Initializing v([^\s]+)/i)?.[1] || null;
  const detected = exceptionCount > 0;
  // A bridge that makes the index-0 read is the likely cause. null: the log
  // has no PanelBridge line, so no telling.
  const bridgeReadsIndexZero = bridgeVersion
    ? compareModVersions(bridgeVersion, SANDBOX_ENUM_INDEX_ZERO_FIRST_BRIDGE) >= 0
      && compareModVersions(bridgeVersion, SANDBOX_ENUM_INDEX_ZERO_LAST_BRIDGE) <= 0
    : null;
  // exceptionCount counts every ArrayIndexOutOfBoundsException line, so only
  // blame the bridge outright when the log also names the enum label read.
  const namesEnumLabelRead = lines.some((line) => /getValueTranslationByIndexOrNull/.test(line));
  const blameBridge = bridgeReadsIndexZero === true && namesEnumLabelRead;
  const indexZeroRange = `${SANDBOX_ENUM_INDEX_ZERO_FIRST_BRIDGE} to ${SANDBOX_ENUM_INDEX_ZERO_LAST_BRIDGE}`;
  const modNote = "The PZ stack does not include the option name. Candidate mods are listed below from installed mod.info and sandbox-option metadata.";
  let note = modNote;
  if (blameBridge) {
    note = `PanelBridge ${bridgeVersion} reads enum labels from index 0, but Build 42 enum labels run 1..N, so PanelBridge itself raises this exception on every getAllSandboxOptions call. It does not point to a mod, so no candidate mods are listed. Updating PanelBridge past ${SANDBOX_ENUM_INDEX_ZERO_LAST_BRIDGE} and restarting the game server stops it.`;
  } else if (bridgeReadsIndexZero === true) {
    note = `PanelBridge ${bridgeVersion} reads enum labels from index 0, which raises this exception, but no log line names getValueTranslationByIndexOrNull, so it may come from somewhere else. ${modNote}`;
  } else if (bridgeReadsIndexZero === null) {
    note = `The log does not show the PanelBridge version. PanelBridge releases ${indexZeroRange} raise this exception themselves on every getAllSandboxOptions call (they read enum labels from index 0), so rule that out first. ${modNote}`;
  }
  return {
    available: true,
    serverName,
    pzVersion,
    panelBridgeVersion: bridgeVersion,
    configuredMods: ini?.Mods || [],
    workshopItems: ini?.WorkshopItems || [],
    detected,
    error: detected
      ? {
          type: "sandbox-enum-index",
          exception: "java.lang.ArrayIndexOutOfBoundsException",
          javaMethod: "SandboxOptions$EnumSandboxOption.getValueTranslationByIndexOrNull",
          action: "getAllSandboxOptions",
          exceptionCount,
          actionCount,
          excerpts,
          optionName: null,
          likelyCause: blameBridge ? "panelbridge-enum-index-zero" : "unknown",
          note,
        }
      : { exceptionCount: 0, actionCount },
    candidateMods: detected && blameBridge
      ? []
      : installedMods.filter(
          (mod) => mod.configuredIds.length > 0 || mod.sandboxOptionFiles.length > 0,
        ),
    installedMods,
    logFiles: logText ? [logPath] : [],
  };
}

async function buildServerConfigSummary(activeServer) {
  const { configDir, refused } = supportConfigDir(activeServer);
  const serverName = activeServer?.serverName || activeServer?.name;
  if (refused) {
    return { available: false, reason: "The server config folder is outside the Zomboid data folder" };
  }
  if (!configDir || !serverName) {
    return { available: false, reason: "Active server configuration is not set" };
  }

  const iniPath = path.join(configDir, `${serverName}.ini`);
  const sandboxPath = path.join(configDir, `${serverName}_SandboxVars.lua`);
  const result = {
    available: false,
    serverName,
    ini: { path: iniPath, exists: false },
    sandbox: { path: sandboxPath, exists: false },
  };

  try {
    const iniContent = await fs.promises.readFile(iniPath, "utf8");
    const values = {};
    for (const raw of iniContent.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith("#") || line.startsWith(";")) continue;
      const separator = line.indexOf("=");
      if (separator <= 0) continue;
      values[line.slice(0, separator).trim()] = line.slice(separator + 1).trim();
    }
    const splitList = (value) =>
      (value || "")
        .split(";")
        .map((entry) => entry.trim())
        .filter(Boolean);
    const safeSettings = Object.fromEntries(
      SUPPORT_INI_KEYS.filter((key) => values[key] !== undefined).map((key) => [
        key,
        values[key],
      ]),
    );
    const mods = splitList(values.Mods);
    const workshopItems = splitList(values.WorkshopItems);
    result.available = true;
    result.ini = {
      ...result.ini,
      exists: true,
      sha256: crypto.createHash("sha256").update(iniContent).digest("hex"),
      settings: safeSettings,
      mods,
      workshopItems,
      map: splitList(values.Map),
      // Mods= and WorkshopItems= are meant to be parallel lists (same index
      // = same mod). A length mismatch is a cheap, real signal something
      // didn't resolve cleanly the last time mods were applied -- the actual
      // per-ID resolution result (unresolvedModIds) is computed only inside
      // POST /mods/apply-config's response and is never persisted anywhere,
      // so it can't be reconstructed after the fact; this is the closest
      // available substitute without re-running that resolution logic here.
      modsWorkshopCountMismatch: mods.length !== workshopItems.length,
    };
  } catch (error) {
    result.ini.error = error.message;
  }

  try {
    const sandboxContent = await fs.promises.readFile(sandboxPath, "utf8");
    const braces = checkSandboxBraceBalance(sandboxContent);
    result.sandbox = {
      ...result.sandbox,
      exists: true,
      bytes: Buffer.byteLength(sandboxContent),
      sha256: crypto.createHash("sha256").update(sandboxContent).digest("hex"),
      braceBalance: braces,
      // The editors' own parser verdict, in the game's wording ("line N:
      // '}' expected ... near 'X'"), so a bundle shows where a file broke
      // without anyone sending the file itself (#197).
      syntaxError: validateSandboxLua(sandboxContent).error?.message ?? null,
    };
  } catch (error) {
    result.sandbox.error = error.message;
  }

  return result;
}

async function buildPzBuildInfo(activeServer) {
  const installPath = resolveInstallDir({ installPath: activeServer?.installPath });
  if (!installPath) return { available: false, reason: "Install path is not set" };

  const manifestPath = path.join(
    installPath,
    "steamapps",
    "appmanifest_380870.acf",
  );
  try {
    const manifest = await fs.promises.readFile(manifestPath, "utf8");
    const valueFor = (key) =>
      manifest.match(new RegExp(`"${key}"\\s+"([^"]+)"`))?.[1] || null;
    const lastUpdated = valueFor("LastUpdated");
    // steamcmd-branch-truth, 2026-09-18: BetaKey can appear in both
    // "UserConfig" (requested branch) and "MountedConfig" (actually
    // installed branch) -- see updateChecker.js's getInstalledBuildInfo()
    // for the full citation. This diagnostic export must report what's
    // really on disk, not what was last requested, so it's scoped to
    // MountedConfig the same way.
    const mountedBetaKey = manifest.match(
      /"MountedConfig"\s*\{[\s\S]*?"BetaKey"\s*"([^"]+)"/,
    )?.[1];
    return {
      available: true,
      appId: valueFor("appid") || "380870",
      buildId: valueFor("buildid"),
      branch: mountedBetaKey || "public",
      lastUpdated: lastUpdated
        ? new Date(Number(lastUpdated) * 1000).toISOString()
        : null,
    };
  } catch (error) {
    return { available: false, manifestPath, error: error.message };
  }
}

async function listDir(target, { recurseInto = [], maxEntries = 200 } = {}) {
  if (!target) return null;
  try {
    const stat = await fs.promises.stat(target);
    if (!stat.isDirectory()) return { path: target, error: "not a directory" };
  } catch (e) {
    return { path: target, error: e.message };
  }
  try {
    const items = await fs.promises.readdir(target, { withFileTypes: true });
    const out = [];
    for (const it of items.slice(0, maxEntries)) {
      try {
        const full = path.join(target, it.name);
        const s = await fs.promises.stat(full);
        const entry = {
          name: it.name,
          type: it.isDirectory() ? "dir" : it.isFile() ? "file" : "other",
          size: s.size,
          modified: s.mtime.toISOString(),
        };
        if (it.isDirectory() && recurseInto.includes(it.name)) {
          entry.children = await listDir(full, { maxEntries: 100 });
        }
        out.push(entry);
      } catch {
        out.push({ name: it.name, error: "stat failed" });
      }
    }
    return {
      path: target,
      truncatedAt: items.length > maxEntries ? maxEntries : null,
      totalEntries: items.length,
      entries: out,
    };
  } catch (e) {
    return { path: target, error: e.message };
  }
}

async function buildZomboidPaths(activeServer) {
  const configured = activeServer?.zomboidDataPath || null;
  const inspection = configured ? inspectZomboidPath(configured) : null;
  let candidates = [];
  try {
    candidates = getCandidateZomboidPaths();
  } catch (e) {
    candidates = [{ _error: e.message }];
  }

  const root = configured;

  // 2026-09-04, god's finding in Charon's real bundle: installPath is not
  // always a directory. "Custom launcher" mode (operator ruling 2026-08-27,
  // custom-launcher-as-a-real-supported-mode-not-an-accident) legitimately
  // stores a .bat/.sh/.exe FILE path in installPath -- resolveLaunchMode()
  // is the shared, already-correct detector for this (serverManager.js's
  // own launch-mode selection uses it). Joining "logs" straight onto a
  // custom-launcher installPath produces a path like
  // "...\StartServer_CharonWorld.bat\logs" (ENOENT, and listDir(installPath)
  // itself would fail the same way trying to readdir a file) -- the
  // install DIRECTORY for a custom launcher is the folder the script lives
  // in, exactly the same relationship scanForPzPaths() already relies on
  // (a discovered installPaths entry is the folder containing the launcher
  // script it found alongside it).
  const { mode: launchMode } = resolveLaunchMode({
    installPath: activeServer?.installPath,
  });
  const installDir =
    launchMode === "custom" && activeServer?.installPath
      ? path.dirname(activeServer.installPath)
      : activeServer?.installPath || null;

  // The mod writes to Lua/panelbridge/<server>, from Build 42.23 on to its own
  // mod_storage folder. Both are listed: a leftover folder is a clue too.
  const bridgeFolder = bridgeFolderName(activeServer?.serverName);
  const bridgeRoot = root ? path.join(root, "Lua", "panelbridge") : null;
  const bridgeStorageRoot = bridgeRoot
    ? path.dirname(modStorageBridgePath(path.join(bridgeRoot, "default")))
    : null;
  const bridgeListing = { recurseInto: [bridgeFolder || "default"] };

  return {
    configuredPath: configured,
    installPath: activeServer?.installPath || null,
    inspection,
    candidates,
    listings: {
      root: await listDir(root),
      saves: root
        ? await listDir(path.join(root, "Saves"), {
            recurseInto: ["Multiplayer"],
          })
        : null,
      server: root ? await listDir(path.join(root, "Server")) : null,
      logs: root ? await listDir(path.join(root, "Logs")) : null,
      mods: root ? await listDir(path.join(root, "mods")) : null,
      workshop: root ? await listDir(path.join(root, "Workshop")) : null,
      panelBridge: await listDir(bridgeRoot, bridgeListing),
      panelBridgeModStorage: await listDir(bridgeStorageRoot, bridgeListing),
      install: installDir ? await listDir(installDir) : null,
      installLogs: installDir
        ? await listDir(path.join(installDir, "logs"))
        : null,
    },
  };
}

function sanitizeCommandHistoryEntry(entry) {
  if (!entry) return entry;
  const cloned = { ...entry };
  if (typeof cloned.command === "string") {
    // Mask anything that looks like an auth/password literal in raw RCON strings
    cloned.command = cloned.command.replace(
      /(password\s*[:=]\s*)\S+/gi,
      "$1••••",
    );
  }
  return cloned;
}

async function buildRecentEvents() {
  let serverEvents = [];
  let commandHistory = [];
  let playerLogs = [];
  let scheduleHistory = [];
  let bridgeLogs = [];

  try {
    const db = await getDb();
    serverEvents = (db?.data?.server_events || []).slice(0, 50);
    scheduleHistory = (db?.data?.schedule_history || []).slice(0, 50);
  } catch (e) {
    serverEvents = [{ _error: e.message }];
  }
  try {
    commandHistory = (await getCommandHistory(100)).map(
      sanitizeCommandHistoryEntry,
    );
  } catch (e) {
    commandHistory = [{ _error: e.message }];
  }
  try {
    playerLogs = await getPlayerLogs(null, 100);
  } catch (e) {
    playerLogs = [{ _error: e.message }];
  }
  try {
    bridgeLogs = await getBridgeLogs(100);
  } catch (e) {
    bridgeLogs = [{ _error: e.message }];
  }

  return {
    serverEvents,
    commandHistory,
    playerLogs,
    scheduleHistory,
    bridgeLogs,
  };
}

async function buildPerformanceHistory() {
  try {
    return await getPerformanceHistory(180); // up to 3h at 1-min samples
  } catch (e) {
    return { _error: e.message };
  }
}

async function buildDbStats() {
  try {
    const stats = await getDatabaseStats();
    return sanitizeForBundle(stats);
  } catch (e) {
    return { _error: e.message };
  }
}

function buildBridgeStatus() {
  try {
    const status = panelBridgeService?.getStatus?.() || null;
    if (!status) return { available: false };

    const enriched = { ...status };
    // Add mtimes of the IPC files for forensics
    if (status.bridgePath) {
      // Build 42 writes the mod's own files as <name>.json.txt.
      const probe = [
        path.join(status.bridgePath, "commands.json"),
        panelBridgeService.resolveModFile("results.json"),
        panelBridgeService.resolveModFile("status.json"),
      ];
      enriched.ipcFiles = {};
      for (const fp of probe) {
        const name = path.basename(fp);
        try {
          if (fs.existsSync(fp)) {
            const s = fs.statSync(fp);
            enriched.ipcFiles[name] = {
              exists: true,
              size: s.size,
              modified: s.mtime.toISOString(),
              ageSeconds: Math.round((Date.now() - s.mtimeMs) / 1000),
            };
          } else {
            enriched.ipcFiles[name] = { exists: false };
          }
        } catch (e) {
          enriched.ipcFiles[name] = { error: e.message };
        }
      }
    }
    return sanitizeForBundle(enriched);
  } catch (e) {
    return { _error: e.message };
  }
}

// The leaderboard as the bridge reports it, redacted like the page's "Copy
// diagnostics" (usernames, read times and counts; never the row id, which
// carries the SteamID), plus whether the panel is still asking for it
// itself. A support bundle must not wait on a hung bridge for long.
const LEADERBOARD_BUNDLE_TIMEOUT_MS = 10000;

async function buildLeaderboardDiagnostics() {
  const panelSampler = getLeaderboardSamplerStatus();
  try {
    if (!panelBridgeService?.isRunning || !panelBridgeService.isModConnected?.()) {
      return { available: false, reason: "PanelBridge is not connected", panelSampler };
    }
    const timedOut = { error: `No answer from PanelBridge within ${LEADERBOARD_BUNDLE_TIMEOUT_MS / 1000} s` };
    const result = await raceWithFallback(
      panelBridgeService
        .getLeaderboard({ source: "bundle" })
        .catch((error) => ({ error: error?.message || String(error) })),
      LEADERBOARD_BUNDLE_TIMEOUT_MS,
      timedOut,
    );
    if (!result?.success || !result.data) {
      return { available: false, reason: sanitizeError(result?.error || "Unexpected answer"), panelSampler };
    }
    return { available: true, ...redactLeaderboardDiagnostics(result.data), panelSampler };
  } catch (e) {
    return { _error: e.message, panelSampler };
  }
}

async function buildSftpDiagnostics(activeServer) {
  try {
    const allSettings = await getAllSettings();
    const settings = settingsForServer(allSettings, activeServer);
    const status = panelBridgeService?.getStatus?.() || {};
    const configured = Boolean(settings?.panelBridgeSftpEnabled);
    // Not part of getStatus(): kept on the service after a failed attempt.
    const lastSftpTransport = panelBridgeService?.lastSftpStatus || null;
    return sanitizeForBundle({
      // This and the rest: the active server's own connection.
      configured,
      waitingForItsServer: Boolean(unassignedConnectionView(allSettings)),
      host: settings?.panelBridgeSftpHost || null,
      port: settings?.panelBridgeSftpPort || null,
      username: settings?.panelBridgeSftpUsername || null,
      remotePath: settings?.panelBridgeSftpBridgePath || null,
      // The mod_storage twin of remotePath once the game writes there (42.23).
      remotePathInUse: panelBridgeService?.sftpTransport?.remoteRoot || null,
      activeTransport: status.transport || null,
      lastSftpTransport,
      fellBackToLocal:
        configured &&
        status.transport?.type !== "sftp" &&
        Boolean(lastSftpTransport),
    });
  } catch (e) {
    return { _error: e.message };
  }
}

async function buildProcessSnapshot() {
  return {
    title: process.title,
    versions: process.versions,
    features: process.features,
    resourceUsage:
      typeof process.resourceUsage === "function"
        ? process.resourceUsage()
        : null,
    activeRequests:
      typeof process._getActiveRequests === "function"
        ? process._getActiveRequests().length
        : null,
    activeHandles:
      typeof process._getActiveHandles === "function"
        ? process._getActiveHandles().length
        : null,
  };
}

async function buildNetworkInterfaces() {
  try {
    const ifaces = os.networkInterfaces();
    // Strip MAC + scopeid so we don't ship hardware identifiers
    const sanitized = {};
    for (const [name, addrs] of Object.entries(ifaces || {})) {
      sanitized[name] = (addrs || []).map((a) => ({
        address: a.address,
        family: a.family,
        internal: a.internal,
        cidr: a.cidr,
      }));
    }
    return sanitized;
  } catch (e) {
    return { _error: e.message };
  }
}

// Config values only, sanitized -- never a live discovery/test-connection
// call. Every other collector in this file is a local read (DB, settings,
// filesystem); making this one reach out to a third-party IdP would be the
// only network dependency in the whole bundle, adding unpredictable latency
// (or a timeout) to what is otherwise a fast, fully local diagnostic
// collection. There is also no PERSISTED "last test authentication
// succeeded" fact anywhere to report even if it did -- testOidcDiscovery()
// is stateless and returns its result only to the caller of Settings' own
// "Test connection" button; it is never written to the DB. clientSecret
// itself is never read out of the UI secret file here at all -- only
// whether OIDC is configured (which already requires it to be present) is
// reported, matching how every other secret in this bundle is presence-only.
async function buildOidcStatus() {
  try {
    const settings = await getOidcSettings();
    return {
      configured: isOidcConfigured(settings),
      issuerUrl: settings.issuerUrl || null,
      clientId: settings.clientId || null,
      clientSecretSet: Boolean(settings.clientSecret),
      redirectUri: settings.redirectUri || null,
      scope: settings.scope || null,
      providerName: settings.providerName || null,
      allowInsecureHttp: settings.allowInsecureHttp,
      // Which of the above are pinned by an environment variable (Docker/
      // systemd/compose) rather than editable through Settings -- an
      // operator asking "why won't my Settings edit stick" is a config-guard-
      // shaped support question this answers directly.
      envOverrides: getOidcEnvOverrides(),
    };
  } catch (e) {
    return { _error: e.message };
  }
}

// Which roles exist, what each grants, how many users hold each, and the
// username -> role mapping -- "why can this person not see X" was
// previously unanswerable from a bundle at all. Local usernames are not
// secret-shaped (no password/token/hash), so they pass sanitizeForBundle
// unchanged like every other non-credential field in this bundle; still
// worth a support reader knowing this bundle names local accounts, so the
// README says so explicitly.
async function buildRolesAndPermissions() {
  try {
    const [roles, users] = await Promise.all([
      listRolesWithMemberCounts(),
      authService.getUsers(),
    ]);
    return sanitizeForBundle({
      roles: roles.map((r) => ({
        id: r.id,
        name: r.name,
        isSeeded: Boolean(r.isSeeded),
        capabilities: r.capabilities || [],
        memberCount: r.memberCount,
      })),
      users: users.map((u) => ({ username: u.username, role: u.role, roleId: u.roleId })),
    });
  } catch (e) {
    return { _error: e.message };
  }
}

// curl is a RUNTIME dependency the World Map build-resolution path shipped
// on this now (see mapProxy.js's fetchViaCurl) -- a host missing it is
// probably this release's single most likely new support ticket, and until
// now a bundle had no way to tell us. `curl --version` is a cheap, local,
// no-network subprocess call (distinct from the discovery/tile fetches
// fetchViaCurl itself makes), so this stays consistent with every other
// collector being local-only.
function checkCurlAvailable() {
  return new Promise((resolve) => {
    execFile("curl", ["--version"], { timeout: 3000 }, (err, stdout) => {
      if (err) {
        resolve({
          available: false,
          reason: err.code === "ENOENT" ? "curl is not on PATH" : err.message,
        });
        return;
      }
      resolve({ available: true, version: stdout.split("\n")[0]?.trim() || null });
    });
  });
}

async function buildWorldMapDiagnostics() {
  try {
    const [curl, resolution] = await Promise.all([
      checkCurlAvailable(),
      Promise.resolve(getB42ResolutionStatus()),
    ]);
    return { curl, b42Resolution: resolution };
  } catch (e) {
    return { _error: e.message };
  }
}

// db.json's own write path (server/database/init.js) already tracks retry
// count / circuit-breaker state for exactly this "silent write failure"
// question -- getCircuitBreakerStatus() surfaces it read-only, no new
// tracking added here. writeFileAtomic (server/utils/fileWriteQueue.js,
// used for the INI/Lua config files, not db.json) has NO equivalent
// counters to report -- its retry path has nothing that persists across
// calls to read. Extending it to track that would mean editing a second
// file outside this task's boundary; noted in the report rather than done
// unasked.
function buildDbWriteHealth() {
  try {
    return getCircuitBreakerStatus();
  } catch (e) {
    return { _error: e.message };
  }
}

// Schedule/retention are already visible inside panel-config.json's
// settings (backupSchedule, backupMaxCount) -- this collector's actual job
// is the piece that ISN'T anywhere else yet: the recent run history.
// Failed runs are not structurally recorded (only a successful backup ever
// gets a record — see backupRecords.js's addBackupRecord), so a failure
// still only shows up in the raw admin-panel logs already in this bundle;
// documented as a known gap in the README rather than silently implied to
// be covered here.
async function buildBackupsSummary(req) {
  try {
    const backupService = req?.app?.get?.("backupService");
    const [settings, recent] = await Promise.all([
      backupService?.getSettings?.() ?? null,
      listBackupRecords({ limit: 20 }),
    ]);
    return sanitizeForBundle({ settings, recentRuns: recent });
  } catch (e) {
    return { _error: e.message };
  }
}

// support-bundle-2026-08-30: a real production report (Discord #bug_report,
// see hive/agents/god/research/discord-restart-etxtbsy-2026-08-30.md) was
// only diagnosable because of one decisive line -- a "Text file busy"
// .NET stack trace from DepotDownloader -- that a user happened to paste
// by hand from `docker logs`. None of the collectors above would have
// caught it -- not because every one of them scans the filesystem
// (bug hunt 2026-08-31: buildProcessSnapshot() is pure process-API,
// buildBridgeStatus()'s core comes from an in-memory getStatus(), and
// buildNetworkInterfaces() is an OS call, none of those touch disk --
// the false claim didn't change the conclusion below, only the reasoning
// for it) -- but because a container's stdout/stderr is not a file
// anywhere on disk regardless of source: it is owned by Docker's log
// driver (or, for a systemd/OpenRC managed lifecycle, by journald or
// whatever the service supervisor does with it), and none of this
// bundle's collectors -- file-based, in-memory, or OS-API -- reach it.
// A bundle generated at the moment of that report would not have
// contained the line that solved the case.
//
// Bounded the same way as every other raw-log collector in this bundle:
// last N lines, not the full history, so one chatty deployment can't
// balloon bundle size (DockerClient.getContainerLogs also enforces a hard
// byte cap independently of the line count, since `tail=` bounds lines,
// not bytes).
const SUPPORT_BUNDLE_LOG_TAIL_LINES = 500;

async function buildDockerContainerLogsText(activeServer) {
  const ref = activeServer?.dockerContainerName || activeServer?.dockerContainerId || null;
  if (!ref) {
    return "Docker container logs\n=====================\n\nNo Docker container is mapped to the active server -- skipped.\n";
  }
  const dockerClient = getDockerClient();
  if (!dockerClient?.enabled || !dockerClient.available) {
    return `Docker container logs\n=====================\n\nContainer "${ref}" is mapped to the active server, but Docker control is disabled or the Docker socket is unavailable on this panel host -- skipped.\n`;
  }
  const logs = await dockerClient.getContainerLogs(ref, {
    tail: SUPPORT_BUNDLE_LOG_TAIL_LINES,
  });
  if (logs == null) {
    return `Docker container logs\n=====================\n\nContainer "${ref}" is mapped to the active server, but its logs could not be fetched (not managed by this panel, or the Docker API call failed) -- skipped.\n`;
  }
  if (!logs.trim()) {
    return `Docker container logs\n=====================\nContainer: ${ref}\n\nFetched successfully -- no stdout/stderr history yet.\n`;
  }
  return `Docker container logs\n=====================\nContainer: ${ref}\nLast ${SUPPORT_BUNDLE_LOG_TAIL_LINES} lines, stdout+stderr, timestamps included.\n\n${logs}`;
}

// Mirrors linuxServiceLifecycle.js's own defaultExecFile() (systemctl/rc-
// service --user calls need XDG_RUNTIME_DIR set even when the panel process
// itself was started without a login session) rather than importing it --
// that function is private to a file this task does not own, and the logic
// is small and stable enough that duplicating it here is cheaper than
// widening that file's exported surface for one caller.
function execLinuxUserCommand(command, args, { timeoutMs = 8000 } = {}) {
  return new Promise((resolve) => {
    const uid = typeof process.getuid === "function" ? process.getuid() : null;
    const env = { ...process.env };
    if (!env.XDG_RUNTIME_DIR && Number.isInteger(uid)) {
      env.XDG_RUNTIME_DIR = `/run/user/${uid}`;
    }
    execFile(
      command,
      args,
      { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, env },
      (error, stdout, stderr) => {
        resolve({
          code: Number.isInteger(error?.code) ? error.code : error ? 1 : 0,
          stdout: String(stdout || ""),
          stderr: String(stderr || error?.message || ""),
        });
      },
    );
  });
}

async function buildManagedServiceLogsText(activeServer) {
  const provider = activeServer?.lifecycleProvider;
  if (!isManagedLifecycleProvider(provider)) {
    return "Managed service logs\n=====================\n\nThe active server is not running under a systemd/OpenRC managed lifecycle -- skipped.\n";
  }
  if (provider !== "systemd") {
    // OpenRC's supervise-daemon can be configured to log to a file, syslog,
    // or nowhere, and the destination is not tracked anywhere in this
    // panel today -- an honest, reported gap rather than a guessed command
    // that might silently return nothing (or someone else's logs) on a
    // real OpenRC host. Verify supervise-daemon's actual log destination
    // on a real system before adding a path here.
    return "Managed service logs\n=====================\n\nThe active server runs under OpenRC. This panel does not yet capture OpenRC service output here (supervise-daemon's log destination is not currently tracked) -- known gap, not fetched.\n";
  }
  if (process.platform !== "linux") {
    return "Managed service logs\n=====================\n\nsystemd lifecycle is Linux-only; this panel host is not Linux -- skipped.\n";
  }

  let serviceName;
  try {
    serviceName = getLifecycleServiceName(activeServer);
  } catch (e) {
    return `Managed service logs\n=====================\n\nCould not determine the systemd unit name: ${e.message}\n`;
  }
  const unit = `${serviceName}.service`;
  const result = await execLinuxUserCommand("journalctl", [
    "--user",
    "-u",
    unit,
    "--no-pager",
    "-n",
    String(SUPPORT_BUNDLE_LOG_TAIL_LINES),
  ]);
  if (result.code !== 0) {
    return `Managed service logs\n=====================\n\nCould not read the journal for systemd --user unit "${unit}": ${
      result.stderr.trim() || `journalctl exited ${result.code}`
    }\n`;
  }
  if (!result.stdout.trim()) {
    return `Managed service logs\n=====================\nUnit: ${unit}\n\nFetched successfully -- the journal has no entries for this unit yet.\n`;
  }
  return `Managed service logs\n=====================\nUnit: ${unit} (systemd --user)\nLast ${SUPPORT_BUNDLE_LOG_TAIL_LINES} lines.\n\n${result.stdout}`;
}

async function buildDiscordBotStatus(req) {
  try {
    const discordBot = req?.app?.get?.("discordBot");
    if (!discordBot?.getStatus) return { available: false };
    // getStatus() already excludes the token itself (only a `configured`
    // boolean) -- sanitizeForBundle is defense in depth, not the only guard.
    return sanitizeForBundle(discordBot.getStatus());
  } catch (e) {
    return { _error: e.message };
  }
}

function buildBundleReadme() {
  return [
    "# Project Zomboid Control Panel — Support Bundle",
    "",
    "## Where to look first",
    "",
    "1. `support-bundle-info.txt` — high-level summary, paths used.",
    "2. `system-info.json` — panel version, OS, RAM, disk free, whether the dedicated server process was running when this bundle was generated, and which UI language the browser reported when requesting this bundle (`uiLanguage`; \"not reported\" if the request didn't include it — never guessed).",
    "3. `panel-config.json` — sanitized settings + servers list (passwords/tokens masked). Also where backup schedule/retention and scheduled-task configuration live (`settings.backupSchedule`, `settings.backupMaxCount`, `scheduledTasks`).",
    "4. `zomboid-paths.json` — what the panel thinks the data/install paths are, all probed candidates, and dir listings of `Saves/`, `Saves/Multiplayer/`, `Server/`, `Logs/`, etc.",
    "5. `bridge-status.json` — PanelBridge connection, IPC file ages, and active transport.",
    "6. `sftp-diagnostics.json` — sanitized remote SFTP configuration and the last SFTP attempt, including failures after local fallback.",
    "7. `recent-events.json` — last server starts/stops, RCON commands, player join/leave, scheduled task runs (`scheduleHistory` is the last-result history for scheduler entries).",
    "8. `db-stats.json` — record counts per collection.",
    "9. `performance-history.json` — recent CPU/RAM samples.",
    "10. `environment.txt` — relevant env vars (secrets show as `<set>`/`<unset>` only).",
    "11. `network-interfaces.json` — local IPs (no MACs).",
    "12. `process.json` — process flags, versions, active handle counts.",
    "13. `server-config-summary.json` — sanitized effective server settings, mod/map lists, sandbox integrity, and whether the Mods/WorkshopItems lists are the same length (a mismatch is a cheap signal of an unresolved mod).",
    "14. `sandbox-options-diagnostics.json` — PZ/PanelBridge versions, sandbox-option exception signatures and excerpts, triggering action counts, configured mods, and installed mod.info/sandbox-option metadata.",
    "15. `pz-build-info.json` — installed Project Zomboid branch and Steam build ID.",
    "16. `oidc-status.json` — whether SSO is configured, issuer/client/redirect/scope, which fields are pinned by an env var, and whether a client secret is set (never its value). No live IdP check — see the file's own notes.",
    "17. `roles-and-permissions.json` — every role, what it grants, how many/which local users hold it. Start here for \"why can't this person see X\".",
    "18. `world-map-diagnostics.json` — whether `curl` is present on this host (a missing one is the most likely new World Map support ticket this release) and the resolved B42 tile-build source/directory/reason.",
    "19. `db-write-health.json` — db.json's write circuit-breaker state and retry count. Does NOT cover config-file (INI/Lua) writes — see the file's own notes for why.",
    "20. `backups-summary.json` — the last 20 backup runs. Only successful runs are recorded; a failed scheduled backup shows up in `admin-panel/error.log` instead, not here.",
    "21. `discord-bot-status.json` — connected or not, which guild/channel/mod-role it's wired to, and the last start failure if any (token presence only, never the value).",
    "22. `leaderboard-diagnostics.json` — the PanelBridge leaderboard: bridge version, last sweep, store resets, per-player reads and a bounded `killAudit` of baselines, counter jumps, resets, deaths and new lives, with before/after totals. Never the row id (it carries the SteamID); other names a row was seen under are only counted. `panelSampler` says whether the panel still asks for it itself (bridges up to 1.7.73), and `bridgeLacksLeaderboard` when the bridge predates getLeaderboard (before 1.7.69).",
    "",
    "## Then the raw logs",
    "",
    "Each folder holds its newest logs from the last 7 days, within a size limit, and a long file keeps only its start and end. `support-bundle-info.txt` counts the files left out.",
    "",
    "- `admin-panel/` — `combined.log`, `error.log` from the panel itself.",
    "  Grep for `ERROR`, `rejection`, `ECONN`, `EACCES`, `Failed to`.",
    "- `zomboid-server/` — `server-console.txt` and runtime logs from PZ.",
    "  Grep for `ERROR`, `Exception`, `Object tried to call nil`, `Stack trace`.",
    "- `zomboid-install/` — connection/workshop/system logs from the install side.",
    "- `crash-logs/` — Java/JVM crash dumps (`hs_err_pid*.log`) and matching error logs.",
    "- `docker-container-logs.txt` — last 500 lines of the mapped Docker container's own stdout/stderr (only if the active server is Docker-managed and Docker control is on). This is the ONLY place an early startup crash from a container's own entrypoint script, or a JVM that died before writing its own log file, ever shows up -- none of the filesystem-scanning logs above can see it. Says why it's missing when it is (not mapped, Docker control off, socket unavailable, fetch failed).",
    "- `managed-service-logs.txt` — last 500 lines from `journalctl --user` for a systemd-managed server (same reasoning as the Docker file, for a systemd `--user` unit instead of a container). OpenRC-managed servers are a known, reported gap here -- supervise-daemon's log destination is not currently tracked by this panel.",
    "",
    "Every raw log is scanned for configured credentials and recognizable formats, including first-run setup output, authorization headers, cookies, game password commands, Discord tokens and Steam API keys. Structured results also mask fields such as passwords, tokens and recovery codes. The process report includes only the argument count.",
    "",
    "**Review this bundle before sharing it.** Logs, filenames and diagnostics can contain player names, IP addresses, paths, chat text and credentials that the panel cannot recognize. Remove sensitive entries and share the smallest set of files needed for support.",
    "",
    "## What is NOT in this bundle",
    "",
    "- Plaintext RCON / Discord / Steam / OIDC client secret credentials (masked or presence-only).",
    "- Full environment variable values (only allow-listed keys show values).",
    "- MAC addresses (network interfaces list IPs only).",
    "- The LowDB file itself (`db.json`) — only sanitized excerpts.",
    "- A guarantee that the raw logs contain nothing sensitive beyond the credential shapes described above — see the warning in that section.",
    "- Whether a config edit is still waiting on a restart to take effect. The panel computes that live per-request and never stores it — `system-info.json`'s `serverProcess` (was the server running right now) is the closest fact actually available.",
    "- A record of the OIDC \"Test connection\" button's last result, or a live check against the identity provider run while building this bundle — `oidc-status.json` reports configuration only.",
    "- Failed backup attempts as structured data (only successful runs are recorded) — check `admin-panel/error.log` for those.",
    "- Retry/failure counters for config-file (INI/Lua) writes specifically — only db.json's own write health is tracked today.",
    "- OpenRC service output (`managed-service-logs.txt` reports this explicitly rather than guessing at a log path).",
    "",
    "Generated by ZomboidControlPanel — see https://github.com/fpsacha/zomboid-control-panel",
    "",
  ].join("\n");
}

async function buildBundleDiagnostics(activeServer, req, knownSecrets = []) {
  // Run all collectors in parallel — each one is wrapped so a single failure
  // doesn't kill the whole bundle.
  const wrap = async (name, fn, sanitize = sanitizeForBundle) => {
    try {
      // Apply the same final pass to every collector, including a partial
      // result with its own _error field or a user-supplied display name.
      return [name, sanitize(await fn(), knownSecrets)];
    } catch (e) {
      return [name, { _error: redactRawLogText(e?.message || String(e), knownSecrets) }];
    }
  };

  const serverManager = req?.app?.get?.("serverManager") || null;
  const rconService = req?.app?.get?.("rconService") || null;
  const uiLanguage = resolveReportedUiLanguage(req);

  const results = await Promise.all([
    wrap("system-info.json", () => buildSystemInfo(activeServer, serverManager, uiLanguage, rconService)),
    wrap("panel-config.json", () => buildPanelConfig(activeServer)),
    wrap("zomboid-paths.json", () => buildZomboidPaths(activeServer)),
    wrap("recent-events.json", () => buildRecentEvents()),
    wrap("performance-history.json", () => buildPerformanceHistory()),
    wrap("db-stats.json", () => buildDbStats()),
    wrap("bridge-status.json", async () => buildBridgeStatus()),
    wrap("leaderboard-diagnostics.json", () => buildLeaderboardDiagnostics()),
    wrap("sftp-diagnostics.json", () => buildSftpDiagnostics(activeServer)),
    wrap("process.json", () => buildProcessSnapshot()),
    wrap("network-interfaces.json", () => buildNetworkInterfaces()),
    wrap("server-config-summary.json", () => buildServerConfigSummary(activeServer)),
    wrap("sandbox-options-diagnostics.json", () =>
      buildSandboxOptionsDiagnostics(activeServer, knownSecrets),
    ),
    wrap("pz-build-info.json", () => buildPzBuildInfo(activeServer)),
    wrap("oidc-status.json", () => buildOidcStatus()),
    wrap("roles-and-permissions.json", () => buildRolesAndPermissions()),
    wrap("world-map-diagnostics.json", () => buildWorldMapDiagnostics()),
    wrap("db-write-health.json", async () => buildDbWriteHealth()),
    wrap("backups-summary.json", () => buildBackupsSummary(req)),
    wrap("discord-bot-status.json", () => buildDiscordBotStatus(req)),
    // SECURITY (2026-10-20): these are combined.log's newest lines, so they
    // get the redaction combined.log gets in this bundle
    // (createRedactingLogStream). They used to go in as they were logged.
    // Structured messages are serialized after redaction. Do not run the
    // command patterns again on the resulting JSON with escaped quotes.
    wrap("in-memory-log-buffer.json", () => logBuffer.slice(-MAX_BUFFER_SIZE), (entries, secrets) => ({
      total: entries.length,
      entries: entries.map((entry) => redactLogBufferEntry(entry, secrets)),
    })),
  ]);

  const files = [
    { name: "README.md", content: buildBundleReadme() },
    {
      name: "environment.txt",
      content: redactRawLogText(
        await buildEnvironmentReport().catch((e) => `# error: ${e.message}\n`),
        knownSecrets,
      ),
    },
    {
      name: "docker-container-logs.txt",
      content: redactRawLogText(
        await buildDockerContainerLogsText(activeServer).catch(
          (e) => `# error: ${e.message}\n`,
        ),
        knownSecrets,
      ),
    },
    {
      name: "managed-service-logs.txt",
      content: redactRawLogText(
        await buildManagedServiceLogsText(activeServer).catch(
          (e) => `# error: ${e.message}\n`,
        ),
        knownSecrets,
      ),
    },
  ];
  for (const [name, value] of results) {
    files.push({ name, content: JSON.stringify(value, null, 2) });
  }
  return files;
}

async function getSupportBundleEntries() {
  const paths = getDataPaths();
  const activeServer = await getActiveServer().catch(() => null);
  const settings = await getAllSettings().catch(() => ({}));

  const installRoot = await resolveSearchRoot(activeServer?.installPath || "");
  const serverPathRoot = await resolveSearchRoot(activeServer?.serverPath || "");
  const steamcmdRoot = await resolveSearchRoot(settings?.steamcmdPath || "");
  const zomboidDataRoot = await resolveSearchRoot(
    activeServer?.zomboidDataPath || "",
  );

  const entries = [];
  const seenFiles = new Set();
  const collectionReports = [];
  const scan = async (root, matcher, archivePrefix, options = {}) => {
    const result = await collectBundleFilesFromDir(
      root,
      matcher,
      archivePrefix,
      entries,
      seenFiles,
      options,
    );
    collectionReports.push({
      root,
      archivePrefix,
      ...result,
      maxDepth: options.maxDepth ?? 0,
      maxFiles: options.maxFiles ?? 500,
    });
  };

  await scan(
    paths.logsDir,
    (name) => SUPPORT_LOG_FILE_RE.test(name) && !name.startsWith("."),
    "admin-panel",
    { maxDepth: 2, maxFiles: 200, maxBytes: BUNDLE_MAIN_LOG_MAX_BYTES },
  );

  await scan(
    zomboidDataRoot,
    (name) => SUPPORT_LOG_FILE_RE.test(name),
    "zomboid-server/root",
    {
      maxDepth: 1,
      maxFiles: 500,
      maxBytes: BUNDLE_MAIN_LOG_MAX_BYTES,
      skipDirectories: [
        "backups",
        "lua",
        "map",
        "maps",
        "mods",
        "saves",
        "workshop",
      ],
    },
  );

  await scan(
    zomboidDataRoot ? path.join(zomboidDataRoot, "Logs") : null,
    (name) => SUPPORT_LOG_FILE_RE.test(name),
    "zomboid-server/Logs",
    { maxDepth: 3, maxFiles: 1000, maxBytes: BUNDLE_MAIN_LOG_MAX_BYTES, within: zomboidDataRoot },
  );

  await scan(
    installRoot ? path.join(installRoot, "logs") : null,
    (name) => SUPPORT_LOG_FILE_RE.test(name),
    "zomboid-install/logs",
    { maxDepth: 3, maxFiles: 1000, within: installRoot },
  );

  await scan(
    installRoot ? path.join(installRoot, "steamapps", "logs") : null,
    (name) => SUPPORT_LOG_FILE_RE.test(name),
    "zomboid-install/steamapps-logs",
    { maxDepth: 3, maxFiles: 1000, within: installRoot },
  );

  await scan(
    steamcmdRoot ? path.join(steamcmdRoot, "logs") : null,
    (name) => SUPPORT_LOG_FILE_RE.test(name),
    "steamcmd/logs",
    { maxDepth: 3, maxFiles: 1000, within: steamcmdRoot },
  );

  const alternateServerRoots = [serverPathRoot].filter(
    (root) => root && root.toLowerCase() !== installRoot?.toLowerCase(),
  );
  for (const root of alternateServerRoots) {
    await scan(
      root,
      (name) => SUPPORT_LOG_FILE_RE.test(name),
      "zomboid-server/alternate-root",
      { maxDepth: 1, maxFiles: 500 },
    );
    await scan(
      path.join(root, "logs"),
      (name) => SUPPORT_LOG_FILE_RE.test(name),
      "zomboid-server/alternate-logs",
      { maxDepth: 3, maxFiles: 1000, within: root },
    );
  }

  await scan(
    installRoot,
    (name) => CRASH_FILE_RE.test(name),
    "crash-logs/install-root",
    { maxDepth: 2, maxFiles: 100 },
  );

  await scan(
    installRoot ? path.join(installRoot, "logs") : null,
    (name) => CRASH_FILE_RE.test(name),
    "crash-logs/install-logs",
    { maxDepth: 3, maxFiles: 200, within: installRoot },
  );

  await scan(
    zomboidDataRoot,
    (name) => CRASH_FILE_RE.test(name),
    "crash-logs/server-root",
    { maxDepth: 2, maxFiles: 200 },
  );

  await scan(
    zomboidDataRoot ? path.join(zomboidDataRoot, "Logs") : null,
    (name) => CRASH_FILE_RE.test(name),
    "crash-logs/server-logs",
    { maxDepth: 3, maxFiles: 200, within: zomboidDataRoot },
  );

  return {
    entries,
    activeServer,
    collectionReports,
    sources: {
      panelLogsDir: paths.logsDir,
      installRoot,
      serverPathRoot,
      steamcmdRoot,
      zomboidDataRoot,
    },
  };
}

// List available log files
router.get("/logs/files", requirePermission("diagnostics.manage"), async (req, res) => {
  try {
    const paths = getDataPaths();
    const logsDir = paths.logsDir;

    try {
      await fs.promises.access(logsDir);
    } catch (e) {
      log.debug(`Logs directory not accessible (${logsDir}): ${e.message}`);
      return res.json({ files: [] });
    }

    const files = await getAvailableLogFiles(logsDir);

    res.json({ files });
  } catch (error) {
    log.error(`Failed to list log files: ${error.message}`);
    res.status(500).json({ error: sanitizeError(error.message) });
  }
});

// pipeline(), not pipe(): it closes the file when the client leaves early.
function sendLogFile(handle, res) {
  pipeline(handle.createReadStream(), res, (err) => {
    if (err && err.code !== "ERR_STREAM_PREMATURE_CLOSE") {
      log.error(`Log file read error: ${err.message}`);
    }
  });
}

// Download combined log file
router.get("/logs/download", requirePermission("diagnostics.manage"), async (req, res) => {
  try {
    const paths = getDataPaths();
    const logsPath = path.join(paths.logsDir, "combined.log");

    if (!fs.existsSync(logsPath)) {
      return res.status(404).json({ error: "Log file not found" });
    }

    res.setHeader("Content-Type", "text/plain");
    res.setHeader("Content-Disposition", "attachment; filename=combined.log");

    sendLogFile(await fs.promises.open(logsPath, "r"), res);
  } catch (error) {
    log.error(`Failed to download logs: ${error.message}`);
    res.status(500).json({ error: sanitizeError(error.message) });
  }
});

// Download all log files as a zip archive
router.get("/logs/download-zip", requirePermission("diagnostics.manage"), async (req, res) => {
  try {
    log.info("GET /logs/download-zip");

    // A client that leaves early closes only the response: stop the archive
    // and close every log still waiting for its turn.
    const entryStreams = [];
    let archive = null;
    res.on("close", () => {
      if (res.writableFinished) return;
      archive?.abort();
      for (const stream of entryStreams) stream.destroy();
    });

    const { entries, activeServer, sources, collectionReports } =
      await getSupportBundleEntries();
    if (entries.length === 0) {
      return res.status(404).json({ error: "No support logs found" });
    }

    const knownSecrets = await collectBundleKnownSecrets().catch(() => []);
    if (res.destroyed) return;

    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    const archiveName = `pz-support-bundle-${timestamp}.zip`;

    res.setHeader("Content-Type", "application/zip");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${archiveName}"`,
    );

    archive = new ZipArchive({
      zlib: { level: 6 },
    });

    archive.on("warning", (error) => {
      log.warn(`Log zip warning: ${error.message}`);
    });

    const handleArchiveFailure = (error) => {
      log.error(`Failed to create log archive: ${error.message}`);
      if (!res.headersSent) {
        res.status(500).json({ error: "Failed to create log archive" });
      } else {
        res.destroy(error);
      }
    };
    archive.on("error", handleArchiveFailure);

    archive.pipe(res);

    const manifest = [
      "Project Zomboid Control Panel Support Bundle",
      `Generated: ${new Date().toISOString()}`,
      `Active Server: ${activeServer?.name || activeServer?.serverName || "Not configured"}`,
      `Panel Logs Dir: ${sources.panelLogsDir || "n/a"}`,
      `Zomboid Data Dir: ${sources.zomboidDataRoot || "n/a"}`,
      `Install Dir: ${sources.installRoot || "n/a"}`,
      `Included Files: ${entries.length}`,
      `Scanned Roots: ${collectionReports.filter((report) => report.root).length}`,
      "",
      "WARNING: This bundle contains real logs. Known credential shapes",
      "(RCON/join/SFTP passwords, the Discord bot token, the Steam Web API",
      "key) are redacted, but that is not a promise of safety -- review the",
      "contents yourself before sharing this bundle outside your team. See",
      "README.md for exactly what is and isn't scrubbed.",
      "",
      "Contents:",
      "- admin-panel: panel combined/error logs",
      "- zomboid-server: server-console and runtime logs",
      "- zomboid-install: install-side connection/workshop/system logs",
      "- steamcmd: SteamCMD download/update logs when the configured path is available",
      "- crash-logs: matching crash/error dump files",
      "- docker-container-logs.txt / managed-service-logs.txt: container/service stdout+stderr for a Docker- or systemd-managed server (see README.md)",
      "",
      "Log scan results:",
      ...collectionReports
        .filter((report) => report.root)
        .map(
          (report) =>
            `- ${report.archivePrefix}: ${report.addedFiles} file(s), ${report.skippedFiles} older or larger left out, ${report.visitedDirectories} directorie(s) visited, depth ${report.maxDepth}`,
        ),
    ].join("\n");

    archive.append(redactRawLogText(manifest, knownSecrets), { name: "support-bundle-info.txt" });

    for (const entry of entries) {
      // The scan listed regular files only; a link, FIFO or hard link
      // swapped in at the name since (crash logs sit in a folder another OS
      // account may own) is left out instead of followed or waited on.
      const handle = await openBundleEntry(entry);
      if (!handle) {
        log.warn(`Support bundle: left out ${entry.archivePath}, changed since the scan`);
        continue;
      }
      if (res.destroyed) {
        await handle.close();
        return;
      }
      // pipe() does not forward 'error' from source to destination -- the
      // raw read stream needs its own handler or a rotated/deleted/unreadable
      // log file crashes the whole process instead of failing this request
      // (same convention as backupService.js's restore-extraction path).
      const entryStream = handle.createReadStream();
      entryStreams.push(entryStream);
      entryStream.on("error", handleArchiveFailure);
      archive.append(entryStream.pipe(createRedactingLogStream(knownSecrets)).pipe(createTrimmingLogStream()), {
        name: entry.archivePath,
      });
    }

    // ── Diagnostic JSON files (best-effort; collectors never throw) ──
    try {
      const diagnostics = await buildBundleDiagnostics(activeServer, req, knownSecrets);
      if (res.destroyed) return;
      for (const f of diagnostics) {
        archive.append(f.content, { name: f.name });
      }
      log.info(
        `Support bundle: appended ${diagnostics.length} diagnostic files + ${entries.length} log files`,
      );
    } catch (diagErr) {
      log.warn(`Support bundle diagnostics failed: ${diagErr.message}`);
      archive.append(
        redactRawLogText(`Diagnostic collection failed: ${diagErr.message}\n`, knownSecrets),
        { name: "diagnostics-error.txt" },
      );
    }

    archive.finalize();
  } catch (error) {
    log.error(`Failed to download log archive: ${error.message}`);
    res.status(500).json({ error: sanitizeError(error.message) });
  }
});

// Download specific log file by name
router.get("/logs/download/:filename", requirePermission("diagnostics.manage"), async (req, res) => {
  try {
    const paths = getDataPaths();
    const filename = req.params.filename;
    log.info(`GET /logs/download/${filename}`);

    // Security: prevent path traversal
    if (
      typeof filename !== "string" ||
      filename.includes("..") ||
      /[/\\:\0]/.test(filename)
    ) {
      return res.status(400).json({ error: "Invalid filename" });
    }

    // Only a log file the listing shows: the logs folder is configurable,
    // and a name check alone served any file in it (jwt.secret, db.json).
    const handle = await openListedLogFile(paths.logsDir, filename);
    if (!handle) {
      return res.status(404).json({ error: "Log file not found" });
    }

    res.setHeader("Content-Type", "text/plain");
    const safeFilename = filename.replace(/["\r\n]/g, "");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${safeFilename}"`,
    );

    sendLogFile(handle, res);
  } catch (error) {
    log.error(`Failed to download log file: ${error.message}`);
    res.status(500).json({ error: sanitizeError(error.message) });
  }
});

// Clear in-memory log buffer
router.post("/logs/clear", requirePermission("diagnostics.manage"), async (req, res) => {
  try {
    log.info("POST /logs/clear");
    logBuffer.length = 0;
    res.json({ success: true, message: "Log buffer cleared" });
  } catch (error) {
    res.status(500).json({ error: sanitizeError(error.message) });
  }
});

// Update data paths (database and logs location)
router.post("/paths", requirePermission("diagnostics.manage"), async (req, res) => {
  try {
    const { dataDir, logsDir, moveFiles } = req.body;

    if (!dataDir && !logsDir) {
      return res
        .status(400)
        .json({ error: "At least one path must be provided" });
    }

    // Validate path format and length
    if (dataDir && (typeof dataDir !== "string" || dataDir.length > 500)) {
      return res.status(400).json({ error: "Invalid data directory path" });
    }
    if (logsDir && (typeof logsDir !== "string" || logsDir.length > 500)) {
      return res.status(400).json({ error: "Invalid logs directory path" });
    }

    // The panel's own data/logs directory must never overlap a configured
    // PZ server's install or save location -- moving the database into a
    // live PZ install (or vice versa) is exactly the kind of "wrong, not
    // just unwritable" target that passes a plain writability check.
    const configuredServers = await getServers();
    const extraBlockedPaths = configuredServers
      .flatMap((server) => {
        const { launcherPath } = resolveLaunchMode(server);
        const launchDir = launcherPath ? path.dirname(launcherPath) : server.serverPath;
        return [server.installPath, launchDir, server.zomboidDataPath];
      })
      .filter((p) => typeof p === "string" && p.trim());
    // The HTTPS key and certificate: the logs folder (served file by file
    // below) must not hold them.
    const settings = (await getAllSettings()) || {};
    const secretPaths = [settings.httpsKeyPath, settings.httpsCertPath].filter(
      (p) => typeof p === "string" && p.trim(),
    );

    // 2026-08-27: moveFiles now defaults to false, not true. It used to be
    // `moveFiles !== false`, so a request naming a new dataDir with no
    // moveFiles key at all silently moved db.json and every *.secret file
    // -- the destructive option by omission, not by choice. Debug.tsx (the
    // only real caller) always sends this explicitly, so this costs the
    // UI nothing.
    const result = await setDataPaths(
      { dataDir, logsDir },
      moveFiles === true,
      { extraBlockedPaths, secretPaths },
    );

    if (result.success) {
      // What changes before the restart must reach the copy too.
      if (result.filesMoved?.data) await followMovedDatabase();
      log.info(
        `Data paths updated - Data: ${result.paths.dataDir}, Logs: ${result.paths.logsDir}`,
      );
      res.json({
        success: true,
        message:
          "Paths updated successfully. Restart the application to apply changes.",
        paths: result.paths,
        filesMoved: result.filesMoved,
        requiresRestart: true,
      });
    } else {
      // setDataPaths()'s coded refusals (utils/paths.js); the rest are
      // self-contained English validation text.
      const code = [
        ErrorCode.FOLDER_NETWORK_SHARE_REFUSED,
        ErrorCode.PANEL_DATA_FOLDER_REFUSED,
        ErrorCode.PANEL_PATHS_FIXED_IN_CONTAINER,
      ].includes(result.code)
        ? result.code
        : undefined;
      res.status(400).json({ error: result.error, ...(code ? { code } : {}) });
    }
  } catch (error) {
    log.error(`Failed to update paths: ${error.message}`);
    res.status(500).json({ error: sanitizeError(error.message) });
  }
});

// Health check with details
router.get("/health", requirePermission("diagnostics.manage"), async (req, res) => {
  try {
    const rconService = req.app.get("rconService");
    const serverManager = req.app.get("serverManager");
    const modChecker = req.app.get("modChecker");
    const serverState = await getActiveServerState(
      await getActiveServer().catch(() => null),
      serverManager,
      rconService,
    );

    res.json({
      status: "ok",
      timestamp: new Date().toISOString(),
      services: {
        rcon: {
          connected: rconService?.isConnected?.() || false,
          host: rconService?.config?.host || "not configured",
        },
        server: {
          running: serverState.running,
          scanFailed: serverState.scanFailed,
        },
        modChecker: {
          running: modChecker?.isRunning || false,
          interval: modChecker?.checkInterval || 0,
        },
      },
      // heapLimit is the real V8 ceiling (what --max-old-space-size controls);
      // heapTotal is just the currently-allocated segment size, which grows
      // on demand and is not a meaningful "how close to OOM" signal on its
      // own — see the runtime.heap diagnostic check for why.
      memory: {
        ...process.memoryUsage(),
        heapLimit: v8.getHeapStatistics().heap_size_limit,
      },
      uptime: process.uptime(),
    });
  } catch (error) {
    res.status(500).json({
      status: "error",
      error: sanitizeError(error.message),
      timestamp: new Date().toISOString(),
    });
  }
});

// ============================================
// Smart Diagnostics
// ============================================
//
// Runs ~25 health checks across services, paths, storage, and updates.
// Each check returns:
//   { id, label, status, message, hint?, category, severity }
// status: 'ok' | 'warn' | 'fail' | 'info' | 'skip'
// severity: 'critical' | 'warning' | 'info'
//
// The frontend renders this as a checklist with green/amber/red icons and
// per-check fix hints.

const DIAG_CATEGORIES = {
  services: { label: "Core Services", order: 1 },
  bridge: { label: "PanelBridge IPC", order: 2 },
  server: { label: "Active Server", order: 3 },
  storage: { label: "Storage & Database", order: 4 },
  runtime: { label: "Runtime & Memory", order: 5 },
  updates: { label: "Updates", order: 6 },
};

function diagOk(id, label, message, extras = {}) {
  return { id, label, status: "ok", message, severity: "info", ...extras };
}
function diagFail(id, label, message, extras = {}) {
  return {
    id,
    label,
    status: "fail",
    message,
    severity: "critical",
    ...extras,
  };
}
function diagWarn(id, label, message, extras = {}) {
  return { id, label, status: "warn", message, severity: "warning", ...extras };
}
function diagInfo(id, label, message, extras = {}) {
  return { id, label, status: "info", message, severity: "info", ...extras };
}
function diagSkip(id, label, message, extras = {}) {
  return { id, label, status: "skip", message, severity: "info", ...extras };
}

// GET /diagnostics's server.process check picks one of these 5 modes.
// remoteRconOnly already treats "no local process is visible" as an
// EXPECTED condition, not a fault, for a remote-SFTP server with no local
// paths at all -- skip-with-note, not a warning. docker-local/docker-managed
// is the same condition for the same underlying reason (GH#114 / 2026-09-01
// Discord split-container report: PZ runs as PID 1 of a *different*
// container, so this page's local scan can never see it either) -- the gap
// was that the exemption enumerated one topology and not the other, not a
// question of what the check should mean. The RCON/PanelBridge checks
// elsewhere on this same page still run and reflect real, live status; this
// row alone would otherwise show a false "Server process not running"
// warning to precisely the operator troubleshooting that exact confusion.
//
// Pure decision only, no diagOk/diagWarn/diagSkip call inside -- those stay
// literal, inline calls in the /diagnostics handler below (see this call
// site's own comment), where diagnosticsCheckRegistry.test.js's
// self-enforcing locale-completeness scanner needs to find them as such:
// it regex-scans the route handler's own source text for
// diag(Ok|Fail|Warn|Skip|Info)("server.process", ...) literals, so an id
// registered as translated (KNOWN_TRANSLATED_IDS) whose calls moved behind
// an opaque helper function reads to that scanner as REMOVED, not relocated.
export function resolveServerProcessCheckMode({
  remoteRconOnly,
  dockerManagedProvider,
  serverRunning,
}) {
  if (remoteRconOnly) return "remote";
  if (dockerManagedProvider) return "docker";
  if (serverRunning === null) return "unknown";
  return serverRunning ? "running" : "stopped";
}

// Per-ID triage for the mods.resolved check below -- classifies WHY a single
// Mods= entry doesn't resolve instead of leaving the operator with a bare
// list. Levenshtein distance, standard DP over two rolling rows (no need to
// keep the full matrix -- only ever compare against the previous row).
export function levenshteinDistance(a, b) {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  let curr = new Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[b.length];
}

// A near-miss typo of a mod ID that's already resolving (installed via
// Workshop or local). Threshold scales gently with length so a single
// character slip in a long ID like RepairAnyClothesSearchModeAPI41 still
// counts as "near" without a short ID like "Ok" matching half the mod list.
// A pure case difference is treated as distance 1 regardless of length --
// PZ mod IDs are case-sensitive on Linux, but a pasted ID that only differs
// by case is still almost certainly meant to be the same mod.
export function findNearMissTypo(modId, candidateNames) {
  let best = null;
  let bestDistance = Infinity;
  const threshold = Math.max(2, Math.floor(modId.length * 0.1));
  for (const candidate of candidateNames) {
    if (candidate === modId) continue;
    const distance =
      candidate.toLowerCase() === modId.toLowerCase()
        ? 1
        : levenshteinDistance(modId, candidate);
    if (distance <= threshold && distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}

// Classifies each unresolved Mods= entry into exactly one cause. Order
// matters: after PanelBridge's own entry (below), a typo match is checked
// first because it's the most specific,
// actionable signal -- an entry that's ALSO true (loosely) because a
// download happens to be running elsewhere shouldn't hide a clean typo fix.
// "stillDownloading" and "workshopNotOnDisk" are deliberately coarse (whole-
// batch signals, not per-ID): there is no on-disk data that ties an
// unresolved mod ID to a specific not-yet-downloaded Workshop item before
// that item's mod.info actually exists on disk, so this doesn't pretend to
// know more than it does.
//
// PanelBridge's own Mods= entry (BRIDGE_MOD_ID) stays out of the typo match
// both ways. The id is four characters, so the length-scaled threshold (two
// edits, or any case-only difference) paired it with unrelated short ids: a
// bridge item Steam hadn't delivered yet read as a typo of an installed "ZCP"
// or "zcpb", with a one-click "Use" in Server Config that swapped the bridge
// out of Mods=, and an operator's unresolved "ZCP" was "corrected" to the
// bridge. The panel writes that entry itself, and Settings › PanelBridge
// (and the server.bridgeMod check) knows whether the item has downloaded,
// so the entry gets its own cause that points there.
export function triageUnresolvedMods(
  unresolvedMods,
  installedModNames,
  { steamOperationActive, anyWorkshopMissingFromDisk },
) {
  const typoCandidates = [...installedModNames].filter(
    (name) => name !== BRIDGE_MOD_ID,
  );
  return unresolvedMods.map((modId) => {
    if (modId === BRIDGE_MOD_ID) return { modId, cause: "panelBridge" };
    const suggestion = findNearMissTypo(modId, typoCandidates);
    if (suggestion) return { modId, cause: "typo", suggestion };
    if (steamOperationActive) return { modId, cause: "stillDownloading" };
    if (anyWorkshopMissingFromDisk)
      return { modId, cause: "workshopNotOnDisk" };
    return { modId, cause: "absent" };
  });
}

async function pathExistsAsync(p) {
  if (!p) return false;
  try {
    await fs.promises.access(p);
    return true;
  } catch {
    return false;
  }
}

async function pathWritableAsync(p) {
  if (!p) return false;
  try {
    await fs.promises.access(p, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

// scanWorkshopFailures() lives in utils/workshopLogScan.js now, next to the
// PanelBridge Workshop start-failure scanner that reads the same log tail;
// re-exported here so existing callers and tests keep importing it from
// this route module unchanged.
export { scanWorkshopFailures };

// Generic crash scanner. Tail server-console.txt and report the most
// recent fatal symptom (OOM, main-thread exception, FATAL log line).
// Returns null when nothing notable is in the tail. Exported for direct
// testing -- see scanWorkshopFailures's own comment (utils/workshopLogScan.js) for why.
export async function scanRecentCrash(zPath) {
  if (!zPath) return null;
  const logPath = path.join(zPath, "server-console.txt");
  const MAX_TAIL = 256 * 1024;
  let stat;
  let text = "";
  let fd;
  try {
    // Opened first and checked through the descriptor (see readTailText): a
    // FIFO at this name can't block the open.
    fd = await fs.promises.open(logPath, SCAN_READ_FLAGS);
    stat = await fd.stat();
    if (!stat.isFile() || stat.size === 0) return null;
    const start = Math.max(0, stat.size - MAX_TAIL);
    const length = stat.size - start;
    const buf = Buffer.alloc(length);
    await fd.read(buf, 0, length, start);
    text = buf.toString("utf-8");
  } catch {
    return null;
  } finally {
    if (fd) {
      try {
        await fd.close();
      } catch {
        /* ignore */
      }
    }
  }

  // Search in priority order — OOM is more actionable than a generic
  // "Exception in thread main". Each pattern keeps a short matched line
  // so the UI can show the smoking-gun text without dumping the stack.
  const patterns = [
    {
      kind: "oom",
      label: "Out of memory",
      re: /java\.lang\.OutOfMemoryError[^\n]*/,
    },
    {
      kind: "workshop",
      label: "Workshop install crash",
      re: /GameServerWorkshopItems\.Install[^\n]*/,
    },
    {
      kind: "mainException",
      label: "Uncaught main-thread exception",
      re: /Exception in thread "main"[^\n]*/,
    },
    {
      kind: "fatal",
      label: "FATAL log entry",
      re: /(?:^|\n)[^\n]*\bFATAL\b[^\n]*/,
    },
  ];
  for (const p of patterns) {
    const m = text.match(p.re);
    if (m)
      return {
        kind: p.kind,
        label: p.label,
        line: m[0].trim().slice(0, 240),
        logMtime: stat.mtime,
      };
  }
  return null;
}

// Parse a PZ dedicated-server .ini. PZ uses `key=value` lines and
// semicolon-separated lists for Mods / WorkshopItems / Map. Returns
// null when the file can't be read.
async function parseServerIni(iniPath) {
  let text;
  try {
    text = await fs.promises.readFile(iniPath, "utf-8");
  } catch {
    return null;
  }
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith(";")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    out[line.slice(0, eq).trim()] = line.slice(eq + 1);
  }
  const splitSemi = (v) =>
    (v || "")
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean);
  return {
    raw: out,
    // The game drops every backslash: Mods=\ModA is ModA.
    Mods: splitModIdList(out.Mods),
    WorkshopItems: splitSemi(out.WorkshopItems),
    Map: splitSemi(out.Map),
    RCONPort: parseInt(out.RCONPort, 10) || null,
    RCONPassword: out.RCONPassword || "",
    DefaultPort: parseInt(out.DefaultPort, 10) || null,
    PublicName: out.PublicName || "",
  };
}

// Walk steamapps/workshop/content/108600/<id>/mods/<modName> and return
// Map<workshopId, { mods: string[], maps: string[] }>. Skips items that
// haven't finished downloading (no mod.info inside).
//
// PZ resolves Mods= against the `id=` value(s) declared in each mod.info,
// NOT the folder name. A single mod.info can declare MULTIPLE `id=` lines
// (sub-mods bundled in one folder). We collect every declared id and also
// include the folder name as a fallback for legacy / non-conforming mods.
//
// B42 introduced a multi-version layout where mod.info and media/maps/
// can live under versioned subfolders like `common/`, `41/`, `42/`
// (e.g. <mod>/42/mod.info and <mod>/common/media/maps/<name>/). We
// therefore probe the mod root AND each direct subdirectory.
// Exported for server/tests/modContentRegexTiming.test.js.
export async function readModIds(modInfoPath, fallbackName) {
  try {
    // Capped, and split at "=" rather than matched with /^id\s*=\s*(.+?)\s*$/i,
    // which backtracked quadratically on a long id= line with inner spaces
    // (the file is the Workshop author's; utils/modInfoText.js).
    const ids = [];
    for (const { key, value } of modInfoEntries(await readModInfoText(modInfoPath))) {
      if (key.toLowerCase() === "id" && value) ids.push(value);
    }
    if (ids.length === 0 && fallbackName) ids.push(fallbackName);
    else if (fallbackName && !ids.includes(fallbackName))
      ids.push(fallbackName);
    return ids;
  } catch {
    return fallbackName ? [fallbackName] : [];
  }
}

// Collect declared mod ids + map folder names from a single mod folder,
// handling both legacy (<mod>/mod.info, <mod>/media/maps/) and B42
// versioned layouts (<mod>/<version>/mod.info, <mod>/<version>/media/maps/).
async function collectModContent(modDir, fallbackName) {
  const ids = new Set();
  const maps = new Set();

  // Candidate roots: the mod dir itself plus every direct subdirectory.
  // B42 conventions use `common`, `41`, `42`, but mods sometimes use other
  // names too (e.g. `43`), so we don't whitelist — we just probe one level.
  const candidateRoots = [modDir];
  const children = await safeReaddir(modDir);
  if (children) {
    await Promise.all(
      children.map(async (child) => {
        const childPath = path.join(modDir, child);
        const st = await safeStat(childPath);
        if (st && st.isDirectory()) candidateRoots.push(childPath);
      }),
    );
  }

  await Promise.all(
    candidateRoots.map(async (root) => {
      const miPath = path.join(root, "mod.info");
      const mi = await safeStat(miPath);
      if (mi && mi.isFile()) {
        const declared = await readModIds(miPath, fallbackName);
        for (const id of declared) ids.add(id);
      }
      const mapDir = path.join(root, "media", "maps");
      const mapNames = await safeReaddir(mapDir);
      if (mapNames) for (const m of mapNames) maps.add(m);
    }),
  );

  return { ids: [...ids], maps: [...maps] };
}

async function scanWorkshopMods(installPath) {
  const out = new Map();
  if (!installPath) return out;
  const root = path.join(
    installPath,
    "steamapps",
    "workshop",
    "content",
    "108600",
  );
  // Not safeReaddir(): its own timeout would read as an empty folder just
  // before the caller's says the scan did not finish.
  const ids = await fs.promises.readdir(root).catch(() => null);
  if (!ids) return out;
  await Promise.all(
    ids.map(async (id) => {
      if (!/^\d+$/.test(id)) return;
      const modsRoot = path.join(root, id, "mods");
      const modNames = await safeReaddir(modsRoot);
      if (!modNames) return;
      const entry = { mods: [], maps: [] };
      await Promise.all(
        modNames.map(async (name) => {
          const collected = await collectModContent(
            path.join(modsRoot, name),
            name,
          );
          for (const declaredId of collected.ids) entry.mods.push(declaredId);
          for (const m of collected.maps) entry.maps.push(m);
        }),
      );
      if (entry.mods.length || entry.maps.length) out.set(id, entry);
    }),
  );
  return out;
}

// Local (non-Workshop) mods live under <zPath>/mods/<name>/mod.info.
// Returns { mods: Set<string>, maps: Set<string> }. Same B42-aware layout
// probing as scanWorkshopMods.
async function scanLocalMods(zPath) {
  const mods = new Set();
  const maps = new Set();
  if (!zPath) return { mods, maps };
  for (const dir of ["mods", "Mods"]) {
    const root = path.join(zPath, dir);
    // Bounded by the caller, as in scanWorkshopMods().
    const names = await fs.promises.readdir(root).catch(() => null);
    if (!names) continue;
    await Promise.all(
      names.map(async (name) => {
        const collected = await collectModContent(path.join(root, name), name);
        for (const declaredId of collected.ids) mods.add(declaredId);
        for (const m of collected.maps) maps.add(m);
      }),
    );
  }
  return { mods, maps };
}

// Recursively scan a save folder. Returns total bytes, .bin chunk count,
// and any stale lock files (>1h old, which prevent boot). Bounded by
// MAX_FILES AND by `budgetMs` (wall-clock) so huge saves can't make
// diagnostics hang -- and so the walk itself self-terminates well before
// the caller's own outer timeout, instead of relying on that outer race to
// kill it. Each individual readdir/stat is already time-boxed by
// safeReaddir/safeStat (FS_TIMEOUT_MS), so the walk checks its deadline
// BEFORE issuing the next one rather than mid-flight -- Node's fs.promises
// readdir/stat don't accept an AbortSignal, so a call already in flight
// when the deadline passes can't be cancelled, only not-followed-by-another.
// That bounds the "still running after the caller stopped waiting" tail to
// at most one FS_TIMEOUT_MS, not the open-ended rest of a 50,000-file walk.
async function scanSaveStats(saveDir, budgetMs) {
  if (!saveDir) return null;
  const exists = await safePathExists(saveDir);
  if (!exists) return null;
  const MAX_FILES = 50000;
  const staleAfterMs = 60 * 60 * 1000;
  const now = Date.now();
  const deadline = now + budgetMs;
  let totalBytes = 0;
  let chunks = 0;
  let staleLocks = [];
  let visited = 0;
  let truncated = false;

  const walk = async (dir) => {
    if (visited >= MAX_FILES || Date.now() >= deadline) {
      truncated = true;
      return;
    }
    const names = await safeReaddir(dir);
    if (!names) return;
    for (const name of names) {
      if (++visited > MAX_FILES || Date.now() >= deadline) {
        truncated = true;
        return;
      }
      const full = path.join(dir, name);
      const st = await safeStat(full);
      if (!st) continue;
      if (st.isDirectory()) {
        await walk(full);
      } else if (st.isFile()) {
        totalBytes += st.size;
        if (name.endsWith(".bin")) chunks++;
        if (
          (name.endsWith(".lock") || name === ".lock") &&
          now - st.mtimeMs > staleAfterMs
        ) {
          staleLocks.push({ path: full, ageMs: now - st.mtimeMs });
        }
      }
    }
  };
  await walk(saveDir);
  return { totalBytes, chunks, staleLocks, truncated };
}

// The bundled JRE the diagnostics run with `-version`: <install>/jre64 (or
// jre)/bin/java, or null.
//
// SECURITY (2026-10-28): never from a Steam Workshop download folder or a
// Windows network share (utils/untrustedFolder.js), whose files anyone can
// supply -- the rule a server start applies. An install folder saved before
// that rule existed is still stored, so it is judged here, before any file
// call, rather than trusted because it was accepted then.
export async function findBundledJavaToProbe(installPath) {
  if (typeof installPath !== "string" || !installPath.trim()) return null;
  if (untrustedFolderReason(installPath)) return null;
  const jreCandidates =
    process.platform === "win32"
      ? ["jre64/bin/java.exe", "jre/bin/java.exe"]
      : ["jre64/bin/java", "jre/bin/java"];
  for (const rel of jreCandidates) {
    const p = path.join(installPath, ...rel.split("/"));
    if (await safePathExists(p)) return p;
  }
  return null;
}

// Execute the bundled JRE with `-version`. PZ prints to stderr. Returns
// { ok, version, error } with a hard timeout so we never block the
// diagnostics request on a wedged Java.
function probeJre(javaPath) {
  return new Promise((resolve) => {
    if (!javaPath) return resolve({ ok: false, error: "no path" });
    let done = false;
    let child;
    const finish = (result) => {
      if (done) return;
      done = true;
      try {
        child?.kill?.("SIGKILL");
      } catch {
        /* ignore */
      }
      resolve(result);
    };
    const timer = setTimeout(
      () => finish({ ok: false, error: "timeout" }),
      4000,
    );
    try {
      child = execFile(
        javaPath,
        ["-version"],
        { timeout: 4000, windowsHide: true },
        (err, stdout, stderr) => {
          clearTimeout(timer);
          const text = (stderr || stdout || "").toString();
          const first = text.split(/\r?\n/).find(Boolean) || "";
          if (err) {
            return finish({
              ok: false,
              error:
                err.code === "ENOENT"
                  ? "binary missing"
                  : err.message || "exec failed",
              output: first || null,
            });
          }
          finish({ ok: true, version: first });
        },
      );
    } catch (e) {
      clearTimeout(timer);
      finish({ ok: false, error: e?.message || "exec failed" });
    }
  });
}

// Single HTTP probe to Steam Web API. Used for both reachability and
// host-clock skew (we read the Date response header).
async function probeSteamWorkshopApi() {
  const t0 = Date.now();
  try {
    if (
      typeof fetch !== "function" ||
      typeof AbortSignal === "undefined" ||
      typeof AbortSignal.timeout !== "function"
    ) {
      return { reachable: false, error: "fetch unavailable", latencyMs: 0 };
    }
    const ctrl = AbortSignal.timeout(5000);
    const resp = await fetch(
      "https://api.steampowered.com/ISteamWebAPIUtil/GetServerInfo/v0001/",
      {
        method: "GET",
        signal: ctrl,
      },
    );
    const dateHeader = resp.headers.get("date");
    let serverTime = null;
    if (dateHeader) {
      const parsed = Date.parse(dateHeader);
      if (Number.isFinite(parsed)) serverTime = parsed;
    }
    return {
      reachable: resp.ok,
      statusCode: resp.status,
      latencyMs: Date.now() - t0,
      serverTime,
      localTime: Date.now(),
    };
  } catch (e) {
    return {
      reachable: false,
      statusCode: null,
      latencyMs: Date.now() - t0,
      error: e?.name === "TimeoutError" ? "timeout" : e?.message || "unknown",
    };
  }
}

// Races an ALREADY-CREATED promise against a timer and returns `fallback`
// if the timer wins. Used to keep slow / unreachable mounts (broken NFS,
// dead SMB share, suspended VM) from hanging the entire diagnostics
// request. Named raceWithFallback (not withTimeout, which diskSpace.js's
// own real-cancel helper earned) deliberately -- this function is handed
// an opaque promise it did not create, so it structurally CANNOT cancel
// whatever is running inside it (no child process, no AbortSignal, nothing
// to kill); it can only stop waiting and move on. That is a different,
// weaker guarantee than "timeout" implies, and the old shared name made
// diskSpace.js's real SIGTERM-on-timeout and this abandon-in-place read as
// the same behavior when they never were (timeout-handling-consistency-
// sweep, 2026-09-10). Never rejects -- always resolves either the real
// value or `fallback`. Exported for direct testing, same reason as
// scanWorkshopFailures/scanRecentCrash above.
export function raceWithFallback(promise, ms, fallback) {
  let timer;
  const timeoutPromise = new Promise((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
  });
  return Promise.race([
    Promise.resolve(promise).then(
      (v) => {
        clearTimeout(timer);
        return v;
      },
      () => {
        clearTimeout(timer);
        return fallback;
      },
    ),
    timeoutPromise,
  ]);
}

// A distinguishable "we gave up waiting" marker, applied below to the two
// checks where the gap matters most: scanWorkshopFailures/scanRecentCrash
// both use `null` as their OWN natural "nothing wrong here" answer, which
// used to be the exact same value raceWithFallback substituted on a
// timeout -- so a slow tail-read of server-console.txt read as a
// confirmed-clean result instead of "we don't actually know," a false
// all-clear from a page whose whole job is telling the operator what's
// wrong. This is deliberately NOT applied to every raceWithFallback call
// in this file (per god's steer: convert only where it changes what the
// user sees, not all ~20 sites) -- safePathExists/safePathWritable's own
// `false` fallback has the identical ambiguity in principle, but retrofitting
// it means auditing 40+ call sites of those two helpers for how each one
// currently treats a bare `false`, a materially bigger and separate job
// than these two self-contained, single-consumer checks.
export const CHECK_TIMED_OUT = Symbol("debug-check-timed-out");

// Whether the panel's own process scan can see this server at all: not one in
// another container, nor one on another host.
function runsOnThisHost(server) {
  return (
    !["docker-local", "docker-managed"].includes(resolveProvider(server)) &&
    !isUnmanagedRemoteServer(server)
  );
}

// getServerProcessState() for the active server, wherever it runs. The scan
// answers a confident "stopped" for a server it can't see, so a container's
// own state is asked instead, and a remote server is known to run only while
// RCON is connected (running: null otherwise, never false).
export async function getActiveServerState(
  activeServer,
  serverManager,
  rconService,
  timeoutMs = FS_TIMEOUT_MS,
) {
  if (runsOnThisHost(activeServer)) return getServerProcessState(serverManager, timeoutMs);

  let scanFailed = false;
  if (!isUnmanagedRemoteServer(activeServer)) {
    const signal = await raceWithFallback(resolveDockerHostSignal(activeServer), timeoutMs, null);
    if (signal && !signal.scanFailed) {
      return { running: Boolean(signal.running), scanFailed: false };
    }
    scanFailed = true;
  }
  return { running: rconService?.isConnected?.() ? true : null, scanFailed };
}

export async function getServerProcessState(
  serverManager,
  timeoutMs = FS_TIMEOUT_MS,
) {
  if (!serverManager) return { running: false, scanFailed: false };

  if (typeof serverManager.getServerProcessDetails === "function") {
    const details = await raceWithFallback(
      // Read-only diagnostics (both callers), so the last look may answer.
      Promise.resolve().then(() => serverManager.getServerProcessDetails({ reuseRunning: true })),
      timeoutMs,
      null,
    );
    if (!details || details.scanFailed) {
      return { running: null, scanFailed: true };
    }
    return { running: Boolean(details.running), scanFailed: false };
  }

  if (typeof serverManager.checkServerRunning === "function") {
    const running = await raceWithFallback(
      // eslint-disable-next-line local/no-fail-open-check-server-running -- already fail-closed on its own terms: the typeof check below converts anything that isn't a real boolean into { running: null, scanFailed: true } before returning, and this function's only two callers are both read-only diagnostics routes in this file -- nothing destructive is gated on the result.
      Promise.resolve().then(() => serverManager.checkServerRunning()),
      timeoutMs,
      null,
    );
    return typeof running === "boolean"
      ? { running, scanFailed: false }
      : { running: null, scanFailed: true };
  }

  return { running: null, scanFailed: true };
}

const FS_TIMEOUT_MS = 2000;
const safePathExists = (p) =>
  raceWithFallback(pathExistsAsync(p), FS_TIMEOUT_MS, false);
const safePathWritable = (p) =>
  raceWithFallback(pathWritableAsync(p), FS_TIMEOUT_MS, false);

// timeout-handling-consistency-sweep, 2026-09-10: these used to wrap the
// raceWithFallback() call in a try/catch that could never fire -- the
// helper never throws, it always resolves (the real value or `fallback`).
// That dead handling read as "the rejection case is covered here," which
// is exactly backwards: there IS no rejection case to cover. Plain
// expressions now, matching safePathExists/safePathWritable above.
const safeReaddir = (p) =>
  raceWithFallback(fs.promises.readdir(p), FS_TIMEOUT_MS, null);
const safeStat = (p) =>
  raceWithFallback(fs.promises.stat(p), FS_TIMEOUT_MS, null);

// Run a single check function, catching any unexpected throw and converting
// it into a 'fail' diag entry rather than aborting the whole report.
// Each check function returns a diag object (or null to skip).
// eslint-disable-next-line no-unused-vars
async function runCheck(label, fn, ctx = {}) {
  try {
    const result = await fn();
    return result;
  } catch (e) {
    return diagFail(
      `error.${label}`,
      label,
      `Check failed: ${e?.message || "unknown error"}`,
      ctx,
    );
  }
}

function fmtMB(bytes) {
  if (!Number.isFinite(bytes)) return "?";
  return `${(bytes / 1024 / 1024).toFixed(0)} MB`;
}

// Extracted from the inline template it used to be so this specific
// formatting can be unit tested directly, rather than only reachable
// through the whole /diagnostics handler's many other dependencies.
export function formatDbAccessibleMessage(dbStats) {
  const collectionCount = dbStats ? Object.keys(dbStats.collections).length : "?";
  return `${collectionCount} collections, ${fmtMB(dbStats?.fileSizeBytes)}.`;
}

function fmtGB(bytes) {
  if (!Number.isFinite(bytes)) return "?";
  return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
}
function fmtAge(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "unknown";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

// Mod thumbnails silently fail on every real request (GET /thumbnail/:id
// returns HTTP 200 with a 1x1 transparent GIF on every failure path, so the
// browser's onError can never fire), so this check is the only place a
// failed resolution is ever surfaced. DELIBERATE DEVIATION from every other
// check in this file: it counts ALL tracked mods host-wide, not just the
// active server's. If it were server-scoped, a host with zero Steam access
// whose active server happens to track no mods would report "0 of 0
// failing" -- a clean green tick while everything is actually broken.
// Thumbnails resolve per-mod, not per-server, and
// getThumbnailResolutionStatus() itself counts unscoped -- this follows that
// rather than re-scoping it to match the rest of the tab. Extracted as its
// own function (mirrors buildSystemInfo/buildServerConfigSummary etc.
// earlier in this file) so it's independently testable without invoking the
// whole GET /diagnostics handler.
function buildThumbnailResolutionCheck(thumbStatus) {
  const failing = thumbStatus?.failing;
  const total = thumbStatus?.total;
  const lastError = thumbStatus?.lastError ?? null;

  if (typeof failing !== "number" || typeof total !== "number") {
    // Unrecognised shape from getThumbnailResolutionStatus() -- fail closed
    // to warn, not ok, same rule as worldmap.tiles.buildDetect.
    return diagWarn(
      "mods.thumbnailResolution",
      "Mod thumbnail status unavailable",
      "Could not determine mod thumbnail resolution status.",
      { category: "services", variant: "statusUnavailable" },
    );
  }

  // diagnostics-registry-scanner-cannot-see-named-collector-functions,
  // 2026-09-09: this used to be one diagOk() call with a computed
  // (ternary) `variant` value, invisible to diagnosticsCheckRegistry.
  // test.js's literal-string variant scan by design (see that file's own
  // header comment, failure mode #1). Split into two literal-variant
  // branches -- same fix as db.backup's unreadable/error split elsewhere
  // in this file -- so both are grep-able and locale-translatable.
  if (failing === 0 && total > 0) {
    return diagOk(
      "mods.thumbnailResolution",
      "Mod thumbnails resolving normally",
      `${total} tracked mod${total === 1 ? "" : "s"}, all thumbnails resolving.`,
      {
        category: "services",
        params: { total },
        variant: "allResolvingSome",
      },
    );
  }

  if (failing === 0) {
    return diagOk(
      "mods.thumbnailResolution",
      "Mod thumbnails resolving normally",
      "No thumbnail resolution failures.",
      {
        category: "services",
        params: { total },
        variant: "allResolvingNone",
      },
    );
  }

  if (failing < total) {
    const reason = lastError?.reason || "unknown reason";
    const workshopId = lastError?.workshopId || "unknown";
    const age = lastError ? fmtAge(Date.now() - lastError.at).replace(/ ago$/, "") : "unknown";
    return diagWarn(
      "mods.thumbnailResolution",
      "Some mod thumbnails are not resolving",
      `${failing} of ${total} tracked mods currently have no thumbnail. Last failure: ${reason} (Workshop ID ${workshopId}, ${age} ago).`,
      {
        category: "services",
        hint: "Usually means those specific Workshop items were deleted, made private, or region-restricted on Steam — check the Workshop ID above on steamcommunity.com. Resolution retries automatically every 5 minutes; this clears on its own if the item is public and Steam is reachable.",
        params: { failing, total, reason, workshopId, age },
        variant: "someFailing",
      },
    );
  }

  const reason = lastError?.reason || "unknown reason";
  return diagFail(
    "mods.thumbnailResolution",
    "No mod thumbnails are resolving",
    `All ${total} tracked mods currently have no thumbnail. Last failure: ${reason}.`,
    {
      category: "services",
      hint: "Every mod failing at once, rather than just a few, usually means this host cannot reach Steam at all rather than a problem with any individual mod — check outbound HTTPS to api.steampowered.com and steamuserimages-a.akamaihd.net / *.steamstatic.com / *.akamaihd.net / images.steamusercontent.com (firewall, proxy, or DNS). Once reachable, thumbnails resolve automatically within 5 minutes — no restart needed.",
      params: { total, reason },
    },
  );
}

// Windowed inspection of the panel's own RCON command history (the same log
// the Console page's History panel renders) for a real refusal FROM THE
// GAME -- deliberately EXCLUDES connection/timeout failures, which the
// rcon.connected check above already covers; reporting one outage through
// two checks would be redundant, not more informative.
//
// A game-side rejection re-matches one of RconService.classifyRconResponse's
// known patterns even after being persisted: logCommand() stores
// rejection.error (the already-describe()-transformed text), not the raw
// RCON reply, and each of the 4 known patterns still matches its own
// transformed output (verified against server/services/rcon.js's
// KNOWN_RCON_REJECTIONS literally, not guessed). A connection-error entry
// (e.g. "Server is starting...") also carries success:0 but was never run
// through classifyRconResponse in the first place, so re-classifying it here
// correctly returns null and excludes it.
const RCON_REJECTION_WINDOW_MS = 24 * 60 * 60 * 1000;
const RCON_REJECTION_HISTORY_SCAN_LIMIT = 500; // matches RETENTION.command_history's own cap

// Keyed to the SAME 4 rejection shapes rcon.js's KNOWN_RCON_REJECTIONS
// classifies, matched here against the persisted (already-transformed) text
// since classifyRconResponse itself only reports THAT something matched,
// not WHICH pattern.
const RCON_REJECTION_REASON_HINTS = [
  {
    match: /^Unknown command\b/i,
    hint: "The command does not exist on this build — commands are added and removed between PZ versions, so it's worth checking it is still right for the installed build.",
  },
  {
    match: /^Wrong arguments\b/i,
    hint: "The game rejected the arguments. If this started recently, the syntax may have changed in an update — report the exact action to the panel developers.",
  },
  {
    match: /^Not enough rights\b/i,
    hint: "The RCON account lacks permission on the GAME SERVER. This is the game's own admin access level, separate from this panel's Roles & Permissions — fix in-game or via setaccesslevel.",
  },
  {
    match: /can only be run from in-game/i,
    hint: "Only works typed in-game, never over RCON. Expected for releasing a safehouse until PanelBridge supports it — not a misconfiguration.",
  },
];

// Always present, both states -- not filler: there is no reliable way to
// flag an UNRECOGNISED rejection shape without an unproven heuristic, so
// this names where a human should look instead of pretending to cover it.
const RCON_REJECTIONS_CLOSING_LINE =
  "Everything the panel can positively identify as a rejection is listed above. For anything that looks wrong but is not, the Console page's command history shows the exact raw response every RCON command received, so a person can spot something no automated check catches.";

// Pure summarizer -- no live RconService needed, `classify` is injected so
// this (and buildRconCommandRejectionsCheck below) are testable without a
// real RCON connection. `history` is getCommandHistory()'s raw array
// (newest first, per appendCapped's default). Returns null if `classify`
// itself isn't available (no rconService registered) -- distinct from a
// clean zero-rejections result.
function summarizeRconRejections(history, classify, { windowMs = RCON_REJECTION_WINDOW_MS, now = Date.now() } = {}) {
  if (typeof classify !== "function") return null;
  const cutoff = now - windowMs;
  const byCommand = new Map();
  let total = 0;
  const reasonHints = new Set();

  for (const entry of history || []) {
    if (entry?.success) continue; // classifyRconResponse only ever fails a success:0 entry
    const executedAt = new Date(entry?.executed_at).getTime();
    if (!Number.isFinite(executedAt) || executedAt < cutoff) continue;
    const rejection = classify(entry?.response);
    if (!rejection) continue; // a connection/timeout failure, not a game rejection

    total++;
    byCommand.set(entry.command, (byCommand.get(entry.command) || 0) + 1);
    const known = RCON_REJECTION_REASON_HINTS.find((r) => r.match.test(entry.response));
    if (known) reasonHints.add(known.hint);
  }

  return {
    total,
    breakdown: [...byCommand.entries()].map(([command, count]) => ({ command, count })),
    reasonHints: [...reasonHints],
  };
}

// rcon-command-rejections-check-has-never-rendered-in-any-language,
// 2026-09-09: this used an "rcon" category value, which is not a
// DIAG_CATEGORIES key (services/bridge/server/storage/runtime/updates) --
// Debug.tsx's category render loop filters checks by category===catKey
// against those keys only, so a check whose category doesn't exist
// renders NOWHERE, silently, in every language, while still running and
// computing a real result. Uses "services" (Core Services) to match
// rcon.connected, its sibling check in the same try/catch chain just
// above this function's call site, rather than inventing a distinct
// grouping for one check.
function buildRconCommandRejectionsCheck(summary) {
  if (!summary || typeof summary.total !== "number" || !Array.isArray(summary.breakdown)) {
    // Unrecognised/unavailable -- fail closed to warn, not ok, same rule as
    // worldmap.tiles.buildDetect and mods.thumbnailResolution.
    return diagWarn(
      "rcon.commandRejections",
      "RCON command rejection status unavailable",
      "Could not determine whether the game server has rejected any RCON commands recently.",
      { category: "services", hint: RCON_REJECTIONS_CLOSING_LINE, variant: "statusUnavailable" },
    );
  }

  if (summary.total === 0) {
    return diagOk(
      "rcon.commandRejections",
      "No RCON command rejections",
      "No RCON commands have been rejected by the game server recently.",
      { category: "services", hint: RCON_REJECTIONS_CLOSING_LINE },
    );
  }

  const list = summary.breakdown.map((b) => `${b.command} (x${b.count})`).join(", ");
  const hint = [...summary.reasonHints, RCON_REJECTIONS_CLOSING_LINE].join(" ");
  return diagWarn(
    "rcon.commandRejections",
    "The game server has rejected some RCON commands",
    `${summary.total} commands were rejected by the game server in the last 24 hours: ${list}.`,
    {
      category: "services",
      hint,
      params: { total: summary.total, list },
      variant: "someRejected",
    },
  );
}

router.get("/diagnostics", requirePermission("diagnostics.manage"), async (req, res) => {
  const t0 = Date.now();
  try {
    const rconService = req.app.get("rconService");
    const serverManager = req.app.get("serverManager");
    const modChecker = req.app.get("modChecker");
    const scheduler = req.app.get("scheduler");
    const discordBot = req.app.get("discordBot");
    const panelUpdateChecker = req.app.get("panelUpdateChecker");

    const checks = [];
    const paths = getDataPaths();

    // Process detection may probe the OS process list and can hang on a
    // misbehaving system — keep it bounded and preserve an unknown result.
    const activeServerPromise = raceWithFallback(
      getActiveServer().catch(() => null),
      FS_TIMEOUT_MS,
      null,
    );
    const serverStatePromise = activeServerPromise.then((server) =>
      getActiveServerState(server, serverManager, rconService),
    );

    const [
      activeServer,
      settings,
      trackedMods,
      scheduledTasks,
      serverState,
      dbStats,
    ] = await Promise.all([
      activeServerPromise,
      raceWithFallback(
        getAllSettings().catch(() => ({})),
        FS_TIMEOUT_MS,
        {},
      ),
      raceWithFallback(
        getTrackedMods().catch(() => []),
        FS_TIMEOUT_MS,
        [],
      ),
      raceWithFallback(
        getScheduledTasks().catch(() => []),
        FS_TIMEOUT_MS,
        [],
      ),
      serverStatePromise,
      raceWithFallback(
        getDatabaseStats().catch(() => null),
        FS_TIMEOUT_MS,
        null,
      ),
    ]);

    const serverRunning = serverState.running;

    // ─── Core Services ────────────────────────────────────────────────
    try {
      const remoteRconOnly =
        !activeServer?.installPath &&
        !activeServer?.serverPath &&
        !activeServer?.zomboidDataPath &&
        Boolean(activeServer?.rconHost || rconService?.config?.host);

      const dockerManagedProvider = ["docker-local", "docker-managed"].includes(
        resolveProvider(activeServer),
      );

      // resolveServerProcessCheckMode() (defined above, near diagSkip) makes
      // the decision; the actual diagOk/diagWarn/diagSkip("server.process",
      // ...) calls stay literal and inline here on purpose -- see that
      // function's own comment for why.
      const serverProcessMode = resolveServerProcessCheckMode({
        remoteRconOnly,
        dockerManagedProvider,
        serverRunning,
      });
      if (serverProcessMode === "remote") {
        checks.push(
          diagSkip(
            "server.process",
            "Remote server process",
            "Managed by the hosting provider; local process monitoring is unavailable. RCON controls remain available.",
            { category: "services" },
          ),
        );
      } else if (serverProcessMode === "docker") {
        checks.push(
          diagSkip(
            "server.process",
            "Containerized server process",
            "Runs in a separate Docker container this page cannot scan directly. RCON/PanelBridge checks below reflect real status.",
            { category: "services" },
          ),
        );
      } else if (serverProcessMode === "unknown") {
        checks.push(
          diagSkip(
            "server.process",
            "Server process state",
            "Unable to determine whether the server process is running.",
            { category: "services" },
          ),
        );
      } else if (serverProcessMode === "running") {
        checks.push(
          diagOk(
            "server.process",
            "Server process running",
            "Project Zomboid dedicated server is alive.",
            { category: "services" },
          ),
        );
      } else {
        checks.push(
          diagWarn(
            "server.process",
            "Server process",
            "Server is stopped. Start it from the dashboard.",
            { category: "services", hint: "Dashboard → Start Server" },
          ),
        );
      }

      if (rconService?.isConnected?.()) {
        const rconHost = rconService.config?.host || "127.0.0.1";
        const rconPort = rconService.config?.port || 27015;
        checks.push(
          diagOk(
            "rcon.connected",
            "RCON connected",
            `Connected to ${rconHost}:${rconPort}.`,
            { category: "services", params: { host: rconHost, port: rconPort } },
          ),
        );
      } else if (serverRunning === null) {
        checks.push(
          diagWarn(
            "rcon.connected",
            "RCON disconnected",
            "RCON is not connected. The server may be offline, or the RCON address, port or password may be wrong.",
            { category: "services" },
          ),
        );
      } else if (serverRunning === false) {
        checks.push(
          diagSkip(
            "rcon.connected",
            "RCON",
            "Server is offline — RCON will connect when it starts.",
            { category: "services" },
          ),
        );
      } else {
        checks.push(
          diagFail(
            "rcon.connected",
            "RCON disconnected",
            "Server is running but RCON is not connected. Check RCON port and password.",
            {
              category: "services",
              hint: "Settings → RCON · server.ini → RCONPassword",
            },
          ),
        );
      }

      // Deliberately excludes connection/timeout failures -- rcon.connected
      // above already covers that outage; reporting it through both checks
      // would double-report the same thing. Own try/catch so a failure here
      // can't take out checks already pushed above it.
      try {
        const summary = summarizeRconRejections(
          await getCommandHistory(RCON_REJECTION_HISTORY_SCAN_LIMIT),
          rconService?.classifyRconResponse
            ? rconService.classifyRconResponse.bind(rconService)
            : null,
        );
        checks.push(buildRconCommandRejectionsCheck(summary));
      } catch (e) {
        checks.push(
          diagWarn(
            "rcon.commandRejections",
            "RCON command rejection status unavailable",
            `Could not determine whether the game server has rejected any RCON commands recently: ${e?.message || "unknown"}`,
            { category: "services", variant: "statusUnavailableWithError", params: { error: e?.message || "unknown" } },
          ),
        );
      }

      if (modChecker?.isRunning) {
        const interval = Math.round((modChecker.checkInterval || 0) / 60000);
        checks.push(
          diagOk(
            "modChecker",
            "Mod update checker",
            `Polling Steam Workshop every ${interval || "?"} min.`,
            { category: "services", params: { interval: interval || "?" } },
          ),
        );
      } else if (!modChecker?.workshopAcfPath) {
        // No workshop folder yet — checker can't run until server is installed/configured.
        // This is a normal "skipped" state, not a warning.
        checks.push(
          diagSkip(
            "modChecker",
            "Mod update checker",
            "Waiting for Steam Workshop folder — checker starts after the server install path is configured.",
            { category: "services", hint: "Settings → Server Path" },
          ),
        );
      } else {
        checks.push(
          diagWarn(
            "modChecker",
            "Mod update checker stopped",
            "Workshop polling is not running — mod updates won't be detected.",
            { category: "services" },
          ),
        );
      }

      {
        const enabledTasks = (scheduledTasks || []).filter(
          (t) => t.enabled,
        ).length;
        if (scheduler) {
          checks.push(
            diagOk(
              "scheduler",
              "Scheduler",
              `${enabledTasks} enabled task${enabledTasks === 1 ? "" : "s"}.`,
              { category: "services", params: { count: enabledTasks } },
            ),
          );
        } else {
          checks.push(
            diagWarn(
              "scheduler",
              "Scheduler unavailable",
              "Scheduler service did not initialize.",
              { category: "services" },
            ),
          );
        }
      }

      if (discordBot?.token || settings?.discordBotToken) {
        if (discordBot?.isRunning && discordBot?.client?.user) {
          const botTag = discordBot.client.user.tag;
          checks.push(
            diagOk(
              "discord.bot",
              "Discord bot connected",
              `Logged in as ${botTag}.`,
              { category: "services", params: { tag: botTag } },
            ),
          );
        } else {
          checks.push(
            diagFail(
              "discord.bot",
              "Discord bot offline",
              "Bot token configured but not connected. Token may be invalid.",
              { category: "services", hint: "Settings → Discord" },
            ),
          );
        }
      } else {
        checks.push(
          diagSkip("discord.bot", "Discord bot", "Not configured (optional).", {
            category: "services",
          }),
        );
      }

      // Mod thumbnails silently fail (the endpoint returns HTTP 200 with a
      // 1x1 transparent GIF on every failure path), so this is the only
      // place a failed resolution is ever surfaced. Own try/catch (not the
      // shared services.error catch below) so a failure here can't take out
      // the checks already pushed above it, matching every other
      // collector's degrade-alone contract.
      try {
        checks.push(buildThumbnailResolutionCheck(await getThumbnailResolutionStatus()));
      } catch (e) {
        checks.push(
          diagWarn(
            "mods.thumbnailResolution",
            "Mod thumbnail status unavailable",
            `Could not determine mod thumbnail resolution status: ${e?.message || "unknown"}`,
            { category: "services", variant: "statusUnavailableWithError", params: { error: e?.message || "unknown" } },
          ),
        );
      }
    } catch (e) {
      const reason = e?.message || "unknown";
      checks.push(
        diagWarn(
          "services.error",
          "Service checks errored",
          `Some service checks could not run: ${reason}`,
          { category: "services", params: { reason } },
        ),
      );
    }

    // ─── Active Server ────────────────────────────────────────────────
    try {
      if (!activeServer) {
        checks.push(
          diagFail(
            "server.active",
            "No active server",
            "Configure a server to enable most panel features.",
            { category: "server", hint: "Servers → Add Server" },
          ),
        );
      } else {
        const activeServerName = activeServer.name || activeServer.serverName || "Unnamed";
        checks.push(
          diagOk(
            "server.active",
            "Active server",
            `${activeServerName}.`,
            { category: "server", params: { name: activeServerName } },
          ),
        );

        // A remote server's folders are on its own host: judged only when they
        // exist here too (a mounted or shared folder), otherwise left out.
        const pathOnThisHost = async (p) =>
          activeServer.isRemote && !(await safePathExists(p)) ? null : p;
        const installPath = await pathOnThisHost(
          activeServer.installPath || activeServer.serverPath,
        );
        // installPath may name a custom launcher file; the game is in its folder.
        const installDir = resolveInstallDir({ installPath });
        if (!installPath) {
          if (!activeServer.isRemote) {
            checks.push(
              diagFail(
                "server.installPath",
                "Install path missing",
                "Active server has no installPath configured.",
                { category: "server", hint: "Servers → Edit → Install Path" },
              ),
            );
          }
        } else if (await safePathExists(installPath)) {
          checks.push(
            diagOk(
              "server.installPath",
              "Install path exists",
              "Server installation directory is accessible.",
              { category: "server" },
            ),
          );
        } else {
          // Distinguish "not mounted / unreachable" (UNC, NFS) vs "plain missing".
          const isUnc = /^\\\\/.test(installPath) || /^\/\//.test(installPath);
          const isNetMount =
            isUnc ||
            installPath.startsWith("/mnt/") ||
            installPath.startsWith("/media/");
          // Two literal branches, not one call with a ternary message/hint --
          // `variant` (below) must be a call-site string literal so the
          // self-enforcing registry test (server/tests/
          // diagnosticsCheckRegistry.test.js) can statically find every
          // (id, status, variant) the handler can actually emit, the same
          // way errorCodeRegistry.test.js requires literal `code:` values.
          if (isNetMount) {
            checks.push(
              diagFail(
                "server.installPath",
                "Install path not found",
                "Network share or mount not reachable. Check VPN, mount, or share availability.",
                {
                  category: "server",
                  hint: "Verify the share is mounted and credentials are valid",
                  variant: "netMount",
                },
              ),
            );
          } else {
            checks.push(
              diagFail(
                "server.installPath",
                "Install path not found",
                "Configured install path does not exist or is unreadable.",
                {
                  category: "server",
                  hint: "Check the path in Servers → Edit",
                  variant: "local",
                },
              ),
            );
          }
        }

        const zPath = await pathOnThisHost(activeServer.zomboidDataPath);
        if (!zPath) {
          if (!activeServer.isRemote) {
            checks.push(
              diagWarn(
                "server.zomboidData",
                "Zomboid data path not set",
                "Set the Zomboid user data folder so saves and config can be located.",
                {
                  category: "server",
                  hint: "Servers → Edit → Zomboid Data Path",
                },
              ),
            );
          }
        } else if (await safePathExists(zPath)) {
          checks.push(
            diagOk(
              "server.zomboidData",
              "Zomboid data path exists",
              "Saves and server config directory is accessible.",
              { category: "server" },
            ),
          );
        } else {
          const isLinuxPlatform = process.platform === "linux";
          checks.push(
            diagFail(
              "server.zomboidData",
              "Zomboid data path not found",
              "Configured saves/config path does not exist.",
              {
                category: "server",
                hint: isLinuxPlatform
                  ? "On Linux this is usually ~/Zomboid"
                  : "On Windows this is usually %USERPROFILE%/Zomboid",
                // Same substitution in every language ("On {{platform}}
                // this is usually {{typicalPath}}") -- a param, not a
                // variant, since only the filled-in values change, not the
                // sentence's structure or informational content.
                params: {
                  platform: isLinuxPlatform ? "Linux" : "Windows",
                  typicalPath: isLinuxPlatform ? "~/Zomboid" : "%USERPROFILE%/Zomboid",
                },
              },
            ),
          );
        }

        if (installPath && (await safePathExists(installPath))) {
          const isWin = process.platform === "win32";
          checks.push(await buildStartScriptCheck(activeServer));

          const nativeLibrariesCheck = await raceWithFallback(
            buildNativeLibrariesCheck(activeServer),
            FS_TIMEOUT_MS,
            null,
          );
          if (nativeLibrariesCheck) checks.push(nativeLibrariesCheck);

          // Java/JRE check — PZ ships its own JRE under jre64/.
          const isLinux = process.platform === "linux";
          const jreCandidates = isWin
            ? ["jre64/bin/java.exe", "jre/bin/java.exe"]
            : ["jre64/bin/java", "jre/bin/java"];
          let foundJre = null;
          for (const rel of jreCandidates) {
            const p = path.join(installDir, ...rel.split("/"));
            if (await safePathExists(p)) {
              foundJre = rel;
              break;
            }
          }
          if (foundJre) {
            checks.push(
              diagOk(
                "server.jre",
                "Bundled JRE present",
                `Found ${foundJre}.`,
                { category: "server", params: { path: foundJre } },
              ),
            );
          } else {
            const javaBin = isWin ? "java.exe" : "java";
            // hint's content genuinely differs by platform (not just a
            // filled-in value) -- variant, not params, for the hint; two
            // literal-variant branches so the registry test can statically
            // find both, same reasoning as server.installPath above.
            if (isLinux) {
              const jreNotFoundMessage = `Could not locate jre64/bin/${javaBin} under the install path. Run command -v java to check the service user's PATH.`;
              checks.push(
                diagWarn(
                  "server.jre",
                  "Bundled JRE not found",
                  jreNotFoundMessage,
                  {
                    category: "server",
                    hint: "Most installs ship a JRE under jre64/. Re-run SteamCMD if missing.",
                    params: { javaBin },
                    variant: "linux",
                  },
                ),
              );
            } else {
              const jreNotFoundMessage = `Could not locate jre64/bin/${javaBin} under the install path. Run where java to check the service account's PATH.`;
              checks.push(
                diagWarn(
                  "server.jre",
                  "Bundled JRE not found",
                  jreNotFoundMessage,
                  {
                    category: "server",
                    hint: "Re-run SteamCMD to restore the bundled JRE",
                    params: { javaBin },
                    variant: "windows",
                  },
                ),
              );
            }
          }
        }

        // server.ini lives under <zomboidDataPath>/Server/<serverName>.ini
        if (zPath && activeServer.serverName) {
          const iniPath = path.join(
            zPath,
            "Server",
            `${activeServer.serverName}.ini`,
          );
          if (await safePathExists(iniPath)) {
            checks.push(
              diagOk(
                "server.ini",
                "server.ini found",
                `${activeServer.serverName}.ini is in place.`,
                { category: "server", params: { serverName: activeServer.serverName } },
              ),
            );
          } else {
            checks.push(
              diagWarn(
                "server.ini",
                "server.ini not found",
                `${activeServer.serverName}.ini is not in <zomboidData>/Server/. The server will create defaults on first run.`,
                { category: "server", params: { serverName: activeServer.serverName } },
              ),
            );
          }
        }

        if (
          !activeServer.rconPassword ||
          activeServer.rconPassword.length === 0
        ) {
          checks.push(
            diagWarn(
              "server.rconPassword",
              "RCON password not set",
              "No RCON password configured. RCON commands will fail.",
              {
                category: "server",
                hint: "Servers → Edit → RCON Password (must match server.ini)",
              },
            ),
          );
        } else {
          checks.push(
            diagOk(
              "server.rconPassword",
              "RCON password configured",
              "RCON password is set in panel config.",
              { category: "server" },
            ),
          );
        }

        // PanelBridge on disk, judged by the server's delivery method: the
        // loose media/lua/server file for panel-installed, the downloaded
        // item for Steam Workshop. The previous candidate list counted ANY
        // steamapps/workshop/content/108600 folder as "installed", so a
        // server with any other Workshop mod always passed this check.
        // Remote profiles are skipped: their game folder is on another host,
        // so this disk would always say "missing" (bridge.heartbeat covers
        // them from the bridge's own reports).
        const bridgeInstallDir = activeServer.isRemote ? null : resolveInstallDir(activeServer);
        if (bridgeInstallDir) {
          let bridgeDelivery = { method: "local", workshopId: null };
          try {
            bridgeDelivery = describeDelivery(activeServer, await getServers());
          } catch {
            /* treat as panel-installed, the default */
          }
          const looseBridgeFiles = listLooseBridgeFiles(bridgeInstallDir);
          if (bridgeDelivery.method === "workshop") {
            const bridgeItem = bridgeDelivery.workshopId
              ? detectWorkshopItem(bridgeInstallDir, bridgeDelivery.workshopId, { zomboidDataPath: zPath })
              : null;
            if (looseBridgeFiles.length > 0) {
              const files = looseBridgeFiles
                .map((file) => path.relative(bridgeInstallDir, file.path))
                .join(", ");
              checks.push(
                diagWarn(
                  "server.bridgeMod",
                  "Old PanelBridge files in the game folder",
                  `Still in the game folder: ${files}. With the Lua integrity check on, players will be refused.`,
                  {
                    category: "server",
                    hint: "Start or restart the server from the panel to move them out.",
                    params: { files },
                    variant: "looseLeftover",
                  },
                ),
              );
            } else if (bridgeItem) {
              const version = bridgeItem.version || "?";
              checks.push(
                diagOk(
                  "server.bridgeMod",
                  "PanelBridge Workshop item present",
                  `Downloaded PanelBridge v${version} from the Steam Workshop.`,
                  { category: "server", params: { version }, variant: "workshop" },
                ),
              );
            } else {
              checks.push(
                diagWarn(
                  "server.bridgeMod",
                  "PanelBridge not downloaded yet",
                  "This server gets PanelBridge from the Steam Workshop, but it hasn't been downloaded yet.",
                  {
                    category: "server",
                    hint: "Start the server. If it doesn't start, see Settings › PanelBridge.",
                    variant: "workshopNotDownloaded",
                  },
                ),
              );
            }
          } else if (looseBridgeFiles.some((file) => file.kind === "server")) {
            checks.push(
              diagOk(
                "server.bridgeMod",
                "PanelBridge mod present",
                "PanelBridge.lua is deployed on the server.",
                { category: "server" },
              ),
            );
          } else {
            checks.push(
              diagWarn(
                "server.bridgeMod",
                "PanelBridge mod not detected",
                "Couldn't find PanelBridge.lua under the server. Advanced features (teleport, weather, character export) will be unavailable.",
                {
                  category: "server",
                  hint: "Settings › PanelBridge can install it",
                },
              ),
            );
          }
        }

        // Workshop install crash / failed-mod detector.
        // PZ aborts on boot with a NullPointerException if any subscribed
        // Workshop mod fails to download (delisted, private, region locked).
        // We tail server-console.txt for the smoking-gun lines and flag the
        // offending IDs so the user can remove them from the .ini.
        let workshopCrashed = false;
        if (zPath) {
          const wf = await raceWithFallback(
            scanWorkshopFailures(zPath),
            FS_TIMEOUT_MS,
            CHECK_TIMED_OUT,
          );
          if (wf === CHECK_TIMED_OUT) {
            // Reuses the existing server.error id/shape (see the try/catch
            // below that already emits this for an unexpected throw) rather
            // than a new check id or variant -- "some active-server checks
            // could not run" is exactly true here too, and it's already
            // translated in every locale this file supports.
            checks.push(
              diagWarn(
                "server.error",
                "Server checks errored",
                "Some active-server checks could not run: the Workshop-crash scan did not finish within the time limit",
                {
                  category: "server",
                  params: {
                    reason:
                      "the Workshop-crash scan did not finish within the time limit",
                  },
                },
              ),
            );
          } else if (wf && wf.ids.length > 0) {
            const shown = wf.ids.slice(0, 5).join(", ");
            const idList =
              wf.ids.length > 5
                ? `${shown}, +${wf.ids.length - 5} more`
                : shown;
            const ageMin = Math.max(
              0,
              Math.round((Date.now() - wf.logMtime.getTime()) / 60000),
            );
            const ageLabel =
              ageMin < 60
                ? `${ageMin}m ago`
                : ageMin < 1440
                  ? `${Math.round(ageMin / 60)}h ago`
                  : `${Math.round(ageMin / 1440)}d ago`;
            const plural = wf.ids.length > 1 ? "s" : "";
            const meta = {
              failedIds: wf.ids,
              results: wf.results,
              crashed: wf.crashed,
              logMtime: wf.logMtime,
            };
            // Grammar agreement (item/items, ID/IDs, is/are, this/these) is
            // simplified to a single always-readable phrasing rather than
            // modeled as params or variants -- these are English pluralization
            // rules that don't transfer to French's own (different) ones, so
            // a param carrying "is"/"are" would just be a second un-
            // translated-English-word problem like runtime.timeSkew's
            // direction. The count and list themselves are still real params.
            if (wf.crashed) {
              workshopCrashed = true;
              checks.push(
                diagFail(
                  "mods.workshopCrash",
                  "Workshop mod download failed — server boot aborted",
                  `${wf.ids.length} Workshop item${plural} could not be downloaded and the server crashed during install (last log update ${ageLabel}). Failing ID${plural}: ${idList}. The mod${plural} ${plural ? "are" : "is"} most likely delisted, made private, or region-restricted.`,
                  {
                    category: "server",
                    hint: `Open Server Config and remove ${wf.ids.length > 1 ? "these IDs" : "this ID"} from both WorkshopItems= and Mods=, then restart.`,
                    meta,
                    params: { count: wf.ids.length, ageLabel, idList },
                  },
                ),
              );
            } else {
              checks.push(
                diagWarn(
                  "mods.workshopCrash",
                  "Workshop download warnings",
                  `${wf.ids.length} Workshop item${plural} recently failed to download but the server did not crash (last log update ${ageLabel}). ID${plural}: ${idList}.`,
                  {
                    category: "server",
                    hint: "Verify each ID is still public on the Steam Workshop, or remove it from the server config.",
                    meta,
                    params: { count: wf.ids.length, ageLabel, idList },
                  },
                ),
              );
            }
          }
        }

        // Generic recent-crash detector. Catches OOMs, main-thread exceptions,
        // and FATAL log entries that aren't the Workshop install crash (which
        // we already flagged above with richer detail).
        if (zPath) {
          const rc = await raceWithFallback(
            scanRecentCrash(zPath),
            FS_TIMEOUT_MS,
            CHECK_TIMED_OUT,
          );
          if (rc === CHECK_TIMED_OUT) {
            checks.push(
              diagWarn(
                "server.error",
                "Server checks errored",
                "Some active-server checks could not run: the recent-crash scan did not finish within the time limit",
                {
                  category: "server",
                  params: {
                    reason:
                      "the recent-crash scan did not finish within the time limit",
                  },
                },
              ),
            );
          } else if (rc && !(workshopCrashed && rc.kind === "workshop")) {
            const ageMin = Math.max(
              0,
              Math.round((Date.now() - rc.logMtime.getTime()) / 60000),
            );
            const ageLabel =
              ageMin < 60
                ? `${ageMin}m ago`
                : ageMin < 1440
                  ? `${Math.round(ageMin / 60)}h ago`
                  : `${Math.round(ageMin / 1440)}d ago`;
            // rc.kind is a small fixed enum (oom/workshop/mainException/
            // fatal), but `variant: rc.kind` would be a VARIABLE reference at
            // the call site -- invisible to the registry test's regex scan
            // the same way a ternary or template literal is, even though the
            // set of values is closed. Four literal branches instead, so
            // every kind is statically findable. Label differs per kind
            // (baked into each variant's own locale entry, not a param);
            // hint only really differs oom-vs-not, but each variant still
            // carries its own complete hint per the "variants are self-
            // contained" rule -- some duplication, deliberately.
            const recentCrashMessage = `Found in server-console.txt (last update ${ageLabel}): ${rc.line}`;
            const recentCrashParams = { ageLabel, line: rc.line };
            if (rc.kind === "oom") {
              checks.push(
                diagFail("server.recentCrash", `Recent crash: ${rc.label}`, recentCrashMessage, {
                  category: "server",
                  hint: "Raise the server's Java heap (-Xmx in the start script) or reduce mod count.",
                  meta: { kind: rc.kind, logMtime: rc.logMtime },
                  params: recentCrashParams,
                  variant: "oom",
                }),
              );
            } else if (rc.kind === "workshop") {
              checks.push(
                diagFail("server.recentCrash", `Recent crash: ${rc.label}`, recentCrashMessage, {
                  category: "server",
                  hint: "Open the Logs page and read the stack trace around the timestamp.",
                  meta: { kind: rc.kind, logMtime: rc.logMtime },
                  params: recentCrashParams,
                  variant: "workshop",
                }),
              );
            } else if (rc.kind === "mainException") {
              checks.push(
                diagFail("server.recentCrash", `Recent crash: ${rc.label}`, recentCrashMessage, {
                  category: "server",
                  hint: "Open the Logs page and read the stack trace around the timestamp.",
                  meta: { kind: rc.kind, logMtime: rc.logMtime },
                  params: recentCrashParams,
                  variant: "mainException",
                }),
              );
            } else {
              checks.push(
                diagFail("server.recentCrash", `Recent crash: ${rc.label}`, recentCrashMessage, {
                  category: "server",
                  hint: "Open the Logs page and read the stack trace around the timestamp.",
                  meta: { kind: rc.kind, logMtime: rc.logMtime },
                  params: recentCrashParams,
                  variant: "fatal",
                }),
              );
            }
          }
        }

        // INI-driven checks (mods/workshop consistency, map validity, drift,
        // sandbox vars). Parsed once and reused.
        const iniPathForActive =
          zPath && activeServer.serverName
            ? path.join(zPath, "Server", `${activeServer.serverName}.ini`)
            : null;
        const ini = iniPathForActive
          ? await raceWithFallback(
              parseServerIni(iniPathForActive),
              FS_TIMEOUT_MS,
              null,
            )
          : null;

        const [wsScan, localScan] =
          ini && installDir
            ? await Promise.all([
                raceWithFallback(scanWorkshopMods(installDir), FS_TIMEOUT_MS, CHECK_TIMED_OUT),
                raceWithFallback(scanLocalMods(zPath), FS_TIMEOUT_MS, CHECK_TIMED_OUT),
              ])
            : [null, null];
        if (wsScan === CHECK_TIMED_OUT || localScan === CHECK_TIMED_OUT) {
          // Not an empty mod folder: judging Mods= on it would call every mod
          // missing and offer the fix that rewrites the ini.
          checks.push(
            diagWarn(
              "server.error",
              "Server checks errored",
              "Some active-server checks could not run: the mod folder scan did not finish within the time limit",
              {
                category: "server",
                params: {
                  reason: "the mod folder scan did not finish within the time limit",
                },
              },
            ),
          );
        } else if (ini && installDir) {
          // Resolve every Mods= entry to either a Workshop mod folder or a
          // local mod folder. Anything unresolved means "this mod will not
          // load" — silent and one of the most painful PZ-server gotchas.
          const wsModNames = new Set();
          const wsMapNames = new Set();
          for (const v of wsScan.values()) {
            for (const m of v.mods) wsModNames.add(m);
            for (const m of v.maps) wsMapNames.add(m);
          }

          const allUnresolved = ini.Mods.filter(
            (m) => !wsModNames.has(m) && !localScan.mods.has(m),
          );
          // Numeric "Mods=" entries are almost always Workshop IDs that the
          // user pasted into the wrong field. They can never resolve as mod
          // folder names, so flag them separately with a safe auto-fix.
          const numericInMods = allUnresolved.filter((m) => /^\d{5,}$/.test(m));
          const unresolvedMods = allUnresolved.filter(
            (m) => !/^\d{5,}$/.test(m),
          );

          if (numericInMods.length > 0) {
            const shown = numericInMods.slice(0, 5).join(", ");
            const list =
              numericInMods.length > 5
                ? `${shown}, +${numericInMods.length - 5} more`
                : shown;
            const plural = numericInMods.length === 1 ? "y" : "ies";
            checks.push(
              diagWarn(
                "mods.numericInMods",
                "Workshop IDs misplaced in Mods=",
                `${numericInMods.length} numeric entr${plural} in Mods= look like Workshop IDs, not mod folder names: ${list}. These belong in WorkshopItems= and will never load from Mods=.`,
                {
                  category: "server",
                  hint: "Remove these from Mods= and add them to WorkshopItems= instead.",
                  meta: { numericInMods },
                  params: { count: numericInMods.length, list },
                },
              ),
            );
          }

          if (allUnresolved.length === 0 && ini.Mods.length > 0) {
            checks.push(
              diagOk(
                "mods.resolved",
                "Mods= entries all resolve",
                `${ini.Mods.length} mod${ini.Mods.length === 1 ? "" : "s"} listed, all match an installed Workshop or local mod folder.`,
                { category: "server", params: { count: ini.Mods.length } },
              ),
            );
          } else if (unresolvedMods.length > 0) {
            const shown = unresolvedMods.slice(0, 5).join(", ");
            const list =
              unresolvedMods.length > 5
                ? `${shown}, +${unresolvedMods.length - 5} more`
                : shown;
            // Per-ID triage so the Server Config deep-link can say WHY each
            // entry failed instead of just listing it -- see
            // triageUnresolvedMods's own comment above for what each cause
            // does and doesn't claim to know.
            const normalizedInstallPathForOp = path
              .normalize(installDir)
              .toLowerCase();
            const steamOperationActive = hasActiveSteamOperation(
              normalizedInstallPathForOp,
            );
            const anyWorkshopMissingFromDisk = ini.WorkshopItems.some(
              (id) => /^\d{1,15}$/.test(id) && !wsScan.has(id),
            );
            const installedModNames = [...wsModNames, ...localScan.mods];
            const unresolvedTriage = triageUnresolvedMods(
              unresolvedMods,
              installedModNames,
              { steamOperationActive, anyWorkshopMissingFromDisk },
            );
            checks.push(
              diagFail(
                "mods.resolved",
                "Mods= entries do not resolve",
                `${unresolvedMods.length} of ${ini.Mods.length} Mods= entries don't match any installed Workshop or local mod ID: ${list}.`,
                {
                  category: "server",
                  hint: "Usually a typo, missing WorkshopItems= ID, or the mod hasn't finished downloading. Fix in Server Config.",
                  meta: { unresolvedMods, unresolvedTriage },
                  params: { count: unresolvedMods.length, total: ini.Mods.length, list },
                },
              ),
            );
          }

          // WorkshopItems= entries that don't appear in Mods= are subscribed
          // but disabled — usually intentional, sometimes a bug. Warn quietly.
          const modSet = new Set(ini.Mods);
          const orphanWorkshop = [];
          // Also flag IDs in WorkshopItems= that don't exist on disk at all —
          // these are "dead subscriptions" that will never load and just waste
          // Steam bandwidth on every server start.
          const deadWorkshop = [];
          for (const id of ini.WorkshopItems) {
            if (!/^\d{1,15}$/.test(id)) continue;
            const v = wsScan.get(id);
            if (!v) {
              // Subscribed but no folder on disk → dead.
              deadWorkshop.push(id);
              continue;
            }
            const provides = [...v.mods, ...v.maps];
            if (provides.length === 0) continue;
            if (!provides.some((name) => modSet.has(name)))
              orphanWorkshop.push(id);
          }
          if (orphanWorkshop.length > 0 || deadWorkshop.length > 0) {
            const all = [...orphanWorkshop, ...deadWorkshop];
            const shown = all.slice(0, 5).join(", ");
            const list =
              all.length > 5 ? `${shown}, +${all.length - 5} more` : shown;
            const parts = [];
            if (orphanWorkshop.length)
              parts.push(
                `${orphanWorkshop.length} downloaded but not in Mods=`,
              );
            if (deadWorkshop.length)
              parts.push(
                `${deadWorkshop.length} not on disk (dead subscription)`,
              );
            const orphanWorkshopHint =
              "Auto-fix triages each ID: downloaded → resolves and adds to Mods=; ignored or missing → removes from WorkshopItems=.";
            const orphanWorkshopMeta = {
              orphanWorkshop: all,
              downloadedOrphans: orphanWorkshop,
              deadOrphans: deadWorkshop,
            };
            const orphanWorkshopMessage = `${all.length} Workshop item${all.length === 1 ? " is" : "s are"} listed in WorkshopItems= but won't load: ${parts.join(", ")}. IDs: ${list}.`;
            // Which two-of-three-clauses combination the sentence needs is
            // itself the thing that varies (downloaded-only / dead-only /
            // both), not just the numbers inside one fixed template --
            // variant, three literal branches.
            if (orphanWorkshop.length > 0 && deadWorkshop.length > 0) {
              checks.push(
                diagWarn("mods.orphanWorkshop", "Subscribed Workshop items not enabled", orphanWorkshopMessage, {
                  category: "server",
                  hint: orphanWorkshopHint,
                  meta: orphanWorkshopMeta,
                  params: { count: all.length, downloadedCount: orphanWorkshop.length, deadCount: deadWorkshop.length, list },
                  variant: "both",
                }),
              );
            } else if (orphanWorkshop.length > 0) {
              checks.push(
                diagWarn("mods.orphanWorkshop", "Subscribed Workshop items not enabled", orphanWorkshopMessage, {
                  category: "server",
                  hint: orphanWorkshopHint,
                  meta: orphanWorkshopMeta,
                  params: { count: all.length, downloadedCount: orphanWorkshop.length, list },
                  variant: "downloadedOnly",
                }),
              );
            } else {
              checks.push(
                diagWarn("mods.orphanWorkshop", "Subscribed Workshop items not enabled", orphanWorkshopMessage, {
                  category: "server",
                  hint: orphanWorkshopHint,
                  meta: orphanWorkshopMeta,
                  params: { count: all.length, deadCount: deadWorkshop.length, list },
                  variant: "deadOnly",
                }),
              );
            }
          }

          // Duplicate Mods= / WorkshopItems= entries (cosmetic but confusing).
          const dupMods = ini.Mods.filter((m, i, a) => a.indexOf(m) !== i);
          const dupWs = ini.WorkshopItems.filter(
            (m, i, a) => a.indexOf(m) !== i,
          );
          if (dupMods.length || dupWs.length) {
            const parts = [];
            if (dupMods.length)
              parts.push(
                `${dupMods.length} duplicate Mods= entr${dupMods.length === 1 ? "y" : "ies"}`,
              );
            if (dupWs.length)
              parts.push(
                `${dupWs.length} duplicate WorkshopItems= entr${dupWs.length === 1 ? "y" : "ies"}`,
              );
            const dupMessage = `${parts.join(", ")} in the server config.`;
            const dupHint = "Tidy up Server Config — duplicates can confuse mod-load order.";
            const dupMeta = {
              dupMods: [...new Set(dupMods)],
              dupWs: [...new Set(dupWs)],
            };
            // Same "which clauses does the sentence need" variance as
            // orphanWorkshop above -- three literal branches.
            if (dupMods.length && dupWs.length) {
              checks.push(
                diagWarn("mods.duplicates", "Duplicate mod entries", dupMessage, {
                  category: "server",
                  hint: dupHint,
                  meta: dupMeta,
                  params: { dupModsCount: dupMods.length, dupWsCount: dupWs.length },
                  variant: "both",
                }),
              );
            } else if (dupMods.length) {
              checks.push(
                diagWarn("mods.duplicates", "Duplicate mod entries", dupMessage, {
                  category: "server",
                  hint: dupHint,
                  meta: dupMeta,
                  params: { dupModsCount: dupMods.length },
                  variant: "modsOnly",
                }),
              );
            } else {
              checks.push(
                diagWarn("mods.duplicates", "Duplicate mod entries", dupMessage, {
                  category: "server",
                  hint: dupHint,
                  meta: dupMeta,
                  params: { dupWsCount: dupWs.length },
                  variant: "workshopOnly",
                }),
              );
            }
          }

          // Map= validity. `Muldraugh, KY` is the built-in base map; everything
          // else has to come from a mod's media/maps/ folder. Match case-
          // insensitively because PZ's Windows resolver is case-insensitive
          // and many map mods use mixed case folder names.
          const BUILTIN_MAPS = new Set(["Muldraugh, KY"]);
          const mapNamesKnownLower = new Set();
          for (const m of BUILTIN_MAPS) mapNamesKnownLower.add(m.toLowerCase());
          for (const m of wsMapNames) mapNamesKnownLower.add(m.toLowerCase());
          for (const m of localScan.maps)
            mapNamesKnownLower.add(m.toLowerCase());
          // Build a lowercase set of every *mod folder name* so we can detect
          // the classic confusion: "I put my mod name in Map=" (it belongs in
          // Mods= only).
          const modNamesKnownLower = new Set();
          for (const m of wsModNames) modNamesKnownLower.add(m.toLowerCase());
          for (const m of localScan.mods)
            modNamesKnownLower.add(m.toLowerCase());

          const missingMaps = ini.Map.filter(
            (m) => !mapNamesKnownLower.has(m.toLowerCase()),
          );
          if (ini.Map.length > 0 && missingMaps.length === 0) {
            checks.push(
              diagOk(
                "mods.maps",
                "Map= entries resolve",
                `${ini.Map.length} map layer${ini.Map.length === 1 ? "" : "s"} configured.`,
                { category: "server", params: { count: ini.Map.length } },
              ),
            );
          } else if (missingMaps.length > 0) {
            const modsInMap = missingMaps.filter((m) =>
              modNamesKnownLower.has(m.toLowerCase()),
            );
            const trulyMissing = missingMaps.filter(
              (m) => !modNamesKnownLower.has(m.toLowerCase()),
            );
            const parts = [];
            if (modsInMap.length > 0) {
              parts.push(
                `${modsInMap.length} entr${modsInMap.length === 1 ? "y is a mod" : "ies are mods"}, not a map (belong only in Mods=): ${modsInMap.join(", ")}`,
              );
            }
            if (trulyMissing.length > 0) {
              parts.push(
                `${trulyMissing.length} not found in any installed mod: ${trulyMissing.join(", ")}`,
              );
            }
            const mapsMessage = `${missingMaps.length} entr${missingMaps.length === 1 ? "y" : "ies"} in Map= cannot be found. ${parts.join(". ")}.`;
            const mapsMeta = { missingMaps, modsInMap, trulyMissing };
            const modsInMapList = modsInMap.join(", ");
            const trulyMissingList = trulyMissing.join(", ");
            // Same "which clauses" variance as orphanWorkshop/duplicates
            // above -- three literal branches, each with its own hint (the
            // hint ternary already picked a different sentence per case, so
            // this was already effectively three scenarios before params
            // ever entered the picture).
            if (modsInMap.length > 0 && trulyMissing.length > 0) {
              checks.push(
                diagFail("mods.maps", "Map= entries do not resolve", mapsMessage, {
                  category: "server",
                  hint: "Remove mod names from Map=, and add the matching map mod or fix spelling for the rest.",
                  meta: mapsMeta,
                  params: {
                    count: missingMaps.length,
                    modsInMapCount: modsInMap.length,
                    modsInMapList,
                    trulyMissingCount: trulyMissing.length,
                    trulyMissingList,
                  },
                  variant: "both",
                }),
              );
            } else if (modsInMap.length > 0) {
              checks.push(
                diagFail("mods.maps", "Map= entries do not resolve", mapsMessage, {
                  category: "server",
                  hint: "These names are mods, not maps. Remove them from Map= — they only need to be in Mods=.",
                  meta: mapsMeta,
                  params: { count: missingMaps.length, modsInMapCount: modsInMap.length, modsInMapList },
                  variant: "modsOnly",
                }),
              );
            } else {
              checks.push(
                diagFail("mods.maps", "Map= entries do not resolve", mapsMessage, {
                  category: "server",
                  hint: "Players will spawn into the void. Add the matching map mod or fix the spelling in Server Config.",
                  meta: mapsMeta,
                  params: { count: missingMaps.length, trulyMissingCount: trulyMissing.length, trulyMissingList },
                  variant: "missingOnly",
                }),
              );
            }
          }
        }

        // Config drift — panel settings vs server.ini ground truth.
        if (ini) {
          const drift = [];
          const panelRconPort = parseInt(activeServer.rconPort, 10);
          if (
            Number.isFinite(panelRconPort) &&
            ini.RCONPort &&
            panelRconPort !== ini.RCONPort
          ) {
            drift.push(
              `RCON port: panel ${panelRconPort} vs ini ${ini.RCONPort}`,
            );
          }
          if (
            activeServer.rconPassword &&
            ini.RCONPassword &&
            activeServer.rconPassword !== ini.RCONPassword
          ) {
            drift.push("RCON password differs from server.ini");
          }
          const panelGamePort = parseInt(activeServer.serverPort, 10);
          // Not comparable when the panel's start script passes the port as
          // -port (the game then ignores DefaultPort), nor for a container,
          // whose published port may differ from the one inside.
          const comparesGamePort =
            Number.isFinite(panelGamePort) &&
            !["docker-local", "docker-managed"].includes(resolveProvider(activeServer)) &&
            (panelGamePort === DEFAULT_GAME_PORT || !launchesPanelStartScript(activeServer));
          if (
            comparesGamePort &&
            ini.DefaultPort &&
            panelGamePort !== ini.DefaultPort
          ) {
            drift.push(
              `Game port: panel ${panelGamePort} vs ini DefaultPort ${ini.DefaultPort}`,
            );
          }
          if (drift.length > 0) {
            checks.push(
              diagFail(
                "server.configDrift",
                "Panel config differs from server.ini",
                drift.join("; ") + ".",
                {
                  category: "server",
                  hint: "Edit Servers → Edit to match server.ini, or update server.ini via Server Config.",
                  meta: { drift },
                },
              ),
            );
          } else {
            checks.push(
              diagOk(
                "server.configDrift",
                "Panel config matches server.ini",
                comparesGamePort
                  ? "RCON port, password, and game port agree with server.ini."
                  : "RCON port and password agree with server.ini.",
                { category: "server" },
              ),
            );
          }
        }

        // Sandbox vars file — admins edit this to set server-wide defaults.
        // Server boots without it (uses built-in defaults), which silently
        // ignores any tuning the user thought they applied.
        const sandboxDir = !activeServer.isRemote && serverConfigDirOf(activeServer).dir;
        if (sandboxDir && activeServer.serverName) {
          const check = await buildSandboxVarsCheck(
            activeServer.serverName,
            path.join(sandboxDir, `${activeServer.serverName}_SandboxVars.lua`),
          );
          checks.push({ ...check, meta: { ...check.meta, serverId: activeServer.id ?? null } });
        }

        // Stale .lock files in the save folder — these block PZ from
        // resuming a save and are a classic "server won't boot, no obvious
        // error" symptom after a hard crash.
        if (zPath && activeServer.serverName) {
          const savesRoot = path.join(zPath, "Saves");
          const saveDirCandidates = [
            path.join(savesRoot, "Multiplayer", activeServer.serverName),
          ];
          if (
            activeServer.savename &&
            activeServer.savename !== activeServer.serverName
          ) {
            saveDirCandidates.push(
              path.join(savesRoot, "Multiplayer", activeServer.savename),
            );
          }
          let saveStats = null;
          let saveDirUsed = null;
          for (const sp of saveDirCandidates) {
            const st = await safeStat(sp);
            if (st && st.isDirectory()) {
              // scanSaveStats gets a budget comfortably under the outer
              // raceWithFallback below, so it almost always finishes (with
              // truncated: true if it ran out of room) rather than being
              // raced away -- the outer wrap stays only as a last-resort
              // safety net. Both `null` (raced away) and `truncated: true`
              // (self-bounded early exit) mean the same thing to the check
              // below: this scan could not fully confirm the save is clean.
              saveStats = await raceWithFallback(
                scanSaveStats(sp, FS_TIMEOUT_MS * 3),
                FS_TIMEOUT_MS * 4,
                null,
              );
              saveDirUsed = sp;
              break;
            }
          }
          const staleLocksCheck = buildStaleLocksCheck(saveStats, saveDirUsed);
          if (staleLocksCheck) checks.push(staleLocksCheck);
          // Save-size info is emitted in the Storage section below — we
          // stash the stats on the response context via a per-request var.
          req._diagSaveStats = saveStats ? { ...saveStats, saveDirUsed } : null;
        }

        // Actually run the bundled JRE to make sure it's not a truncated
        // SteamCMD install. The existing `server.jre` check only verifies
        // the binary file is present.
        if (installDir) {
          const javaBin = await findBundledJavaToProbe(installDir);
          if (javaBin) {
            const probe = await raceWithFallback(probeJre(javaBin), 5000, {
              ok: false,
              error: "timeout",
            });
            if (probe.ok) {
              // probe.version, when present, is raw `java -version` tool
              // output -- language-agnostic, embedded as-is via a param.
              // The fallback phrase for the rare case where nothing was
              // captured stays untranslated English in that one case; not
              // worth a variant for how narrow it is.
              checks.push(
                diagOk(
                  "server.jreWorks",
                  "Bundled JRE runs",
                  probe.version || "java -version executed successfully.",
                  {
                    category: "server",
                    params: { version: probe.version || "java -version executed successfully." },
                  },
                ),
              );
            } else {
              const reason = probe.error || "unknown";
              // Whether there's captured stdout/stderr to show is a
              // structural difference (a whole extra clause), not just a
              // data difference -- variant, two branches.
              if (probe.output) {
                checks.push(
                  diagFail(
                    "server.jreWorks",
                    "Bundled JRE failed to run",
                    `java -version did not succeed: ${reason}. Output: ${probe.output}`,
                    {
                      category: "server",
                      hint: "Re-run SteamCMD to reinstall the JRE, or ensure the bundled libraries are present alongside the binary.",
                      params: { reason, output: probe.output },
                      variant: "withOutput",
                    },
                  ),
                );
              } else {
                checks.push(
                  diagFail(
                    "server.jreWorks",
                    "Bundled JRE failed to run",
                    `java -version did not succeed: ${reason}.`,
                    {
                      category: "server",
                      hint: "Re-run SteamCMD to reinstall the JRE, or ensure the bundled libraries are present alongside the binary.",
                      params: { reason },
                      variant: "withoutOutput",
                    },
                  ),
                );
              }
            }
          }
        }
      }
    } catch (e) {
      const reason = e?.message || "unknown";
      checks.push(
        diagWarn(
          "server.error",
          "Server checks errored",
          `Some active-server checks could not run: ${reason}`,
          { category: "server", params: { reason } },
        ),
      );
    }

    // ─── PanelBridge IPC ──────────────────────────────────────────────
    try {
      {
        const bridgeStatus = panelBridgeService?.getStatus?.() || null;
        if (!bridgeStatus?.configured) {
          checks.push(
            diagSkip(
              "bridge.configured",
              "PanelBridge bridge path",
              "Bridge path not yet configured (server may be starting up).",
              { category: "bridge" },
            ),
          );
        } else {
          checks.push(
            diagOk(
              "bridge.configured",
              "Bridge path configured",
              "Bridge IPC directory is set.",
              { category: "bridge" },
            ),
          );

          const bridgePath = bridgeStatus.bridgePath;
          if (await safePathWritable(bridgePath)) {
            checks.push(
              diagOk(
                "bridge.writable",
                "Bridge directory writable",
                "Panel can write commands.json for the mod.",
                { category: "bridge" },
              ),
            );
          } else if (!(await safePathExists(bridgePath))) {
            checks.push(
              diagWarn(
                "bridge.writable",
                "Bridge directory missing",
                "Bridge folder does not exist yet — it will be created when the mod first writes status.json.",
                { category: "bridge" },
              ),
            );
          } else if (process.platform === "linux") {
            checks.push(
              diagFail(
                "bridge.writable",
                "Bridge directory not writable",
                "Panel can't write to the bridge directory. Mod won't receive commands.",
                {
                  category: "bridge",
                  hint: "Check ownership / chmod on the Zomboid Lua folder (often needs the panel user to own ~/Zomboid)",
                  variant: "linux",
                },
              ),
            );
          } else {
            checks.push(
              diagFail(
                "bridge.writable",
                "Bridge directory not writable",
                "Panel can't write to the bridge directory. Mod won't receive commands.",
                {
                  category: "bridge",
                  hint: "Check filesystem permissions on the Lua write folder",
                  variant: "other",
                },
              ),
            );
          }

          const status = bridgeStatus.modStatus;
          const conn = bridgeStatus.connection;
          if (status?.alive) {
            const ageText = fmtAge(status.age || 0);
            checks.push(
              diagOk(
                "bridge.heartbeat",
                "Mod heartbeat fresh",
                `Status from mod ${ageText}.`,
                { category: "bridge", params: { age: ageText } },
              ),
            );
          } else if (serverRunning === null) {
            checks.push(
              diagSkip(
                "bridge.heartbeat",
                "Mod heartbeat",
                "Server process state is unknown — heartbeat status cannot be inferred from it.",
                { category: "bridge", variant: "unknown" },
              ),
            );
          } else if (serverRunning === false) {
            checks.push(
              diagSkip(
                "bridge.heartbeat",
                "Mod heartbeat",
                "Server is offline — heartbeat resumes when it starts.",
                { category: "bridge" },
              ),
            );
          } else if (conn?.statusFile?.exists) {
            // Two distinct "fail" scenarios (stale vs never-written) with
            // different messages -- variant, same discipline as db.backup's
            // four-way warn fan-out in batch 3.
            const ageText = fmtAge(conn.statusFile.age || 0);
            checks.push(
              diagFail(
                "bridge.heartbeat",
                "Mod heartbeat stale",
                `Last heartbeat ${ageText}. Mod may have crashed or be unloaded.`,
                {
                  category: "bridge",
                  hint: "Check server console.txt for PanelBridge errors",
                  params: { age: ageText },
                  variant: "stale",
                },
              ),
            );
          } else {
            // The remedy doesn't assume a delivery method: the default
            // panel-installed PanelBridge is never in Mods= or WorkshopItems=,
            // so it points at the block that knows how this server gets it
            // (as panelBridge.js's bridgeSilentSinceStart does). Nor does the
            // message claim the mod isn't loaded: this also fires during a
            // normal start, while the world is still loading (minutes on
            // Build 42), before PanelBridge's first write.
            checks.push(
              diagFail(
                "bridge.heartbeat",
                "No mod heartbeat",
                "status.json has not been written yet.",
                {
                  category: "bridge",
                  hint: "PanelBridge reports once the world has loaded. If it stays silent, see “How PanelBridge is installed” in Settings › PanelBridge.",
                  variant: "never",
                },
              ),
            );
          }
        }
      }
    } catch (e) {
      const reason = e?.message || "unknown";
      checks.push(
        diagWarn(
          "bridge.error",
          "Bridge checks errored",
          `Bridge IPC checks could not run: ${reason}`,
          { category: "bridge", params: { reason } },
        ),
      );
    }

    // ─── Storage & Database ────────────────────────────────────────────
    try {
      const exists = await safePathExists(paths.dbPath);
      if (!exists) {
        checks.push(
          diagFail(
            "db.exists",
            "Database file missing",
            "data/db.json does not exist. Panel cannot persist any settings.",
            { category: "storage" },
          ),
        );
      } else if (!(await safePathWritable(paths.dbPath))) {
        // hint's content genuinely differs by platform (a real command vs a
        // generic phrase) -- variant, not params; message is identical
        // either way, so it's written once per variant rather than shared.
        if (process.platform === "linux") {
          checks.push(
            diagFail(
              "db.writable",
              "Database not writable",
              "db.json exists but is read-only. Settings changes will fail.",
              {
                category: "storage",
                hint: "Run: chmod u+w data/db.json (and check the data/ directory is owned by the panel user)",
                variant: "linux",
              },
            ),
          );
        } else {
          checks.push(
            diagFail(
              "db.writable",
              "Database not writable",
              "db.json exists but is read-only. Settings changes will fail.",
              {
                category: "storage",
                hint: "Check file permissions on data/db.json",
                variant: "other",
              },
            ),
          );
        }
      } else {
        checks.push(
          diagOk(
            "db.writable",
            "Database accessible",
            // dbStats.collections is a { name: count } map, not an array --
            // .length was always undefined, and .size was never a field on
            // this object at all (it's fileSizeBytes) -- so this check was
            // structurally incapable of ever printing anything but "?
            // collections, 0 MB", on the one screen whose whole purpose is
            // being trustworthy about the panel's own state.
            formatDbAccessibleMessage(dbStats),
            {
              category: "storage",
              params: {
                count: dbStats ? Object.keys(dbStats.collections).length : "?",
                size: fmtMB(dbStats?.fileSizeBytes),
              },
            },
          ),
        );
      }
    } catch (e) {
      const reason = e?.message || "unknown error";
      checks.push(
        diagWarn(
          "db.exists",
          "Database check failed",
          `Could not inspect db.json: ${reason}`,
          { category: "storage", params: { reason } },
        ),
      );
    }

    const lockProtectionCheck = buildLockProtectionCheck();
    if (lockProtectionCheck) checks.push(lockProtectionCheck);

    try {
      const backupsDir = path.join(paths.dataDir, "backups");
      if (await safePathExists(backupsDir)) {
        const files = await safeReaddir(backupsDir);
        if (!files) {
          // Same "warn" status as the unreadable-directory catch below and
          // the no-backups/old-backup branches further down -- four
          // genuinely different sentences under one id+status, so each
          // gets its own variant rather than colliding at one locale key.
          checks.push(
            diagWarn(
              "db.backup",
              "Backup status unknown",
              "Could not read the backup directory (timeout or permission denied).",
              { category: "storage", variant: "unreadable" },
            ),
          );
        } else {
          const stats = await Promise.all(
            files
              .filter((f) => f.endsWith(".json"))
              .map(async (f) => {
                const st = await safeStat(path.join(backupsDir, f));
                return st ? st.mtimeMs : 0;
              }),
          );
          const newest = stats.length > 0 ? Math.max(...stats) : 0;
          const age = newest ? Date.now() - newest : Infinity;
          if (!newest) {
            checks.push(
              diagWarn(
                "db.backup",
                "No database backups",
                "No db.json backups found. Manual backup recommended before risky changes.",
                {
                  category: "storage",
                  hint: "Debug → Database → Create Backup",
                  variant: "none",
                },
              ),
            );
          } else if (age < 24 * 3600_000) {
            const ageText = fmtAge(age);
            checks.push(
              diagOk(
                "db.backup",
                "Database backup recent",
                `Newest backup ${ageText}.`,
                { category: "storage", params: { age: ageText } },
              ),
            );
          } else {
            const ageText = fmtAge(age);
            checks.push(
              diagWarn(
                "db.backup",
                "Database backup old",
                `Newest backup ${ageText}. Consider creating a fresh one.`,
                {
                  category: "storage",
                  hint: "Debug → Database → Create Backup",
                  params: { age: ageText },
                  variant: "old",
                },
              ),
            );
          }
        }
      } else {
        checks.push(
          diagInfo(
            "db.backup",
            "Backup directory not yet created",
            "Will be created on first backup.",
            { category: "storage" },
          ),
        );
      }
    } catch (e) {
      const reason = e?.message || "unknown error";
      checks.push(
        diagWarn(
          "db.backup",
          "Backup status unknown",
          `Could not inspect backups: ${reason}`,
          { category: "storage", params: { reason }, variant: "error" },
        ),
      );
    }

    try {
      if (await safePathWritable(paths.logsDir)) {
        checks.push(
          diagOk(
            "logs.writable",
            "Logs directory writable",
            "Panel can write logs.",
            { category: "storage" },
          ),
        );
      } else {
        checks.push(
          diagFail(
            "logs.writable",
            "Logs directory not writable",
            "Cannot write to logs folder — log capture and downloads will fail.",
            { category: "storage" },
          ),
        );
      }

      {
        const disk = await getDiskFree(paths.dataDir);
        if (!disk) {
          checks.push(
            diagSkip(
              "disk.free",
              "Disk space",
              "Free space check not supported on this platform.",
              { category: "storage" },
            ),
          );
        } else if (disk.free < 500 * 1024 * 1024) {
          const freeText = fmtGB(disk.free);
          const totalText = fmtGB(disk.total);
          checks.push(
            diagFail(
              "disk.free",
              "Disk almost full",
              `Only ${freeText} free of ${totalText} on data drive.`,
              {
                category: "storage",
                hint: "Free up disk space — saves and backups will fail",
                params: { free: freeText, total: totalText },
              },
            ),
          );
        } else if (disk.free < 5 * 1024 * 1024 * 1024) {
          const freeText = fmtGB(disk.free);
          const totalText = fmtGB(disk.total);
          checks.push(
            diagWarn(
              "disk.free",
              "Low disk space",
              `${freeText} free of ${totalText} on data drive.`,
              { category: "storage", params: { free: freeText, total: totalText } },
            ),
          );
        } else {
          const freeText = fmtGB(disk.free);
          const totalText = fmtGB(disk.total);
          checks.push(
            diagOk(
              "disk.free",
              "Disk space healthy",
              `${freeText} free of ${totalText}.`,
              { category: "storage", params: { free: freeText, total: totalText } },
            ),
          );
        }
      }

      // Save folder size + chunk count. Computed in the active-server block
      // and stashed on req for us so we don't walk the tree twice.
      {
        const ss = req._diagSaveStats;
        if (ss) {
          const sizeGb = ss.totalBytes / 1024 / 1024 / 1024;
          const summary =
            `${fmtGB(ss.totalBytes)} across ${ss.chunks.toLocaleString()} chunk${ss.chunks === 1 ? "" : "s"}` +
            (ss.truncated ? " (scan truncated)" : "");
          const meta = {
            totalBytes: ss.totalBytes,
            chunks: ss.chunks,
            truncated: ss.truncated,
            saveDir: ss.saveDirUsed,
          };
          // Same three params for all three statuses below -- "chunk(s)"
          // follows this codebase's existing count-suffix convention (see
          // errors.json's ROLE_HAS_MEMBERS) rather than real i18next
          // pluralization; truncatedSuffix is "" when not truncated, a
          // valid param value (present, just empty), not treated as missing.
          const sizeParams = {
            size: fmtGB(ss.totalBytes),
            chunks: ss.chunks.toLocaleString(),
            truncatedSuffix: ss.truncated ? " (scan truncated)" : "",
          };
          if (sizeGb > 30) {
            checks.push(
              diagWarn(
                "storage.saveSize",
                "Save folder very large",
                `${summary}. Backups, restores, and chunk cleanups will be slow.`,
                {
                  category: "storage",
                  hint: "Run the Chunk Cleaner to trim unloaded cells, or archive old saves.",
                  meta,
                  params: sizeParams,
                },
              ),
            );
          } else if (sizeGb > 10) {
            checks.push(
              diagInfo("storage.saveSize", "Save folder large", `${summary}.`, {
                category: "storage",
                meta,
                params: sizeParams,
              }),
            );
          } else {
            checks.push(
              diagOk("storage.saveSize", "Save folder healthy", `${summary}.`, {
                category: "storage",
                meta,
                params: sizeParams,
              }),
            );
          }
        }
      }
    } catch (e) {
      const reason = e?.message || "unknown";
      checks.push(
        diagWarn(
          "storage.error",
          "Storage checks errored",
          `Logs/disk checks could not run: ${reason}`,
          { category: "storage", params: { reason } },
        ),
      );
    }

    // ─── Runtime ───────────────────────────────────────────────────────
    try {
      {
        const mem = process.memoryUsage();
        // heapTotal is just the size of the V8 segment currently allocated —
        // it grows on demand (in chunks) as heapUsed approaches it, so
        // heapUsed/heapTotal routinely sits at 80-95% under completely
        // normal, healthy operation (most visible right after startup or
        // under light load, before V8 has needed to grow the segment much).
        // That ratio was previously used directly as the health-check
        // percentage, which fired constant false "heap usage high/critical"
        // warnings unrelated to actual memory pressure. The only ratio that
        // means anything is heapUsed against the real ceiling — V8's actual
        // configured heap_size_limit (what --max-old-space-size controls,
        // several GB by default) — since that's the number that matters for
        // "is this process actually at risk of an out-of-memory crash".
        const heapLimit = v8.getHeapStatistics().heap_size_limit;
        const heapPct = heapLimit > 0 ? (mem.heapUsed / heapLimit) * 100 : 0;
        const detail = `${fmtMB(mem.heapUsed)} used of ${fmtMB(heapLimit)} limit (${fmtMB(mem.heapTotal)} currently allocated).`;
        // "detail" embeds English words ("used of", "limit", "currently
        // allocated") -- passing it as one opaque param would leave that
        // English fragment inside translated text. Broken into its three
        // numbers instead so the whole sentence is real French.
        const heapParams = {
          pct: heapPct.toFixed(0),
          heapUsed: fmtMB(mem.heapUsed),
          heapLimit: fmtMB(heapLimit),
          heapTotal: fmtMB(mem.heapTotal),
        };
        if (heapPct >= 90) {
          checks.push(
            diagFail(
              "runtime.heap",
              "Heap usage critical",
              `Heap at ${heapPct.toFixed(0)}% of its limit. ${detail} Restart recommended.`,
              { category: "runtime", params: heapParams },
            ),
          );
        } else if (heapPct >= 75) {
          checks.push(
            diagWarn(
              "runtime.heap",
              "Heap usage high",
              `Heap at ${heapPct.toFixed(0)}% of its limit. ${detail}`,
              { category: "runtime", params: heapParams },
            ),
          );
        } else {
          checks.push(
            diagOk(
              "runtime.heap",
              "Heap usage healthy",
              `${heapPct.toFixed(0)}% of limit. ${detail}`,
              { category: "runtime", params: heapParams },
            ),
          );
        }

        const totalHostMem = os.totalmem();
        const freeHostMem = os.freemem();
        const usedPct = ((totalHostMem - freeHostMem) / totalHostMem) * 100;
        if (freeHostMem < 256 * 1024 * 1024) {
          checks.push(
            diagFail(
              "runtime.hostMem",
              "Host RAM exhausted",
              `Only ${fmtMB(freeHostMem)} free of ${fmtGB(totalHostMem)}. Server may crash.`,
              { category: "runtime", params: { free: fmtMB(freeHostMem), total: fmtGB(totalHostMem) } },
            ),
          );
        } else if (usedPct > 90) {
          checks.push(
            diagWarn(
              "runtime.hostMem",
              "Host RAM pressure",
              `${usedPct.toFixed(0)}% used (${fmtGB(totalHostMem - freeHostMem)} / ${fmtGB(totalHostMem)}).`,
              {
                category: "runtime",
                params: {
                  pct: usedPct.toFixed(0),
                  used: fmtGB(totalHostMem - freeHostMem),
                  total: fmtGB(totalHostMem),
                },
              },
            ),
          );
        } else {
          checks.push(
            diagOk(
              "runtime.hostMem",
              "Host RAM healthy",
              `${usedPct.toFixed(0)}% used of ${fmtGB(totalHostMem)}.`,
              { category: "runtime", params: { pct: usedPct.toFixed(0), total: fmtGB(totalHostMem) } },
            ),
          );
        }

        const uptimeText = fmtAge(process.uptime() * 1000).replace(" ago", "");
        checks.push(
          diagInfo(
            "runtime.uptime",
            "Panel uptime",
            `${uptimeText}.`,
            { category: "runtime", params: { uptime: uptimeText } },
          ),
        );
      }
    } catch (e) {
      const reason = e?.message || "unknown";
      checks.push(
        diagWarn(
          "runtime.error",
          "Runtime checks errored",
          `Memory/uptime checks could not run: ${reason}`,
          { category: "runtime", params: { reason } },
        ),
      );
    }

    // ─── Updates ───────────────────────────────────────────────────────
    // Steam Workshop API probe is needed by both update.steamApi and the
    // host-clock check (we read its Date response header). Compute once.
    const steamProbe = await raceWithFallback(probeSteamWorkshopApi(), 6000, {
      reachable: false,
      error: "timeout",
    });
    try {
      if (steamProbe.reachable) {
        checks.push(
          diagOk(
            "update.steamApi",
            "Steam Workshop API reachable",
            `api.steampowered.com responded in ${steamProbe.latencyMs} ms (HTTP ${steamProbe.statusCode}).`,
            {
              category: "updates",
              params: { latencyMs: steamProbe.latencyMs, statusCode: steamProbe.statusCode },
            },
          ),
        );
      } else {
        const reason = steamProbe.error || `HTTP ${steamProbe.statusCode}`;
        checks.push(
          diagWarn(
            "update.steamApi",
            "Steam Workshop API unreachable",
            `Could not reach api.steampowered.com (${reason}). Mod-update polling and the Workshop crash detector will both go blind.`,
            {
              category: "updates",
              hint: "Check the panel host's outbound HTTPS access.",
              params: { reason },
            },
          ),
        );
      }

      // Host-clock skew vs Steam's server-side time. Cron-scheduled tasks
      // depend on the local clock being correct; mod publish timestamps too.
      if (steamProbe.serverTime) {
        const skewMs = steamProbe.localTime - steamProbe.serverTime;
        const absSkew = Math.abs(skewMs);
        const direction = skewMs > 0 ? "ahead" : "behind";
        const fmt =
          absSkew < 60000
            ? `${Math.round(absSkew / 1000)}s`
            : `${Math.round(absSkew / 60000)}m`;
        if (absSkew >= 5 * 60 * 1000) {
          // Two independent axes -- which way the clock is off, and which
          // platform's fix instructions apply -- need four literal-variant
          // branches, not a template-built "`${direction}_${platform}`"
          // string: that would be exactly the same invisible-to-static-scan
          // problem as a ternary variant, just spelled differently. Message
          // itself only needs `skew` as a param; the direction word is part
          // of each variant's own pre-written sentence, not substituted, so
          // French can phrase "en avance sur"/"en retard sur" naturally
          // instead of forcing one template to accept either.
          const isLinuxPlatform = process.platform === "linux";
          const failMessage = `Panel host clock is ${fmt} ${direction} of Steam time. Scheduled tasks will fire at the wrong wall-clock time and HTTPS handshakes may fail.`;
          if (direction === "ahead" && isLinuxPlatform) {
            checks.push(
              diagFail("runtime.timeSkew", "Host clock is wrong", failMessage, {
                category: "runtime",
                hint: "Run: sudo timedatectl set-ntp true",
                meta: { skewMs },
                params: { skew: fmt },
                variant: "ahead_linux",
              }),
            );
          } else if (direction === "ahead") {
            checks.push(
              diagFail("runtime.timeSkew", "Host clock is wrong", failMessage, {
                category: "runtime",
                hint: "Settings → Date & Time → Set time automatically",
                meta: { skewMs },
                params: { skew: fmt },
                variant: "ahead_other",
              }),
            );
          } else if (isLinuxPlatform) {
            checks.push(
              diagFail("runtime.timeSkew", "Host clock is wrong", failMessage, {
                category: "runtime",
                hint: "Run: sudo timedatectl set-ntp true",
                meta: { skewMs },
                params: { skew: fmt },
                variant: "behind_linux",
              }),
            );
          } else {
            checks.push(
              diagFail("runtime.timeSkew", "Host clock is wrong", failMessage, {
                category: "runtime",
                hint: "Settings → Date & Time → Set time automatically",
                meta: { skewMs },
                params: { skew: fmt },
                variant: "behind_other",
              }),
            );
          }
        } else if (absSkew >= 30 * 1000) {
          const warnMessage = `Panel host clock is ${fmt} ${direction} of Steam time.`;
          if (direction === "ahead") {
            checks.push(
              diagWarn("runtime.timeSkew", "Host clock slightly off", warnMessage, {
                category: "runtime",
                meta: { skewMs },
                params: { skew: fmt },
                variant: "ahead",
              }),
            );
          } else {
            checks.push(
              diagWarn("runtime.timeSkew", "Host clock slightly off", warnMessage, {
                category: "runtime",
                meta: { skewMs },
                params: { skew: fmt },
                variant: "behind",
              }),
            );
          }
        } else {
          checks.push(
            diagOk(
              "runtime.timeSkew",
              "Host clock in sync",
              `Within ${fmt} of Steam time.`,
              { category: "runtime", meta: { skewMs }, params: { skew: fmt } },
            ),
          );
        }
      }

      if (panelUpdateChecker) {
        const installDir = path.dirname(panelUpdateChecker.getExeBasePath());
        const rollbackNoticeCheck = buildUpdateRollbackNoticeCheck(
          installDir,
          panelUpdateChecker.currentVersion,
        );
        if (rollbackNoticeCheck) checks.push(rollbackNoticeCheck);
      }

      if (panelUpdateChecker?.updateAvailable) {
        const latest =
          panelUpdateChecker.latestRelease?.tag_name ||
          panelUpdateChecker.latestRelease?.name ||
          "newer version";
        const currentVersion = panelUpdateChecker.currentVersion || "?";
        checks.push(
          diagInfo(
            "update.panel",
            "Panel update available",
            `${latest} is newer than your installed v${currentVersion}.`,
            {
              category: "updates",
              hint: "Settings → Updates",
              params: { latest, version: currentVersion },
            },
          ),
        );
      } else if (panelUpdateChecker) {
        const currentVersion = panelUpdateChecker.currentVersion || "?";
        checks.push(
          diagOk(
            "update.panel",
            "Panel up to date",
            `Running v${currentVersion}.`,
            { category: "updates", params: { version: currentVersion } },
          ),
        );
      }

      {
        const outdated = (trackedMods || []).filter(
          (m) => m.update_available,
        ).length;
        if (outdated > 0) {
          checks.push(
            diagInfo(
              "update.mods",
              "Mod updates available",
              `${outdated} mod${outdated === 1 ? "" : "s"} have updates on Steam Workshop.`,
              { category: "updates", hint: "Mods → Update Subscriptions", params: { count: outdated } },
            ),
          );
        } else if ((trackedMods || []).length > 0) {
          checks.push(
            diagOk(
              "update.mods",
              "All mods current",
              `${trackedMods.length} tracked, none flagged for update.`,
              { category: "updates", params: { count: trackedMods.length } },
            ),
          );
        }
      }
    } catch (e) {
      const reason = e?.message || "unknown";
      checks.push(
        diagWarn(
          "updates.error",
          "Update checks errored",
          `Update checks could not run: ${reason}`,
          { category: "updates", params: { reason } },
        ),
      );
    }

    // ─── Aggregate ─────────────────────────────────────────────────────
    const summary = { ok: 0, warn: 0, fail: 0, info: 0, skip: 0 };
    for (const c of checks) summary[c.status] = (summary[c.status] || 0) + 1;
    const overall =
      summary.fail > 0 ? "fail" : summary.warn > 0 ? "warn" : "ok";

    // Every check's optional `params` (interpolation data for the client's
    // translated version of `message`/`label`/`hint` — see
    // client/src/lib/diagnosticsTranslation.ts) goes through the same
    // path-redaction as any other error param before it leaves the server.
    const sanitizedChecks = checks.map((c) =>
      c.params ? { ...c, params: sanitizeErrorParams(c.params) } : c,
    );

    res.json({
      timestamp: new Date().toISOString(),
      overall,
      summary,
      categories: DIAG_CATEGORIES,
      checks: sanitizedChecks,
      durationMs: Date.now() - t0,
    });
  } catch (error) {
    log.error(`Diagnostics failed: ${error.message}`);
    res.status(500).json({ error: sanitizeError(error.message) });
  }
});

// ─── World Map Diagnostics ───────────────────────────────────────────
// Dedicated checks for everything the World Map page depends on:
// tile CDNs (tiles.pzmap.org), PanelBridge handlers
// for live player/vehicle/safehouse data, save folder layout (B41 vs B42),
// and the local /api/map proxy itself.
const TILE_PROBE_TIMEOUT_MS = 5000;
const WORLDMAP_HANDLERS = [
  "getServerInfo",
  "getVehiclesDetailed",
  "getSafehouses",
  "triggerAirdrop",
];

async function probeTile(url) {
  const t0 = Date.now();
  try {
    const ctrl = AbortSignal.timeout(TILE_PROBE_TIMEOUT_MS);
    // HEAD avoids transferring the full image. Some CDNs reject HEAD —
    // fall back to a ranged GET for the first byte.
    let resp = await fetch(url, { method: "HEAD", signal: ctrl }).catch(
      () => null,
    );
    if (!resp || !resp.ok) {
      resp = await fetch(url, {
        method: "GET",
        headers: { Range: "bytes=0-0" },
        signal: AbortSignal.timeout(TILE_PROBE_TIMEOUT_MS),
      });
    }
    return {
      url,
      reachable: resp.ok || resp.status === 206,
      statusCode: resp.status,
      latencyMs: Date.now() - t0,
      error: null,
    };
  } catch (e) {
    return {
      url,
      reachable: false,
      statusCode: null,
      latencyMs: Date.now() - t0,
      error: e?.name === "TimeoutError" ? "timeout" : e?.message || "unknown",
    };
  }
}

async function detectSaveBuild(savePath) {
  // B42 stores chunks as map/X/Y.bin, B41 stores them as map_X_Y.bin in the save root.
  if (!(await safePathExists(savePath))) return "unknown";
  const mapDir = path.join(savePath, "map");
  if (await safePathExists(mapDir)) {
    const entries = await safeReaddir(mapDir);
    if (entries && entries.some((e) => /^\d+$/.test(e))) return "b42";
  }
  const rootEntries = await safeReaddir(savePath);
  if (rootEntries && rootEntries.some((e) => /^map_\d+_\d+\.bin$/.test(e)))
    return "b41";
  return "unknown";
}

// god's dispatch, 2026-09-08 (part 2 of the pidLock.js fix, ea286e15):
// isLockProtectionDisabled() (utils/pidLock.js) is non-null only when
// acquireLock() succeeded WITHOUT actually creating a lock, because the
// data directory turned out to be one of the accepted read-only/access-
// restricted cases -- previously logged once as a warn and never surfaced
// again. "Fatal" is off the table (that specific case is a real, supported
// deployment shape), so the only remaining lever is making the degraded
// state persistently visible instead of silent -- exactly the pattern
// nearly every other fix tonight followed: the panel telling the operator
// something untrue (here, nothing at all) about its own state. Exported so
// it can be unit tested directly rather than only reachable through the
// full /diagnostics handler's many other dependencies.
export function buildLockProtectionCheck() {
  const disabled = isLockProtectionDisabled();
  if (!disabled) return null;
  return diagWarn(
    "storage.lockProtection",
    "Duplicate-instance protection is disabled",
    `The panel could not create its startup lock file (${disabled.code}) and is running without protection against a second instance starting against the same data directory.`,
    {
      category: "storage",
      hint: "This is expected on a deliberately read-only or access-restricted data directory. If that wasn't intentional, check permissions on the data directory; otherwise make sure your deployment only ever runs one panel instance at a time.",
      params: { code: disabled.code },
    },
  );
}

// god's addition to Q3 (harden-updater, 2026-09-08): a presence-based
// Linux rollback (build.js's generateStartSh(), rollback_failed_update())
// can now fire silently -- the operator ends up running an OLDER version
// than the one they installed with nothing telling them why, retries the
// same update, and hits the same regression. rollback_failed_update()
// leaves a durable breadcrumb (a plain `cp` of the update-bundle.json
// journal, before removing it -- no bash-side JSON parsing needed, every
// field the journal already had survives the copy) at a fixed path next to
// the panel's own binary. This turns that breadcrumb into a Diagnostics
// entry the operator will actually see when investigating "why didn't my
// update take" -- exactly the symptom this whole feature exists to
// prevent going unexplained. Exported so it can be unit tested directly,
// matching buildLockProtectionCheck()'s convention above.
export function buildUpdateRollbackNoticeCheck(installDir, currentVersion) {
  const noticePath = path.join(installDir, ".update-rollback-notice.json");
  let notice;
  try {
    notice = JSON.parse(fs.readFileSync(noticePath, "utf-8"));
  } catch {
    return null;
  }
  const failedVersion = notice?.version || "an update";
  // currentVersion is what THIS process is actually running right now --
  // by construction it can only be the restored build, since a version
  // that successfully passed its own startup handshake would already have
  // deleted this same notice file's source journal (acknowledgeUpdateBundle()).
  // Always stated (never conditionally omitted) so the English fallback
  // here matches the one fixed sentence the locale files render.
  const resolvedCurrentVersion = currentVersion || "?";
  return diagWarn(
    "update.rollback",
    "An update was automatically rolled back",
    `Version ${failedVersion} failed to complete its startup handshake and was automatically reverted. You are currently running v${resolvedCurrentVersion}.`,
    {
      category: "updates",
      hint: "This build likely has a real problem, not a one-off -- check logs/supervisor.log from around the time of the revert before retrying the same version. Delete .update-rollback-notice.json from the install folder to dismiss this notice.",
      params: { version: failedVersion, currentVersion: resolvedCurrentVersion },
    },
  );
}

// server.sandboxCorrupt / server.sandboxVars. Corrupt means the game can't
// load the file: it does not parse, or it has no SandboxVars table
// (validateSandboxLua().valid, the same check as GET /sandbox/validate).
// Either way the dedicated server exits on boot. This used to count braces
// only, so a missing comma, an empty file or "SandboxVars = nil" showed as
// "SandboxVars present" (#197). `detail` is the parser's own message.
// Exported so it can be tested without the whole handler.
export async function buildSandboxVarsCheck(serverName, sbxPath) {
  let source;
  try {
    source = await fs.promises.readFile(sbxPath, "utf-8");
  } catch (error) {
    if (error.code !== "ENOENT") {
      return diagSkip(
        "server.sandboxVars",
        "SandboxVars could not be checked",
        "The panel could not read SandboxVars.lua. Check the file and its permissions.",
        { category: "server" },
      );
    }
    return diagWarn(
      "server.sandboxVars",
      "SandboxVars missing",
      `${serverName}_SandboxVars.lua not found. Server will boot with built-in defaults; any custom sandbox tuning will be ignored.`,
      {
        category: "server",
        hint: "Open Server Config → Sandbox to generate one, or copy from another server.",
        params: { serverName },
      },
    );
  }

  const check = validateSandboxLua(source);
  if (!check.valid) {
    const detail = check.error?.message || "unbalanced braces";
    return diagFail(
      "server.sandboxCorrupt",
      "SandboxVars.lua is corrupt",
      `The game can't load ${serverName}_SandboxVars.lua (${detail}), so the dedicated server exits on boot.`,
      {
        category: "server",
        hint: "Use the automated repair below, or restore from a .bak backup in the same folder.",
        params: { serverName, detail },
      },
    );
  }
  return diagOk(
    "server.sandboxVars",
    "SandboxVars present",
    `${serverName}_SandboxVars.lua is in place.`,
    { category: "server", params: { serverName } },
  );
}

// server.startScript: the script a start of the active server runs, looked
// for in the folder it runs it from. GH #167 changed which script that is
// for a managed server with a name (resolveLaunchMode() "managed"): only its
// own StartServer_<name>.bat / start-server_<name>.sh, which the panel
// writes from the server's settings before every start
// (routes/server.js's refreshLaunchTargetBeforeStart()) into
// `serverPath || installPath`. While that file is missing, a start refuses
// with SERVER_START_SCRIPT_MISSING (serverManager.js's
// _assertNamedStartupScriptPresent()) and never falls back to the stock
// StartServer64.bat / start-server.sh. This check used to take the first of
// the named and stock scripts it found in `installPath || serverPath`, so it
// reported "Start script found" for the exact setup whose every start fails:
// a folder the panel can't write, with only the stock script in it.
//
// The stock candidates stay for every server the panel doesn't write the
// named script for: no server name, a custom start command, a
// Docker-mapped container (its image owns the launch command), and an
// explicit PZ_SERVER_BAT (resolveManagedStartupScript()). A custom launcher
// path keeps the lookup it always had.
//
// The write probe is fs.access(W_OK). On Linux, where #167 was reported, it
// sees ownership, mode bits and a read-only mount. Windows answers it from
// the read-only attribute alone, so there a folder the panel can't write
// shows as "not written yet" (a warning), never as a false failure.
// Exported so it can be tested without the whole handler; `platform` and
// `env` are parameters only for tests.
export async function buildStartScriptCheck(
  activeServer,
  { platform = process.platform, env = process.env } = {},
) {
  const isWin = platform === "win32";
  const serverName = activeServer?.serverName || "";
  const launchesNamedScript = launchesPanelStartScript(activeServer, {
    windows: isWin,
    env,
  });

  const dir = launchesNamedScript
    ? activeServer.serverPath || activeServer.installPath
    : activeServer?.installPath || activeServer?.serverPath;
  // Linux is case-sensitive — list each script variant explicitly.
  const candidates = launchesNamedScript
    ? [managedStartupScriptName(serverName, isWin)]
    : isWin
      ? [
          serverName ? `StartServer_${serverName}.bat` : null,
          "StartServer64.bat",
          "StartServer64_nosteam.bat",
          "StartServer32.bat",
        ]
      : [
          serverName ? `start-server_${serverName}.sh` : null,
          "start-server.sh",
          "start-server-nosteam.sh",
        ];
  let foundScript = null;
  let scriptStat = null;
  for (const name of candidates) {
    if (!name || !dir) continue;
    const st = await safeStat(path.join(dir, name));
    if (st && st.isFile()) {
      foundScript = name;
      scriptStat = st;
      break;
    }
  }

  if (foundScript) {
    // On Linux, verify the executable bit. On Windows, mode bits are
    // meaningless so we just confirm presence.
    if (!isWin && scriptStat && (scriptStat.mode & 0o111) === 0) {
      // Different "warn" scenarios for this id (not-executable, not-found,
      // not-written-yet) need distinct label/message text, not just
      // different data in the same template -- variant, not params, same
      // reasoning as server.installPath in the handler.
      return diagWarn(
        "server.startScript",
        "Start script not executable",
        `${foundScript} exists but has no executable bit. The panel cannot launch it.`,
        {
          category: "server",
          hint: `Run: chmod +x ${foundScript}`,
          params: { script: foundScript },
          variant: "notExecutable",
        },
      );
    }
    return diagOk(
      "server.startScript",
      "Start script found",
      `Using ${foundScript}.`,
      { category: "server", params: { script: foundScript } },
    );
  }

  if (launchesNamedScript) {
    const script = candidates[0];
    if (await safePathWritable(dir)) {
      return diagWarn(
        "server.startScript",
        "Start script not written yet",
        `${script} isn't in the install folder yet. The panel writes it from this server's settings before every start.`,
        {
          category: "server",
          hint: "Nothing to do before the first start. If Start then fails because the script is missing, check that the panel can write to the install folder.",
          params: { script },
          variant: "notWrittenYet",
        },
      );
    }
    return diagFail(
      "server.startScript",
      "Start script missing",
      `${script} isn't in the install folder, and the panel can't write to that folder. Every start will stop with an error until it can.`,
      {
        category: "server",
        hint: "Give the panel's account write access to the install folder (on Docker, check PUID/PGID), or point this server at a folder it can write to in Servers → Edit.",
        params: { script },
        variant: "folderNotWritable",
      },
    );
  }

  const scriptPattern = isWin ? "StartServer*.bat" : "start-server*.sh";
  return diagWarn(
    "server.startScript",
    "Start script not found",
    `No ${scriptPattern} in install path. Server can't be started from the panel.`,
    { category: "server", params: { pattern: scriptPattern }, variant: "notFound" },
  );
}

// server.nativeLibs (Linux only): which folders the game's native libraries
// load from, and -- the 2026-10-01 42.21 incident -- a leftover natives/
// folder from an older build whose libraries differ from linux64/'s (see
// utils/nativeLibraryPaths.js). A warning, not a failure, and the fix
// (renaming the folder) is the operator's call -- the panel never deletes
// it. Each `variant` is a call-site literal so diagnosticsCheckRegistry
// .test.js can enumerate them:
//   nativesFirst -- the search order itself (a ProjectZomboid64.json that
//     puts natives/ before linux64/) loads natives/'s OLDER copies: the
//     incident, for every launcher that follows the game's file.
//   leftoverNativesPartial -- natives/ also holds libraries linux64/ has no
//     copy of, so removing it isn't called safe whoever launches.
//   leftoverNatives -- the panel's own start script launches (linux64/
//     first): only a custom launcher that puts natives/ first is exposed.
//   leftoverNativesOwnLauncher -- a Docker image's command, a custom start
//     command or launcher, or the stock script starts this server, and the
//     panel can't see what order that uses.
// The "ok" reading names the folders only when the panel's own script
// launches -- for any other launcher that would be a claim the panel never
// checked. Returns null when there's nothing true to report (Windows, no
// game libraries where the panel looks, or a clean install another
// launcher starts).
export async function buildNativeLibrariesCheck(
  activeServer,
  { platform = process.platform, env = process.env } = {},
) {
  if (platform === "win32") return null;
  const gameDir = resolveGameDirForNativeCheck(activeServer);
  if (!gameDir) return null;
  const panelScript = launchesPanelStartScript(activeServer, {
    windows: false,
    env,
  });

  const leftover = await detectLeftoverNativeLibraries(gameDir, { platform });
  if (leftover?.loadsLeftoverFirst) {
    const libraries = leftover.libraries.join(", ");
    return diagWarn(
      "server.nativeLibs",
      "Older game libraries load first",
      `ProjectZomboid64.json puts natives/ before linux64/, so the server loads older copies of the game's native libraries from natives/ (${libraries}) instead of the current ones in linux64/, and can crash during world saves.`,
      {
        category: "server",
        hint: "While the server is stopped, rename the natives/ folder (for example to natives.old), or verify the game files with SteamCMD so ProjectZomboid64.json matches the installed build. The panel never deletes it.",
        params: { libraries },
        variant: "nativesFirst",
      },
    );
  }
  if (leftover && leftover.onlyInLeftover.length > 0) {
    const libraries = leftover.libraries.join(", ");
    const onlyInLeftover = leftover.onlyInLeftover.join(", ");
    return diagWarn(
      "server.nativeLibs",
      "Old game libraries in natives/",
      `The natives/ folder holds copies of the game's native libraries that differ from linux64/ (${libraries}), and also ${onlyInLeftover}, which linux64/ doesn't have. A start script or command that loads natives/ before linux64/ runs the old copies, and the server then crashes during world saves.`,
      {
        category: "server",
        hint: "Verify the game files with SteamCMD before you remove natives/: the server may still need the libraries only it holds. Renaming it (for example to natives.old) while the server is stopped can be undone. The panel never deletes it.",
        params: { libraries, onlyInLeftover },
        variant: "leftoverNativesPartial",
      },
    );
  }
  if (leftover && panelScript) {
    const libraries = leftover.libraries.join(", ");
    return diagWarn(
      "server.nativeLibs",
      "Old game libraries in natives/",
      `The natives/ folder holds copies of the game's native libraries that differ from linux64/ (${libraries}). The panel's start script loads linux64/, but a custom start script or command that loads natives/ first runs the old ones, and the server then crashes during world saves.`,
      {
        category: "server",
        hint: "It's safe to remove or rename the natives/ folder (for example to natives.old) while the server is stopped. The panel never deletes it.",
        params: { libraries },
        variant: "leftoverNatives",
      },
    );
  }
  if (leftover) {
    const libraries = leftover.libraries.join(", ");
    return diagWarn(
      "server.nativeLibs",
      "Old game libraries in natives/",
      `The natives/ folder holds copies of the game's native libraries that differ from linux64/ (${libraries}). This server starts with its own launcher (a Docker image's command, or a custom start script or command), not the panel's start script. If that launcher loads natives/ first, the server runs the old ones and crashes during world saves.`,
      {
        category: "server",
        hint: "It's safe to remove or rename the natives/ folder (for example to natives.old) while the server is stopped. The panel never deletes it.",
        params: { libraries },
        variant: "leftoverNativesOwnLauncher",
      },
    );
  }

  if (!panelScript) return null;
  const folders = (await listLoadedNativeLibraryFolders(gameDir, { platform })).join(", ");
  // No game library where the panel's script looks: an incomplete install,
  // which server.jre/server.startScript already speak to.
  if (!folders) return null;
  return diagOk(
    "server.nativeLibs",
    "Game native libraries",
    `The game loads its native libraries from ${folders}.`,
    { category: "server", params: { folders } },
  );
}

// Turns a scanSaveStats() result into the server.staleLocks diagnostics
// check (or null, when there's nothing to report). Kept as a standalone,
// module-level function (not inlined at its call site above, and NOT moved
// up near scanSaveStats itself) so this decision -- fail on a confirmed
// finding, warn honestly when the scan couldn't finish, stay silent only
// when it actually confirmed the save is clean -- can be unit tested
// directly (see server/tests/scanSaveStatsDeadline.test.js), while still
// living inside the GET /diagnostics-to-GET /worldmap textual range that
// server/tests/diagnosticsCheckRegistry.test.js scans for
// diagOk/Fail/Warn/Skip/Info calls to enforce locale coverage -- a call
// site outside that range is invisible to it. (Deliberately not spelling
// out that route-registration literal here, so this comment itself can't
// be mistaken by that test's own indexOf() scan for the boundary it's
// looking for -- exactly the bug this comment used to cause.)
function buildStaleLocksCheck(saveStats, saveDirUsed) {
  if (saveStats && saveStats.staleLocks.length > 0) {
    return diagFail(
      "server.staleLocks",
      "Stale lock files in save folder",
      `${saveStats.staleLocks.length} .lock file${saveStats.staleLocks.length === 1 ? "" : "s"} older than 1 hour in ${saveDirUsed}. PZ will refuse to load the save until they are removed.`,
      {
        category: "server",
        hint: "Stop the server, delete every *.lock file under the save folder, then restart.",
        meta: { staleLocks: saveStats.staleLocks.slice(0, 10) },
        // NOTE (flagged to god, not inherited by accident): `dir` is the
        // save folder's absolute path. The English fallback `message`
        // above already ships it unredacted (message/label/hint were never
        // sanitized, only `params` is) -- but sanitizeErrorParams() WILL
        // redact this specific param to "[path]" before a French client
        // ever sees it, since it's an absolute path. Net effect: French
        // users see strictly less detail here than English users for this
        // one check (a translation-richness gap, not a new security
        // exposure -- English was already unredacted).
        params: { count: saveStats.staleLocks.length, dir: saveDirUsed },
      },
    );
  }
  if (saveDirUsed && (!saveStats || saveStats.truncated)) {
    // The check could not finish (raced away by the outer timeout, or
    // self-truncated at MAX_FILES/the wall-clock budget) -- report that
    // honestly instead of silently omitting the check. A blank space here
    // previously meant "confirmed clean" and "gave up looking" identically;
    // they are not the same finding.
    return diagWarn(
      "server.staleLocks",
      "Could not fully check for stale lock files",
      `${saveDirUsed} is too large to fully scan for stale lock files within the diagnostics time budget. Stale lock files may be present but undetected.`,
      {
        category: "server",
        hint: "Run \"Delete stale lock files\" to scan and clear in one pass -- it gets a much larger time budget than this automatic check -- or check the save folder manually if the server won't boot.",
        params: { dir: saveDirUsed },
      },
    );
  }
  return null;
}

router.get("/worldmap", requirePermission("diagnostics.manage"), async (req, res) => {
  const t0 = Date.now();
  const checks = [];

  try {
    // Gather context with the same hard timeout we use for /diagnostics.
    const [activeServer] = await Promise.all([
      raceWithFallback(
        getActiveServer().catch(() => null),
        FS_TIMEOUT_MS,
        null,
      ),
    ]);

    if (!activeServer) {
      checks.push(
        diagWarn(
          "worldmap.activeServer",
          "No active server",
          "No server is currently active in the panel. The map will load tiles but cannot show players, vehicles, or safehouses.",
          {
            category: "worldmap",
            hint: "Servers → select one and click “Set active”.",
          },
        ),
      );
    }

    // ─── Tile sources ─────────────────────────────────────────────────
    // Probe the build and format the proxy actually resolves. A hardcoded
    // build/extension can report "reachable" while every real tile request
    // 404s, which is exactly how the top-down map broke silently.
    let b42Probe = null;
    let b41Probe = null;
    let b42TopProbe = null;
    let b42Dir = null;
    let b42TopFormat = null;
    try {
      b42Dir = await getB42Dir().catch(() => null);
      b42TopFormat = b42Dir ? await getB42TopFormat(b42Dir).catch(() => null) : null;

      // Build auto-detect can fail while tile serving still looks healthy: the
      // hardcoded fallback directory happens to match the live build today, so
      // a plain tile probe below would report "reachable" even though
      // discovery itself is dead and will silently pin the panel to an old
      // build the moment PZ ships a new one. Report on discovery itself,
      // separately from whether tiles for whatever build we landed on load.
      // Two states: getB42ResolutionStatus().source is 'dynamic' (the panel
      // resolved it from upstream itself) or 'fallback' (nobody resolved it;
      // the hardcoded build is in use, and this is the state that goes stale
      // silently -- see the warn branch). A third 'client' state (the
      // browser resolving what the panel couldn't) was investigated and
      // cancelled -- upstream sends no CORS headers on one host and
      // inconsistent bot-challenge behavior on the other, so it could not be
      // demonstrated to work. Do not resurrect it without new evidence.
      const resolution = getB42ResolutionStatus();
      if (resolution.source === "dynamic") {
        checks.push(
          diagOk(
            "worldmap.tiles.buildDetect",
            "B42 build auto-detect healthy",
            `Build ${resolution.directory} was resolved dynamically from build_list.json.`,
            {
              category: "worldmap",
              // Resolution goes through curl now (Node's fetch and https
              // share one blocked TLS stack) and only succeeds with a
              // realistic browser user-agent -- a generic or missing one
              // gets a 403. That's an upstream heuristic this panel does
              // not control and two independent checks tonight found it
              // behaving inconsistently across identical requests, so this
              // is "working right now", not a permanent fix.
              hint: "Resolution depends on an upstream bot-detection heuristic outside the panel's control, which has been observed responding inconsistently to identical requests. Treat this as working right now, not permanently solved -- it can start failing again with no change on the panel's side.",
              // i18n param key stays `build` (reads better in the message
              // template) even though the source property is `directory`.
              params: { build: resolution.directory },
            },
          ),
        );
      } else {
        // 'fallback': pzmap.org's bot protection refuses some networks for
        // good (Tower: HTTP 403 on every try). The built-in build is the
        // newest the panel knows and the map works, so this is information,
        // not a warning the operator can act on. A broken map still shows up
        // in the tile checks below. Any value outside the contract still
        // fails closed to the warning.
        checks.push(
          resolution.source !== "fallback" ? diagWarn(
            "worldmap.tiles.buildDetect",
            "B42 build auto-detect failed",
            `Using hardcoded build ${resolution.directory} because discovery failed: ${resolution.reason || "unknown reason"}. This will not track the next PZ map build until discovery starts working again.`,
            {
              category: "worldmap",
              hint: "Discovery asks the map service which build is current. If upstream is blocking the panel's requests, this may not be fixable from the panel side.",
              params: { build: resolution.directory, reason: resolution.reason || "unknown reason" },
            },
          ) : diagInfo(
            "worldmap.tiles.buildDetect",
            `Map build ${resolution.directory} (built in)`,
            `pzmap.org did not answer the panel's automatic build check (${resolution.reason || "unknown reason"}), so the map uses the panel's built-in build ${resolution.directory}. The map works normally.`,
            {
              category: "worldmap",
              hint: "pzmap.org guards its build list with bot protection that sometimes refuses servers. Nothing needs fixing on your side. After a Project Zomboid map update, update the panel to get the new map build.",
              params: { build: resolution.directory, reason: resolution.reason || "unknown reason" },
            },
          ),
        );
      }

      [b42Probe, b41Probe, b42TopProbe] = await Promise.all([
        probeTile(
          `${PZ_TILES_ROOT}/${b42Dir || "42.19.0"}/base/layer0_files/0/0_0.jpg`,
        ),
        probeTile(
          `${PZ_TILES_ROOT}/41.78.16/base/layer0_files/0/0_0.jpg`,
        ),
        b42Dir && b42TopFormat
          ? probeTile(
              `${PZ_TILES_ROOT}/${b42Dir}/base_top/layer0_files/10/0_0.${b42TopFormat}`,
            )
          : Promise.resolve(null),
      ]);

      if (b42Probe.reachable) {
        checks.push(
          diagOk(
            "worldmap.tiles.b42",
            "B42 tile CDN reachable",
            `Build ${b42Dir || "42.19.0"} responded in ${b42Probe.latencyMs} ms (HTTP ${b42Probe.statusCode}).`,
            {
              category: "worldmap",
              params: {
                build: b42Dir || "42.19.0",
                latencyMs: b42Probe.latencyMs,
                statusCode: b42Probe.statusCode,
              },
            },
          ),
        );
      } else {
        checks.push(
          diagFail(
            "worldmap.tiles.b42",
            "B42 tile CDN unreachable",
            `Could not reach tiles.pzmap.org for B42 tiles (${b42Probe.error || `HTTP ${b42Probe.statusCode}`}). The B42 base map will not load.`,
            {
              category: "worldmap",
              hint: "Check the panel host's outbound HTTPS access. The /api/map/tiles proxy fetches tiles server-side.",
              params: { detail: b42Probe.error || `HTTP ${b42Probe.statusCode}` },
            },
          ),
        );
      }

      if (b41Probe.reachable) {
        checks.push(
          diagOk(
            "worldmap.tiles.b41",
            "B41 tile CDN reachable",
            `tiles.pzmap.org responded in ${b41Probe.latencyMs} ms (HTTP ${b41Probe.statusCode}).`,
            {
              category: "worldmap",
              params: { latencyMs: b41Probe.latencyMs, statusCode: b41Probe.statusCode },
            },
          ),
        );
      } else {
        checks.push(
          diagWarn(
            "worldmap.tiles.b41",
            "B41 tile CDN unreachable",
            `Could not reach tiles.pzmap.org (${b41Probe.error || `HTTP ${b41Probe.statusCode}`}). B41 fallback tiles will not load.`,
            {
              category: "worldmap",
              hint: "Only relevant if you run a B41 server. Outbound HTTPS to tiles.pzmap.org is required.",
              params: { detail: b41Probe.error || `HTTP ${b41Probe.statusCode}` },
            },
          ),
        );
      }

      // The Chunk Cleaner uses the top-down render, which is published
      // separately from the isometric base and has changed image format
      // between builds. Probe it explicitly so a format/build mismatch is
      // reported instead of showing an empty map.
      if (b42TopProbe && b42TopProbe.reachable) {
        checks.push(
          diagOk(
            "worldmap.tiles.b42Top",
            "B42 top-down tiles reachable",
            `Build ${b42Dir} serves .${b42TopFormat} top-down tiles (HTTP ${b42TopProbe.statusCode}, ${b42TopProbe.latencyMs} ms).`,
            {
              category: "worldmap",
              params: {
                build: b42Dir,
                format: b42TopFormat,
                statusCode: b42TopProbe.statusCode,
                latencyMs: b42TopProbe.latencyMs,
              },
            },
          ),
        );
      } else if (b42TopProbe) {
        checks.push(
          diagFail(
            "worldmap.tiles.b42Top",
            "B42 top-down tiles unavailable",
            `Build ${b42Dir} did not serve a .${b42TopFormat} top-down tile (${b42TopProbe.error || `HTTP ${b42TopProbe.statusCode}`}). The Map Cleanup page will show chunks with no base map.`,
            {
              category: "worldmap",
              hint: "Upstream may have republished this build in a different image format. Re-run diagnostics after a few minutes; the panel re-reads the format from base_top/layer0.dzi every 24h or on restart.",
              params: {
                build: b42Dir,
                format: b42TopFormat,
                detail: b42TopProbe.error || `HTTP ${b42TopProbe.statusCode}`,
              },
            },
          ),
        );
      } else {
        checks.push(
          diagWarn(
            "worldmap.tiles.b42Top",
            "B42 top-down format unresolved",
            "Could not read base_top/layer0.dzi to determine the top-down tile format.",
            {
              category: "worldmap",
              hint: "Check outbound HTTPS access from the panel host.",
            },
          ),
        );
      }

      // Node 18+ AbortSignal.timeout availability
      if (
        typeof AbortSignal === "undefined" ||
        typeof AbortSignal.timeout !== "function"
      ) {
        checks.push(
          diagFail(
            "worldmap.runtime",
            "Tile proxy needs Node 18+",
            "AbortSignal.timeout is unavailable on this runtime. Every tile fetch will throw and return 502.",
            {
              category: "worldmap",
              hint: "Upgrade the panel host to Node 18+ (the bundled .exe already ships with this).",
            },
          ),
        );
      }
    } catch (e) {
      const reason = e?.message || "unknown";
      checks.push(
        diagWarn(
          "worldmap.tiles.error",
          "Tile reachability probe failed",
          `Tile probe could not complete: ${reason}`,
          { category: "worldmap", params: { reason } },
        ),
      );
    }

    // ─── PanelBridge live data ────────────────────────────────────────
    const bridgeStatus = panelBridgeService?.getStatus?.() || null;
    const bridgeRunning = !!bridgeStatus?.isRunning;
    // Call the service's own isModConnected() rather than re-deriving it from
    // bridgeStatus.modStatus -- this route used to check object-existence
    // (`!!bridgeStatus?.modStatus`), which is true even for the
    // {alive:false, waiting:true} placeholder handleStatusFailure() creates
    // on the very first failed poll, so it read "connected" forever once a
    // status object existed at all, no matter how many polls kept failing.
    // isModConnected() (`.modStatus?.alive === true`) is already used
    // correctly in five places in server/index.js; this was the one site
    // that reimplemented the check instead of calling the helper.
    const modConnected = panelBridgeService?.isModConnected?.() === true;
    const statusAge = bridgeStatus?.statusFile?.age ?? null;

    if (!bridgeStatus || !bridgeStatus.configured) {
      checks.push(
        diagFail(
          "worldmap.bridge.configured",
          "PanelBridge not configured",
          "The map gets live player positions, vehicles and safehouses from PanelBridge. Without it, the map will show only the static base tiles.",
          {
            category: "worldmap",
            hint: "Configure the active server's Zomboid Data Path so the bridge folder can be located.",
          },
        ),
      );
    } else if (!bridgeRunning) {
      checks.push(
        diagWarn(
          "worldmap.bridge.running",
          "PanelBridge service not running",
          "The bridge service is configured but not currently polling. Live map data will be empty.",
          { category: "worldmap" },
        ),
      );
    } else if (!modConnected) {
      checks.push(
        diagWarn(
          "worldmap.bridge.mod",
          "Mod not connected",
          "PanelBridge is running but the in-game mod has not written status.json yet. Players, vehicles and safehouses will not appear.",
          {
            category: "worldmap",
            hint: "Start the PZ server. If PanelBridge stays silent once the world has loaded, see “How PanelBridge is installed” in Settings › PanelBridge.",
          },
        ),
      );
    } else if (
      statusAge !== null &&
      statusAge > 15_000 &&
      // An empty server stops ticking Lua, so its heartbeat is always old.
      bridgeStatus.modStatus?.playerCount !== 0
    ) {
      const ageSeconds = Math.round(statusAge / 1000);
      checks.push(
        diagWarn(
          "worldmap.bridge.heartbeat",
          "Mod heartbeat stale",
          `Last status.json update was ${ageSeconds}s ago. Live map data may be stale.`,
          { category: "worldmap", params: { ageSeconds } },
        ),
      );
    } else if (statusAge !== null) {
      // Two genuinely different sentences (a trailing heartbeat-age clause
      // that either exists or doesn't), not a hole to fill in one sentence
      // -- variant, not params. See worldMapCheckRegistry.test.js's header
      // comment for the params-vs-variant rule.
      const ageSeconds = Math.round(statusAge / 1000);
      checks.push(
        diagOk(
          "worldmap.bridge",
          "Live data feed healthy",
          `PanelBridge running, mod connected, last heartbeat ${ageSeconds}s ago.`,
          { category: "worldmap", variant: "withHeartbeat", params: { ageSeconds } },
        ),
      );
    } else {
      checks.push(
        diagOk(
          "worldmap.bridge",
          "Live data feed healthy",
          "PanelBridge running, mod connected.",
          { category: "worldmap", variant: "withoutHeartbeat" },
        ),
      );
    }

    // Verify expected handler list — surfaced in the dedicated UI card,
    // no need to push an info check that inflates the summary count.

    // ─── Server build + active save ───────────────────────────────────
    let saveBuild = "unknown";
    let saveName = null;
    let savePath = null;
    let savesDir = null;
    let saveCount = 0;

    if (activeServer?.zomboidDataPath) {
      // PZ saves live under <zomboidData>/Saves/<gameMode>/<saveName>
      // We don't know which game mode, so just enumerate candidates.
      const savesRoot = path.join(activeServer.zomboidDataPath, "Saves");
      if (await safePathExists(savesRoot)) {
        // The server's own world; another one on disk only stands in for it.
        for (const name of [activeServer.serverName, activeServer.savename]) {
          if (!name || savePath) continue;
          const own = path.join(savesRoot, "Multiplayer", name);
          if ((await safeStat(own))?.isDirectory()) {
            savePath = own;
            saveName = name;
            savesDir = path.dirname(own);
          }
        }
        try {
          const modes = (await safeReaddir(savesRoot)) || [];
          for (const mode of modes) {
            const modeDir = path.join(savesRoot, mode);
            const st = await safeStat(modeDir);
            if (!st || !st.isDirectory()) continue;
            const saves = (await safeReaddir(modeDir)) || [];
            for (const s of saves) {
              const sp = path.join(modeDir, s);
              const sst = await safeStat(sp);
              if (sst && sst.isDirectory()) {
                saveCount++;
                if (!savePath) {
                  savePath = sp;
                  saveName = s;
                  savesDir = modeDir;
                }
              }
            }
          }
        } catch {
          // ignore enumeration errors
        }
      }

      if (saveCount === 0) {
        checks.push(
          diagInfo(
            "worldmap.save.none",
            "No save found yet",
            "No save folder under <zomboidData>/Saves. The server hasn't generated a world yet — the map will still render but without chunk data.",
            { category: "worldmap" },
          ),
        );
      } else {
        if (savePath) {
          saveBuild = await detectSaveBuild(savePath);
        }
        if (saveBuild === "b42") {
          checks.push(
            diagOk(
              "worldmap.save.build",
              "B42 save detected",
              `${saveCount} save(s); using ${saveName} for build detection (map/X/Y.bin layout).`,
              {
                category: "worldmap",
                variant: "b42",
                params: { saveCount, saveName },
              },
            ),
          );
        } else if (saveBuild === "b41") {
          checks.push(
            diagOk(
              "worldmap.save.build",
              "B41 save detected",
              `${saveCount} save(s); using ${saveName} (map_X_Y.bin layout). Map will switch to B41 tile source.`,
              {
                category: "worldmap",
                variant: "b41",
                params: { saveCount, saveName },
              },
            ),
          );
        } else {
          checks.push(
            diagWarn(
              "worldmap.save.build",
              "Save build not detected",
              `Found ${saveCount} save folder(s) but couldn\'t identify B41 vs B42 layout. Map will default to B42 origin and player coords may render off-screen on a B41 save.`,
              {
                category: "worldmap",
                hint: "Start the server once to materialise chunk files.",
                params: { saveCount },
              },
            ),
          );
        }
      }
    } else {
      checks.push(
        diagWarn(
          "worldmap.save.dataPath",
          "No Zomboid data path set",
          "Cannot locate save folders. Map auto-detection of B41/B42 will be skipped.",
          { category: "worldmap", hint: "Servers → Edit → Zomboid Data Path" },
        ),
      );
    }

    // ─── Map proxy (local) ────────────────────────────────────────────
    // The /api/map/tiles route is mounted unconditionally in index.js. Its
    // upstream URLs are already surfaced in the response payload, so we
    // skip pushing an info-only check here to keep the summary actionable.

    // ─── Aggregate ────────────────────────────────────────────────────
    const summary = { ok: 0, warn: 0, fail: 0, info: 0, skip: 0 };
    for (const c of checks) summary[c.status] = (summary[c.status] || 0) + 1;
    const overall =
      summary.fail > 0 ? "fail" : summary.warn > 0 ? "warn" : "ok";

    // Same params redaction pass as GET /diagnostics — see the comment
    // there (client/src/lib/diagnosticsTranslation.ts is the consumer).
    const sanitizedChecks = checks.map((c) =>
      c.params ? { ...c, params: sanitizeErrorParams(c.params) } : c,
    );

    res.json({
      timestamp: new Date().toISOString(),
      overall,
      summary,
      checks: sanitizedChecks,
      durationMs: Date.now() - t0,
      // Extra structured data the UI surfaces in dedicated panels.
      tileSources: {
        b42: b42Probe,
        b41: b41Probe,
      },
      bridge: bridgeStatus
        ? {
            configured: bridgeStatus.configured,
            isRunning: bridgeStatus.isRunning,
            modConnected,
            statusAgeMs: statusAge,
            bridgePath: bridgeStatus.bridgePath,
            consecutiveFailures: bridgeStatus.consecutiveFailures,
          }
        : null,
      handlers: WORLDMAP_HANDLERS,
      save: {
        zomboidDataPath: activeServer?.zomboidDataPath || null,
        savesDir,
        activeSaveName: saveName,
        activeSavePath: savePath,
        saveCount,
        build: saveBuild,
      },
      activeServer: activeServer
        ? {
            id: activeServer.id,
            name: activeServer.name || activeServer.serverName,
            serverName: activeServer.serverName,
          }
        : null,
      proxy: {
        b42: "/api/map/tiles/:level/:tile?floor=N",
        b41: "/api/map/b41tiles/:level/:tile",
      },
    });
  } catch (error) {
    log.error(`World map diagnostics failed: ${error.message}`);
    res.status(500).json({ error: sanitizeError(error.message) });
  }
});
router.get("/performance-history", requirePermission("diagnostics.manage"), async (req, res) => {
  try {
    const limit = parseClampedInteger(req.query.limit, 60, 1, 1440);
    // continuous-bug-hunt round 20 (charts mixing samples from two servers
    // after a switch): scope to whichever server is active RIGHT NOW, not
    // the unfiltered global history -- see getPerformanceHistory()'s own
    // comment for why undefined (every other caller) keeps the old
    // unfiltered behavior and only this operator-facing route opts in.
    const activeServer = await getActiveServer();
    const minutes = req.query.minutes === undefined ? null : parseClampedInteger(req.query.minutes, 60, 1, 1440);
    const since = minutes === null ? undefined : Date.now() - minutes * 60_000;
    const history = await getPerformanceHistory(limit, activeServer?.id ?? null, since);
    res.json({ history });
  } catch (error) {
    log.error(`Failed to get performance history: ${error.message}`);
    res.status(500).json({ error: sanitizeError(error.message) });
  }
});

// Record current performance snapshot (called periodically)
router.post("/performance-snapshot", requirePermission("diagnostics.manage"), async (req, res) => {
  try {
    const { memoryUsed, memoryTotal, cpuUsage, playerCount, serverRunning } =
      req.body || {};
    // Coerce + clamp each metric to a sane range. Unknown / missing values fall back to defaults.
    const toNum = (v, fallback) => {
      const n = Number(v);
      return Number.isFinite(n) ? n : fallback;
    };
    const clamp = (n, lo, hi) => Math.min(Math.max(n, lo), hi);
    const activeServer = await getActiveServer();
    await recordPerformanceSnapshot({
      serverId: activeServer?.id ?? null,
      memoryUsed: clamp(
        toNum(memoryUsed, process.memoryUsage().heapUsed),
        0,
        Number.MAX_SAFE_INTEGER,
      ),
      memoryTotal: clamp(
        toNum(memoryTotal, process.memoryUsage().heapTotal),
        0,
        Number.MAX_SAFE_INTEGER,
      ),
      cpuUsage: clamp(toNum(cpuUsage, 0), 0, 100),
      playerCount: clamp(Math.floor(toNum(playerCount, 0)), 0, 10_000),
      serverRunning: typeof serverRunning === "boolean" ? serverRunning : false,
    });
    res.json({ success: true });
  } catch (error) {
    log.error(`Failed to record performance snapshot: ${error.message}`);
    res.status(500).json({ error: sanitizeError(error.message) });
  }
});

// Database stats
router.get("/database", requirePermission("diagnostics.manage"), async (req, res) => {
  try {
    const stats = await getDatabaseStats();
    res.json(stats);
  } catch (error) {
    log.error(`Failed to get database stats: ${error.message}`);
    res.status(500).json({ error: sanitizeError(error.message) });
  }
});

// Create manual database backup
router.post("/database/backup", requirePermission("diagnostics.manage"), async (req, res) => {
  try {
    log.info("POST /database/backup");
    const result = await createDatabaseBackup();
    res.json(result);
  } catch (error) {
    log.error(`Failed to create database backup: ${error.message}`);
    res.status(500).json({ error: sanitizeError(error.message) });
  }
});

// Compact database (apply retention policies)
router.post("/database/compact", requirePermission("diagnostics.manage"), async (req, res) => {
  try {
    log.info("POST /database/compact");
    const result = await compactDatabase();
    res.json(result);
  } catch (error) {
    log.error(`Failed to compact database: ${error.message}`);
    res.status(500).json({ error: sanitizeError(error.message) });
  }
});

// Remove stale *.lock files from the active save folder. Refuses to run
// while the server is still alive so we don't yank a lock the JVM still
// holds open. Only deletes files older than 1 hour (matches the
// diagnostics threshold in scanSaveStats).
router.post("/clear-stale-locks", requirePermission("diagnostics.manage"), async (req, res) => {
  // re-entrancy sweep, 2026-09-10 (HIGH #2): this route's own comment
  // below already named FIVE sibling routes (wipe, delete-files, chunks.js's
  // delete-chunks/delete-region, backup.js's restore, templates.js's apply)
  // fixed for the exact "checked-then-race" shape this route was itself
  // still in -- an async running-check, followed well after it resolves by
  // a real unlink loop over the live save directory's .lock files, with
  // nothing stopping a /start from landing in the gap and launching the JVM
  // against a save mid-delete. Same fix as those five: take the process-wide
  // lifecycleCoordinator lock for the whole handler, acquired before the
  // running-check itself, not just around the delete loop.
  const activeServerForLock = await getActiveServer().catch(() => null);
  const lifecycleLock = acquireLifecycleLock(
    "clear-stale-locks",
    activeServerForLock?.id ?? null,
  );
  if (!lifecycleLock) {
    return res.status(409).json(lifecycleInProgressResponse());
  }
  try {
    log.info("POST /clear-stale-locks");
    const serverManager = req.app.get("serverManager");
    // getServerProcessDetails(), not checkServerRunning() -- the latter
    // discards the scan's own scanFailed flag and returns a plain boolean,
    // so a scan that completed but couldn't determine the server's state
    // (timeout, PowerShell/exec error) came back indistinguishable from
    // "confirmed stopped" and let this delete proceed, exactly the "yank a
    // lock the JVM still holds open" case this route's own comment warns
    // about. Same fail-open class already fixed at /wipe, /delete-files,
    // chunks.js's delete-chunks/delete-region, backup.js's restore, and
    // templates.js's apply. A thrown check (or no serverManager at all) also
    // fails closed now, instead of falling back to the unrelated
    // serverManager.isRunning flag.
    let details;
    try {
      if (typeof serverManager?.getServerProcessDetails === "function") {
        details = await serverManager.getServerProcessDetails();
      } else {
        return res.status(503).json({
          success: false,
          error: "Can't verify whether the server is actually stopped — the process-detection scan itself failed, not the server. Check the panel's log for the error. If this keeps happening, something on this host (antivirus, a full disk, or a missing system tool) may be blocking detection.",
        });
      }
    } catch {
      return res.status(503).json({
        success: false,
        error: "Can't verify whether the server is actually stopped — the process-detection scan itself failed, not the server. Check the panel's log for the error. If this keeps happening, something on this host (antivirus, a full disk, or a missing system tool) may be blocking detection.",
      });
    }
    // The scan can't see a game in another container or on another host, so
    // once it says "stopped", ask what else the panel knows (as chunks.js does).
    const rconService = req.app.get("rconService");
    const observed =
      details.scanFailed || details.running
        ? details.running
        : await resolveObservedServerRunning(
            { getServerProcessDetails: async () => details },
            rconService,
          ).catch(() => null);
    if (details.scanFailed || observed === null) {
      return res.status(503).json({
        success: false,
        error: "Can't verify whether the server is actually stopped — the process-detection scan itself failed, not the server. Check the panel's log for the error. If this keeps happening, something on this host (antivirus, a full disk, or a missing system tool) may be blocking detection.",
      });
    }
    if (observed || rconService?.connected) {
      return res.status(409).json({
        success: false,
        error:
          "Stop the server before clearing lock files. PZ holds these open while running.",
      });
    }

    const activeServer = await getActiveServer().catch(() => null);
    if (!activeServer) {
      return res
        .status(400)
        .json({ success: false, error: "No active server is configured." });
    }
    const zPath = activeServer.zomboidDataPath || null;
    if (!zPath || !activeServer.serverName) {
      return res.status(400).json({
        success: false,
        error:
          "Active server has no Zomboid data path or server name configured.",
      });
    }

    const savesRoot = path.join(zPath, "Saves");
    const candidates = [
      path.join(savesRoot, "Multiplayer", activeServer.serverName),
    ];
    if (
      activeServer.savename &&
      activeServer.savename !== activeServer.serverName
    ) {
      candidates.push(
        path.join(savesRoot, "Multiplayer", activeServer.savename),
      );
    }
    let saveDir = null;
    for (const sp of candidates) {
      try {
        const st = await fs.promises.stat(sp);
        if (st.isDirectory()) {
          saveDir = sp;
          break;
        }
      } catch {
        /* not present */
      }
    }
    if (!saveDir) {
      return res
        .status(404)
        .json({ success: false, error: "Active save folder not found." });
    }

    const MAX_FILES = 50000;
    const staleAfterMs = 60 * 60 * 1000;
    const now = Date.now();
    // User-triggered, not a background poll -- generous budget compared to
    // scanSaveStats's diagnostics-cycle one, since letting a deliberate
    // delete run longer is better than truncating it early. Still bounded:
    // same reasoning as scanSaveStats above, an unbounded raw
    // fs.promises.readdir/stat here could hang the whole request forever on
    // a dead network mount, so this walk gets the same FS_TIMEOUT_MS-bounded
    // safeReaddir/safeStat plus its own wall-clock deadline.
    const deadline = now + 30000;
    const deleted = [];
    const failed = [];
    let visited = 0;
    let truncated = false;

    const walk = async (dir) => {
      if (visited >= MAX_FILES || Date.now() >= deadline) {
        truncated = true;
        return;
      }
      const names = await safeReaddir(dir);
      if (!names) return;
      for (const name of names) {
        if (++visited > MAX_FILES || Date.now() >= deadline) {
          truncated = true;
          return;
        }
        const full = path.join(dir, name);
        const st = await safeStat(full);
        if (!st) continue;
        if (st.isDirectory()) {
          await walk(full);
        } else if (
          st.isFile() &&
          (name.endsWith(".lock") || name === ".lock")
        ) {
          if (now - st.mtimeMs > staleAfterMs) {
            try {
              await fs.promises.unlink(full);
              deleted.push(full);
            } catch (err) {
              failed.push({ path: full, error: err.message });
            }
          }
        }
      }
    };
    await walk(saveDir);

    log.info(
      `Cleared ${deleted.length} stale lock file(s) from ${saveDir} (${failed.length} failed)` +
        (truncated ? " -- scan stopped early, save too large to fully check in one pass" : ""),
    );
    res.json({
      success: true,
      deleted: deleted.length,
      failed: failed.length,
      truncated,
      saveDir,
      message:
        `Removed ${deleted.length} stale lock file${deleted.length === 1 ? "" : "s"}` +
        (failed.length > 0 ? ` (${failed.length} could not be deleted)` : "") +
        (truncated
          ? ". Stopped early -- this save is too large to fully check in one pass, so some stale lock files may remain undetected."
          : ".") ,
    });
  } catch (error) {
    log.error(`Failed to clear stale locks: ${error.message}`);
    res
      .status(500)
      .json({ success: false, error: sanitizeError(error.message) });
  } finally {
    lifecycleLock.release();
  }
});

// GET /problems -- "Problems found": the active server's latest game log and
// the panel's own recent errors, read into deduplicated findings with the
// fixes the panel can apply (utils/serverErrorFinder.js). Read-only; every
// fix runs through the route that already does it (mods, servers, server
// power), under that route's own capability. Sample lines are redacted like
// a support bundle's logs, plus IP addresses and Steam IDs.
router.get("/problems", requirePermission("diagnostics.manage"), async (req, res) => {
  try {
    const serverManager = req.app.get("serverManager");
    const activeServerPromise = getActiveServer().catch(() => null);
    const [activeServer, paths, knownSecrets, processState] = await Promise.all([
      activeServerPromise,
      getActiveServerPaths().catch(() => null),
      collectBundleKnownSecrets().catch(() => []),
      activeServerPromise
        .then((server) => getActiveServerState(server, serverManager, req.app.get("rconService")))
        .catch(() => ({ running: null })),
    ]);
    let iniPath = null;
    if (paths?.serverConfigPath && paths?.serverName) {
      try {
        iniPath = getSanitizedIniPath(paths.serverConfigPath, paths.serverName);
      } catch {
        iniPath = null;
      }
    }
    const result = await scanServerProblems({
      activeServer,
      zomboidDataPath: paths?.zomboidDataPath ?? null,
      serverPath: paths?.serverPath ?? null,
      iniPath,
      running: typeof processState?.running === "boolean" ? processState.running : null,
      panelLog: logBuffer,
      redact: (text) => redactRawLogText(text, knownSecrets),
    });
    res.json(result);
  } catch (error) {
    log.error(`Failed to scan for problems: ${error.message}`);
    res.status(500).json({ error: sanitizeError(error.message) });
  }
});

// Get crash logs (hs_err files from Java crashes)
// Shared shape check for both crash-log routes below: what actually counts
// as a "crash log", not just "no .. or / or \". Used to gate GET
// /crash-logs/:filename's arbitrary-read (a name-shaped blacklist alone
// can't be made correct -- searchDirs below includes the PZ install ROOT,
// so any non-crash-log file sitting there, e.g. a generated
// StartServer_<name>.bat with -adminpassword in plaintext, was readable by
// name) and kept identical to the enumeration below so the two routes never
// disagree on what a crash log is.
function isCrashLogFilename(file) {
  return (
    typeof file === "string" &&
    (file.startsWith("hs_err_pid") ||
      (file.includes("crash") && file.endsWith(".log")) ||
      (file.includes("error") && file.endsWith(".log")))
  );
}

// What GET /crash-logs lists, and so all GET /crash-logs/:filename serves: a
// regular file (not a link) with a crash-log name. A link named
// hs_err_pid1.log in the install folder, which may belong to another OS
// account, must not make the panel read wherever it points (jwt.secret).
function isCrashLogEntry(entry) {
  return entry.isFile() && isCrashLogFilename(entry.name);
}

// Where both crash-log routes look. <server>/logs is read only while it
// really is below the server folder (not a link to another folder).
function crashLogDirs(serverPath) {
  return [
    { dir: serverPath },
    { dir: serverPath ? path.join(serverPath, "logs") : "", within: serverPath },
    { dir: getDataPaths().logsDir },
  ].filter(({ dir }) => Boolean(dir));
}

async function isUsableCrashLogDir({ dir, within }) {
  if (!within) return true;
  try {
    const [realWithin, realDir] = await Promise.all([fs.promises.realpath(within), fs.promises.realpath(dir)]);
    return isWithinRealDir(realWithin, realDir);
  } catch {
    return false;
  }
}

router.get("/crash-logs", requirePermission("diagnostics.manage"), async (req, res) => {
  try {
    const serverManager = req.app.get("serverManager");
    const serverPath = serverManager?.serverPath || "";

    // Look for crash logs in common locations. The panel's own logs dir
    // must come from getDataPaths(), not process.cwd() -- the panel has a
    // "move data/logs directory" setting, and cwd is wherever the process
    // happened to be launched from, not that configured location. Using
    // cwd here meant a moved instance would scan (and this route would
    // then present as "crash logs") whatever unrelated logs/ directory
    // happened to sit next to the executable -- on a shared dev machine,
    // that included another process's error.log, test-mock strings and
    // all.
    const crashDirs = crashLogDirs(serverPath);

    const crashLogs = [];
    const seenFiles = new Set(); // Prevent duplicates

    for (const crashDir of crashDirs) {
      const { dir } = crashDir;
      try {
        // Check dir exists
        try {
          await fs.promises.access(dir);
        } catch (e) {
          log.debug(`Crash log dir not accessible (${dir}): ${e.message}`);
          continue;
        }
        if (!(await isUsableCrashLogDir(crashDir))) continue;

        const entries = await fs.promises.readdir(dir, { withFileTypes: true });

        await Promise.all(
          entries.map(async (entry) => {
            const file = entry.name;
            // Skip if already seen
            if (seenFiles.has(file)) return;

            // Match Java crash dumps and common crash log patterns
            if (isCrashLogEntry(entry)) {
              try {
                const filePath = path.join(dir, file);
                const stats = await fs.promises.lstat(filePath);
                // Listed only when GET /crash-logs/:filename would serve it.
                if (!isSingleLinkFile(stats)) return;
                if (!seenFiles.has(file)) {
                  // Check again after await
                  seenFiles.add(file);
                  crashLogs.push({
                    name: file,
                    path: filePath,
                    size: stats.size,
                    modified: stats.mtime.toISOString(),
                  });
                }
              } catch (e) {
                log.debug(`Stat failed for crash log ${file}: ${e.message}`);
              }
            }
          }),
        );
      } catch (e) {
        log.debug(
          `Directory not accessible for crash logs: ${dir} — ${e.message}`,
        );
      }
    }

    // Sort by modified date, newest first. display-order-tie-breaks-nine-
    // sites-cosmetic, 2026-09-09: name tie-break so a same-timestamp pair
    // doesn't fall through to readdir order.
    crashLogs.sort(
      (a, b) =>
        new Date(b.modified) - new Date(a.modified) ||
        b.name.localeCompare(a.name),
    );

    // totalCount is the real count before the cap -- the client showed the
    // capped array's length as if it were the total, so a server with more
    // than 20 crash dumps (common with mod incompatibilities) displayed a
    // stuck "20" that masked how many actually exist.
    res.json({ crashLogs: crashLogs.slice(0, 20), totalCount: crashLogs.length });
  } catch (error) {
    log.error(`Failed to get crash logs: ${error.message}`);
    res.status(500).json({ error: sanitizeError(error.message) });
  }
});

// Get crash log content
router.get("/crash-logs/:filename", requirePermission("diagnostics.manage"), async (req, res) => {
  try {
    const { filename } = req.params;
    const serverManager = req.app.get("serverManager");
    const serverPath = serverManager?.serverPath || "";

    // Security: prevent path traversal
    if (
      filename.includes("..") ||
      filename.includes("/") ||
      filename.includes("\\")
    ) {
      return res.status(400).json({ error: "Invalid filename" });
    }

    // SECURITY (2026-09-05, crash-logs-arbitrary-read): the traversal check
    // above only rejects a SHAPE of attack, not an untrusted TARGET -- it
    // says nothing about which files under searchDirs are actually crash
    // logs. searchDirs' first entry is the PZ install ROOT, so without this
    // an authenticated caller holding only diagnostics.manage (not admin)
    // could read any file there by name, e.g.
    // GET /crash-logs/StartServer_<name>.bat, which embeds -adminpassword
    // in plaintext -- confirmed live over HTTP before this fix.
    if (!isCrashLogFilename(filename)) {
      return res.status(400).json({ error: "Invalid filename" });
    }

    for (const { dir, within } of crashLogDirs(serverPath)) {
      try {
        // Only a crash log GET /crash-logs lists, opened as checked: the
        // install folder may belong to another OS account (an externally
        // managed or network-mounted server), and a link it plants there
        // under a crash-log name must not be followed.
        const handle = await openListedLogFile(dir, filename, isCrashLogEntry, { within });
        if (!handle) continue;

        // Read only first 100KB using file handle to prevent OOM on large files
        try {
          const stats = await handle.stat();
          const readSize = Math.min(stats.size, 100000);
          const buffer = Buffer.alloc(readSize);

          let bytesRead = 0;
          while (bytesRead < readSize) {
            const read = await handle.read(buffer, bytesRead, readSize - bytesRead, bytesRead);
            if (!read.bytesRead) break;
            bytesRead += read.bytesRead;
          }
          const content = buffer.subarray(0, bytesRead).toString("utf-8");

          return res.json({
            content,
            truncated: stats.size > 100000,
            size: stats.size,
          });
        } finally {
          await handle.close();
        }
      } catch (e) {
        // File not found in this dir, try next
      }
    }

    res.status(404).json({ error: "Crash log not found" });
  } catch (error) {
    log.error(`Failed to read crash log: ${error.message}`);
    res.status(500).json({ error: sanitizeError(error.message) });
  }
});

// POST /client-errors - Accept frontend error reports for server-side logging
// Production builds can't console.error, so this makes client crashes visible.
const CLIENT_ERROR_RATE = new Map(); // IP -> { count, resetAt }
const CLIENT_ERROR_MAX = 30; // max reports per minute per IP
// Entries expire logically but were never removed, so every distinct client IP
// left a permanent entry. Sweep expired ones once the map gets large.
const CLIENT_ERROR_RATE_MAX_ENTRIES = 5000;

// Every field of a report is chosen by whoever sends it -- this route takes
// no login -- and lands in combined.log, which support bundles ship. A CR/LF
// in `message`, `error` or `url` used to start a brand-new line in that file,
// indistinguishable from a real panel entry (`2026-10-04 03:12:44 [INFO]
// [Auth] Password reset successful for user: admin`). escapeLogText()
// (utils/logText.js, which every log line quoting request input shares
// since 2026-10-05) turns each control character into a visible escape, so
// one report is always exactly one `[ClientError]` line while a real
// multi-line error stays readable.

// Deliberately unauthenticated -- no requirePermission gate at all, not
// even "any logged-in role" (compare the file header above, which
// undersells this). A frontend crash can happen before the client has
// authenticated at all, most notably on the login page itself, where
// there is no token to attach and no req.user to check -- gating this
// route would silently delete exactly the crash reports an operator most
// needs to see. What protects it instead: the per-IP rate limit right
// below (CLIENT_ERROR_MAX = 30/min), plus the fact that it only ever
// logs a message and mutates/exposes nothing sensitive.
router.post("/client-errors", (req, res) => {
  try {
    // Simple per-IP rate limit to prevent abuse
    const ip = req.ip || "unknown";
    const now = Date.now();
    if (CLIENT_ERROR_RATE.size > CLIENT_ERROR_RATE_MAX_ENTRIES) {
      for (const [key, tracked] of CLIENT_ERROR_RATE) {
        if (now > tracked.resetAt) CLIENT_ERROR_RATE.delete(key);
      }
    }
    const entry = CLIENT_ERROR_RATE.get(ip) || {
      count: 0,
      resetAt: now + 60000,
    };
    if (now > entry.resetAt) {
      entry.count = 0;
      entry.resetAt = now + 60000;
    }
    entry.count++;
    CLIENT_ERROR_RATE.set(ip, entry);
    if (entry.count > CLIENT_ERROR_MAX) {
      return res.status(429).json({ error: "Too many error reports" });
    }

    const { message, error: errorDetail, url } = req.body;
    if (!message || typeof message !== "string") {
      return res.status(400).json({ error: "Message is required" });
    }

    // Before this, `error`/`url` were passed as winston's metadata argument,
    // which BOTH file transports' printf formatters (server/utils/logger.js
    // consolePrintf/filePrintf) only ever ignore -- they interpolate
    // level/message/timestamp/stack/source and nothing else, so this detail
    // was captured by the logger and then silently never written anywhere.
    // A real user's support bundle (2026-09-08) had `[ClientError] Request
    // failed, retrying (1/3)...` repeated 17+ times in combined.log, never
    // once naming what failed, and `Diagnostics auto-fix failed.` with zero
    // detail right after they pressed the panel's own "fix this" button --
    // both calls already had the real reason available (client-errors.ts's
    // reportClientError/reportClientWarning always send the caught error's
    // own .message as `error`, and the page URL the user was on as `url`);
    // it just never reached the file an operator would read. Folded into
    // the message text itself, since that's the only part either printf
    // renders.
    const errorPart =
      typeof errorDetail === "string" && errorDetail
        ? ` -- ${escapeLogText(errorDetail.slice(0, 300))}`
        : "";
    const urlPart =
      typeof url === "string" && url
        ? ` (page: ${escapeLogText(url.slice(0, 200))})`
        : "";
    log.warn(
      `[ClientError] ${escapeLogText(message.slice(0, 500))}${errorPart}${urlPart}`,
    );

    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: "Failed to process error report" });
  }
});

// ============================================
// Unified Activity Log
// ============================================

// GET /api/debug/activity — Merge all log sources into a single chronological feed
router.get("/activity", requirePermission("diagnostics.manage"), async (req, res) => {
  try {
    const limit = parseClampedInteger(req.query.limit, 200, 1, 500);
    const source = req.query.source || "all"; // 'all' | 'rcon' | 'bridge' | 'player' | 'server' | 'files'

    // Player action logs are players.view's own territory (its description:
    // "Read player details, status and history") -- merging them into this
    // diagnostics.manage-gated feed let a custom role holding diagnostics.manage
    // without players.view read full player moderation history through a door
    // labeled "logs, performance history... and CORS diagnostics." Only resolved
    // when a player source could actually appear -- avoids a role lookup on
    // every rcon/bridge/server-only request. Explicitly requested is a refusal
    // (the caller asked for something they don't hold); folded into "all" it's
    // a silent omission (the rest of the feed is still theirs to see) rather
    // than refusing the whole request over one source.
    let canViewPlayers = true;
    if (source === "all" || source === "player") {
      const role = req.user ? await getRoleByName(req.user.role) : null;
      canViewPlayers = Array.isArray(role?.capabilities) && role.capabilities.includes("players.view");
    }

    if (source === "player" && !canViewPlayers) {
      return res.status(403).json({
        error: "Viewing player activity history also requires players.view.",
      });
    }

    // continuous-bug-hunt round 21: scope every source in this feed to
    // whichever server is active RIGHT NOW -- this route was combining
    // RCON/bridge/player/server history from every managed server into
    // one mixed timeline, the same class of bug round 20 fixed for the
    // performance chart.
    const activeServerForFeed = await getActiveServer();
    const feedServerId = activeServerForFeed?.id ?? null;

    const entries = [];

    // RCON command history
    if (source === "all" || source === "rcon") {
      const rconHistory = await getCommandHistory(limit, feedServerId);
      for (const cmd of rconHistory) {
        entries.push({
          id: cmd.id,
          source: "rcon",
          action: cmd.command,
          detail: cmd.response || "",
          success: cmd.success === 1,
          timestamp: cmd.executed_at,
        });
      }
    }

    // Bridge command history
    if (source === "all" || source === "bridge") {
      const bridgeHistory = await getBridgeLogs(limit, feedServerId);
      for (const cmd of bridgeHistory) {
        const detail =
          cmd.success === 1
            ? cmd.result?.data
              ? JSON.stringify(cmd.result.data).substring(0, 300)
              : "ok"
            : cmd.result?.error || "failed";
        entries.push({
          id: cmd.id,
          source: "bridge",
          action: cmd.action,
          args: cmd.args,
          detail,
          success: cmd.success === 1,
          duration_ms: cmd.duration_ms,
          timestamp: cmd.executed_at,
        });
      }
    }

    // Player action logs -- gated on players.view above; source === "player"
    // without it already returned. source === "all" without it just skips
    // this block, same as if no player logs existed.
    if ((source === "all" || source === "player") && canViewPlayers) {
      const playerLogs = await getPlayerLogs(null, limit, feedServerId);
      for (const log of playerLogs) {
        entries.push({
          id: log.id,
          source: "player",
          action: log.action,
          detail: log.player_name + (log.details ? ` — ${log.details}` : ""),
          success: true,
          timestamp: log.logged_at,
        });
      }
    }

    // Server events
    if (source === "all" || source === "server") {
      const serverEvents = await getServerEvents(limit, feedServerId);
      for (const evt of serverEvents) {
        entries.push({
          id: evt.id,
          source: "server",
          action: evt.event_type,
          detail: evt.message || "",
          success: !/(crash|error|fail)/i.test(evt.event_type),
          timestamp: evt.created_at,
        });
      }
    }

    // Server Files: file-manager changes, downloads and denials (the audit
    // trail's own rows; file content is never part of them).
    if (source === "all" || source === "files") {
      const fileRows = await getFileAudit({ profileId: feedServerId, limit });
      for (const row of fileRows) {
        const paths = Array.isArray(row.paths) ? row.paths : [];
        const more = paths.length > 1 ? ` (+${paths.length - 1})` : "";
        entries.push({
          id: row.id,
          source: "files",
          action: row.op,
          detail: `${row.actor?.username ?? "unknown"}: ${row.rootId ?? "-"}:${paths[0] ?? ""}${more}`,
          success: row.result === "ok",
          timestamp: row.at,
        });
      }
    }

    // Sort by timestamp (newest first) and trim. display-order-tie-
    // breaks-nine-sites-cosmetic, 2026-09-09: id tie-break -- these
    // entries come from two different tables interleaved, so a tied
    // timestamp previously fell through to whatever order the two source
    // queries happened to be concatenated in, not a real ordering.
    entries.sort(
      (a, b) =>
        new Date(b.timestamp) - new Date(a.timestamp) ||
        String(b.id).localeCompare(String(a.id)),
    );
    const trimmed = entries.slice(0, limit);

    res.json({ entries: trimmed, total: trimmed.length });
  } catch (error) {
    log.error(`Activity log failed: ${error.message}`);
    res.status(500).json({ error: sanitizeError(error.message) });
  }
});

// ============================================
// Diagnostics: one targeted automated fix
// ============================================
//
// POST /api/debug/fix-writability -- clears the read-only attribute on ONE
// specific, server-resolved file and re-checks writability. `target` is a
// closed enum, never a client-supplied path: accepting an arbitrary path
// here would let any caller with diagnostics.manage chmod anything on disk
// the panel process can reach, which is a far bigger blast radius than the
// one check this exists to fix.
//
// Deliberately narrow to db.json (a single FILE). The logs DIRECTORY fails
// the same diagnostic (logs.writable) but is NOT in scope here on purpose:
// chmod on a directory has broader, less predictable effects than one file
// (Windows' read-only attribute on a directory doesn't even mean what it
// means on a file, and clearing it can touch how the whole tree is
// enumerated), and the existing manual hint (check filesystem permissions)
// is the safer answer there. See getDiagnosticsFixAction's own comment on
// the "db.writable" case in Debug.tsx for the operator-facing half of this
// same reasoning.
//
// fs.chmod on Windows can only toggle the read-only ATTRIBUTE, not NTFS
// ACLs -- it fixes the common case (file extracted from a zip, copied from
// read-only media, etc.) but a genuine ownership/ACL denial will still fail
// the chmod call itself (usually EPERM) or leave the file unwritable even
// after chmod succeeds. Both are reported honestly below, not swallowed.
router.post(
  "/fix-writability",
  requirePermission("diagnostics.manage"),
  async (req, res) => {
    try {
      const { target } = req.body || {};
      if (target !== "db") {
        return res.status(400).json({
          error: "Unknown or unsupported writability target",
          code: ErrorCode.WRITABILITY_TARGET_UNSUPPORTED,
        });
      }

      const paths = getDataPaths();
      const targetPath = paths.dbPath;
      if (!(await safePathExists(targetPath))) {
        return res.status(404).json({
          error: "Database file does not exist",
          code: ErrorCode.WRITABILITY_TARGET_MISSING,
        });
      }

      try {
        // u+w only -- this file never needs to be group/world-writable, and
        // a permissive 0o666 would widen access beyond what's needed to fix
        // the one thing this route is for.
        await fs.promises.chmod(targetPath, 0o600);
      } catch (chmodError) {
        return res.status(400).json({
          success: false,
          error: `Could not change file permissions: ${chmodError.message}`,
          code: ErrorCode.WRITABILITY_CHMOD_FAILED,
        });
      }

      if (!(await safePathWritable(targetPath))) {
        return res.status(400).json({
          success: false,
          error:
            "The file is still not writable after clearing the read-only attribute -- this looks like an ownership or ACL issue, which this automated fix can't resolve.",
          code: ErrorCode.WRITABILITY_STILL_BLOCKED,
        });
      }

      log.info(`Cleared read-only attribute on ${targetPath}`);
      res.json({
        success: true,
        message: "Database file is writable again.",
        path: targetPath,
      });
    } catch (error) {
      log.error(`Failed to fix writability: ${error.message}`);
      res.status(500).json({ error: sanitizeError(error.message) });
    }
  },
);

export default router;
export { logBuffer, getDiskFree };
// Exported for direct unit testing of the support-bundle collectors --
// see server/tests/supportBundleCollectors.test.js. Not used by any other
// route in this file, which continues to call them as plain module-local
// functions.
export {
  buildBundleDiagnostics,
  buildSystemInfo,
  buildServerConfigSummary,
  buildSandboxOptionsDiagnostics,
  buildOidcStatus,
  buildRolesAndPermissions,
  checkCurlAvailable,
  buildWorldMapDiagnostics,
  buildDbWriteHealth,
  buildBackupsSummary,
  buildDiscordBotStatus,
  buildLeaderboardDiagnostics,
  buildDockerContainerLogsText,
  buildManagedServiceLogsText,
  buildPzBuildInfo,
};
// Exported for direct unit testing of the support-bundle raw-log redaction
// (operator ruling, support-bundle-2026-08-30 follow-up) -- see
// server/tests/supportBundleRedaction.test.js.
export {
  redactRawLogText,
  collectBundleKnownSecrets,
  createRedactingLogStream,
  createTrimmingLogStream,
  collectBundleFilesFromDir,
};
// Exported for direct unit testing of the GET /diagnostics thumbnail-
// resolution check -- see server/tests/thumbnailResolutionCheck.test.js.
export { buildThumbnailResolutionCheck };
// Exported for direct unit testing of the GET /diagnostics RCON
// command-rejection check -- see server/tests/rconCommandRejectionsCheck.test.js.
export { summarizeRconRejections, buildRconCommandRejectionsCheck };
// Exported for direct unit testing of the stale-lock save-folder walk's
// deadline behavior and its diagnostics-check decision -- see
// server/tests/scanSaveStatsDeadline.test.js.
export { scanSaveStats, buildStaleLocksCheck };
// Exported for direct unit testing of the zomboid-paths.json bundle
// section's custom-launcher installPath handling -- see
// server/tests/zomboidPathsInstallLogs.test.js.
export { buildZomboidPaths };

import crypto from "crypto";
import fs from "fs";
import path from "path";
import { createLogger } from "../utils/logger.js";
import { writeFileAtomic } from "../utils/fileWriteQueue.js";
import { getDataPaths } from "../utils/paths.js";
import { withSftpSession } from "./panelBridgeSftp.js";

const log = createLogger("RemoteConfig");

export const SFTP_CONFIG_PATH_KEY = "panelBridgeSftpConfigPath";

// A hosted server's Server/ folder holds a handful of small text files. Refuse
// anything else so a mistyped path can never pull down a world or a database.
const CONFIG_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._ -]*$/;
const CONFIG_EXTENSIONS = [".ini", ".lua"];
const MAX_CONFIG_BYTES = 8 * 1024 * 1024;
const LIST_MAX = 200;

// A GET can reuse a mirror this recent; a write always re-pulls first.
const MIRROR_FRESH_MS = 5000;

// A trailing-slash-trim regex on an unbounded string is quadratic (CodeQL
// js/polynomial-redos #3) -- cap the length before it ever reaches the regex.
const MAX_REMOTE_PATH_LENGTH = 500;

function safeRemoteDir(value) {
  if (
    typeof value !== "string" ||
    value.length > MAX_REMOTE_PATH_LENGTH ||
    !value.startsWith("/") ||
    value.includes("..") ||
    value.includes("\\")
  ) {
    throw new Error(
      "Remote config folder must be an absolute POSIX path without traversal",
    );
  }
  return value.replace(/\/+$/, "") || "/";
}

function assertConfigFileName(name) {
  if (typeof name !== "string" || !CONFIG_NAME_PATTERN.test(name)) {
    throw new Error("Invalid server config file name");
  }
  if (!CONFIG_EXTENSIONS.some((ext) => name.toLowerCase().endsWith(ext))) {
    throw new Error("Only .ini and .lua server config files can be synced");
  }
  return name;
}

export function validateRemoteConfigTransport(config) {
  const host = typeof config?.host === "string" ? config.host.trim() : "";
  const username =
    typeof config?.username === "string" ? config.username.trim() : "";
  const port = Number(config?.port || 22);
  if (!host || host.length > 253 || /[\s/\\]/.test(host)) {
    throw new Error("A valid SFTP host is required");
  }
  if (!username || username.length > 128 || /[\r\n]/.test(username)) {
    throw new Error("A valid SFTP username is required");
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("SFTP port must be between 1 and 65535");
  }
  if (!config?.configPath) {
    throw new Error("A remote server config folder is required");
  }
  return {
    host,
    port,
    username,
    password: typeof config?.password === "string" ? config.password : "",
    configPath: safeRemoteDir(config.configPath),
  };
}

export function isRemoteConfigConfigured(settings) {
  return Boolean(settings?.panelBridgeSftpHost && settings?.[SFTP_CONFIG_PATH_KEY]);
}

export function getMirrorPath(config, serverName) {
  const key = crypto
    .createHash("sha256")
    .update(`${config.host}:${config.port}:${config.username}:${config.configPath}:${serverName}`)
    .digest("hex")
    .slice(0, 24);
  return path.join(getDataPaths().dataDir, "remote-config", key);
}

// The set of files the config editor touches, derived from the server name.
export function mirroredFileNames(serverName) {
  const base = String(serverName || "").trim();
  if (!base || !CONFIG_NAME_PATTERN.test(base)) {
    throw new Error("Server name is not usable as a config file name");
  }
  return [
    `${base}.ini`,
    `${base}_SandboxVars.lua`,
    `${base}_spawnpoints.lua`,
    `${base}_spawnregions.lua`,
  ].map(assertConfigFileName);
}

// The world save's map_sand.bin on the host, which the game applies over
// SandboxVars.lua on every start (#197). The game keeps <cachedir>/Server and
// <cachedir>/Saves side by side, so the save sits next to the configured
// Server folder. null when that folder isn't named Server: the save's place
// can't be told then.
export function remoteWorldSandboxSnapshotPath(rawConfig, serverName) {
  const configPath = safeRemoteDir(rawConfig?.configPath);
  const name = String(serverName || "");
  if (path.posix.basename(configPath).toLowerCase() !== "server" || !CONFIG_NAME_PATTERN.test(name)) {
    return null;
  }
  return path.posix.join(path.posix.dirname(configPath), "Saves", "Multiplayer", name, "map_sand.bin");
}

// { path, mtime } when the remote world has a map_sand.bin, else null. Only
// a warning hangs on it, so a host that hides Saves/ from this SFTP user
// reads as "none" instead of failing the config pull.
async function statWorldSandboxSnapshot(client, config, serverName) {
  const snapshotPath = remoteWorldSandboxSnapshotPath(config, serverName);
  if (!snapshotPath) return null;
  try {
    const stats = await client.stat(snapshotPath);
    if (!stats?.isFile) return null;
    return { path: snapshotPath, mtime: new Date(stats.modifyTime).toISOString() };
  } catch (error) {
    if (!isNoSuchFile(error)) log.debug(`Could not check ${snapshotPath}: ${error.message}`);
    return null;
  }
}

// A session whose SFTP channel closes (the host's sftp-server went) or
// that stops answering fails instead of waiting forever: callers hold the
// mirror lock, which Server Files' config writes wait on too.
function withClient(config, handler) {
  return withSftpSession("RemoteConfigFiles", config, handler);
}

/**
 * { path, mtime } when the remote world has a map_sand.bin, else null: the
 * config pull's own check, on a session of its own, for a live sandbox
 * change sent through PanelBridge (#197). It touches no mirror file, so it
 * needs no mirror lock. A connection failure throws.
 */
export async function findRemoteWorldSandboxSnapshot(rawConfig, serverName) {
  const config = validateRemoteConfigTransport(rawConfig);
  if (!remoteWorldSandboxSnapshotPath(config, serverName)) return null;
  return withClient(config, (client) => statWorldSandboxSnapshot(client, config, serverName));
}

// Only "no such file" means a config file is absent on the host. Any other
// failure (a lost connection, a refused read) fails the pull: taken for
// absent, it used to delete the mirror's copy and report the file missing.
function isNoSuchFile(error) {
  if (error?.code != null) return error.code === "ENOENT" || Number(error.code) === 2;
  return /^(?:no such file(?: or directory)?|not found|enoent)(?:$|:|\s+at\s)/i.test(error?.message ?? "");
}

async function readConfigBytes(client, remotePath, size) {
  if (!Number.isSafeInteger(size) || size < 0 || size > MAX_CONFIG_BYTES) {
    throw new Error(`Cannot read ${path.posix.basename(remotePath)}: invalid file size or larger than the ${MAX_CONFIG_BYTES} byte limit`);
  }
  // The end offset is inclusive. One extra byte detects growth while still
  // bounding the allocation, even if a file was empty at stat time.
  const bytes = await client.get(remotePath, undefined, { readStreamOptions: { start: 0, end: size } });
  if (!Buffer.isBuffer(bytes) || bytes.length !== size) {
    throw new Error(`The size of ${path.posix.basename(remotePath)} changed during download. Retry the operation.`);
  }
  return bytes;
}

function hashFile(filePath) {
  if (!fs.existsSync(filePath)) return null;
  return crypto
    .createHash("sha256")
    .update(fs.readFileSync(filePath))
    .digest("hex");
}

export async function listRemoteConfigFiles(rawConfig) {
  const config = validateRemoteConfigTransport(rawConfig);
  return withClient(config, async (client) => {
    const entries = await client.list(config.configPath);
    const files = entries
      .filter((entry) => entry.type === "-")
      .filter((entry) =>
        CONFIG_EXTENSIONS.some((ext) => entry.name.toLowerCase().endsWith(ext)),
      )
      .map((entry) => ({
        name: entry.name,
        size: entry.size,
        modifiedAt: entry.modifyTime
          ? new Date(entry.modifyTime).toISOString()
          : null,
      }))
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, LIST_MAX);
    return { configPath: config.configPath, files };
  });
}

/**
 * Copy the remote config files into a local mirror directory. Returns the
 * hash of every mirrored file as it landed, so a later push can tell which
 * ones the panel actually changed.
 */
export async function pullRemoteConfigFiles(rawConfig, serverName) {
  const config = validateRemoteConfigTransport(rawConfig);
  const names = mirroredFileNames(serverName);
  const mirrorDir = getMirrorPath(config, serverName);
  // 2026-08-29 Linux secrets hunt: this mirror is a byte-for-byte local copy
  // of a REMOTE hosted server's actual server.ini -- RCONPassword= included,
  // same as the live local config -- so it needs the same 0700/0600
  // discipline serverRconSecrets.js and panelBridgeSftp.js's own cache
  // directories already use, not the previous no-mode-at-all default that
  // left both the directory and its files at whatever the process umask
  // happened to produce (confirmed on real Linux: world-writable directory,
  // world-readable file, at a loose umask).
  fs.mkdirSync(mirrorDir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(mirrorDir, 0o700);
  } catch {
    /* best-effort: Windows / network shares */
  }

  const manifest = {};
  let worldSandboxSnapshot = null;
  await withClient(config, async (client) => {
    for (const name of names) {
      const remotePath = `${config.configPath}/${name}`;
      const localPath = path.join(mirrorDir, name);
      let stats = null;
      try {
        stats = await client.stat(remotePath);
      } catch (error) {
        // Absent remotely is normal — spawnpoints/spawnregions are optional.
        if (!isNoSuchFile(error)) throw error;
      }
      if (!stats || stats.isDirectory) {
        if (fs.existsSync(localPath)) fs.unlinkSync(localPath);
        manifest[name] = null;
        continue;
      }
      const bytes = await readConfigBytes(client, remotePath, stats.size);
      writeFileAtomic(localPath, bytes, { mode: 0o600 });
      manifest[name] = hashFile(localPath);
    }
    worldSandboxSnapshot = await statWorldSandboxSnapshot(client, config, serverName);
  });
  return { mirrorDir, manifest, pulledAt: Date.now(), worldSandboxSnapshot };
}

/**
 * Move the remote world's map_sand.bin into the remote Server/backups folder
 * as <server>_map_sand.bin.<timestamp>.retired, so every start from then on
 * uses SandboxVars.lua (#197). Never deletes it: when Saves/ and Server/ are
 * on different mounts (a rename fails there), it is copied and only then
 * removed. Returns { available: false } when the save's place can't be told,
 * { retired: false } when there is no map_sand.bin, else { retired: true,
 * movedTo }.
 */
export async function retireRemoteWorldSandboxSnapshot(rawConfig, serverName) {
  const config = validateRemoteConfigTransport(rawConfig);
  const snapshotPath = remoteWorldSandboxSnapshotPath(config, serverName);
  if (!snapshotPath) return { available: false, retired: false };
  const result = await withClient(config, async (client) => {
    // stat, as the game reads it: a link to a file counts (the link is what
    // moves).
    const stats = await client.stat(snapshotPath).catch((error) => {
      if (isNoSuchFile(error)) return null;
      throw error;
    });
    if (!stats?.isFile) return { available: true, retired: false };

    const backupDir = `${config.configPath}/backups`;
    await client.mkdir(backupDir, true);
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    let movedTo = `${backupDir}/${serverName}_map_sand.bin.${timestamp}.retired`;
    for (let n = 2; await client.exists(movedTo); n++) {
      movedTo = `${backupDir}/${serverName}_map_sand.bin.${timestamp}-${n}.retired`;
    }
    try {
      await client.rename(snapshotPath, movedTo);
    } catch (renameError) {
      if (Number(stats.size) > MAX_CONFIG_BYTES) throw renameError;
      const original = await readConfigBytes(client, snapshotPath, stats.size);
      const mode = Number.isInteger(stats.mode) ? stats.mode & 0o777 : 0o600;
      await client.put(original, movedTo, { writeStreamOptions: { flags: "wx", mode } });
      const copy = await readConfigBytes(client, movedTo, original.length);
      if (!original.equals(copy)) throw new Error("The retired snapshot copy failed verification. The world file was kept.");
      const current = await client.stat(snapshotPath);
      if (current.size !== stats.size || current.modifyTime !== stats.modifyTime) {
        throw new Error("The world snapshot changed while being copied. The world file was kept.");
      }
      await client.delete(snapshotPath);
    }
    return { available: true, retired: true, movedTo };
  });
  // The cached mirror session still names the file; the next read re-pulls.
  if (result.retired) resetRemoteConfigSession();
  return result;
}

async function replaceRemoteConfig(client, tempPath, remotePath, previousPath) {
  try {
    await client.posixRename(tempPath, remotePath);
    return;
  } catch (error) {
    const unsupported = Number(error?.code) === 8 ||
      /^(?:Unsupported extension|Server does not support this extended request)$/i.test(error?.message ?? "");
    if (!unsupported) throw error;
  }

  await client.rename(remotePath, previousPath);
  try {
    await client.rename(tempPath, remotePath);
  } catch (error) {
    try {
      await client.rename(previousPath, remotePath);
    } catch (restoreError) {
      log.error(`Could not restore ${remotePath}; check its previous version at ${previousPath}: ${restoreError.message}`);
    }
    throw error;
  }
  try {
    await client.delete(previousPath);
  } catch (error) {
    log.warn(`Config saved; could not remove previous version at ${previousPath}: ${error.message}`);
  }
}

/**
 * Upload every mirrored file whose contents differ from what the pull brought
 * down. Writes to a temporary name and renames into place so a dropped
 * connection cannot leave the host with a half-written config.
 */
export async function pushRemoteConfigFiles(rawConfig, serverName, session, onFilePushed) {
  const config = validateRemoteConfigTransport(rawConfig);
  const names = mirroredFileNames(serverName);
  const mirrorDir = session?.mirrorDir || getMirrorPath(config, serverName);
  const manifest = session?.manifest || {};

  const changed = names.filter((name) => {
    const current = hashFile(path.join(mirrorDir, name));
    return current !== null && current !== (manifest[name] ?? null);
  });
  if (changed.length === 0) return { pushed: [] };

  await withClient(config, async (client) => {
    for (const name of changed) {
      const localPath = path.join(mirrorDir, name);
      const remotePath = `${config.configPath}/${name}`;
      const current = await client.lstat(remotePath).catch((error) => {
        if (isNoSuchFile(error)) return null;
        throw error;
      });
      // Stat follows a link but rename replaces the link itself. In
      // particular, a dangling link must not be mistaken for a new file.
      if (current?.isSymbolicLink) throw new Error(`Cannot replace ${name}: the remote config file is a symbolic link. Edit its target directly.`);
      if (current && !current.isFile) throw new Error(`${name} is not a regular file`);
      const mode = Number.isInteger(current?.mode) ? current.mode & 0o777
        : current || name.endsWith(".ini") ? 0o600 : 0o666;
      const expected = manifest[name] ?? null;
      if (Boolean(current) !== (expected !== null)) throw new Error(`${name} changed on the remote host. Reload before saving.`);
      const bytes = fs.readFileSync(localPath);
      if (bytes.length > MAX_CONFIG_BYTES) throw new Error(`${name} exceeds the remote config size limit`);
      const transferId = crypto.randomUUID();
      const tempPath = `${remotePath}.${transferId}.panel-tmp`;
      try {
        await client.put(bytes, tempPath, { writeStreamOptions: { mode } });
        if (current) {
          const live = await readConfigBytes(client, remotePath, current.size);
          if (crypto.createHash("sha256").update(live).digest("hex") !== expected) {
            throw new Error(`${name} changed on the remote host. Reload before saving.`);
          }
          await replaceRemoteConfig(client, tempPath, remotePath, `${remotePath}.${transferId}.previous`);
        } else {
          // Plain SFTP rename refuses to replace a file created during upload.
          await client.rename(tempPath, remotePath);
        }
      } catch (error) {
        // Only this upload owns the temp name, including after a partial put.
        try {
          await client.delete(tempPath);
        } catch { /* best effort after a possibly lost connection */ }
        throw error;
      }
      onFilePushed?.(name);
      manifest[name] = crypto.createHash("sha256").update(bytes).digest("hex");
    }
  });
  log.info(`Pushed ${changed.length} config file(s) to ${config.host}`);
  return { pushed: changed };
}

// ─── Request serialization ──────────────────────────────────────────────────
// The mirror is a single shared directory, so two overlapping requests could
// otherwise let one request's pull overwrite another's unpushed edit.
let lockChain = Promise.resolve();

export function acquireMirrorLock() {
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  const waitFor = lockChain;
  lockChain = lockChain.then(() => held);
  return waitFor.then(() => release);
}

let lastSession = null;

// Identifies WHERE the mirror was pulled from -- everything that decides
// which remote files end up in it, short of the password (a password change
// alone doesn't change what the files are, only how we authenticate to get
// them). Two requests within MIRROR_FRESH_MS that resolve to the same
// serverName but a DIFFERENT host/port/username/configPath (a credentials
// change on Settings, or a configPath change on the SFTP config list) must
// not reuse a mirror pulled under the old transport.
function transportFingerprint(config) {
  return `${config.host}:${config.port}:${config.username}:${config.configPath}`;
}

export async function beginRemoteConfigSession(config, serverName, { fresh }) {
  const transportKey = transportFingerprint(config);
  if (
    !fresh &&
    lastSession &&
    lastSession.serverName === serverName &&
    lastSession.transportKey === transportKey &&
    Date.now() - lastSession.pulledAt < MIRROR_FRESH_MS
  ) {
    return lastSession;
  }
  // A failed pull may already have replaced part of the previous mirror.
  lastSession = null;
  const pulled = await pullRemoteConfigFiles(config, serverName);
  const session = { ...pulled, serverName, transportKey };
  // A write can edit the mirror and then fail to upload. Only reuse mirrors
  // acquired for reading, so a subsequent GET sees the actual remote state.
  if (!fresh) lastSession = session;
  return session;
}

export function resetRemoteConfigSession() {
  lastSession = null;
}

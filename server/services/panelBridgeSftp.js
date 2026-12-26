import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import SftpClient from 'ssh2-sftp-client';
import { createLogger } from '../utils/logger.js';
import { getDataPaths } from '../utils/paths.js';
import { ErrorCode } from '../utils/errorCodes.js';
import { HOST_KEY_REFUSED_RE, hostKeyVerifier } from './sftpHostKeys.js';
import { remoteBridgeTwin } from '../utils/modStoragePath.js';
import { readModFileCapped } from '../utils/bridgeModFile.js';

const log = createLogger('Bridge:SFTP');

// A trailing-slash-trim regex on an unbounded string is quadratic (CodeQL
// js/polynomial-redos #1) -- cap the length before it ever reaches the regex.
const MAX_REMOTE_PATH_LENGTH = 500;

function safeRemotePath(value) {
  if (typeof value !== 'string' || value.length > MAX_REMOTE_PATH_LENGTH || !value.startsWith('/') || value.includes('..') || value.includes('\\') || /[\0\r\n]/.test(value)) {
    throw new Error('Remote bridge path must be an absolute POSIX path without traversal');
  }
  const normalized = value.replace(/\/+$/, '') || '/';
  if (normalized === '/') throw new Error('Remote bridge path must name the PanelBridge server folder, not the filesystem root');
  return normalized;
}

function isMissingRemotePath(error) {
  const message = error?.message || String(error);
  return /no such file|not found|enoent/i.test(message);
}

function isRemoteFile(entryType) {
  return entryType === true || entryType === '-';
}

// True only when both files exist and hold the same bytes. Any failure (no
// local copy yet, a file that vanished) answers false, so the caller
// replaces the local copy exactly as before.
function hasSameContent(firstPath, secondPath) {
  try {
    const size = fs.statSync(firstPath).size;
    if (size !== fs.statSync(secondPath).size) return false;
    // Neither is read whole past the download limit (an older cache could
    // hold a file from before the transfer itself was capped).
    if (size > MAX_BRIDGE_FILE_BYTES) return false;
    return fs.readFileSync(firstPath).equals(fs.readFileSync(secondPath));
  } catch (_) {
    return false;
  }
}

function removeQuietly(filePath) {
  try {
    fs.rmSync(filePath, { force: true });
  } catch (_) { /* the next sync's download overwrites it */ }
}

// Single source of truth for classifying an SFTP failure: which ErrorCode it
// is, AND the English guidance sentence that code's errors.json translation
// mirrors exactly (see that file for the {{detail}}-carrying versions of
// these same seven sentences). Kept as one ordered list -- not two functions
// that could drift from each other -- so a code and its English text can
// never disagree about which failure they describe. Order matters: earlier
// patterns are more specific and must be checked first (e.g. a chrooted
// account's mkdir failure also contains "permission denied").
const SFTP_ERROR_CLASSIFIERS = [
  {
    // First: a refused host key must never be read as a generic failure --
    // retrying cannot fix it, and "just retry" is the wrong advice for a
    // possible man-in-the-middle (sftpHostKeys.js, security audit M3).
    code: ErrorCode.SFTP_HOST_KEY_MISMATCH,
    guidance:
      'This server\'s SSH host key is not the one the panel saved the first time it connected. If you rebuilt or reinstalled the server, confirm the new key with your host, then use "Trust new host key" in Settings > PanelBridge > SFTP. If nothing changed on the server, do not trust it: someone may be intercepting the connection.',
    test: (message) => HOST_KEY_REFUSED_RE.test(message),
  },
  {
    code: ErrorCode.SFTP_CHROOTED_ACCOUNT,
    guidance:
      'This SFTP account appears to be chrooted. Remove the /home prefix and enter the path exactly as shown in the SFTP client, for example /server-data/lua/panelbridge/<server name>.',
    test: (message) =>
      /chroot|remove the \/home prefix|remote bridge path .*\/home(?:\/|$)/i.test(message) ||
      /mkdir.*permission denied.*\/(?:home|Home)(?:[\s/]|$)/i.test(message),
  },
  {
    code: ErrorCode.SFTP_AUTH_FAILED,
    guidance: 'Verify the SFTP username and password, then confirm the account can log in over port 22.',
    test: (message) =>
      /authentication|auth fail|all configured authentication methods failed|permission denied.*auth|publickey|keyboard-interactive/i.test(message),
  },
  {
    code: ErrorCode.SFTP_PERMISSION_DENIED,
    guidance: 'Give the SFTP account read and write permission for the remote bridge folder and its parent directory.',
    test: (message) => /permission denied|eacces|failure.*mkdir|failure.*put/i.test(message),
  },
  {
    code: ErrorCode.SFTP_REMOTE_PATH_MISSING,
    guidance:
      'Verify the remote bridge folder is the VPS path to Lua/panelbridge/<server name>. The panel will create its inbox and outbox folders after the parent path is correct.',
    test: (message, error) => isMissingRemotePath(error),
  },
  {
    code: ErrorCode.SFTP_PATH_OCCUPIED,
    guidance: 'Remove or rename the directory occupying that bridge file path, then run Verify and prepare SFTP again.',
    test: (message) => /found a directory|non-regular entry|occupied by a directory/i.test(message),
  },
  {
    code: ErrorCode.SFTP_UNREACHABLE,
    guidance: 'Check the SFTP host, port, firewall, and that the hosting provider allows SFTP from this panel computer.',
    test: (message) => /econnrefused|etimedout|timeout|enotfound|ehostunreach|network/i.test(message),
  },
  {
    code: ErrorCode.SFTP_UNKNOWN,
    guidance: 'Run Verify and prepare SFTP again. If it still fails, download a support bundle and include sftp-diagnostics.json.',
    test: () => true,
  },
];

function classifySftpError(error) {
  const message = error?.message || String(error);
  return SFTP_ERROR_CLASSIFIERS.find((entry) => entry.test(message, error));
}

// Stable wire code for this failure (SFTP_CHROOTED_ACCOUNT, SFTP_AUTH_FAILED,
// ...) -- lets a route response carry `code` + `params: {detail: message}`
// so the client can show a translated version of the exact sentence
// formatSftpError() below builds in English, instead of the raw string.
export function classifySftpErrorCode(error) {
  return classifySftpError(error).code;
}

export function getSftpErrorGuidance(error) {
  return classifySftpError(error).guidance;
}

export function formatSftpError(error) {
  const message = error?.message || String(error);
  return `${message} Fix: ${getSftpErrorGuidance(error)}`;
}

export function validateSftpBridgeConfig(config) {
  const host = typeof config?.host === 'string' ? config.host.trim() : '';
  const username = typeof config?.username === 'string' ? config.username.trim() : '';
  const port =
    config?.port === undefined || config?.port === null || config?.port === ""
      ? 22
      : Number(config.port);
  const pollIntervalSeconds =
    config?.pollIntervalSeconds === undefined ||
    config?.pollIntervalSeconds === null ||
    config?.pollIntervalSeconds === ""
      ? 3
      : Number(config.pollIntervalSeconds);
  if (!host || host.length > 253 || /[\s/\\]/.test(host)) throw new Error('A valid SFTP host is required');
  if (!username || username.length > 128 || /[\r\n]/.test(username)) throw new Error('A valid SFTP username is required');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('SFTP port must be between 1 and 65535');
  if (!Number.isInteger(pollIntervalSeconds) || pollIntervalSeconds < 2 || pollIntervalSeconds > 10) {
    throw new Error('SFTP sync interval must be between 2 and 10 seconds');
  }
  return {
    host,
    port,
    username,
    password: typeof config?.password === 'string' ? config.password : '',
    bridgePath: safeRemotePath(config?.bridgePath),
    pollIntervalSeconds,
  };
}

export function getSftpCachePath(config) {
  const key = crypto.createHash('sha256').update(`${config.host}:${config.port}:${config.username}:${config.bridgePath}`).digest('hex').slice(0, 24);
  // process.cwd() ignores the panel's "move data directory" setting --
  // same defect as debug.js's crash-log scan, different file. An operator
  // who relocates their data dir would find this cache silently pinned to
  // wherever the process happened to be launched from instead.
  return path.join(getDataPaths().dataDir, 'panelbridge-sftp-cache', key);
}

// ─── Connections that go quiet ──────────────────────────────────────────────
// When a host's sftp-server exits or is killed while the SSH connection
// stays up, the SFTP channel closes, and ssh2 never answers a request sent
// on it afterwards: ssh2-sftp-client only hears of a connection that
// closes, so the call waits forever. A host that stops answering altogether
// (a wedged server, a connection the network dropped without a reset) does
// the same. Every SFTP client here therefore watches its channel, bounds
// each call (the bridge sync) or each session (the one-shot clients), and
// never waits on end() for a connection that won't close.
const DEFAULT_SFTP_TIMEOUTS = Object.freeze({
  // One request of the bridge sync (a stat, a get of a file up to 16 MB).
  callMs: 60000,
  // A whole one-shot session (a config pull or push, a log listing or tail,
  // a Test connection).
  sessionMs: 120000,
  // How long end() may take before the socket is destroyed.
  endGraceMs: 2000,
});
let sftpTimeouts = DEFAULT_SFTP_TIMEOUTS;

/** Test seam: shorten the limits above; no argument restores them. */
export function _setBridgeSftpTimeoutsForTests(overrides) {
  sftpTimeouts = Object.freeze({ ...DEFAULT_SFTP_TIMEOUTS, ...(overrides || {}) });
}

// "timeout" in the message: classifySftpErrorCode() reads it as SFTP_UNREACHABLE.
function sftpTimeoutError(ms) {
  const error = new Error(`SFTP timeout: the host did not answer within ${Math.max(1, Math.round(ms / 1000))} s`);
  error.code = 'ETIMEDOUT';
  return error;
}

// Cut the connection under a client: a call in flight fails ("Unexpected
// close event") instead of waiting for an answer that won't come.
function dropSftpConnection(client) {
  try {
    client?.client?.destroy?.();
  } catch (_) { /* already gone */ }
}

/**
 * Watch a connected client's SFTP channel. Once it closes, the client
 * forgets it (a later call fails at once with "No SFTP connection
 * available") and the connection is dropped (a call in flight fails too).
 * @param {import('ssh2-sftp-client')} client
 * @param {() => void} [onDead]
 */
export function watchSftpChannel(client, onDead = () => {}) {
  const channel = client?.sftp;
  if (!channel || typeof channel.once !== 'function') return;
  let dead = false;
  const retire = () => {
    if (dead) return;
    dead = true;
    if (client.sftp === channel) client.sftp = undefined;
    dropSftpConnection(client);
    onDead();
  };
  channel.once('close', retire);
  channel.once('end', retire);
}

/** end() the client, destroying the socket if it hasn't closed in time. */
export async function endSftpClient(client) {
  if (!client) return;
  let timer;
  const grace = new Promise((resolve) => {
    timer = setTimeout(resolve, sftpTimeouts.endGraceMs);
    timer.unref?.();
  });
  await Promise.race([Promise.resolve().then(() => client.end()).catch(() => {}), grace]);
  clearTimeout(timer);
  dropSftpConnection(client);
}

// `work` raced against `ms`; on time out the connection is dropped (so the
// call that hung fails as well) and the race rejects with ETIMEDOUT.
async function withSftpDeadline(client, work, ms) {
  let timer;
  const running = Promise.resolve().then(work);
  running.catch(() => {});
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      dropSftpConnection(client);
      reject(sftpTimeoutError(ms));
    }, ms);
    timer.unref?.();
  });
  try {
    return await Promise.race([running, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A one-shot SFTP session: connect, run `handler(client)` under the session
 * limit with the channel watched, and always end the client.
 * @template T
 * @param {string} name  ssh2-sftp-client's client name
 * @param {{ host: string, port: number, username: string, password: string }} config
 * @param {(client: import('ssh2-sftp-client')) => Promise<T>} handler
 * @returns {Promise<T>}
 */
export async function withSftpSession(name, config, handler) {
  const client = new SftpClient(name, { error: () => {}, end: () => {}, close: () => {} });
  try {
    // The limit covers the connect too: readyTimeout only bounds the SSH
    // handshake, not the SFTP subsystem's own start, which a host that
    // stops answering never finishes.
    return await withSftpDeadline(
      client,
      async () => {
        await connectSftpClient(client, config);
        watchSftpChannel(client);
        return handler(client);
      },
      sftpTimeouts.sessionMs,
    );
  } finally {
    await endSftpClient(client);
  }
}

function connectSftpClient(client, config) {
  return client.connect({
    host: config.host,
    port: config.port,
    username: config.username,
    password: config.password,
    readyTimeout: 10000,
    // security audit M3: pin the server host key (trust on first use) so an
    // on-path attacker cannot impersonate the remote host and harvest the
    // SFTP password / bridge traffic.
    hostHash: "sha256",
    hostVerifier: hostKeyVerifier(config.host, config.port, { log }),
  });
}

// ─── Read-only remote log access ────────────────────────────────────────────
// Separate from the bridge sync loop on purpose: this never writes to the
// remote host and never mirrors whole files to disk. Callers get a directory
// listing or a size-capped tail, fetched on demand, so a multi-GB console log
// on a remote host can be inspected without downloading it.
const LOG_TAIL_MAX_BYTES = 1024 * 1024;
const LOG_TAIL_DEFAULT_BYTES = 256 * 1024;
const LOG_LIST_MAX = 200;
const LOG_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const LOG_EXTENSIONS = ['.txt', '.log'];
const REMOTE_DIRECTORY_CHECK_MS = 60000;
// Files kept in the remote inbox and outbox after they were read, as in
// PanelBridge's own cleanup, and how many are deleted per folder and sync:
// each is a round trip the results wait for.
const REMOTE_QUEUE_KEEP = 200;
const REMOTE_DELETES_PER_SYNC = 10;
const COMMAND_FILE_PATTERN = /^cmd-(\d+)\.json$/;
const RESULT_FILE_PATTERN = /^res-(\d+)\.json(?:\.txt)?$/;
const MAX_BRIDGE_FILE_BYTES = 16 * 1024 * 1024;

export function validateSftpLogConfig(config) {
  const host = typeof config?.host === 'string' ? config.host.trim() : '';
  const username = typeof config?.username === 'string' ? config.username.trim() : '';
  const port = Number(config?.port || 22);
  if (!host || host.length > 253 || /[\s/\\]/.test(host)) throw new Error('A valid SFTP host is required');
  if (!username || username.length > 128 || /[\r\n]/.test(username)) throw new Error('A valid SFTP username is required');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('SFTP port must be between 1 and 65535');
  if (!config?.logPath) throw new Error('A remote log folder is required');
  return {
    host,
    port,
    username,
    password: typeof config?.password === 'string' ? config.password : '',
    logPath: safeRemotePath(config.logPath),
  };
}

function withLogClient(config, handler) {
  return withSftpSession('PanelBridgeSftpLogs', config, handler);
}

export async function listSftpLogs(rawConfig) {
  const config = validateSftpLogConfig(rawConfig);
  return withLogClient(config, async (client) => {
    const entries = await client.list(config.logPath);
    const files = entries
      .filter((entry) => entry.type === '-')
      .filter((entry) => LOG_EXTENSIONS.some((ext) => entry.name.toLowerCase().endsWith(ext)))
      .map((entry) => ({
        name: entry.name,
        size: entry.size,
        modifiedAt: entry.modifyTime ? new Date(entry.modifyTime).toISOString() : null,
      }))
      // display-order-tie-breaks-nine-sites-cosmetic, 2026-09-09: name
      // tie-break -- the SFTP server's own listing order has no ordering
      // meaning once two entries tie (or both have no modifyTime at all).
      .sort(
        (a, b) =>
          (b.modifiedAt || '').localeCompare(a.modifiedAt || '') ||
          b.name.localeCompare(a.name),
      )
      .slice(0, LOG_LIST_MAX);
    return { logPath: config.logPath, files };
  });
}

export async function readSftpLogTail(rawConfig, fileName, requestedBytes) {
  const config = validateSftpLogConfig(rawConfig);
  if (typeof fileName !== 'string' || !LOG_NAME_PATTERN.test(fileName)) {
    throw new Error('Invalid log file name');
  }
  if (!LOG_EXTENSIONS.some((ext) => fileName.toLowerCase().endsWith(ext))) {
    throw new Error('Only .txt and .log files can be read');
  }
  const maxBytes = Math.min(
    Math.max(Math.floor(Number(requestedBytes) || LOG_TAIL_DEFAULT_BYTES), 1024),
    LOG_TAIL_MAX_BYTES,
  );
  const remotePath = `${config.logPath}/${fileName}`;
  return withLogClient(config, async (client) => {
    const stats = await client.stat(remotePath);
    const size = Number(stats?.size) || 0;
    const start = Math.max(0, size - maxBytes);
    const buffer = size === 0
      ? Buffer.alloc(0)
      : await client.get(remotePath, undefined, {
          readStreamOptions: { start, end: Math.max(start, size - 1) },
        });
    const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(String(buffer ?? ''));
    return {
      name: fileName,
      size,
      truncated: start > 0,
      bytesReturned: bytes.length,
      content: bytes.toString('utf8'),
    };
  });
}

/**
 * The number of the last command the mod says it took (its queue state file
 * in this bridge folder), or 0 when it doesn't say.
 */
export function readLastCommandSeq(folder) {
  return readModQueueNumber(folder, 'lastCommandSeq');
}

function readModQueueNumber(folder, field) {
  for (const name of ['queue-state-lua.json.txt', 'queue-state-lua.json']) {
    const file = path.join(folder, name);
    // codeql[js/path-injection] folder is the configured bridge folder or the SFTP cache folder, name a constant.
    if (!fs.existsSync(file)) continue;
    try {
      const seq = Number(JSON.parse(readModFileCapped(file))[field]);
      return Number.isFinite(seq) && seq > 0 ? Math.floor(seq) : 0;
    } catch {
      return 0;
    }
  }
  return 0;
}

export class PanelBridgeSftpTransport {
  constructor() {
    this.config = null;
    // config.bridgePath, or its Project Zomboid 42.23 mod storage twin.
    this.remoteRoot = null;
    this.cachePath = null;
    this.client = null;
    this.timer = null;
    this.running = false;
    this.syncing = false;
    this.lastSyncAt = null;
    this.lastError = null;
    this.lastLatencyMs = null;
    this.connectionAttempts = 0;
    this.lastConnectedAt = null;
    this.lastDisconnectedAt = null;
    this.lastErrorAt = null;
    this.lastErrorStage = null;
    this.syncAttempts = 0;
    this.failureCount = 0;
    this.recentErrors = [];
    this.lastLoggedError = null;
    this.lastLoggedErrorAt = 0;
    this.nextRemoteDirectoryCheckAt = 0;
    // Per remote queue folder: the files to delete, and when to list it again.
    this.remotePrune = {
      inbox: { done: [], nextListAt: 0 },
      outbox: { done: [], nextListAt: 0 },
    };
    this.transferId = crypto.randomBytes(6).toString('hex');
  }

  async start(config, cachePath) {
    this.config = validateSftpBridgeConfig(config);
    this.remoteRoot = this.config.bridgePath;
    this.cachePath = cachePath;
    fs.mkdirSync(path.join(cachePath, 'inbox'), { recursive: true, mode: 0o700 });
    fs.mkdirSync(path.join(cachePath, 'outbox'), { recursive: true, mode: 0o700 });
    this.running = true;
    try {
      await this.ensureRemoteDirectories();
      await this.syncNow(true);
    } catch (error) {
      if (this.lastError !== error.message) this.recordError('startup', error);
      throw error;
    }
    this.timer = setInterval(() => this.syncNow().catch(() => {}), this.config.pollIntervalSeconds * 1000);
    this.timer.unref?.();
  }

  async stop() {
    this.running = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.client) {
      const client = this.client;
      this.client = null;
      this.lastDisconnectedAt = new Date().toISOString();
      await endSftpClient(client);
    }
  }

  async connect() {
    if (this.client) return this.client;
    this.connectionAttempts += 1;
    const client = new SftpClient('PanelBridgeSftp', { error: () => {}, end: () => {}, close: () => {} });
    // Bounded like every call: readyTimeout doesn't cover the SFTP
    // subsystem's start, which a host that stops answering never finishes.
    await withSftpDeadline(client, () => connectSftpClient(client, this.config), sftpTimeouts.callMs);
    // The host's sftp-server went (the SSH connection may still be up):
    // the next sync connects again instead of asking a closed channel.
    watchSftpChannel(client, () => this.forget(client));
    this.client = client;
    this.lastConnectedAt = new Date().toISOString();
    return client;
  }

  forget(client) {
    if (this.client !== client) return;
    this.client = null;
    this.lastDisconnectedAt = new Date().toISOString();
  }

  // One request of the sync, bounded by the per-call limit: a host that
  // stops answering fails the sync (and the connection is dropped, so the
  // next sync starts a fresh one) instead of leaving it waiting forever.
  async call(client, fn) {
    try {
      return await withSftpDeadline(client, () => fn(client), sftpTimeouts.callMs);
    } catch (error) {
      if (error?.code === 'ETIMEDOUT') this.forget(client);
      throw error;
    }
  }

  // Moves to whichever of the two bridge folders the mod wrote to last: a
  // game update to 42.23 (or a rollback) moves it.
  async followModStorage(client) {
    const current = this.remoteRoot ?? this.config.bridgePath;
    const other = remoteBridgeTwin(current);
    if (!other) return;
    const statusTime = async (folder) => {
      for (const name of ['status.json.txt', 'status.json']) {
        try {
          const stats = await this.call(client, (c) => c.stat(`${folder}/${name}`));
          return Number(stats?.modifyTime) || 0;
        } catch (error) {
          if (error?.code === 'ETIMEDOUT') throw error;
        }
      }
      return -1;
    };
    const otherTime = await statusTime(other);
    if (otherTime >= 0 && otherTime > await statusTime(current)) {
      log.info(`PanelBridge now writes to ${other}; following it`);
      this.remoteRoot = other;
    }
  }

  async ensureRemoteDirectories() {
    const client = await this.connect();
    await this.followModStorage(client);
    try {
      await this.call(client, (c) => c.mkdir(this.remoteRoot ?? this.config.bridgePath, true));
      await this.call(client, (c) => c.mkdir(this.remote('inbox'), true));
      await this.call(client, (c) => c.mkdir(this.remote('outbox'), true));
    } catch (error) {
      if (/permission denied|eacces/i.test(error?.message || '')
        && /^\/home(?:\/|$)/i.test(this.config.bridgePath)) {
        throw new Error(`SFTP account rejected remote bridge path ${this.config.bridgePath}; likely chrooted account path. Remove the /home prefix and use the path visible in the SFTP client.`);
      }
      throw error;
    }
    this.nextRemoteDirectoryCheckAt = Date.now() + REMOTE_DIRECTORY_CHECK_MS;
  }

  remote(relativeName) {
    if (!relativeName || relativeName.includes('..') || relativeName.includes('\\')) throw new Error('Invalid remote bridge file path');
    return `${this.remoteRoot ?? this.config.bridgePath}/${relativeName}`;
  }

  // Mirrors remote()'s validation rather than relying on copyRemote() having
  // already called remote() earlier in the same function -- that ordering
  // was the only thing keeping relativeName out of this join, and nothing
  // enforced it (2026-08-26 injection-sink sweep). Re-validating here means
  // a future reorder can't silently drop the guard.
  local(relativeName) {
    if (!relativeName || relativeName.includes('..') || relativeName.includes('\\')) throw new Error('Invalid remote bridge file path');
    return path.join(this.cachePath, relativeName);
  }

  async copyRemote(relativeName) {
    const client = await this.connect();
    const remotePath = this.remote(relativeName);
    const entryType = await this.call(client, (c) => c.exists(remotePath));
    if (!entryType) return false;
    if (!isRemoteFile(entryType)) {
      throw new Error(`Expected a regular file at remote bridge path ${remotePath}, but found a non-regular entry`);
    }
    const metadata = await this.call(client, (c) => c.stat(remotePath));
    const size = Number(metadata?.size);
    if (!Number.isFinite(size) || size < 0) {
      throw new Error(`Remote bridge file ${remotePath} has an invalid size`);
    }
    if (size > MAX_BRIDGE_FILE_BYTES) {
      throw new Error(`Remote bridge file ${remotePath} exceeds the ${MAX_BRIDGE_FILE_BYTES / (1024 * 1024)} MB download limit`);
    }
    const localPath = this.local(relativeName);
    fs.mkdirSync(path.dirname(localPath), { recursive: true, mode: 0o700 });
    const temporaryPath = `${localPath}.${this.transferId}.download`;
    // SECURITY (2026-10-28): the stat above is only what the host said a
    // moment ago. fastGet copies as many bytes as the host's own answer at
    // open time (and the file can grow in between), so the limit is held
    // on the transfer itself: past it the connection is dropped, which fails
    // the download, and the partial file is removed.
    let oversized = false;
    try {
      await this.call(client, (c) => c.fastGet(remotePath, temporaryPath, {
        step: (total, _chunk, fileSize) => {
          if (!oversized && (fileSize > MAX_BRIDGE_FILE_BYTES || total > MAX_BRIDGE_FILE_BYTES)) {
            oversized = true;
            dropSftpConnection(c);
          }
        },
      }));
      if (!oversized && fs.statSync(temporaryPath).size > MAX_BRIDGE_FILE_BYTES) oversized = true;
    } catch (error) {
      if (!oversized) {
        removeQuietly(temporaryPath);
        throw error;
      }
    }
    if (oversized) {
      this.forget(client);
      removeQuietly(temporaryPath);
      throw new Error(`Remote bridge file ${remotePath} exceeds the ${MAX_BRIDGE_FILE_BYTES / (1024 * 1024)} MB download limit`);
    }
    // The local copy's mtime is the heartbeat PanelBridge.checkModStatus()
    // judges (and what markServerExited() pins), so it may only move when
    // the remote file really changed. Replacing it on every sync stamped a
    // fresh mtime on the status.json a stopped or crashed remote server left
    // behind every few seconds, which kept that server "running" (Stop
    // button, PanelBridge Up, Discord online) for as long as the SFTP host
    // answered, and released the stop pin on the next sync. Comparing bytes
    // rather than the remote stat avoids SFTP's one-second mtime and the
    // remote host's clock; the mod stamps a millisecond timestamp into every
    // status write, so a live mod always changes it.
    if (hasSameContent(temporaryPath, localPath)) {
      try {
        fs.unlinkSync(temporaryPath);
      } catch (_) { /* the next sync's download overwrites it */ }
      return true;
    }
    fs.renameSync(temporaryPath, localPath);
    return true;
  }

  // The name it was found under, or null when the host has neither.
  async syncModFile(baseName) {
    const suffixed = `${baseName}.txt`;
    if (await this.copyRemote(suffixed)) return suffixed;
    return (await this.copyRemote(baseName)) ? baseName : null;
  }

  // Deletes old commands from the remote inbox. The mod can't delete files,
  // so they pile up. Only commands the mod's own state file says it took;
  // the caller has just downloaded that file.
  async pruneRemoteInbox() {
    await this.pruneRemoteFolder('inbox', COMMAND_FILE_PATTERN, readLastCommandSeq(this.cachePath));
  }

  // Deletes old results from the remote outbox, which grew without end. Only
  // results the panel has read, and only below the number the mod itself is
  // at: after the mod's numbering started over, a low number is a new result
  // the panel hasn't read yet.
  async pruneRemoteOutbox() {
    const read = Number(this.readLocalQueueStateNodeSnapshot()?.lastConsumedResultSeq) || 0;
    const written = readModQueueNumber(this.cachePath, 'nextResultSeq') - 1;
    await this.pruneRemoteFolder('outbox', RESULT_FILE_PATTERN, Math.min(read, written));
  }

  async pruneRemoteFolder(folder, pattern, finishedSeq) {
    const deleteUpTo = finishedSeq - REMOTE_QUEUE_KEEP;
    if (deleteUpTo <= 0) return;
    const state = this.remotePrune[folder];
    const done = (name) => Number(pattern.exec(name)?.[1] ?? Infinity) <= deleteUpTo;
    const client = await this.connect();
    try {
      if (state.done.length === 0) {
        if (Date.now() < state.nextListAt) return;
        state.nextListAt = Date.now() + REMOTE_DIRECTORY_CHECK_MS;
        const entries = await this.call(client, (c) => c.list(this.remote(folder)));
        state.done = entries.filter((entry) => entry.type === '-' && done(entry.name)).map((entry) => entry.name);
      }
      for (const name of state.done.splice(0, REMOTE_DELETES_PER_SYNC)) {
        if (done(name)) await this.call(client, (c) => c.delete(this.remote(`${folder}/${name}`)));
      }
    } catch (error) {
      // Housekeeping: a refused delete must not fail the sync. Listed again later.
      state.done = [];
      if (error?.code === 'ETIMEDOUT') throw error;
      log.debug(`Could not clean up the remote ${folder}: ${error.message}`);
    }
  }

  async syncOutbox() {
    const statePath = path.join(this.cachePath, '.queue-state-node.json');
    let nextSequence = 1;
    try {
      nextSequence = Math.max(1, Number(JSON.parse(fs.readFileSync(statePath, 'utf8')).lastConsumedResultSeq || 0) + 1);
    } catch (_) { /* cache is not initialized yet */ }
    for (let offset = 0; offset < 100; offset++) {
      const sequence = String(nextSequence + offset).padStart(10, '0');
      const jsonName = `outbox/res-${sequence}.json`;
      const txtName = `${jsonName}.txt`;
      const copied = await this.copyRemote(txtName) || await this.copyRemote(jsonName);
      if (!copied) break;
    }
  }

  async uploadInbox() {
    const inbox = path.join(this.cachePath, 'inbox');
    // Each file costs a round trip: leave out what the mod already took.
    const taken = readLastCommandSeq(this.cachePath);
    const names = fs.readdirSync(inbox)
      .filter((name) => Number(COMMAND_FILE_PATTERN.exec(name)?.[1] ?? 0) > taken)
      .sort();
    for (const name of names) {
      const remotePath = this.remote(`inbox/${name}`);
      const client = await this.connect();
      const entryType = await this.call(client, (c) => c.exists(remotePath));
      if (isRemoteFile(entryType)) continue;
      if (entryType) {
        throw new Error(`Remote command path ${remotePath} is occupied by a directory`);
      }
      const temporaryRemotePath = `${remotePath}.${this.transferId}.uploading`;
      const uploadAtomically = async () => {
        try {
          await this.call(client, (c) => c.fastPut(path.join(inbox, name), temporaryRemotePath));
          await this.call(client, (c) => c.rename(temporaryRemotePath, remotePath));
        } catch (error) {
          await this.call(client, (c) => c.delete(temporaryRemotePath)).catch(() => {});
          throw error;
        }
      };
      try {
        await uploadAtomically();
      } catch (error) {
        if (!isMissingRemotePath(error)) throw error;
        await this.ensureRemoteDirectories();
        await uploadAtomically();
      }
    }
  }

  // Reads the panel's own persisted queue position exactly ONCE, before
  // uploadInbox() runs, and returns the parsed value for uploadQueueStateNode()
  // to upload later in the same pass. Capturing it now (rather than
  // re-reading the file fresh right before upload) is what keeps the
  // eventually-uploaded claim honest: uploadInbox() is guaranteed to put
  // every cmd file this snapshot implies onto the remote host in this same
  // call (they're all already present locally, so its directory scan finds
  // them), so by the time the snapshot itself is uploaded, nothing it
  // describes is still missing remotely. A command written LATER in this
  // same sync tick (after this snapshot but before uploadInbox()'s scan)
  // just isn't claimed yet -- safe surplus, picked up next pass -- rather
  // than a false claim the mod could act on. See uploadQueueStateNode()'s
  // header comment for why a false claim (the OTHER direction) matters.
  readLocalQueueStateNodeSnapshot() {
    if (!this.cachePath) return null;
    const statePath = path.join(this.cachePath, '.queue-state-node.json');
    try {
      return JSON.parse(fs.readFileSync(statePath, 'utf8'));
    } catch (_) {
      return null;
    }
  }

  // Uploads the panel's declared queue position to the remote host so
  // PanelBridge.lua's inbox self-heal (tryResyncInboxCursor, which reads
  // exactly this file) has something real to read over SFTP -- until now
  // this file was never uploaded at all, so that read always returned nil
  // and the whole desync-recovery path was silently inert for every
  // SFTP-connected bridge (2026-08-30 sftp-bridge-inbox-selfheal-is-nonfunctional).
  //
  // Takes the already-parsed snapshot (see readLocalQueueStateNodeSnapshot)
  // rather than reading the live file itself -- the live file can advance
  // again while uploadInbox() is still working through its (network-bound,
  // potentially slow) per-file uploads, and uploading THAT newer value would
  // let the remote-visible nextCommandSeq claim a command whose file never
  // actually made it into this same pass's upload loop. Lua's forward-only
  // guard (2026-08-30) cannot catch that: it protects the cursor from ever
  // moving BACKWARD, but a premature forward claim is a forward move to a
  // real, legitimate-looking number that just isn't back by an uploaded file
  // yet -- and once accepted, the guard makes it PERMANENT, since Lua can
  // never legitimately rewind to reprocess the skipped command. Uploading the
  // pre-uploadInbox() snapshot instead of a live re-read is what rules this
  // out structurally rather than relying on timing.
  async uploadQueueStateNode(stateSnapshot) {
    const remotePath = this.remote('.queue-state-node.json');
    const client = await this.connect();
    const entryType = await this.call(client, (c) => c.exists(remotePath));
    if (entryType && !isRemoteFile(entryType)) {
      throw new Error(`Remote queue state path ${remotePath} is occupied by a directory`);
    }
    const buffer = Buffer.from(JSON.stringify(stateSnapshot));
    const temporaryRemotePath = `${remotePath}.${this.transferId}.uploading`;
    const uploadOnce = async () => {
      try {
        await this.call(client, (c) => c.put(buffer, temporaryRemotePath));
        if (entryType) {
          // Unlike uploadInbox()'s once-per-command targets, this file is
          // re-uploaded to the SAME remote name every sync tick, so the
          // rename destination usually already exists by the time we get
          // here. Standard SFTP rename (SSH_FXP_RENAME) is specified to FAIL
          // when the destination exists -- only the optional
          // posix-rename@openssh.com extension overwrites, and not every
          // host implements it (GH #146: Godlike hosting's SFTP server
          // rejected 20 consecutive renames onto this exact path with an
          // identical, non-specific "_rename: failure", never once
          // succeeding). Deleting the old file first -- only after the new
          // content is already safely staged at the temp path -- turns the
          // overwrite into two operations every baseline SFTP server
          // supports, instead of depending on the remote behaving like a
          // local POSIX filesystem.
          await this.call(client, (c) => c.delete(remotePath));
        }
        await this.call(client, (c) => c.rename(temporaryRemotePath, remotePath));
      } catch (error) {
        await this.call(client, (c) => c.delete(temporaryRemotePath)).catch(() => {});
        throw error;
      }
    };
    try {
      await uploadOnce();
    } catch (error) {
      if (!isMissingRemotePath(error)) throw error;
      await this.ensureRemoteDirectories();
      await uploadOnce();
    }
  }

  async syncNow(throwOnError = false) {
    if (!this.running || this.syncing) return;
    this.syncing = true;
    this.syncAttempts += 1;
    const startedAt = Date.now();
    try {
      if (Date.now() >= this.nextRemoteDirectoryCheckAt) {
        await this.ensureRemoteDirectories();
      }
      // Upload first so a newly queued command never waits behind remote
      // reads. Results are collected in the same pass after the Lua mod ticks.
      // The queue-state snapshot is captured BEFORE uploadInbox() runs and
      // uploaded AFTER -- see readLocalQueueStateNodeSnapshot()'s and
      // uploadQueueStateNode()'s header comments for why that order (not
      // just their presence) is what keeps the claim honest.
      const queueStateSnapshot = this.readLocalQueueStateNodeSnapshot();
      await this.uploadInbox();
      if (queueStateSnapshot) {
        await this.uploadQueueStateNode(queueStateSnapshot);
      }
      await this.syncModFile('status.json');
      const queueStateFile = await this.syncModFile('queue-state-lua.json');
      await this.syncOutbox();
      if (queueStateFile) {
        await this.pruneRemoteInbox();
        await this.pruneRemoteOutbox();
      }
      this.lastSyncAt = Date.now();
      this.lastLatencyMs = this.lastSyncAt - startedAt;
      this.lastError = null;
    } catch (error) {
      this.recordError('sync', error);
      const client = this.client;
      this.client = null;
      this.lastDisconnectedAt = new Date().toISOString();
      await endSftpClient(client);
      if (throwOnError) throw error;
    } finally {
      this.syncing = false;
    }
  }

  recordError(stage, error) {
    const message = error?.message || String(error);
    const timestamp = new Date().toISOString();
    this.failureCount += 1;
    this.lastError = message;
    this.lastErrorAt = timestamp;
    this.lastErrorStage = stage;
    this.recentErrors.push({ stage, message, timestamp });
    if (this.recentErrors.length > 20) this.recentErrors.shift();

    const now = Date.now();
    if (message !== this.lastLoggedError || now - this.lastLoggedErrorAt >= 60000) {
      log.warn(`SFTP ${stage} failed: ${message}`);
      this.lastLoggedError = message;
      this.lastLoggedErrorAt = now;
    }
  }

  getStatus() {
    // sweep-round5 (2026-09-07): cachePath (local host filesystem path)
    // and remotePath/remoteDirectories (the REMOTE server's filesystem
    // paths, reached over SFTP) used to be returned here unconditionally.
    // Neither is read anywhere in client/src -- grepped before removing,
    // not assumed -- so per god's ruling on this exact class of finding
    // ("removing beats gating": a field that isn't in the response has
    // nothing for a future debug log, support bundle, or screenshot to
    // leak). Genuinely load-bearing fields (type/running/lastSyncAt/
    // lastLatencyMs/lastError*/pollIntervalSeconds/diagnostics) are
    // untouched; GET /api/panel-bridge/status (the route this feeds) is
    // separately gated to requireAnyPermission("bridge.setup",
    // "bridge.diagnostics") for the two path-bearing fields it still
    // does return (bridgePath, statusFile.path -- both genuinely
    // displayed in Settings.tsx).
    return {
      type: 'sftp',
      running: this.running,
      lastSyncAt: this.lastSyncAt,
      lastLatencyMs: this.lastLatencyMs,
      lastError: this.lastError,
      lastErrorGuidance: this.lastError ? getSftpErrorGuidance({ message: this.lastError }) : null,
      lastErrorCode: this.lastError ? classifySftpErrorCode({ message: this.lastError }) : null,
      pollIntervalSeconds: this.config?.pollIntervalSeconds ?? null,
      diagnostics: {
        connected: Boolean(this.client),
        connectionAttempts: this.connectionAttempts,
        lastConnectedAt: this.lastConnectedAt,
        lastDisconnectedAt: this.lastDisconnectedAt,
        syncAttempts: this.syncAttempts,
        failureCount: this.failureCount,
        lastErrorAt: this.lastErrorAt,
        lastErrorStage: this.lastErrorStage,
        recentErrors: this.recentErrors.slice(-20),
      },
    };
  }
}

export async function testSftpBridge(config) {
  const validated = validateSftpBridgeConfig(config);
  const startedAt = Date.now();
  return withSftpSession('PanelBridgeSftpTest', validated, async (client) => {
    await client.mkdir(validated.bridgePath, true);
    await client.mkdir(`${validated.bridgePath}/inbox`, true);
    await client.mkdir(`${validated.bridgePath}/outbox`, true);
    let statusExists = false;
    for (const folder of [validated.bridgePath, remoteBridgeTwin(validated.bridgePath)]) {
      if (!folder || statusExists) continue;
      statusExists = isRemoteFile(await client.exists(`${folder}/status.json.txt`))
        || isRemoteFile(await client.exists(`${folder}/status.json`));
    }
    return {
      success: true,
      statusExists,
      foldersReady: true,
      latencyMs: Date.now() - startedAt,
      nextStep: statusExists
        ? 'The remote bridge is ready. Start the SFTP bridge.'
        : 'Folders are ready. Start or restart the PZ server with PanelBridge installed (see Settings › PanelBridge) to create status.json.',
    };
  });
}

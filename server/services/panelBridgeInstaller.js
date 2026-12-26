/**
 * PanelBridge Auto-Install
 *
 * When the panel has local filesystem access to the PZ server's install
 * directory (bind mount, same-host install), PanelBridge.lua can be copied
 * into place automatically instead of requiring the user to do it by hand.
 * Remote/SFTP-managed servers are never touched here — the panel has no
 * local path to write to for those.
 *
 * installBridge() is the ONLY function in the panel that writes a loose
 * PanelBridge.lua into a game install, and services/bridgeDelivery.js is
 * its only caller (enforced by bridgeSingleWriterGate.test.js). Every
 * automatic path -- boot, activation, the before-launch hook, setup, the
 * manual Install button -- goes through bridgeDelivery.reconcileBridge(),
 * which first checks the server's PanelBridge delivery method: a game
 * folder whose servers get PanelBridge from the Steam Workshop must never
 * receive a loose copy (with DoLuaChecksum on, the loose copy alone makes
 * every join fail).
 *
 * Panel-installed delivery has a second half since Project Zomboid 42.23,
 * which gives file access only to mods: the same Lua as a mod (id ZCPB) in
 * <data folder>/mods, written by installModCopy(). It is never listed in
 * Mods=, so joining players aren't told about it and download nothing; the
 * loose file finds it and runs it (see the top of PanelBridge.lua). Older
 * games ignore it.
 *
 * Every function degrades to a clear `{ success: false, error }` rather than
 * throwing: install failures must never block server activation or launch.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { compareModVersions, getEmbeddedPanelBridgeLua, writeLuaAtomic } from '../utils/embeddedLua.js';
import { createLogger } from '../utils/logger.js';
import { BRIDGE_MOD_ID } from './bridgeDeliveryContract.js';
import { zomboidDataFolderHolds } from './zomboidDataPath.js';

const log = createLogger('PanelBridgeInstaller');
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const VERSION_REGEX = /VERSION\s*=\s*"([^"]+)"/;

// Dev checkout vs. packaged pkg binary layouts.
function sourceCandidates() {
  return [
    path.join(process.cwd(), 'pz-mod', 'PanelBridge', 'media', 'lua', 'server', 'PanelBridge.lua'),
    path.join(path.dirname(process.execPath), 'pz-mod', 'PanelBridge', 'media', 'lua', 'server', 'PanelBridge.lua'),
    path.join(__dirname, '..', '..', 'pz-mod', 'PanelBridge', 'media', 'lua', 'server', 'PanelBridge.lua'),
  ];
}

export function resolveSourcePath() {
  return sourceCandidates().find((candidate) => fs.existsSync(candidate)) || null;
}

// The server's install directory, resolved the same way serverManager does:
// prefer serverPath, fall back to installPath, and if that names a launch
// script (.bat/.sh/.exe) rather than a directory, use its parent folder.
// Shared by every caller that needs "this server's game folder" so none of
// them reimplements the extension check without the lowercasing below
// (bughunt-2026-08-31-c, launcher-extension-case-sensitivity).
export function resolveInstallDir(server) {
  let dir = server?.serverPath || server?.installPath;
  if (!dir) return null;
  const lower = dir.toLowerCase();
  if (lower.endsWith('.bat') || lower.endsWith('.sh') || lower.endsWith('.exe')) {
    dir = path.dirname(dir);
  }
  return dir;
}

export function resolveTargetPath(server) {
  const installDir = resolveInstallDir(server);
  return installDir ? path.join(installDir, 'media', 'lua', 'server', 'PanelBridge.lua') : null;
}

function isWritableDir(dirPath) {
  try {
    if (!fs.statSync(dirPath).isDirectory()) return false;
    fs.accessSync(dirPath, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

export function canAutoInstall(server) {
  if (!server || server.isRemote) return false;
  const installDir = resolveInstallDir(server);
  if (!installDir || !fs.existsSync(installDir) || !isWritableDir(installDir)) {
    return false;
  }
  return Boolean(resolveSourcePath());
}

function extractVersion(content) {
  return (content.match(VERSION_REGEX) || [])[1] || null;
}

function readContent(filePath) {
  try {
    // codeql[js/path-injection] filePath is either a constant sourceCandidates() entry (panel's own pz-mod tree) or resolveTargetPath(server): the admin-configured game install dir joined with the constant media/lua/server/PanelBridge.lua suffix -- the only tracked sources are routes/server.js POST /install and POST /quick-setup installPath, both behind requirePermission("server.install") and isValidPath() (absolute, no ".." before or after normalize) -- so this only reads that one fixed-name file.
    return fs.readFileSync(filePath, 'utf8');
  } catch (error) {
    log.debug(`Could not read ${filePath}: ${error.message}`);
    return null;
  }
}

// The Lua this panel ships. The copy embedded in the binary at bundle time
// wins over the on-disk pz-mod/ tree: a binary-only auto-update leaves that
// tree stale, and only the embedded copy is guaranteed to match the running
// panel. Dev mode has no embedded copy and reads the checkout.
function readBundledSource() {
  const sourcePath = resolveSourcePath();
  const embedded = getEmbeddedPanelBridgeLua();
  if (embedded) return { content: embedded, sourcePath };
  return { content: sourcePath ? readContent(sourcePath) : null, sourcePath };
}

// needsUpdate is decided by comparing file CONTENT, not the hand-maintained
// VERSION label inside it. Three consecutive real bridge fixes (2026-08-31,
// operator-fix-the-three, json.decode/runEventSequence/stopWeather) shipped
// without a version bump, so a VERSION-only comparison silently reported
// "up to date" while the fixes never reached any server this gates. VERSION
// is kept only as a human-readable label on the returned status.
// Only the server file is compared: the panel no longer installs the client
// companion or a root mod.info (see installBridge()).
export function checkBridgeInstalled(server) {
  const { content: sourceContent, sourcePath } = readBundledSource();
  const targetPath = resolveTargetPath(server);
  // codeql[js/path-injection] targetPath is resolveTargetPath(server): the admin-configured game install dir joined with the constant media/lua/server/PanelBridge.lua suffix -- the only tracked sources are routes/server.js POST /install and POST /quick-setup installPath, both behind requirePermission("server.install") and isValidPath() (absolute, no ".." before or after normalize) -- so this only ever touches that one fixed-name file inside the folder the admin chose as the game install.
  const installed = Boolean(targetPath && fs.existsSync(targetPath));
  const targetContent = installed ? readContent(targetPath) : null;
  const version = targetContent ? extractVersion(targetContent) : null;
  const bundledVersion = sourceContent ? extractVersion(sourceContent) : null;
  // installBridge() refuses to replace a copy whose VERSION is newer than
  // the bundled one, so that copy never "needs an update": flagging it gave
  // an "Update now" that did nothing, forever. Same comparison as there.
  const newerThanBundled = Boolean(
    installed &&
      targetContent !== sourceContent &&
      version &&
      bundledVersion &&
      compareModVersions(version, bundledVersion) > 0,
  );
  const needsUpdate = Boolean(
    installed &&
      sourceContent !== null &&
      (targetContent === null || targetContent !== sourceContent) &&
      !newerThanBundled,
  );

  return {
    installed,
    version,
    bundledVersion,
    needsUpdate,
    newerThanBundled,
    sourcePath,
    targetPath,
  };
}

// Best-effort: match the copied file's ownership to the install directory's
// so a game server process running as a different, unprivileged user can
// still read it. chown requires elevated privileges on most systems and
// doesn't exist at all on Windows, so failures here are logged, not thrown.
//
// The chown goes through a descriptor, never the path: chownSync follows a
// symlink, and this matters exactly when it succeeds -- a panel running as
// root, a game folder owned by a separate user who can write in it. A
// PanelBridge.lua swapped for a link after writeLuaAtomic()'s rename would
// have handed the link's target, any file on the host, to that user. The
// open refuses a symlink (O_NOFOLLOW) and can't hang on a FIFO swapped in
// instead (O_NONBLOCK), and anything but a regular file with one link is
// left alone: O_NOFOLLOW doesn't stop a hard link to another file, which a
// host with fs.protected_hardlinks=0 lets that user make. The file just
// written (temp file + rename) has one. Same rule as bridgeDisk.js's
// applyBridgeFileMeta().
const OWNERSHIP_OPEN_FLAGS = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0);

function matchOwnership(targetPath, referencePath) {
  if (process.platform === 'win32' || !referencePath) return;
  let fd;
  try {
    // codeql[js/path-injection] referencePath is resolveInstallDir(server), the admin-configured game install dir itself -- the only tracked sources are routes/server.js POST /install and POST /quick-setup installPath, both behind requirePermission("server.install") and isValidPath() (absolute, no ".." before or after normalize) -- and only its uid/gid are read here.
    const { uid, gid } = fs.statSync(referencePath);
    // codeql[js/path-injection] targetPath is resolveTargetPath(server): the admin-configured game install dir joined with the constant media/lua/server/PanelBridge.lua suffix (tracked sources routes/server.js POST /install and POST /quick-setup installPath, behind requirePermission("server.install") and isValidPath(): absolute, no "..") -- opened read-only with O_NOFOLLOW and O_NONBLOCK, so a symlink swapped in at that name is refused (ELOOP) and never chowned, and a FIFO can't hang the open; the descriptor is only fchown'd to the install folder's uid/gid.
    fd = fs.openSync(targetPath, OWNERSHIP_OPEN_FLAGS);
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.nlink > 1) {
      log.warn(`Not matching ownership for ${targetPath}: it is no longer a regular file with a single link`);
      return;
    }
    fs.fchownSync(fd, uid, gid);
  } catch (error) {
    log.debug(`Could not match ownership for ${targetPath}: ${error.message}`);
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch { /* ignore */ }
    }
  }
}

// Writes ONLY media/lua/server/PanelBridge.lua. Older panels also wrote
// media/lua/client/PanelBridgeClient.lua and a root mod.info; neither ever
// did anything from the game install (the dedicated server hashes client/
// Lua but never runs it, players never receive loose files, and the game
// ignores a root mod.info), while both still broke DoLuaChecksum. The
// companion only runs when PanelBridge comes from the Steam Workshop.
// bridgeDelivery.reconcileBridge() archives those leftovers.
export function installBridge(server) {
  const { content: sourceContent } = readBundledSource();
  const targetPath = resolveTargetPath(server);
  if (!sourceContent) {
    return { success: false, error: 'PanelBridge source not found in panel install.' };
  }
  if (!targetPath) {
    return { success: false, error: 'Server install path not configured.' };
  }

  try {
    const sourceVersion = extractVersion(sourceContent);
    if (!sourceVersion) {
      return { success: false, error: 'PanelBridge source has no readable version.' };
    }
    // codeql[js/path-injection] targetPath is resolveTargetPath(server): the admin-configured game install dir joined with the constant media/lua/server/PanelBridge.lua suffix -- the only tracked sources are routes/server.js POST /install and POST /quick-setup installPath, both behind requirePermission("server.install") and isValidPath() (absolute, no ".." before or after normalize) -- so this only ever touches that one fixed-name file inside the folder the admin chose as the game install.
    if (fs.existsSync(targetPath)) {
      // codeql[js/path-injection] targetPath is resolveTargetPath(server): the admin-configured game install dir joined with the constant media/lua/server/PanelBridge.lua suffix -- the only tracked sources are routes/server.js POST /install and POST /quick-setup installPath, both behind requirePermission("server.install") and isValidPath() (absolute, no ".." before or after normalize) -- so this only ever touches that one fixed-name file inside the folder the admin chose as the game install.
      const targetContent = fs.readFileSync(targetPath, 'utf8');
      // Fast path: byte-identical already, regardless of what VERSION says.
      // A same-version-different-content install (the exact shape that let
      // three unbumped fixes go undelivered) still needs to fall through to
      // the write below -- only true content equality short-circuits here.
      if (targetContent === sourceContent) {
        return {
          success: true,
          targetPath,
          version: sourceVersion,
          updated: false,
          message: `Existing PanelBridge v${sourceVersion} already matches the bundled payload; left unchanged.`,
        };
      }
      const targetVersion = extractVersion(targetContent);
      if (targetVersion && compareModVersions(targetVersion, sourceVersion) > 0) {
        return {
          success: true,
          targetPath,
          version: targetVersion,
          updated: false,
          message: `Existing PanelBridge v${targetVersion} is newer than the bundled v${sourceVersion}; it was left unchanged.`,
        };
      }
    }
    writeLuaAtomic(targetPath, sourceContent);
    matchOwnership(targetPath, resolveInstallDir(server));
    // codeql[js/path-injection] targetPath is resolveTargetPath(server): the admin-configured game install dir joined with the constant media/lua/server/PanelBridge.lua suffix -- the only tracked sources are routes/server.js POST /install and POST /quick-setup installPath, both behind requirePermission("server.install") and isValidPath() (absolute, no ".." before or after normalize) -- so this only ever touches that one fixed-name file inside the folder the admin chose as the game install.
    const installedContent = fs.readFileSync(targetPath, 'utf8');
    const version = extractVersion(installedContent);
    if (installedContent !== sourceContent || version !== sourceVersion) {
      return { success: false, error: 'PanelBridge verification failed after install.' };
    }
    // Verifies the file the way the GAME will see it, not just the way the
    // panel's own (trivially-successful, same-process) read just did.
    // writeLuaAtomic() now enforces 0644 unconditionally, so this should
    // never actually fire -- it exists as a visible signal in case some
    // future change to that guarantee (or an unusual filesystem) silently
    // breaks it, rather than the mod just never loading with nothing in
    // the log to explain why (2026-08-29 Linux PanelBridge hunt).
    if (process.platform !== 'win32') {
      try {
        // codeql[js/path-injection] targetPath is resolveTargetPath(server): the admin-configured game install dir joined with the constant media/lua/server/PanelBridge.lua suffix -- the only tracked sources are routes/server.js POST /install and POST /quick-setup installPath, both behind requirePermission("server.install") and isValidPath() (absolute, no ".." before or after normalize) -- so this only ever touches that one fixed-name file inside the folder the admin chose as the game install.
        const { mode } = fs.statSync(targetPath);
        if ((mode & 0o004) === 0) {
          log.warn(
            `PanelBridge installed at ${targetPath}, but it is not world-readable ` +
              `(mode ${(mode & 0o777).toString(8)}). If the PZ server runs as a ` +
              'different user than the panel, it will not be able to load this mod.',
          );
        }
      } catch {
        /* best-effort */
      }
    }
    log.info(`PanelBridge installed at ${targetPath} (v${version || 'unknown'})`);
    return { success: true, targetPath, version, updated: true };
  } catch (error) {
    log.warn(`PanelBridge install failed: ${error.message}`);
    return { success: false, error: error.message };
  }
}

// ---- The server-only mod copy (Project Zomboid 42.23+) ----

// Marks the folder as the panel's: only a folder whose mod.info carries it is
// ever updated or removed.
const MOD_COPY_MARKER = 'description=Put here by Zomboid Control Panel for this server only.';

function modCopyInfo(version) {
  return [
    'name=Zomboid Control Panel Bridge',
    `id=${BRIDGE_MOD_ID}`,
    'author=Zomboid Control Panel',
    `${MOD_COPY_MARKER} Leave it out of the mod list: players don't need it.`,
    `modversion=${version}`,
    '',
  ].join('\n');
}

// The Build 42 mod layout, the same as the Workshop item's.
function modCopyPaths(server) {
  const dataDir = server && !server.isRemote ? server.zomboidDataPath : null;
  // SECURITY: only a folder that meets the data-folder rule is written in.
  if (!dataDir || !zomboidDataFolderHolds(dataDir)) return null;
  const modsDir = path.join(dataDir, 'mods');
  const dir = path.join(modsDir, BRIDGE_MOD_ID);
  return {
    dataDir,
    modsDir,
    dir,
    infoPath: path.join(dir, '42', 'mod.info'),
    luaPath: path.join(dir, 'common', 'media', 'lua', 'server', 'PanelBridge.lua'),
  };
}

function readOrNull(filePath) {
  try {
    // codeql[js/path-injection] filePath is a modCopyPaths() entry: the server profile's own data folder, which zomboidDataFolderHolds() has just accepted, plus the constant mods/ZCPB/42/mod.info or mods/ZCPB/common/media/lua/server/PanelBridge.lua suffix.
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
}

// A link anywhere from mods/ZCPB down would send the write somewhere else.
// The mods folder itself may be one (some hosts keep it on another drive).
function hasLinkBelowMods(paths) {
  for (const target of [paths.infoPath, paths.luaPath]) {
    for (let current = target; current !== paths.modsDir; current = path.dirname(current)) {
      try {
        // codeql[js/path-injection] current is a modCopyPaths() entry or one of its parents down from mods/ZCPB (see readOrNull()); only its type is read.
        if (fs.lstatSync(current).isSymbolicLink()) return true;
      } catch {
        // Not there yet.
      }
    }
  }
  return false;
}

/**
 * The state of the server-only copy in `server`'s data folder:
 *   ok           both files are what this panel ships (or a newer copy)
 *   missing      not there
 *   outdated     the panel's own copy, from another version
 *   foreign      a ZCPB folder the panel didn't make; never touched
 *   unavailable  no usable data folder (or a remote server)
 * `writtenAt` is when the Lua was last written, in epoch ms.
 */
export function checkModCopy(server) {
  const paths = modCopyPaths(server);
  if (!paths) return { state: 'unavailable', path: null, version: null, writtenAt: null };
  const result = (state, version = null, writtenAt = null) => ({ state, path: paths.dir, version, writtenAt });
  if (!fs.existsSync(paths.dir)) return result('missing');
  if (hasLinkBelowMods(paths)) return result('foreign');
  const info = readOrNull(paths.infoPath);
  const lua = readOrNull(paths.luaPath);
  if (info === null && lua === null) return result(fs.readdirSync(paths.dir).length === 0 ? 'missing' : 'foreign');
  // Lua without a mod.info is the panel's own write, cut short: it writes the
  // Lua first.
  if (info !== null && !info.includes(MOD_COPY_MARKER)) return result('foreign');
  const { content } = readBundledSource();
  const bundledVersion = content ? extractVersion(content) : null;
  const version = lua ? extractVersion(lua) : null;
  let writtenAt = null;
  try { writtenAt = fs.statSync(paths.luaPath).mtimeMs; } catch { /* missing */ }
  if (info !== null && lua !== null) {
    const newer = version && bundledVersion && compareModVersions(version, bundledVersion) > 0;
    if (newer || (lua === content && info === modCopyInfo(bundledVersion))) return result('ok', version, writtenAt);
  }
  return result('outdated', version, writtenAt);
}

// Creates <data folder>/mods and, for a server's first start, the data folder
// itself, owned like the closest folder that was there: the game may run as
// another user and writes its own files in both.
function makeOwnedDir(dir) {
  if (fs.existsSync(dir)) return;
  const parent = path.dirname(dir);
  makeOwnedDir(parent);
  fs.mkdirSync(dir);
  if (process.platform === 'win32') return;
  // Readable by the game's user whatever the panel's umask is.
  try { fs.chmodSync(dir, 0o755); } catch { /* best-effort */ }
  let fd;
  try {
    const { uid, gid } = fs.statSync(parent);
    // codeql[js/path-injection] dir is the server profile's own data folder (accepted by zomboidDataFolderHolds()), a parent of it, or its mods folder, created just above; opened without following a link, only to give it its parent's owner.
    fd = fs.openSync(dir, OWNERSHIP_OPEN_FLAGS | (fs.constants.O_DIRECTORY ?? 0));
    fs.fchownSync(fd, uid, gid);
  } catch (error) {
    log.debug(`Could not match ownership for ${dir}: ${error.message}`);
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch { /* ignore */ }
    }
  }
}

/**
 * Brings the server-only copy up to date. Never throws. A data folder that
 * isn't there yet is only created right before a start (`createDataFolder`),
 * when the game is about to do it anyway.
 */
export function installModCopy(server, { createDataFolder = false } = {}) {
  const { state } = checkModCopy(server);
  if (state === 'ok') return { success: true, updated: false };
  if (state === 'unavailable' || state === 'foreign') return { success: false, updated: false, state };
  const paths = modCopyPaths(server);
  if (!createDataFolder && !fs.existsSync(paths.dataDir)) return { success: false, updated: false, state: 'unavailable' };
  try {
    const { content } = readBundledSource();
    const version = content ? extractVersion(content) : null;
    if (!version) return { success: false, updated: false, error: 'PanelBridge source not found in panel install.' };
    makeOwnedDir(paths.modsDir);
    for (const [target, text] of [[paths.luaPath, content], [paths.infoPath, modCopyInfo(version)]]) {
      writeLuaAtomic(target, text);
      matchOwnership(target, paths.dataDir);
    }
    if (checkModCopy(server).state !== 'ok') {
      return { success: false, updated: false, error: 'PanelBridge verification failed after install.' };
    }
    log.info(`PanelBridge server-only copy installed at ${paths.dir} (v${version})`);
    return { success: true, updated: true, path: paths.dir };
  } catch (error) {
    log.warn(`Could not write the PanelBridge server-only copy in ${paths.dir}: ${error.message}`);
    return { success: false, updated: false, error: error.message };
  }
}

/**
 * Takes the panel's own copy out again (Steam Workshop delivery brings its
 * own). Only the two files the panel wrote, then the folders left empty.
 */
export function removeModCopy(server) {
  const { state } = checkModCopy(server);
  if (state !== 'ok' && state !== 'outdated') return { removed: false };
  const paths = modCopyPaths(server);
  try {
    for (const target of [paths.infoPath, paths.luaPath]) {
      // codeql[js/path-injection] target is a modCopyPaths() entry (see readOrNull()) in a folder checkModCopy() has just recognised as the panel's own, with no link below mods/.
      fs.rmSync(target, { force: true });
      for (let dir = path.dirname(target); dir !== paths.modsDir; dir = path.dirname(dir)) {
        try { fs.rmdirSync(dir); } catch { break; }
      }
    }
    return { removed: true, path: paths.dir };
  } catch (error) {
    log.warn(`Could not remove the PanelBridge server-only copy in ${paths.dir}: ${error.message}`);
    return { removed: false, error: error.message };
  }
}

// The version currently bundled with this panel install, independent of any
// per-server target. This is the only signal available for a remote/SFTP
// server: canAutoInstall()/checkBridgeInstalled() both require a local
// target path to compare content against, which a remote server has none of
// -- the panel never writes its files. All a remote status check can do is
// compare the mod's own self-reported live VERSION (PanelBridge.lua reports
// PanelBridge.VERSION every tick via status.json) against this. Embedded
// copy first, for the same reason as readBundledSource().
export function getBundledBridgeVersion() {
  const { content } = readBundledSource();
  return content ? extractVersion(content) : null;
}

// True when a live, self-reported bridge version is older than what this
// panel currently bundles. String comparison is the only signal available
// for a remote server -- see getBundledBridgeVersion() above.
export function isBridgeVersionBehindBundled(liveVersion) {
  const bundled = getBundledBridgeVersion();
  if (!bundled || !liveVersion) return false;
  return compareModVersions(liveVersion, bundled) < 0;
}

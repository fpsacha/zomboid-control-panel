import fs from "fs";
import path from "path";

// Project Zomboid 42.23 gives each mod its own storage folder: the files
// PanelBridge (mod id ZCPB) writes as Lua/panelbridge/<server>/ now land in
// mod_storage/zcpb/panelbridge/<server>/. The mod still reads the old place
// when its own folder has no such file.
const LEGACY = ["Lua", "panelbridge"];
const MOD_STORAGE = ["mod_storage", "zcpb", "panelbridge"];

function swap(bridgePath, from, to) {
  const parts = path.resolve(bridgePath).split(path.sep);
  const start = parts.length - from.length - 1;
  if (start < 0 || from.some((name, i) => parts[start + i] !== name)) return null;
  return [...parts.slice(0, start), ...to, parts[parts.length - 1]].join(path.sep);
}

function statusTime(folder) {
  for (const name of ["status.json.txt", "status.json"]) {
    try {
      // codeql[js/path-injection] folder is the configured bridge folder (validated by configure()'s callers) or its mod-storage twin, built from constants and its own last segment; name is a constant.
      return fs.statSync(path.join(folder, name)).mtimeMs;
    } catch {
      // Not there.
    }
  }
  return -1;
}

export function modStorageBridgePath(bridgePath) {
  return swap(bridgePath, LEGACY, MOD_STORAGE);
}

/** The other of the two places this server's bridge can be, or null. */
export function bridgeTwin(bridgePath) {
  return modStorageBridgePath(bridgePath) || swap(bridgePath, MOD_STORAGE, LEGACY);
}

/**
 * When this server's bridge last wrote its status file, in this folder or its
 * twin; -1 when neither has one. A leftover folder from an old setup keeps
 * its status file, so the newest one, not the first found, is in use.
 */
export function bridgeStatusTime(bridgePath) {
  const other = bridgeTwin(bridgePath);
  return Math.max(statusTime(bridgePath), other ? statusTime(other) : -1);
}

/**
 * The other place a remote (SFTP, POSIX) bridge folder of either shape can
 * be, or null. Case is ignored: hosts show Lua as they please.
 */
export function remoteBridgeTwin(remotePath) {
  const parts = remotePath.split("/");
  for (const [from, to] of [[LEGACY, MOD_STORAGE], [MOD_STORAGE, LEGACY]]) {
    const start = parts.length - from.length - 1;
    if (start >= 0 && from.every((name, i) => parts[start + i].toLowerCase() === name.toLowerCase())) {
      return [...parts.slice(0, start), ...to, parts[parts.length - 1]].join("/");
    }
  }
  return null;
}

/**
 * Of the two places this server's bridge can write to, the one with the newer
 * status file (an update or a rollback of the game moves it). The given path
 * when neither has one, or it is not a bridge folder of either shape.
 */
export function liveBridgePath(bridgePath) {
  const other = bridgeTwin(bridgePath);
  if (!other) return bridgePath;
  return statusTime(other) > statusTime(bridgePath) ? other : bridgePath;
}

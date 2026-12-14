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

/**
 * Of the two places this server's bridge can write to, the one with the newer
 * status file (an update or a rollback of the game moves it). The given path
 * when neither has one, or it is not a bridge folder of either shape.
 */
export function liveBridgePath(bridgePath) {
  const other = modStorageBridgePath(bridgePath) || swap(bridgePath, MOD_STORAGE, LEGACY);
  if (!other) return bridgePath;
  return statusTime(other) > statusTime(bridgePath) ? other : bridgePath;
}

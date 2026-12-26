import path from "path";
import { bridgeFolderName } from "./bridgeFolderName.js";

// The panel has one saved bridge folder, but can have several servers. It is
// saved with the id of the server it was set up for. Without it, switching
// servers sent the new server's commands to the old one. A folder saved before
// the id existed is used only for the server it clearly belongs to. (The SFTP
// connection is stored per server: utils/sftpConnections.js.)

const fold = (value) => (process.platform === "win32" ? value.toLowerCase() : value);
const sameId = (a, b) => a !== undefined && a !== null && String(a) === String(b);
const others = (server, servers) => (servers || []).filter((other) => !sameId(other.id, server.id));
const folderOf = (server) => bridgeFolderName(server.serverName || server.name);

function isInside(child, parent) {
  if (!child || !parent) return false;
  const relative = path.relative(fold(path.resolve(parent)), fold(path.resolve(child)));
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

/**
 * True when the folder is in the data folder of another server with the same
 * name and not in this one's: only the data folder tells those two apart. A
 * differently named server says nothing: they can share one data folder.
 */
export function inOtherServersData(folder, server, servers) {
  if (isInside(folder, server.zomboidDataPath)) return false;
  return others(server, servers).some(
    (other) => fold(folderOf(other)) === fold(folderOf(server)) && isInside(folder, other.zomboidDataPath),
  );
}

/** The saved bridge folder (settings.panelBridge) when it is this server's, else null. */
export function savedBridgePathFor(saved, server, servers) {
  const folder = saved?.bridgePath;
  if (!folder || !server) return null;
  if (saved.serverId !== undefined && saved.serverId !== null) {
    return sameId(saved.serverId, server.id) ? folder : null;
  }
  // The only server there is.
  if ((servers || []).length === 1 && others(server, servers).length === 0) return folder;
  if (fold(path.basename(folder)) !== fold(folderOf(server))) return null;
  return inOtherServersData(folder, server, servers) ? null : folder;
}

import { bridgeFolderName } from "./bridgeFolderName.js";
import { ErrorCode } from "./errorCodes.js";
import { deleteServerSecret, readServerSecret, writeServerSecret } from "./serverRconSecrets.js";

// The SFTP connection of each server: PanelBridge, Files, Server Config and the
// remote logs all use it. settings.sftpConnections holds
//   byServer:   { [serverId]: connection }
//   unassigned: a connection whose server isn't known, or null. Nothing uses it
//               until someone says which server it belongs to.
// A connection keeps the names the settings had when one connection served
// every server (panelBridgeSftpHost, ...). settingsForServer() puts one
// server's connection back under those names, so its readers didn't change.
//
// The settings with those names are now only a copy (mirrorSftpConnection), as
// the flat rconHost and serverPath are, so that an older panel version still
// finds the connection. Nothing in this version reads them, except at load, to
// notice what an older version changed.

export const SFTP_CONNECTIONS_KEY = "sftpConnections";
const OWNER_KEY = "panelBridgeSftpServerId";
const PASSWORD_KEY = "panelBridgeSftpPassword";
const HOST_KEY = "panelBridgeSftpHost";
const PORT_KEY = "panelBridgeSftpPort";
const BRIDGE_PATH_KEY = "panelBridgeSftpBridgePath";
const REMOTE_ROOTS_KEY = "fileManagerRemoteRoots";
// What decides which files on which machine a connection reaches.
const PLACE_KEYS = [
  HOST_KEY,
  PORT_KEY,
  "panelBridgeSftpUsername",
  BRIDGE_PATH_KEY,
  "panelBridgeSftpLogPath",
  "panelBridgeSftpConfigPath",
];
export const SFTP_CONNECTION_KEYS = [
  ...PLACE_KEYS,
  "panelBridgeSftpEnabled",
  "panelBridgeSftpPollIntervalSeconds",
  PASSWORD_KEY,
];
const UNASSIGNED_ID = "unassigned";
const SECRET_KIND = "sftp";

/** The active server is no longer the one a request was made for. */
export class SftpServerChangedError extends Error {
  constructor() {
    super("The active server or its SFTP setup changed in the meantime. Nothing was saved. Check which server is active and try again.");
    this.name = "SftpServerChangedError";
    this.code = ErrorCode.SFTP_SERVER_CHANGED;
    this.status = 409;
  }
}

const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const sameId = (a, b) => String(a) === String(b);
const text = (value) => String(value ?? "").trim();

function pickConnection(source) {
  return Object.fromEntries(SFTP_CONNECTION_KEYS.filter((key) => source?.[key] !== undefined).map((key) => [key, source[key]]));
}

function stateOf(settings) {
  const saved = settings?.[SFTP_CONNECTIONS_KEY];
  if (!isObject(saved)) return null;
  return {
    byServer: isObject(saved.byServer) ? saved.byServer : {},
    unassigned: isObject(saved.unassigned) ? saved.unassigned : null,
  };
}

function connectionOf(state, serverId) {
  return Object.hasOwn(state.byServer, String(serverId)) ? state.byServer[String(serverId)] : null;
}

/**
 * A copy of the settings holding this server's own SFTP connection and no
 * other: a server without one gets none. The copy doesn't change when the
 * active server does, so work that started with it stays on its server.
 * With no server at all, the connection that was saved without one.
 */
export function settingsForServer(settings, server) {
  const view = { ...(settings || {}) };
  const state = stateOf(settings);
  delete view[SFTP_CONNECTIONS_KEY];
  // Every loaded database has the key (migrateSftpConnections); without it
  // these are the settings of a version with one connection.
  const owner = view[OWNER_KEY];
  if (!state && (owner === undefined || owner === null || !server || sameId(owner, server.id))) {
    return { ...view, [OWNER_KEY]: server?.id ?? null };
  }
  for (const key of SFTP_CONNECTION_KEYS) delete view[key];
  const own = !state ? null : server ? connectionOf(state, server.id) : state.unassigned;
  return { ...view, ...pickConnection(own), [OWNER_KEY]: server?.id ?? null };
}

/** The connection waiting for its server, without its password, or null. */
export function unassignedConnectionView(settings) {
  const unassigned = stateOf(settings)?.unassigned;
  if (!unassigned) return null;
  const { [PASSWORD_KEY]: _password, ...view } = pickConnection(unassigned);
  return view;
}

/** Whether the server has a connection of its own. */
export function hasSftpConnection(settings, serverId) {
  const state = stateOf(settings);
  return Boolean(state && text(connectionOf(state, serverId)?.[HOST_KEY]));
}

// ---- Changes. `data` is the database's; database/init.js calls these without
// an await in between, so two changes never mix.

function writableState(data) {
  data.settings ||= {};
  data.settings[SFTP_CONNECTIONS_KEY] = stateOf(data.settings) || { byServer: {}, unassigned: null };
  return data.settings[SFTP_CONNECTIONS_KEY];
}

/** Keep the flat settings an older panel version reads on a stored connection. */
export function mirrorSftpConnection(data) {
  const { settings } = data;
  const state = writableState(data);
  const servers = data.servers || [];
  const active = servers.find((server) => server.isActive) || servers[0];
  const owner = settings[OWNER_KEY];
  let id = active && connectionOf(state, active.id) ? active.id : null;
  if (id === null && owner !== undefined && owner !== null && connectionOf(state, owner)) id = owner;
  const source = id === null ? state.unassigned : connectionOf(state, id);
  if (!source) return;
  copyToFlatSettings(settings, source, id);
}

function copyToFlatSettings(settings, source, id) {
  for (const key of SFTP_CONNECTION_KEYS) {
    if (source?.[key] === undefined) delete settings[key];
    else settings[key] = source[key];
  }
  // Emptied, not removed: that is what deletes its secret file.
  settings[PASSWORD_KEY] = source?.[PASSWORD_KEY] ?? "";
  if (id === null) delete settings[OWNER_KEY];
  else settings[OWNER_KEY] = id;
}

// Files' own folders for this login were saved per login. Two servers can share
// one, so each keeps its own (fileManagerRemoteRoots.js).
function keepRemoteRoots(settings, connection, serverId) {
  const host = text(connection[HOST_KEY]);
  const all = settings[REMOTE_ROOTS_KEY];
  if (!host || !isObject(all)) return;
  const login = `${host}:${Number(connection[PORT_KEY] || 22)}:${text(connection.panelBridgeSftpUsername)}`;
  const own = `${serverId}|${login}`;
  if (isObject(all[login]) && !Object.hasOwn(all, own)) settings[REMOTE_ROOTS_KEY] = { ...all, [own]: all[login] };
}

/** Change a server's connection; with no server, the one waiting for a server. */
export function setSftpConnection(data, serverId, patch) {
  const state = writableState(data);
  const changes = pickConnection(patch);
  if (serverId === null || serverId === undefined) {
    state.unassigned = { ...state.unassigned, ...changes, savedWithoutServer: true };
  } else {
    const connection = { ...connectionOf(state, serverId), ...changes };
    state.byServer[String(serverId)] = connection;
    // Typed in again instead of assigned.
    if (state.unassigned && samePlace(state.unassigned, connection)) state.unassigned = null;
  }
  mirrorSftpConnection(data);
}

/** Give the unassigned connection to a server. False when that can't be done. */
export function assignSftpConnection(data, serverId) {
  const state = writableState(data);
  if (!state.unassigned || hasSftpConnection(data.settings, serverId)) return false;
  if (!(data.servers || []).some((server) => sameId(server.id, serverId))) return false;
  const connection = pickConnection(state.unassigned);
  state.byServer[String(serverId)] = connection;
  state.unassigned = null;
  keepRemoteRoots(data.settings, connection, serverId);
  mirrorSftpConnection(data);
  return true;
}

/** The first server gets the connection that was saved before there was one. */
export function claimSftpConnectionForFirstServer(data, serverId) {
  if (writableState(data).unassigned?.savedWithoutServer) assignSftpConnection(data, serverId);
}

/** Forget a deleted server's connection, or (null) the unassigned one. */
export function removeSftpConnection(data, serverId) {
  const state = writableState(data);
  const owner = data.settings[OWNER_KEY];
  let mirrored = owner === undefined || owner === null;
  if (serverId === null) {
    if (!state.unassigned) return false;
    state.unassigned = null;
  } else {
    mirrored = !mirrored && sameId(owner, serverId);
    delete state.byServer[String(serverId)];
    deleteServerSecret(serverId, SECRET_KIND);
  }
  if (mirrored) copyToFlatSettings(data.settings, null, null);
  mirrorSftpConnection(data);
  return true;
}

// ---- Loading

function samePlace(a, b) {
  return PLACE_KEYS.every((key) => {
    if (key === PORT_KEY) return Number(a?.[key] || 22) === Number(b?.[key] || 22);
    if (key === HOST_KEY) return text(a?.[key]).toLowerCase() === text(b?.[key]).toLowerCase();
    return text(a?.[key]) === text(b?.[key]);
  });
}

// An unreadable password file is not a change.
function isCopyOf(flat, connection) {
  return (
    samePlace(flat, connection) &&
    Boolean(flat.panelBridgeSftpEnabled) === Boolean(connection.panelBridgeSftpEnabled) &&
    text(flat.panelBridgeSftpPollIntervalSeconds) === text(connection.panelBridgeSftpPollIntervalSeconds) &&
    (!text(flat[PASSWORD_KEY]) || text(flat[PASSWORD_KEY]) === text(connection[PASSWORD_KEY]))
  );
}

/**
 * The server the flat settings belong to, or null when that isn't certain: a
 * wrong guess would write one server's files to another machine.
 */
function ownerOf(flat, settings, servers, saved) {
  const ownerId = settings[OWNER_KEY];
  if (ownerId !== undefined && ownerId !== null) {
    const owner = servers.find((server) => sameId(server.id, ownerId));
    if (!owner) return null;
    // An older version changes the settings and leaves the id. Pointing at
    // another place, they may now be any server's.
    if (saved && servers.length > 1 && !samePlace(flat, connectionOf(saved, ownerId))) return null;
    return owner;
  }
  if (saved?.unassigned) return null;
  if (servers.length === 1) return servers[0];

  const host = text(flat[HOST_KEY]).toLowerCase();
  const folder = text(flat[BRIDGE_PATH_KEY]).split("/").filter(Boolean).pop();
  const onHost = servers.filter((server) => host && text(server.rconHost).toLowerCase() === host);
  const inFolder = servers.filter((server) => folder && bridgeFolderName(server.serverName || server.name) === folder);
  const remote = servers.filter((server) => server.isRemote);
  if (remote.length === 1) {
    // Files and Server Config could only use it for this one. Unless it says otherwise.
    const pointsElsewhere = [onHost, inFolder].some((found) => found.length > 0 && !found.includes(remote[0]));
    return pointsElsewhere ? null : remote[0];
  }
  const matches = remote.filter((server) => onHost.includes(server) && (!folder || inFolder.includes(server)));
  return matches.length === 1 ? matches[0] : null;
}

/**
 * At every load, after the passwords are back in memory: take over the flat
 * settings of a version with one connection for all servers, or what such a
 * version changed after a downgrade.
 */
export function migrateSftpConnections(data, log) {
  data.settings ||= {};
  const { settings } = data;
  const servers = data.servers || [];
  const saved = stateOf(settings);
  const state = writableState(data);
  const flat = pickConnection(settings);
  const known = [...Object.values(state.byServer), state.unassigned].filter(isObject);
  const hasHost = Boolean(text(flat[HOST_KEY]));

  if (PLACE_KEYS.some((key) => key !== PORT_KEY && text(flat[key])) && !known.some((one) => isCopyOf(flat, one))) {
    const owner = ownerOf(flat, settings, servers, saved);
    if (owner) {
      const before = connectionOf(state, owner.id);
      if (!text(flat[PASSWORD_KEY]) && before && samePlace(flat, before)) flat[PASSWORD_KEY] = before[PASSWORD_KEY];
      state.byServer[String(owner.id)] = flat;
      keepRemoteRoots(settings, flat, owner.id);
    } else if (hasHost) {
      state.unassigned = servers.length === 0 ? { ...flat, savedWithoutServer: true } : flat;
      if (servers.length > 0) {
        log?.warn?.(
          "The saved SFTP connection could belong to more than one server, so it isn't used. Open Settings > PanelBridge and choose the server it belongs to.",
        );
      }
    }
  }

  // Servers an older version deleted.
  for (const id of Object.keys(state.byServer)) {
    if (!servers.some((server) => sameId(server.id, id))) removeSftpConnection(data, id);
  }
  mirrorSftpConnection(data);
  return data;
}

// ---- Passwords: in memory on the connection, on disk in a file of their own
// in server-secrets/, as the RCON passwords (utils/serverRconSecrets.js).

/** Every saved SFTP password but the flat copy's, to redact from text. */
export function savedSftpPasswords(servers) {
  return [UNASSIGNED_ID, ...(servers || []).map((server) => server?.id)]
    .map((id) => readServerSecret(id, null, SECRET_KIND))
    .filter(Boolean);
}

export function rehydrateSftpConnectionPasswords(data, log) {
  const state = stateOf(data.settings);
  if (!state) return data;
  for (const [id, connection] of [...Object.entries(state.byServer), [UNASSIGNED_ID, state.unassigned]]) {
    if (!isObject(connection) || connection[PASSWORD_KEY]) continue;
    const password = readServerSecret(id, log, SECRET_KIND);
    if (password) connection[PASSWORD_KEY] = password;
  }
  return data;
}

/** For flushWrites(): saves the passwords and returns `data` without them. */
export function redactSftpConnectionPasswordsForWrite(data) {
  const state = stateOf(data.settings);
  if (!state) return data;
  const redact = (id, connection) => {
    if (!isObject(connection) || connection[PASSWORD_KEY] === undefined) return connection;
    writeServerSecret(id, connection[PASSWORD_KEY], SECRET_KIND);
    const { [PASSWORD_KEY]: _password, ...rest } = connection;
    return rest;
  };
  const byServer = Object.fromEntries(Object.entries(state.byServer).map(([id, one]) => [id, redact(id, one)]));
  const unassigned = redact(UNASSIGNED_ID, state.unassigned);
  if (!unassigned) deleteServerSecret(UNASSIGNED_ID, SECRET_KIND);
  return { ...data, settings: { ...data.settings, [SFTP_CONNECTIONS_KEY]: { byServer, unassigned } } };
}

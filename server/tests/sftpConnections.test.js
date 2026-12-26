import { beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

// One SFTP connection served every server: after switching servers, Server
// Config, Files and the remote logs still reached the previous one's machine.
// Each server now has its own (utils/sftpConnections.js). This is about whose
// the saved connection becomes at the first start, what an older version finds
// after a downgrade, and where the passwords are.
const {
  assignSftpConnection,
  claimSftpConnectionForFirstServer,
  migrateSftpConnections,
  removeSftpConnection,
  setSftpConnection,
  settingsForServer,
  unassignedConnectionView,
} = await import("../utils/sftpConnections.js");
const database = await import("../database/init.js");
const { getDataPaths } = await import("../utils/paths.js");
const { collectKnownSecretValues } = await import("../utils/discordMessageRedaction.js");

const PASSWORD = "obviously-fake-sftp-password";
const flat = (extra = {}) => ({
  panelBridgeSftpEnabled: true,
  panelBridgeSftpHost: "10.0.0.1",
  panelBridgeSftpPort: 22,
  panelBridgeSftpUsername: "pz",
  panelBridgeSftpPassword: PASSWORD,
  panelBridgeSftpBridgePath: "/srv/Zomboid/Lua/panelbridge/alpha",
  panelBridgeSftpConfigPath: "/srv/Zomboid/Server",
  ...extra,
});
const server = (id, extra = {}) => ({
  id, name: `S${id}`, serverName: ["", "alpha", "beta", "gamma"][id], isRemote: true, rconHost: `10.0.0.${id}`, ...extra,
});
const migrated = (servers, settings, log) => migrateSftpConnections({ servers, settings }, log);
const ownersOf = (data) => Object.keys(data.settings.sftpConnections.byServer);
const hostOf = (data, one) => settingsForServer(data.settings, one).panelBridgeSftpHost;
// What an older panel version reads: it knows nothing else.
const olderVersionOf = (data) => {
  const { sftpConnections: _connections, panelBridgeSftpServerId: _owner, ...settings } = data.settings;
  return settings;
};

describe("the connection saved for all servers, at the first start", () => {
  it("belongs to the only server, whatever its host and folder say", () => {
    const only = server(1, { isRemote: false, rconHost: "127.0.0.1", serverName: "other" });
    const data = migrated([only], flat());
    expect(settingsForServer(data.settings, only)).toMatchObject(flat());
    expect(unassignedConnectionView(data.settings)).toBeNull();
  });

  it("belongs to the server the panel had already saved it for", () => {
    const data = migrated([server(1), server(2)], flat({ panelBridgeSftpServerId: 2 }));
    expect(ownersOf(data)).toEqual(["2"]);
  });

  it("belongs to the only remote server, unless it points to another one", () => {
    const local = server(2, { isRemote: false });
    expect(ownersOf(migrated([server(1), local], flat({ panelBridgeSftpHost: "sftp.example" })))).toEqual(["1"]);
    const elsewhere = migrated([server(1), local], flat({ panelBridgeSftpHost: "10.0.0.2" }));
    expect(ownersOf(elsewhere)).toEqual([]);
    expect(unassignedConnectionView(elsewhere.settings).panelBridgeSftpHost).toBe("10.0.0.2");
  });

  it("belongs to the one of several remote servers it matches by host and folder", () => {
    expect(ownersOf(migrated([server(1), server(2)], flat()))).toEqual(["1"]);
    const sameHost = [server(1), server(2, { rconHost: "10.0.0.1" })];
    expect(ownersOf(migrated(sameHost, flat()))).toEqual(["1"]);
  });

  it.each([
    ["the host is no server's", {}, { panelBridgeSftpHost: "sftp.example" }],
    ["host and folder say different servers", {}, { panelBridgeSftpHost: "10.0.0.2" }],
    ["two servers share host and folder name", { serverName: "alpha", rconHost: "10.0.0.1" }, {}],
    ["two servers share the host and there is no folder", { rconHost: "10.0.0.1" }, { panelBridgeSftpBridgePath: "" }],
  ])("is used by no server when %s, and is kept with its password", (_label, second, settings) => {
    const log = { warn: vi.fn() };
    const servers = [server(1), server(2, second)];
    const data = migrated(servers, flat(settings), log);
    for (const one of servers) expect(settingsForServer(data.settings, one)).not.toHaveProperty("panelBridgeSftpHost");
    expect(data.settings.sftpConnections.unassigned.panelBridgeSftpPassword).toBe(PASSWORD);
    expect(unassignedConnectionView(data.settings)).not.toHaveProperty("panelBridgeSftpPassword");
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn.mock.calls[0][0]).toContain("Settings > PanelBridge");

    // One step: the operator says whose it is.
    expect(assignSftpConnection(data, 2)).toBe(true);
    expect(settingsForServer(data.settings, servers[1])).toMatchObject(flat(settings));
    expect(hostOf(data, servers[0])).toBeUndefined();
    expect(unassignedConnectionView(data.settings)).toBeNull();
  });

  it("does nothing without a connection, and nothing at the next starts", () => {
    expect(migrated([server(1), server(2)], { darkMode: true }).settings.sftpConnections).toEqual({
      byServer: {}, unassigned: null,
    });
    const data = migrated([server(1), server(2)], flat());
    setSftpConnection(data, 2, flat({ panelBridgeSftpHost: "10.0.0.2" }));
    const before = structuredClone(data);
    expect(migrateSftpConnections(data)).toEqual(before);
  });

  it("saved before there was a server, belongs to the first one that is added", () => {
    const data = migrated([], flat());
    data.servers.push(server(1));
    claimSftpConnectionForFirstServer(data, 1);
    expect(hostOf(data, data.servers[0])).toBe("10.0.0.1");
  });

  it("keeps the install and data folders Files was given for its login", () => {
    const folders = { installPath: "/srv/pz", dataPath: "/srv/Zomboid" };
    const data = migrated([server(1)], flat({ fileManagerRemoteRoots: { "10.0.0.1:22:pz": folders } }));
    expect(data.settings.fileManagerRemoteRoots).toEqual({ "10.0.0.1:22:pz": folders, "1|10.0.0.1:22:pz": folders });
  });
});

describe("one server's connection", () => {
  let data;
  beforeEach(() => {
    data = migrated([server(1, { isActive: true }), server(2)], flat());
    setSftpConnection(data, 2, flat({ panelBridgeSftpHost: "10.0.0.2", panelBridgeSftpPassword: "second" }));
  });

  it("is changed, read and deleted alone", () => {
    setSftpConnection(data, 1, { panelBridgeSftpPort: 2222 });
    expect(settingsForServer(data.settings, server(1))).toMatchObject({ panelBridgeSftpHost: "10.0.0.1", panelBridgeSftpPort: 2222 });
    expect(settingsForServer(data.settings, server(2))).toMatchObject({ panelBridgeSftpHost: "10.0.0.2", panelBridgeSftpPort: 22 });
    // No fallback to another server's.
    expect(settingsForServer(data.settings, server(3))).not.toHaveProperty("panelBridgeSftpHost");
    removeSftpConnection(data, 1);
    expect(ownersOf(data)).toEqual(["2"]);
  });

  it("stays the same for work that already read it", () => {
    const working = settingsForServer(data.settings, server(1));
    setSftpConnection(data, 1, { panelBridgeSftpHost: "10.9.9.9" });
    expect(working.panelBridgeSftpHost).toBe("10.0.0.1");
    expect(working).not.toHaveProperty("sftpConnections");
  });

  it("is never replaced by the unassigned one", () => {
    data.settings.sftpConnections.unassigned = flat({ panelBridgeSftpHost: "third" });
    expect(assignSftpConnection(data, 1)).toBe(false);
    expect(assignSftpConnection(data, 99)).toBe(false);
    expect(hostOf(data, server(1))).toBe("10.0.0.1");
    expect(unassignedConnectionView(data.settings).panelBridgeSftpHost).toBe("third");
  });
});

describe("going back to an older version", () => {
  it("finds the active server's connection where it looks for it", () => {
    const servers = [server(1, { isActive: true }), server(2)];
    const data = migrated(servers, flat());
    expect(olderVersionOf(data)).toEqual(flat());
    setSftpConnection(data, 1, { panelBridgeSftpHost: "10.0.0.7" });
    expect(olderVersionOf(data)).toEqual(flat({ panelBridgeSftpHost: "10.0.0.7" }));
  });

  it("finds an unassigned connection too", () => {
    const data = migrated([server(1), server(2)], flat({ panelBridgeSftpHost: "sftp.example" }));
    expect(olderVersionOf(data)).toEqual(flat({ panelBridgeSftpHost: "sftp.example" }));
  });

  it("what it changed for the only server is taken over", () => {
    const data = migrated([server(1)], flat());
    Object.assign(data.settings, { panelBridgeSftpHost: "10.0.0.8", panelBridgeSftpPassword: "newer" });
    migrateSftpConnections(data);
    expect(settingsForServer(data.settings, server(1))).toMatchObject({
      panelBridgeSftpHost: "10.0.0.8", panelBridgeSftpPassword: "newer",
    });
  });

  it("another place it saved while there were several servers replaces nobody's", () => {
    const data = migrated([server(1, { isActive: true }), server(2)], flat());
    data.settings.panelBridgeSftpHost = "10.0.0.2";
    migrateSftpConnections(data);
    expect(hostOf(data, server(1))).toBe("10.0.0.1");
    expect(hostOf(data, server(2))).toBeUndefined();
    expect(unassignedConnectionView(data.settings).panelBridgeSftpHost).toBe("10.0.0.2");
  });

  it("a server it deleted takes its connection with it", () => {
    const data = migrated([server(1), server(2)], flat());
    data.servers = [server(2)];
    data.settings = { ...data.settings, ...flat() };
    migrateSftpConnections(data);
    expect(ownersOf(data)).not.toContain("1");
    // 10.0.0.1 is no longer any server's: not given to the one that is left.
    expect(hostOf(data, server(2))).toBeUndefined();
  });
});

describe("in the database", () => {
  const { dataDir, dbPath } = getDataPaths();
  const secretFile = (name) => path.join(dataDir, "server-secrets", `${name}.sftp.secret`);
  const readSecret = (name) => (fs.existsSync(secretFile(name)) ? fs.readFileSync(secretFile(name), "utf8") : null);
  const remote = (name, extra) => database.createServer({
    name, serverName: name, isRemote: true, rconHost: "10.0.0.1", installPath: "", zomboidDataPath: null, ...extra,
  });

  it("passwords are never in db.json, are redacted from text, and go with their server", async () => {
    const first = await remote("alpha");
    const second = await remote("beta");
    await database.setActiveServer(first.id);
    await database.saveServerSftpConnection(first.id, flat({ panelBridgeSftpPassword: "first-server-pw" }));
    await database.saveServerSftpConnection(second.id, flat({ panelBridgeSftpPassword: "second-server-pw" }));
    await database.commitNow();

    const onDisk = fs.readFileSync(dbPath, "utf8");
    expect(onDisk).toContain("sftpConnections");
    expect(onDisk).not.toContain("first-server-pw");
    expect(onDisk).not.toContain("second-server-pw");
    expect(readSecret(first.id)).toBe("first-server-pw");
    expect(readSecret(second.id)).toBe("second-server-pw");
    if (process.platform !== "win32") {
      expect(fs.statSync(secretFile(second.id)).mode & 0o777).toBe(0o600);
    }
    // Discord messages and the support bundle: also the inactive server's.
    expect([...(await collectKnownSecretValues())]).toEqual(expect.arrayContaining(["first-server-pw", "second-server-pw"]));

    // An older version finds the active server's.
    await database.setActiveServer(second.id);
    expect(await database.getSetting("panelBridgeSftpPassword")).toBe("second-server-pw");

    await database.deleteServer(second.id);
    await database.commitNow();
    expect(readSecret(second.id)).toBeNull();
    expect(readSecret(first.id)).toBe("first-server-pw");
    expect(fs.readFileSync(dbPath, "utf8")).not.toContain(`"${second.id}"`);
    expect(await database.saveServerSftpConnection(second.id, { panelBridgeSftpHost: "x" })).toBe(false);
  });
});

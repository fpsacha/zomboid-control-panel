import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import { SFTP_SERVER_REQUIRED, sftpServerSkipReason, startOpensshSftpServer } from "./helpers/opensshSftpServer.js";

// Two remote servers on two hosts, each a real OpenSSH sftp-server, through the
// panel's own routes and a real database. One connection used to serve every
// server, so after switching to B, Server Config, Files and the logs read and
// wrote A's files. The database starts as an older version left it.
const { getDataPaths } = await import("../utils/paths.js");
const { dataDir, dbPath } = getDataPaths();
const MASK = "••••••••";

const suite = sftpServerSkipReason ? describe.skip : describe;
if (sftpServerSkipReason) {
  (SFTP_SERVER_REQUIRED ? describe : describe.skip)(`SFTP per server (${sftpServerSkipReason})`, () => {
    it("needs an sftp-server binary", () => {
      throw new Error(sftpServerSkipReason);
    });
  });
}

const INI = "Zomboid/Server/servertest.ini";
let db;
let panelBridge;
let hosts;
let baseUrl;
let httpServer;
let role = "admin";

async function api(method, url, body) {
  const res = await fetch(`${baseUrl}${url}`, {
    method,
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  return { status: res.status, text, body: text ? JSON.parse(text) : null };
}
const connectionTo = (host) => ({
  ...host.settings,
  panelBridgeSftpBridgePath: host.remote("Zomboid/Lua/panelbridge/servertest"),
  panelBridgeSftpConfigPath: host.remote("Zomboid/Server"),
  panelBridgeSftpLogPath: host.remote("Zomboid/Logs"),
});
const saveConnection = (settings, sftpServerId) => api("PUT", "/api/config/app-settings", { settings, sftpServerId });
const readIni = () => api("GET", "/api/server-files/raw/ini");
const iniOn = (host) => host.fs.readFile(INI).toString();
async function until(check, what) {
  for (let i = 0; i < 400; i += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`timed out: ${what}`);
}

suite("two remote servers, each with its own SFTP connection", () => {
  beforeAll(async () => {
    hosts = { a: await startOpensshSftpServer(), b: await startOpensshSftpServer() };
    for (const [name, host] of Object.entries(hosts)) {
      host.fs.writeFile("Zomboid/Logs/console.txt", `log of ${name}\n`);
      host.fs.writeFile("Zomboid/Lua/panelbridge/servertest/status.json", "{}");
    }
    const server = (id) => ({
      id, name: id.toUpperCase(), serverName: "servertest", isRemote: true, isActive: id === "a",
      rconHost: "127.0.0.1", installPath: "", zomboidDataPath: null,
    });
    const { panelBridgeSftpPassword, ...legacy } = connectionTo(hosts.a);
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(dbPath, JSON.stringify({ servers: [server("a"), server("b")], settings: legacy }));
    fs.writeFileSync(path.join(dataDir, "panelBridgeSftpPassword.secret"), panelBridgeSftpPassword);

    db = await import("../database/init.js");
    await db.initDatabase();
    ({ default: panelBridge } = await import("../services/panelBridge.js"));
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.user = { id: `u-${role}`, username: role, role };
      next();
    });
    app.use("/api/config", (await import("../routes/config.js")).default);
    app.use("/api/panel-bridge", (await import("../routes/panelBridge.js")).default);
    app.use("/api/server-files", (await import("../routes/serverFiles.js")).default);
    app.use("/api/files", (await import("../routes/files.js")).default);
    await new Promise((resolve) => {
      httpServer = app.listen(0, "127.0.0.1", resolve);
    });
    baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
  });

  afterAll(async () => {
    const { closeFileManagerSftpPools } = await import("../services/fileManagerSftpPool.js");
    await panelBridge?.stopSftp();
    if (panelBridge?.isRunning) panelBridge.stop();
    await closeFileManagerSftpPools();
    await new Promise((resolve) => httpServer.close(resolve));
    for (const host of Object.values(hosts)) await host.close();
  });

  beforeEach(async () => {
    role = "admin";
    for (const [name, host] of Object.entries(hosts)) host.fs.writeFile(INI, `PublicName=${name}\n`);
  });

  it("an older version's connection that could be either server's reaches neither, until one click says whose it is", async () => {
    // Host and folder name are the same for both.
    expect(await readIni()).toMatchObject({ status: 400, body: { code: "REMOTE_CONFIG_NOT_CONFIGURED" } });
    const page = await api("GET", "/api/config/app-settings");
    expect(page.body.sftpServerId).toBe("a");
    expect(page.body.sftpUnassigned.panelBridgeSftpPort).toBe(hosts.a.port);
    expect(page.body.sftpAssignableServerIds).toEqual(["a", "b"]);
    expect(page.text).not.toContain(hosts.a.settings.panelBridgeSftpPassword);
    expect(hosts.a.sessions + hosts.b.sessions).toBe(0);

    role = "moderator";
    expect((await api("GET", "/api/config/app-settings")).body).not.toHaveProperty("sftpUnassigned");
    expect((await api("POST", "/api/panel-bridge/sftp/assign", { serverId: "a" })).status).toBe(403);
    expect((await api("DELETE", "/api/panel-bridge/sftp/unassigned")).status).toBe(403);
    role = "admin";

    expect((await api("POST", "/api/panel-bridge/sftp/assign", { serverId: "nope" })).status).toBe(404);
    expect((await api("POST", "/api/panel-bridge/sftp/assign", { serverId: "a" })).status).toBe(200);
    expect((await api("POST", "/api/panel-bridge/sftp/assign", { serverId: "b" }))).toMatchObject({
      status: 409, body: { code: "SFTP_CONNECTION_NOT_ASSIGNED" },
    });
    expect((await readIni()).body.content).toContain("PublicName=a");
    expect((await api("GET", "/api/config/app-settings")).body).not.toHaveProperty("sftpUnassigned");
  });

  it("after a switch, Server Config, Files and logs are the new server's, or none", async () => {
    await db.setActiveServer("b");
    expect(await readIni()).toMatchObject({ status: 400, body: { code: "REMOTE_CONFIG_NOT_CONFIGURED" } });
    const empty = (await api("GET", "/api/config/app-settings")).body;
    expect(empty.sftpServerId).toBe("b");
    expect(Object.keys(empty.settings).filter((key) => /Sftp(Host|Username|Password|.*Path)$/.test(key))).toEqual([]);
    expect((await api("POST", "/api/panel-bridge/sftp/logs/list", {})).status).toBe(400);

    expect((await saveConnection(connectionTo(hosts.b), "b")).status).toBe(200);
    expect((await readIni()).body.content).toContain("PublicName=b");
    expect((await api("PUT", "/api/server-files/raw/ini", { content: "PublicName=changed\n" })).status).toBe(200);
    expect(iniOn(hosts.b)).toContain("PublicName=changed");
    expect(iniOn(hosts.a)).toBe("PublicName=a\n");
    const tail = async () => (await api("POST", "/api/panel-bridge/sftp/logs/tail", { name: "console.txt" })).text;
    expect(await tail()).toContain("log of b");
    const rootsOf = async (id) => (await api("GET", `/api/files/profiles/${id}`)).text;
    expect(await rootsOf("b")).toContain(hosts.b.remote("Zomboid"));
    expect(await rootsOf("b")).not.toContain(hosts.a.remote("Zomboid"));

    await db.setActiveServer("a");
    expect((await readIni()).body.content).toContain("PublicName=a");
    expect(await tail()).toContain("log of a");
  });

  it("a save that is under way when another server becomes active lands on its own server", async () => {
    await db.setActiveServer("a");
    const reached = () => hosts.a.sessions + hosts.a.log.length;
    const before = reached();
    hosts.a.stall(true);
    const saving = api("PUT", "/api/server-files/raw/ini", { content: "PublicName=meant-for-a\n" });
    try {
      await until(() => reached() > before, "the save to reach A");
      expect(iniOn(hosts.a)).toBe("PublicName=a\n");
      await db.setActiveServer("b");
    } finally {
      hosts.a.stall(false);
    }
    expect((await saving).status).toBe(200);
    expect(iniOn(hosts.a)).toContain("PublicName=meant-for-a");
    expect(iniOn(hosts.b)).toBe("PublicName=b\n");
  });

  it("a form filled in for one server is not saved, tested or connected for another", async () => {
    await db.setActiveServer("b");
    const before = (await api("GET", "/api/config/app-settings")).body.settings;
    const refusal = { status: 409, body: { code: "SFTP_SERVER_CHANGED" } };
    expect(await saveConnection({ panelBridgeSftpPort: 2222, darkMode: "dark" }, "a")).toMatchObject(refusal);
    for (const route of ["test", "configure", "logs/list", "logs/tail", "config/list"]) {
      expect(await api("POST", `/api/panel-bridge/sftp/${route}`, { serverId: "a", name: "console.txt" })).toMatchObject(refusal);
    }
    expect((await api("GET", "/api/config/app-settings")).body.settings).toEqual(before);
    // Not something a client can write whole, either.
    await api("PUT", "/api/config/app-settings", { settings: { sftpConnections: { byServer: {}, unassigned: null } } });
    expect((await readIni()).body.content).toContain("PublicName=b");
  });

  it("the saved password of one server is not offered to another server's host", async () => {
    await db.setActiveServer("b");
    const moved = await saveConnection({ panelBridgeSftpPort: hosts.a.port, panelBridgeSftpPassword: MASK }, "b");
    expect(moved).toMatchObject({ status: 400, body: { code: "SFTP_PASSWORD_REQUIRED" } });
  });

  it("a bridge connection overtaken by a switch is given up, not used for the new server", async () => {
    await db.setActiveServer("a");
    hosts.a.latencyMs = 150;
    try {
      const sessions = hosts.a.sessions;
      const connecting = api("POST", "/api/panel-bridge/sftp/configure", { serverId: "a" });
      await until(() => hosts.a.sessions > sessions, "the bridge to connect to A");
      await db.setActiveServer("b");
      await panelBridge.stopSftp(); // as resyncPanelBridgeForActiveServer() does
      expect(await connecting).toMatchObject({ status: 409, body: { code: "SFTP_SERVER_CHANGED" } });
      expect(panelBridge.sftpTransport).toBeNull();
      expect(panelBridge.isRunning).toBe(false);
    } finally {
      hosts.a.latencyMs = 0;
    }
  });

  it("a changed host key still stops every way in, for that server alone", async () => {
    const { KNOWN_HOSTS_SETTING, resetHostKeyRefusals } = await import("../services/sftpHostKeys.js");
    const pins = await db.getSetting(KNOWN_HOSTS_SETTING);
    const parsed = typeof pins === "string" ? JSON.parse(pins) : pins;
    const key = `127.0.0.1:${hosts.b.port}`;
    expect(Object.keys(parsed)).toEqual(expect.arrayContaining([key, `127.0.0.1:${hosts.a.port}`]));
    const forged = JSON.parse(JSON.stringify(parsed).replaceAll(JSON.stringify(parsed[key]), JSON.stringify(parsed[key]).replace(/[0-9a-f]{64}/, "0".repeat(64))));
    // Both test hosts present the same key: only B's pin is changed.
    forged[`127.0.0.1:${hosts.a.port}`] = parsed[`127.0.0.1:${hosts.a.port}`];
    await db.setSetting(KNOWN_HOSTS_SETTING, typeof pins === "string" ? JSON.stringify(forged) : forged);
    try {
      await db.setActiveServer("b");
      const refused = await api("PUT", "/api/server-files/raw/ini", { content: "PublicName=x\n" });
      expect(refused).toMatchObject({ status: 502, body: { code: "SFTP_HOST_KEY_MISMATCH" } });
      expect(iniOn(hosts.b)).toBe("PublicName=b\n");
      expect((await api("POST", "/api/panel-bridge/sftp/test", { serverId: "b" })).body.code).toBe("SFTP_HOST_KEY_MISMATCH");
      await db.setActiveServer("a");
      expect((await readIni()).body.content).toContain("PublicName=a");
    } finally {
      await db.setSetting(KNOWN_HOSTS_SETTING, pins);
      resetHostKeyRefusals();
    }
  });

  it("no answer and no support bundle holds a password", async () => {
    const debug = await import("../routes/debug.js");
    const settings = await db.getAllSettings();
    const passwords = Object.values(hosts).map((host) => host.settings.panelBridgeSftpPassword);
    // In memory they are there: this is what must not get out.
    for (const password of passwords) expect(JSON.stringify(settings.sftpConnections)).toContain(password);
    // Without the known passwords, which the real bundle also looks for.
    const bundle = await debug.buildBundleDiagnostics(await db.getActiveServer(), { app: { get: () => undefined }, headers: {} });
    expect(JSON.stringify(bundle)).toContain("sftpConnections");
    const answers = [
      (await api("GET", "/api/config/app-settings")).text,
      (await api("GET", "/api/files/profiles")).text,
      fs.readFileSync(dbPath, "utf8"),
      JSON.stringify(bundle),
    ];
    for (const answer of answers) for (const password of passwords) expect(answer).not.toContain(password);
  });
});

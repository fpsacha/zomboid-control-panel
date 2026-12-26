import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import express from "express";
import { mockGetRoleByName } from "./helpers/mockPermissionsDb.js";

// What Debug's checks and support bundle say about server setups other than a
// plain local one: container and remote servers, custom launchers, ids with a
// backslash, a slow mod folder, and records without a config folder.

const db = {
  getRoleByName: mockGetRoleByName,
  getActiveServer: vi.fn(),
  getServers: vi.fn(),
  getTrackedMods: vi.fn(),
  getAllSettings: vi.fn(),
  getScheduledTasks: vi.fn(async () => []),
  getDatabaseStats: vi.fn(async () => null),
  getCommandHistory: vi.fn(async () => []),
};
vi.mock("../database/init.js", async () => ({
  ...(await vi.importActual("../database/init.js")),
  ...db,
}));
const resolveDockerHostSignal = vi.fn();
vi.mock("../services/managedContainer.js", async () => ({
  ...(await vi.importActual("../services/managedContainer.js")),
  resolveDockerHostSignal,
}));

const {
  default: router,
  buildBundleDiagnostics,
  buildPzBuildInfo,
  buildSandboxOptionsDiagnostics,
  buildServerConfigSummary,
  buildSystemInfo,
  buildZomboidPaths,
} = await import("../routes/debug.js");
const { default: panelBridge } = await import("../services/panelBridge.js");
const { getDataPaths } = await import("../utils/paths.js");

let root;
let dataDir;
let installDir;
let server;
const rcon = { connected: false, isConnected: () => rcon.connected };
const stoppedScan = { getServerProcessDetails: async () => ({ running: false, scanFailed: false }) };

function writeFile(file, text = "") {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}
const writeIni = (text) => writeFile(path.join(dataDir, "Server", "srv.ini"), text);
const writeWorkshopMod = (id, modId) =>
  writeFile(
    path.join(installDir, "steamapps", "workshop", "content", "108600", id, "mods", modId, "mod.info"),
    `name=${modId}\nid=${modId}\n`,
  );

async function call(route, method = "get") {
  const layer = router.stack.find((l) => l.route?.path === route && l.route.methods[method]);
  const services = { rconService: rcon, serverManager: stoppedScan };
  const req = {
    user: { role: "admin" }, params: {}, query: {}, body: {}, headers: {},
    app: { get: (key) => services[key] },
  };
  const out = { status: 200, body: null };
  const res = {
    status(code) { out.status = code; return res; },
    json(body) { out.body = body; return res; },
  };
  await layer.route.stack.at(-1).handle(req, res);
  return out;
}
async function diagnostics() {
  const { body } = await call("/diagnostics");
  return (id) => body.checks.find((c) => c.id === id);
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "pz-diag-setups-"));
  dataDir = path.join(root, "data");
  installDir = path.join(root, "install");
  fs.mkdirSync(path.join(dataDir, "Server"), { recursive: true });
  fs.mkdirSync(installDir);
  server = {
    id: "s1", name: "srv", serverName: "srv", installPath: installDir, zomboidDataPath: dataDir,
    serverConfigPath: null, rconPort: 27015, rconPassword: "test-only", serverPort: 16261,
  };
  rcon.connected = false;
  db.getActiveServer.mockImplementation(async () => server);
  db.getServers.mockImplementation(async () => [server]);
  db.getTrackedMods.mockResolvedValue([]);
  db.getAllSettings.mockResolvedValue({});
  resolveDockerHostSignal.mockResolvedValue({ running: true, scanFailed: false });
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("no network in tests"));
});
afterEach(() => {
  vi.restoreAllMocks();
  panelBridge.bridgePath = null;
  panelBridge.lastSftpStatus = null;
  fs.rmSync(root, { recursive: true, force: true });
});

describe("GET /diagnostics", () => {
  it("resolves Mods= ids written with the game's backslash", async () => {
    writeWorkshopMod("111", "ModA");
    writeIni("Mods=\\ModA\nWorkshopItems=111\n");
    const check = await diagnostics();
    expect(check("mods.resolved").status).toBe("ok");
    expect(check("mods.orphanWorkshop")).toBeUndefined();
  });

  it("looks for mods and the JRE in the folder of a custom launcher", async () => {
    server.installPath = path.join(installDir, "Start.bat");
    writeFile(server.installPath);
    for (const bin of ["java", "java.exe"]) writeFile(path.join(installDir, "jre64", "bin", bin));
    writeWorkshopMod("111", "ModA");
    writeIni("Mods=ModA\nWorkshopItems=111\n");
    const check = await diagnostics();
    expect(check("mods.resolved").status).toBe("ok");
    expect(check("server.jre").status).toBe("ok");
  });

  it("says the mod scan did not finish instead of calling every mod missing", async () => {
    writeIni("Mods=ModA\nWorkshopItems=111\n");
    const realReaddir = fs.promises.readdir;
    vi.spyOn(fs.promises, "readdir").mockImplementation((dir, ...args) =>
      String(dir).endsWith("108600") ? new Promise(() => {}) : realReaddir(dir, ...args));
    const check = await diagnostics();
    expect(check("server.error").params.reason).toContain("mod folder scan");
    expect(check("mods.resolved")).toBeUndefined();
    expect(check("mods.orphanWorkshop")).toBeUndefined();
  }, 15000);

  it("reports tracked mods flagged for an update", async () => {
    db.getTrackedMods.mockResolvedValue([{ update_available: 1 }, { update_available: 0 }]);
    const check = await diagnostics();
    expect(check("update.mods")).toMatchObject({ status: "info", params: { count: 1 } });
  });

  it("compares the game port, except where server.ini doesn't decide it", async () => {
    writeIni("RCONPort=27015\nDefaultPort=16300\n");
    let drift = (await diagnostics())("server.configDrift");
    expect(drift).toMatchObject({ status: "fail" });
    expect(drift.message).toContain("16300");

    // The panel's own start script passes -port, which wins over the ini.
    server.serverPort = 16400;
    drift = (await diagnostics())("server.configDrift");
    expect(drift.status).toBe("ok");
    expect(drift.message).not.toContain("game port");
  });

  it("reports a broken RCON and bridge of a running container", async () => {
    server.dockerContainerName = "pz";
    vi.spyOn(panelBridge, "getStatus").mockReturnValue({ configured: true, bridgePath: dataDir, modStatus: null });
    let check = await diagnostics();
    expect(check("rcon.connected").status).toBe("fail");
    expect(check("bridge.heartbeat").status).toBe("fail");

    resolveDockerHostSignal.mockResolvedValue({ running: false, scanFailed: false });
    check = await diagnostics();
    expect(check("rcon.connected").status).toBe("skip");
  });

  it("asks a remote server for neither local folders nor a local process", async () => {
    Object.assign(server, { isRemote: true, installPath: "", zomboidDataPath: null, rconHost: "game.example.test" });
    let check = await diagnostics();
    expect(check("server.installPath")).toBeUndefined();
    expect(check("server.zomboidData")).toBeUndefined();
    expect(check("rcon.connected").status).toBe("warn");

    Object.assign(server, { installPath: path.join(root, "not-here"), zomboidDataPath: path.join(root, "nor-here") });
    check = await diagnostics();
    expect(check("server.installPath")).toBeUndefined();
    expect(check("server.ini")).toBeUndefined();

    server.isRemote = false;
    check = await diagnostics();
    expect(check("server.installPath").status).toBe("fail");
  });
});

describe("other Debug routes", () => {
  it("GET /ram never recommends 0 GB", async () => {
    vi.spyOn(os, "totalmem").mockReturnValue(4 * 1024 ** 3);
    expect((await call("/ram")).body).toMatchObject({ recommendedMin: 1, recommendedMax: 1 });
  });

  it("GET /health and system-info.json read a container's own state", async () => {
    server.dockerContainerName = "pz";
    expect((await call("/health")).body.services.server).toEqual({ running: true, scanFailed: false });
    expect((await buildSystemInfo(server, stoppedScan)).serverProcess).toMatchObject({ checked: true, running: true });
  });

  it("GET /problems does not call a running container's start a crash", async () => {
    server.dockerContainerName = "pz";
    writeFile(
      path.join(dataDir, "server-console.txt"),
      "ERROR: General      f:0, t:1774895897564, st:0> GameServer.main> Exception thrown\n\tjava.lang.IllegalStateException: broken at A.b(A.java:1).\n",
    );
    const kinds = async () => (await call("/problems")).body.findings.map((f) => f.kind);
    expect(await kinds()).not.toContain("startupCrash");
    resolveDockerHostSignal.mockResolvedValue({ running: false, scanFailed: false });
    expect(await kinds()).toContain("startupCrash");
  });

  it("POST /clear-stale-locks refuses while the game runs in another container", async () => {
    server.dockerContainerName = "pz";
    const lock = path.join(dataDir, "Saves", "Multiplayer", "srv", "world.lock");
    writeFile(lock);
    const old = new Date(Date.now() - 2 * 3600 * 1000);
    fs.utimesSync(lock, old, old);

    expect((await call("/clear-stale-locks", "post")).status).toBe(409);
    resolveDockerHostSignal.mockResolvedValue({ running: false, scanFailed: true });
    expect((await call("/clear-stale-locks", "post")).status).toBe(503);
    expect(fs.existsSync(lock)).toBe(true);

    resolveDockerHostSignal.mockResolvedValue({ running: false, scanFailed: false });
    expect((await call("/clear-stale-locks", "post")).body.deleted).toBe(1);
  });

  it("GET /worldmap accepts the old heartbeat of an empty server and reads the server's own save", async () => {
    fs.mkdirSync(path.join(dataDir, "Saves", "Apocalypse", "Solo"), { recursive: true });
    fs.mkdirSync(path.join(dataDir, "Saves", "Multiplayer", "srv"), { recursive: true });
    vi.spyOn(panelBridge, "isModConnected").mockReturnValue(true);
    const status = (playerCount) => ({
      configured: true, isRunning: true, modStatus: { alive: true, playerCount }, statusFile: { age: 60_000 },
    });
    const getStatus = vi.spyOn(panelBridge, "getStatus").mockReturnValue(status(0));
    const { body } = await call("/worldmap");
    expect(body.checks.find((c) => c.id === "worldmap.bridge").status).toBe("ok");
    expect(body.save).toMatchObject({ activeSaveName: "srv", saveCount: 2 });

    getStatus.mockReturnValue(status(2));
    const busy = (await call("/worldmap")).body;
    expect(busy.checks.find((c) => c.id === "worldmap.bridge.heartbeat").status).toBe("warn");
  });
});

describe("support bundle", () => {
  const req = { app: { get: () => undefined }, headers: {} };
  const bundleFile = async (name) =>
    JSON.parse((await buildBundleDiagnostics(server, req)).find((f) => f.name === name).content);

  it("finds PanelBridge's files in the 42.23 mod_storage folder and lists both places", async () => {
    server.serverName = "My Server";
    const legacy = path.join(dataDir, "Lua", "panelbridge", "My_Server");
    const storage = path.join(dataDir, "mod_storage", "zcpb", "panelbridge", "My_Server");
    writeFile(path.join(legacy, "status.json.txt"), "{}");
    const old = new Date(Date.now() - 3600 * 1000);
    fs.utimesSync(path.join(legacy, "status.json.txt"), old, old);
    writeFile(path.join(storage, "status.json.txt"), "{}");
    writeFile(path.join(storage, "results.json.txt"), "{}");
    panelBridge.configure(legacy, true);

    const status = await bundleFile("bridge-status.json");
    expect(status.bridgePath).toBe(storage);
    expect(status.ipcFiles["status.json.txt"].exists).toBe(true);
    expect(status.ipcFiles["results.json.txt"].exists).toBe(true);
    expect(status.statusFile.modified).toMatch(/^\d{4}-/);

    const { listings } = await buildZomboidPaths(server);
    for (const listing of [listings.panelBridge, listings.panelBridgeModStorage]) {
      const folder = listing.entries.find((e) => e.name === "My_Server");
      expect(folder.children.entries.map((e) => e.name)).toContain("status.json.txt");
    }
  });

  it("reports the last failed SFTP attempt of the active server only", async () => {
    const connection = { panelBridgeSftpEnabled: true, panelBridgeSftpHost: "h" };
    db.getAllSettings.mockResolvedValue({ sftpConnections: { byServer: { s1: connection }, unassigned: null } });
    panelBridge.lastSftpStatus = { type: "sftp", running: false, lastError: "connect refused" };
    expect(await bundleFile("sftp-diagnostics.json")).toMatchObject({
      fellBackToLocal: true, lastSftpTransport: { lastError: "connect refused" },
    });
    db.getAllSettings.mockResolvedValue({ sftpConnections: { byServer: { other: connection }, unassigned: connection } });
    expect(await bundleFile("sftp-diagnostics.json")).toMatchObject({ configured: false, host: null, waitingForItsServer: true, fellBackToLocal: false });
  });

  it("reads <data folder>/Server when the record has no config folder", async () => {
    writeIni("Mods=ModA\nWorkshopItems=111\n");
    expect(await buildServerConfigSummary(server)).toMatchObject({ available: true, ini: { mods: ["ModA"] } });
    expect(await buildSandboxOptionsDiagnostics(server)).toMatchObject({ available: true, configuredMods: ["ModA"] });
  });

  it("reads the game folder of a custom launcher", async () => {
    server.installPath = path.join(installDir, "Start.bat");
    writeFile(path.join(installDir, "steamapps", "appmanifest_380870.acf"), '"buildid"  "123"');
    writeWorkshopMod("111", "ModA");
    writeIni("Mods=ModA\nWorkshopItems=111\n");
    expect(await buildPzBuildInfo(server)).toMatchObject({ available: true, buildId: "123" });
    expect((await buildSandboxOptionsDiagnostics(server)).installedMods).toHaveLength(1);
  });
});

describe("a client that leaves during a download", () => {
  it.each(["/logs/download-zip", "/logs/download", "/logs/download/combined.log"])(
    "%s closes every log file it opened",
    async (url) => {
      const logsDir = getDataPaths().logsDir;
      fs.mkdirSync(logsDir, { recursive: true });
      // Three files that fit the bundle's 15 MB together; one too big for the
      // socket's buffers otherwise.
      const size = (url.endsWith("zip") ? 4 : 24) * 1024 * 1024;
      for (const name of ["combined.log", "big1.log", "big2.log"]) {
        fs.writeFileSync(path.join(logsDir, name), Buffer.alloc(size, "a line of text\n"));
      }
      const handles = [];
      const expected = url.endsWith("zip") ? 3 : 1;
      const realOpen = fs.promises.open;
      vi.spyOn(fs.promises, "open").mockImplementation(async (...args) => {
        const handle = await realOpen(...args);
        if (String(args[0]).startsWith(logsDir)) handles.push(handle);
        return handle;
      });
      const app = express();
      app.use((req, _res, next) => {
        req.user = { role: "admin" };
        next();
      });
      app.use(router);
      const listener = await new Promise((resolve) => {
        const s = app.listen(0, "127.0.0.1", () => resolve(s));
      });
      try {
        const request = http.get({ host: "127.0.0.1", port: listener.address().port, path: url });
        request.on("error", () => {});
        const response = await new Promise((resolve) => request.once("response", resolve));
        response.on("error", () => {});
        response.pause();
        await vi.waitFor(() => expect(handles.length).toBeGreaterThanOrEqual(expected), { interval: 1 });
        request.destroy();
        await vi.waitFor(() => {
          expect(handles.filter((handle) => handle.fd !== -1)).toHaveLength(0);
        }, { timeout: 8000 });
      } finally {
        listener.closeAllConnections();
        await new Promise((resolve) => listener.close(resolve));
      }
    },
    20000,
  );
});

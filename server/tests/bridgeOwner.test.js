import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// The panel saves one bridge folder and one SFTP bridge for all its servers.
// After switching servers they were used for the new server too, so its
// commands went to the old one.

const state = vi.hoisted(() => ({ active: null, servers: [], settings: {} }));

vi.mock("../database/init.js", async (importOriginal) => ({
  ...(await importOriginal()),
  getActiveServer: vi.fn(async () => state.active),
  getServer: vi.fn(async (id) => state.servers.find((server) => String(server.id) === String(id)) ?? null),
  getServers: vi.fn(async () => state.servers),
  getAllSettings: vi.fn(async () => state.settings),
  setSetting: vi.fn(async (key, value) => {
    state.settings[key] = value;
  }),
}));

vi.mock("../services/bridgeDelivery.js", async (importOriginal) => ({
  ...(await importOriginal()),
  reconcileBridge: vi.fn(async () => ({ method: "local", skipped: null, actions: [], warnings: [] })),
}));

const { savedBridgePathFor, sftpBridgeBelongsTo } = await import("../utils/bridgeOwner.js");
const { app, tryStartPanelBridge } = await import("../index.js");
const { default: panelBridge } = await import("../services/panelBridge.js");
const { default: router } = await import("../routes/panelBridge.js");

let root;
const dataOf = (name) => path.join(root, name);
const bridgeOf = (data, name) => path.join(root, data, "Lua", "panelbridge", name);
function writeStatus(folder) {
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "status.json"), "{}");
}
async function post(routePath, body = {}) {
  const res = { status: vi.fn(() => res), json: vi.fn() };
  const layer = router.stack.find((entry) => entry.route?.path === routePath && entry.route.methods.post);
  await layer.route.stack.at(-1).handle({ body }, res, () => {});
  return { status: res.status.mock.calls[0]?.[0] ?? 200, body: res.json.mock.calls[0]?.[0] };
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-owner-"));
  state.servers = [
    { id: 1, name: "A", serverName: "alpha", zomboidDataPath: dataOf("a"), rconHost: "10.0.0.1" },
    { id: 2, name: "B", serverName: "beta", zomboidDataPath: dataOf("b"), rconHost: "10.0.0.2" },
  ];
  state.active = state.servers[1];
  state.settings = {};
});

afterEach(async () => {
  vi.restoreAllMocks();
  await panelBridge.stopSftp();
  if (panelBridge.isRunning) panelBridge.stop();
  panelBridge.bridgePath = null;
  fs.rmSync(root, { recursive: true, force: true });
});

describe("the saved bridge folder", () => {
  it("is used only for the server it was saved for", () => {
    const saved = { bridgePath: "/mnt/bridge", serverId: 1 };
    expect(savedBridgePathFor(saved, state.servers[0], state.servers)).toBe("/mnt/bridge");
    expect(savedBridgePathFor(saved, state.servers[1], state.servers)).toBeNull();
  });

  it("from an older version keeps working for the server its folder is named after", () => {
    const saved = { bridgePath: bridgeOf("elsewhere", "alpha") };
    expect(savedBridgePathFor(saved, state.servers[0], state.servers)).toBe(saved.bridgePath);
    expect(savedBridgePathFor(saved, state.servers[1], state.servers)).toBeNull();
  });

  it("from an older version keeps working, whatever its name, when there is only one server", () => {
    const only = [state.servers[0]];
    expect(savedBridgePathFor({ bridgePath: "/mnt/bridge" }, only[0], only)).toBe("/mnt/bridge");
  });

  it("in a data folder shared with a differently named server stays this server's own", () => {
    state.servers[1].zomboidDataPath = null;
    const saved = { bridgePath: bridgeOf("a", "beta") };
    expect(savedBridgePathFor(saved, state.servers[1], state.servers)).toBe(saved.bridgePath);
  });

  it("from an older version is told apart by data folder when two servers share a name", () => {
    state.servers[1].serverName = "alpha";
    const saved = { bridgePath: bridgeOf("a", "alpha") };
    expect(savedBridgePathFor(saved, state.servers[0], state.servers)).toBe(saved.bridgePath);
    expect(savedBridgePathFor(saved, state.servers[1], state.servers)).toBeNull();
  });

  it.each([
    ["saved with its server", () => ({ bridgePath: bridgeOf("a", "alpha"), serverId: 1 })],
    ["saved by an older version", () => ({ bridgePath: bridgeOf("a", "alpha") })],
  ])("%s does not reach another server's bridge", async (_label, saved) => {
    writeStatus(bridgeOf("a", "alpha"));
    state.settings.panelBridge = saved();
    await tryStartPanelBridge("test");
    expect(panelBridge.bridgePath).toBe(bridgeOf("b", "beta"));
  });

  it("is saved with the active server's id", async () => {
    const folder = bridgeOf("b", "beta");
    expect((await post("/configure-direct", { bridgePath: folder })).status).toBe(200);
    expect(state.settings.panelBridge).toEqual({ bridgePath: folder, serverId: 2 });
  });
});

describe("the saved SFTP bridge", () => {
  const sftp = (extra = {}) => ({
    panelBridgeSftpEnabled: true,
    panelBridgeSftpHost: "10.0.0.1",
    panelBridgeSftpPort: 22,
    panelBridgeSftpUsername: "pz",
    panelBridgeSftpPassword: "x",
    panelBridgeSftpBridgePath: "/srv/Zomboid/Lua/panelbridge/alpha",
    ...extra,
  });

  it("is used only for the server it was saved for", () => {
    const settings = sftp({ panelBridgeSftpServerId: 1 });
    expect(sftpBridgeBelongsTo(settings, state.servers[0], state.servers)).toBe(true);
    expect(sftpBridgeBelongsTo(settings, state.servers[1], state.servers)).toBe(false);
  });

  it("from an older version keeps working for the remote server it clearly belongs to", () => {
    const [a, b] = state.servers;
    a.isRemote = true;
    expect(sftpBridgeBelongsTo(sftp(), a, state.servers)).toBe(true);
    expect(sftpBridgeBelongsTo(sftp({ panelBridgeSftpBridgePath: "/bridge" }), a, state.servers)).toBe(true);
    expect(sftpBridgeBelongsTo(sftp(), b, state.servers)).toBe(false); // local
    b.isRemote = true;
    expect(sftpBridgeBelongsTo(sftp(), a, state.servers)).toBe(true);
    expect(sftpBridgeBelongsTo(sftp(), b, state.servers)).toBe(false);
    b.serverName = "alpha"; // same folder name: the host decides
    expect(sftpBridgeBelongsTo(sftp(), a, state.servers)).toBe(true);
    expect(sftpBridgeBelongsTo(sftp(), b, state.servers)).toBe(false);
  });

  it("is not connected for a local server", async () => {
    const configureSftp = vi.spyOn(panelBridge, "configureSftp").mockResolvedValue("/cache");
    state.servers[0].isRemote = true;
    state.settings = sftp();
    await tryStartPanelBridge("test");
    expect(configureSftp).not.toHaveBeenCalled();
    expect(panelBridge.bridgePath).toBe(bridgeOf("b", "beta"));

    panelBridge.stop();
    state.active = state.servers[0];
    await tryStartPanelBridge("test");
    expect(configureSftp).toHaveBeenCalledTimes(1);
  });

  it("is saved with the active server's id", async () => {
    vi.spyOn(panelBridge, "configureSftp").mockResolvedValue("/cache");
    const target = { host: "10.0.0.2", port: 22, username: "pz", password: "x", bridgePath: "/srv/Zomboid/Lua/panelbridge/beta" };
    expect((await post("/sftp/configure", target)).status).toBe(200);
    expect(state.settings.panelBridgeSftpServerId).toBe(2);
  });
});

describe("switching servers and auto-configure", () => {
  it("a switch disconnects SFTP and forgets the old server's folder", async () => {
    panelBridge.configure(bridgeOf("a", "alpha"), true);
    const stop = vi.fn(async () => {});
    panelBridge.sftpTransport = { stop, getStatus: () => ({}) };
    state.active = null;
    await app.get("resyncPanelBridgeForActiveServer")("test");
    expect(stop).toHaveBeenCalled();
    expect(panelBridge.bridgePath).toBeNull();
    expect(() => panelBridge.start()).toThrow(/not configured/);
  });

  it("auto-configure ends the SFTP connection", async () => {
    const stop = vi.fn(async () => {});
    panelBridge.sftpTransport = { stop, getStatus: () => ({}) };
    writeStatus(bridgeOf("b", "beta"));
    expect((await post("/auto-configure")).body.bridgePath).toBe(bridgeOf("b", "beta"));
    expect(stop).toHaveBeenCalled();
    expect(panelBridge.sftpTransport).toBeNull();
  });

  it("auto-configure refuses a server that is not the active one", async () => {
    expect((await post("/auto-configure", { serverId: 1 })).status).toBe(409);
    expect((await post("/auto-configure", { serverId: "2" })).status).toBe(200);
  });
});

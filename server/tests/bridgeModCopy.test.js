import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "fs";
import path from "path";
import { UNPUBLISHED_WORKSHOP_RELEASE } from "./helpers/workshopRelease.js";
import { MOD, WS_ID, bundledLua, createRoot, createServerFiles, looseServerPath, makeServer } from "./helpers/bridgeDeliveryFixtures.js";

// Project Zomboid 42.23 gives file access only to mods, so the panel puts a
// second copy of the bridge in <data folder>/mods/ZCPB that the loose file
// runs (issue #350). It is never listed in Mods=: joining players would be
// told to have it.

const dbState = vi.hoisted(() => ({ servers: [], settings: {} }));
const runningState = vi.hoisted(() => ({ value: true }));
vi.mock("../database/init.js", async () => {
  const { dbMockImplementation } = await import("./helpers/bridgeDeliveryFixtures.js");
  return dbMockImplementation(dbState);
});
vi.mock("../utils/serverStatus.js", () => ({ resolveObservedServerRunning: async () => runningState.value }));

const { applyDeliverySwitch, getDeliveryStatus, planDeliverySwitch, reconcileBridge } = await import("../services/bridgeDelivery.js");
const { checkModCopy, installModCopy, removeModCopy } = await import("../services/panelBridgeInstaller.js");
const { _resetWorkshopReleaseCacheForTests } = await import("../services/bridgeWorkshopRelease.js");

const REFUSED = [
  "java.lang.IllegalStateException: getFileWriter is only for mods, which get their own storage; the game's own Lua uses GameFile",
  "[PanelBridge] ERROR: could not write panelbridge/servertest/.init.txt in the Lua folder",
].join("\n");

const deps = {
  bridge: { getStatus: () => ({ modStatus: null }) },
  serverManager: { startTime: null },
  rconService: { connected: false },
  modChecker: {},
};

let root;
let files;
let server;
const copyDir = () => path.join(files.dataDir, "mods", MOD);
const copyLua = () => path.join(copyDir(), "common", "media", "lua", "server", "PanelBridge.lua");
const copyInfo = () => path.join(copyDir(), "42", "mod.info");

beforeEach(() => {
  vi.stubGlobal("PANEL_BRIDGE_WORKSHOP_JSON", UNPUBLISHED_WORKSHOP_RELEASE);
  vi.stubEnv("PANEL_BRIDGE_WORKSHOP_ID", WS_ID);
  _resetWorkshopReleaseCacheForTests();
  root = createRoot("bridge-mod-copy-");
  files = createServerFiles(root);
  server = makeServer(files);
  Object.assign(dbState, { servers: [server], settings: {} });
  runningState.value = true;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  _resetWorkshopReleaseCacheForTests();
  fs.rmSync(root, { recursive: true, force: true });
});

describe("the server-only mod copy", () => {
  it("is a Build 42 mod with the bundled Lua, and leaves the server's mod list alone", async () => {
    const ini = fs.readFileSync(files.iniPath, "utf8");
    const result = await reconcileBridge(server, { reason: "launch" });
    expect(result.warnings).toEqual([]);
    expect(result.actions).toContainEqual({ kind: "modCopyInstalled", path: copyDir() });
    expect(fs.readFileSync(copyLua(), "utf8")).toBe(bundledLua());
    expect(fs.readFileSync(copyInfo(), "utf8")).toMatch(/^id=ZCPB$/m);
    expect(fs.readFileSync(files.iniPath, "utf8")).toBe(ini);
    expect((await reconcileBridge(server, { reason: "launch" })).actions).toEqual([]);
  });

  it("is updated from an older panel's, but never downgraded", async () => {
    installModCopy(server);
    fs.writeFileSync(copyLua(), 'local VERSION = "0.0.1"\n');
    expect(checkModCopy(server).state).toBe("outdated");
    installModCopy(server);
    expect(fs.readFileSync(copyLua(), "utf8")).toBe(bundledLua());

    fs.writeFileSync(copyLua(), 'local VERSION = "99.0.0"\n');
    expect(installModCopy(server)).toMatchObject({ success: true, updated: false });
    expect(fs.readFileSync(copyLua(), "utf8")).toContain("99.0.0");
  });

  it("finishes a write that was cut short after the Lua", () => {
    installModCopy(server);
    fs.rmSync(copyInfo());
    expect(checkModCopy(server).state).toBe("outdated");
    expect(installModCopy(server).success).toBe(true);
  });

  it("never touches a ZCPB folder the panel didn't make", async () => {
    fs.mkdirSync(path.dirname(copyInfo()), { recursive: true });
    fs.writeFileSync(copyInfo(), "name=Mine\nid=ZCPB\n");
    const result = await reconcileBridge(server, { reason: "launch" });
    expect(result.warnings).toEqual(["modCopyFailed"]);
    expect(fs.existsSync(looseServerPath(files.installDir))).toBe(true);
    expect(removeModCopy(server).removed).toBe(false);
    expect(fs.readFileSync(copyInfo(), "utf8")).toBe("name=Mine\nid=ZCPB\n");
    expect(fs.existsSync(copyLua())).toBe(false);
  });

  it("doesn't follow a link out of the mods folder", () => {
    const outside = path.join(root, "outside");
    fs.mkdirSync(outside);
    fs.mkdirSync(path.dirname(copyDir()));
    fs.symlinkSync(outside, copyDir(), "junction");
    expect(installModCopy(server)).toMatchObject({ success: false, state: "foreign" });
    expect(fs.readdirSync(outside)).toEqual([]);
  });

  it("needs a data folder that meets the data-folder rule, and creates one only for a start", () => {
    fs.writeFileSync(path.join(files.dataDir, "holiday.jpg"), "x");
    expect(installModCopy(server)).toMatchObject({ success: false, state: "unavailable" });
    expect(installModCopy({ ...server, isRemote: true })).toMatchObject({ state: "unavailable" });

    const fresh = { ...server, zomboidDataPath: path.join(root, "not-there-yet") };
    expect(installModCopy(fresh)).toMatchObject({ success: false, state: "unavailable" });
    expect(fs.existsSync(fresh.zomboidDataPath)).toBe(false);
    expect(installModCopy(fresh, { createDataFolder: true }).success).toBe(true);
  });

  it("respects panelBridgeAutoUpdate=false", async () => {
    dbState.settings.panelBridgeAutoUpdate = false;
    await reconcileBridge(server, { reason: "launch" });
    expect(fs.existsSync(copyDir())).toBe(false);
    await reconcileBridge(server, { reason: "manual" });
    expect(checkModCopy(server).state).toBe("ok");
  });

  it("is taken out when the server's own Mods= names the mod: players would be asked for it", async () => {
    installModCopy(server);
    fs.writeFileSync(files.iniPath, "Mods=ZCPB\nWorkshopItems=\nDoLuaChecksum=false\n");
    const result = await reconcileBridge(server, { reason: "launch" });
    expect(result.actions).toContainEqual({ kind: "modCopyRemoved", path: copyDir() });
    expect(fs.existsSync(copyDir())).toBe(false);
    expect(fs.existsSync(path.dirname(copyDir()))).toBe(true);
  });
});

describe("switching delivery", () => {
  it("removes the copy for the Workshop and puts it back for Local, both shown first", async () => {
    await reconcileBridge(server, { reason: "launch" });
    const toWorkshop = await planDeliverySwitch(server, "workshop", deps);
    expect(toWorkshop.steps).toContainEqual({ kind: "removeCopy", file: copyDir() });
    await applyDeliverySwitch(server, "workshop", { expectedFrom: "local", deps });
    expect(fs.existsSync(copyDir())).toBe(false);

    const toLocal = await planDeliverySwitch(dbState.servers[0], "local", deps);
    expect(toLocal.steps).toContainEqual(expect.objectContaining({ kind: "installFile", file: copyDir() }));
    await applyDeliverySwitch(dbState.servers[0], "local", { expectedFrom: "workshop", deps });
    expect(checkModCopy(dbState.servers[0]).state).toBe("ok");
  });
});

describe("what a refused bridge needs (looseFix)", () => {
  const status = (startTime = null) => getDeliveryStatus(server, { ...deps, serverManager: { startTime } });
  const refuse = () => fs.writeFileSync(path.join(files.dataDir, "server-console.txt"), REFUSED);

  it("nothing while the game hasn't refused it", async () => {
    expect(await status()).toMatchObject({ looseRefused: false, looseFix: null });
  });

  it("an install while the copy is missing, then a restart", async () => {
    refuse();
    expect(await status()).toMatchObject({ looseRefused: true, looseFix: "install" });
    await reconcileBridge(server, { reason: "manual" });
    expect(await status()).toMatchObject({ looseRefused: true, looseFix: "restart" });
  });

  it("nothing on a stopped server whose next start has both files", async () => {
    refuse();
    await reconcileBridge(server, { reason: "manual" });
    runningState.value = false;
    expect(await status()).toMatchObject({ looseRefused: false, looseFix: null });
  });

  it("the Workshop when a run that had both was refused all the same", async () => {
    refuse();
    await reconcileBridge(server, { reason: "manual" });
    expect(await status(new Date(Date.now() + 60_000))).toMatchObject({ looseRefused: true, looseFix: "workshop" });
  });

  it("the Workshop when the panel can't use the mods folder", async () => {
    refuse();
    fs.mkdirSync(copyDir(), { recursive: true });
    fs.writeFileSync(path.join(copyDir(), "mine.txt"), "x");
    expect(await status()).toMatchObject({ looseRefused: true, looseFix: "workshop" });
  });
});

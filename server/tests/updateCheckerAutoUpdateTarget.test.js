import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { EventEmitter } from "events";

// Which server an automatic update acts on, and what it asks before it kicks
// players: the countdown used to run on whichever server was active when it
// ended, with the first server's branch and build; the check read the old
// server's folder after a delete; and a game folder shared with another
// running server was rewritten under it.

const { spawnMock } = vi.hoisted(() => ({ spawnMock: vi.fn() }));
vi.mock("child_process", async (importOriginal) => ({
  ...(await importOriginal()),
  spawn: (...args) => spawnMock(...args),
}));

let active;
let settings;
vi.mock("../database/init.js", () => ({
  getSetting: vi.fn(async (key) => settings[key] ?? null),
  setSetting: vi.fn(async () => {}),
  getActiveServer: vi.fn(async () => active),
}));
vi.mock("../services/managedContainer.js", () => ({
  resolveManagedContainer: vi.fn(async () => ({ handled: false })),
}));

const { UpdateChecker } = await import("../services/updateChecker.js");
const { getActiveSteamOperations, clearActiveSteamOperation } = await import("../services/activeSteamOperations.js");
const { acquireLifecycleLock } = await import("../services/lifecycleCoordinator.js");

let root;
let A;
let B;
const keyOf = (server) => path.normalize(server.installPath).toLowerCase();

function writeManifest(server, buildId, branch) {
  fs.mkdirSync(path.join(server.installPath, "steamapps"), { recursive: true });
  fs.writeFileSync(
    path.join(server.installPath, "steamapps", "appmanifest_380870.acf"),
    `"AppState"\n{\n"buildid" "${buildId}"\n"MountedConfig"\n{\n${branch ? `"BetaKey" "${branch}"\n` : ""}}\n}\n`,
  );
}

function buildChecker({ running = true, ...options } = {}) {
  const io = { emit: vi.fn() };
  let up = running;
  const rconService = {
    connected: true,
    serverMessage: vi.fn(async () => ({ success: true })),
    save: vi.fn(async () => ({ success: true })),
    quit: vi.fn(async () => {
      up = false;
      return { success: true };
    }),
  };
  const serverManager = {
    getServerProcessDetails: vi.fn(async () => ({ running: up, scanFailed: false })),
    startServer: vi.fn(async () => ({ success: true })),
  };
  const checker = new UpdateChecker(io, { rconService, serverManager, ...options });
  checker.sleep = vi.fn(async () => {});
  const events = (name) => io.emit.mock.calls.filter(([event]) => event === name).map(([, payload]) => payload);
  return { checker, io, rconService, serverManager, events };
}

const infoFor = (branch = "unstable") => ({
  updateAvailable: true,
  installed: { buildId: "100", branch },
  latest: { buildId: "200" },
});

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "zcp-autoupdate-target-"));
  const steamcmdPath = path.join(root, "steamcmd");
  fs.mkdirSync(steamcmdPath);
  for (const name of ["steamcmd.exe", "steamcmd.sh"]) fs.writeFileSync(path.join(steamcmdPath, name), "");
  A = { id: 1, installPath: path.join(root, "a") };
  B = { id: 2, installPath: path.join(root, "b") };
  writeManifest(A, "100", "unstable");
  writeManifest(B, "100", null);
  active = A;
  settings = { serverAutoUpdate: true, steamcmdPath, serverPath: A.installPath, serverAutoUpdateWarningMinutes: 5 };
  spawnMock.mockReset();
  spawnMock.mockImplementation(() => {
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: vi.fn() });
    setImmediate(() => {
      writeManifest(active, "200", "unstable");
      child.emit("close", 0);
    });
    return child;
  });
});

afterEach(() => {
  vi.useRealTimers();
  for (const server of [A, B]) clearActiveSteamOperation(keyOf(server));
  fs.rmSync(root, { recursive: true, force: true });
});

describe("the countdown's server", () => {
  it("is not updated once another server is active when the countdown ends", async () => {
    vi.useFakeTimers();
    const { checker, rconService, events } = buildChecker();
    await checker.scheduleAutoUpdate(infoFor(), A);
    active = B;
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);

    expect(rconService.quit).not.toHaveBeenCalled();
    expect(spawnMock).not.toHaveBeenCalled();
    expect(events("server:autoUpdateCancelled")).toEqual([{ serverId: 1, reason: "server-changed" }]);
    expect(checker.autoUpdateRunning).toBe(false);
  });

  it("gives way at once to the new active server's own update", async () => {
    vi.useFakeTimers();
    const { checker, events } = buildChecker();
    await checker.scheduleAutoUpdate(infoFor(), A);
    active = B;
    await checker.scheduleAutoUpdate(infoFor("public"), B);

    expect(events("server:autoUpdateCancelled")).toEqual([{ serverId: 1, reason: "server-changed" }]);
    expect(checker.autoUpdateTarget.serverId).toBe(2);
    checker.stop();
  });

  it("is not scheduled from a check made before the switch", async () => {
    const { checker } = buildChecker();
    active = B;
    await checker.scheduleAutoUpdate(infoFor(), A);
    expect(checker.autoUpdateTimer).toBeNull();
  });

  it.each([
    ["the build", "200", "unstable"],
    ["the branch", "100", null],
  ])("is left alone when %s changed during the countdown", async (_what, buildId, branch) => {
    const { checker, rconService, events } = buildChecker();
    writeManifest(A, buildId, branch);
    await checker.runAutoUpdate(infoFor());
    expect(rconService.quit).not.toHaveBeenCalled();
    expect(events("server:autoUpdateCancelled")).toEqual([{ serverId: 1, reason: "install-changed" }]);
  });

  it("says so when the setting was turned off, or another operation is running", async () => {
    const { checker, events } = buildChecker();
    settings.serverAutoUpdate = false;
    await checker.runAutoUpdate(infoFor());
    settings.serverAutoUpdate = true;
    const lock = acquireLifecycleLock("backup-restore", 1);
    try {
      await checker.runAutoUpdate(infoFor());
    } finally {
      lock.release();
    }
    expect(events("server:autoUpdateCancelled")).toEqual([
      { serverId: 1, reason: "disabled" },
      { serverId: 1, reason: "busy" },
    ]);
  });
});

describe("checkForUpdates", () => {
  it("reads the active server's folder, not the one the legacy setting still names", async () => {
    settings.serverAutoUpdate = false;
    const { checker } = buildChecker();
    active = B; // the setting still names A, deleted since
    vi.spyOn(checker, "getLatestBuildInfo").mockResolvedValue({ branch: "public", buildId: "100" });
    vi.spyOn(checker, "getGameVersion").mockResolvedValue(null);
    writeManifest(A, "50", "unstable");

    const info = await checker.checkForUpdates();
    expect(info).toMatchObject({ updateAvailable: false, installed: { buildId: "100", branch: "public" } });
    expect(checker.getLatestBuildInfo).toHaveBeenCalledWith(settings.steamcmdPath, "public", B.installPath);
  });
});

describe("before the server is stopped", () => {
  const sharedRefusal = async () => ({
    status: 409,
    body: { error: "in use", code: "INSTALL_FOLDER_SHARED_SERVER_RUNNING", params: { name: "Second" } },
  });

  it("refuses while another server on the same game folder runs", async () => {
    const { checker, rconService } = buildChecker({ gameFolderRefusal: sharedRefusal });
    await expect(checker.runAutoUpdate(infoFor())).rejects.toThrow("in use");
    expect(rconService.quit).not.toHaveBeenCalled();
    expect(spawnMock).not.toHaveBeenCalled();
    expect(checker.lastAutoUpdateResult).toMatchObject({
      reason: "INSTALL_FOLDER_SHARED_SERVER_RUNNING",
      params: { name: "Second" },
      phase: "not-started",
    });
  });

  it("doesn't announce a restart that would be refused", async () => {
    const { checker, rconService, events } = buildChecker({ gameFolderRefusal: sharedRefusal });
    await checker.scheduleAutoUpdate(infoFor(), A);
    expect(rconService.serverMessage).not.toHaveBeenCalled();
    expect(events("server:autoUpdateScheduled")).toEqual([]);
    expect(checker.autoUpdateTimer).toBeNull();
    expect(checker.lastAutoUpdateResult.reason).toBe("INSTALL_FOLDER_SHARED_SERVER_RUNNING");
  });

  it("refuses when SteamCMD is missing", async () => {
    settings.steamcmdPath = path.join(root, "nowhere");
    const { checker, rconService } = buildChecker();
    await expect(checker.runAutoUpdate(infoFor())).rejects.toThrow(/SteamCMD not found/);
    expect(rconService.quit).not.toHaveBeenCalled();
  });

  it("waits out a mod download, then updates", async () => {
    const { checker, rconService } = buildChecker();
    getActiveSteamOperations().set(keyOf(A), { type: "workshop-download" });
    checker.sleep = vi.fn(async () => {
      expect(rconService.quit).not.toHaveBeenCalled();
      clearActiveSteamOperation(keyOf(A));
      checker.sleep = async () => {};
    });
    await checker.runAutoUpdate(infoFor());
    expect(spawnMock).toHaveBeenCalledTimes(1);
    expect(checker.lastAutoUpdateResult).toMatchObject({ status: "success", serverUp: true });
  });

  it("gives up without a stop when an install holds the folder", async () => {
    const { checker, rconService } = buildChecker();
    getActiveSteamOperations().set(keyOf(A), { type: "install" });
    await expect(checker.runAutoUpdate(infoFor())).rejects.toThrow(/already in progress/);
    expect(rconService.quit).not.toHaveBeenCalled();
    expect(getActiveSteamOperations().has(keyOf(A))).toBe(true);
  });
});

describe("after the update", () => {
  it("records and announces that the server did not come back", async () => {
    const { checker, serverManager, events } = buildChecker();
    serverManager.startServer.mockResolvedValue({ success: false, error: "RCON port in use" });
    await checker.runAutoUpdate(infoFor());
    expect(checker.lastAutoUpdateResult).toMatchObject({ status: "success", serverUp: false });
    expect(events("server:autoUpdateComplete").at(-1)).toEqual({ success: true, serverUp: false });
  });

  it("gives SteamCMD a writable HOME on Linux, except for an account's cached login", async () => {
    const platform = Object.getOwnPropertyDescriptor(process, "platform");
    Object.defineProperty(process, "platform", { value: "linux" });
    try {
      await buildChecker().checker.runAutoUpdate(infoFor());
      expect(spawnMock.mock.calls[0][2].env.HOME).toBe(path.join(settings.steamcmdPath, ".steamhome"));

      writeManifest(A, "100", "unstable");
      settings.steamUpdateAccount = "someone";
      await buildChecker().checker.runAutoUpdate(infoFor());
      expect(spawnMock.mock.calls[1][2].env).toBeUndefined();
    } finally {
      Object.defineProperty(process, "platform", platform);
    }
  });
});

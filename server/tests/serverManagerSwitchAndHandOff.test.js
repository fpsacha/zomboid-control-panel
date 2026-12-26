import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "events";
import fs from "fs";
import os from "os";
import path from "path";

let active;
vi.mock("../database/init.js", () => ({
  getActiveServer: vi.fn(async () => active),
  getServer: vi.fn(async () => active),
  getServers: vi.fn(async () => []),
  getSetting: vi.fn(async () => null),
  setSetting: vi.fn(async () => {}),
  logServerEvent: vi.fn(async () => {}),
}));

// The launcher ends at once with `exitCode`; no real process is started.
let exitCode;
vi.mock("child_process", async (importOriginal) => ({
  ...(await importOriginal()),
  spawn: vi.fn(() => {
    const child = Object.assign(new EventEmitter(), { pid: 4242, unref: vi.fn() });
    setTimeout(() => child.emit("exit", exitCode, null), 20);
    return child;
  }),
}));

const { ServerManager } = await import("../services/serverManager.js");

let root;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "zcp-handoff-"));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

function serverOnPort(id, port) {
  const dataPath = path.join(root, `data-${id}`);
  fs.mkdirSync(path.join(dataPath, "Server"), { recursive: true });
  fs.writeFileSync(path.join(dataPath, "Server", `S${id}.ini`), `DefaultPort=${port}\n`);
  return { id, serverName: `S${id}`, installPath: root, zomboidDataPath: dataPath, serverConfigPath: path.join(dataPath, "Server") };
}

describe("the game port in the server status", () => {
  it("is read again after a switch to another server", async () => {
    const manager = new ServerManager();
    active = serverOnPort(1, 16261);
    await manager.loadConfig();
    await manager.loadGamePort();
    expect(manager.gamePort).toBe(16261);

    active = serverOnPort(2, 16263);
    await manager.reloadConfig();
    expect(manager.gamePort).toBeNull();
    await manager.loadGamePort();
    expect(manager.gamePort).toBe(16263);
  });

  it("is the one the panel's start script passes, over an .ini still on the default", async () => {
    const manager = new ServerManager();
    active = { ...serverOnPort(2, 16261), serverPort: 16263 };
    await manager.loadConfig();
    await manager.loadGamePort();
    expect(manager.gamePort).toBe(16263);
  });

  it("is not set from a read that a switch overtook", async () => {
    const manager = new ServerManager();
    active = serverOnPort(1, 16261);
    await manager.loadConfig();
    const read = manager.loadGamePort();
    active = serverOnPort(2, 16263);
    manager._serverRecord = active;
    await read;
    expect(manager.gamePort).toBeNull();
  });
});

describe("a custom launcher that ends right after it started the server", () => {
  async function start(details) {
    const launcher = path.join(root, process.platform === "win32" ? "launch.bat" : "launch.sh");
    fs.writeFileSync(launcher, "");
    active = { id: 1, serverName: "S1", serverPath: root, startCommand: launcher };
    const manager = new ServerManager();
    manager.sleep = vi.fn(async () => {});
    manager.getServerProcessDetails = vi.fn(async () => details);
    return manager.startServer({ skipRunningCheck: true });
  }

  it("is a start when it exited 0 and the server is there", async () => {
    exitCode = 0;
    expect(await start({ running: true, scanFailed: false })).toMatchObject({ success: true });
  });

  it.each([
    ["the server is not there", 0, { running: false, scanFailed: false }],
    ["the scan failed", 0, { running: false, scanFailed: true }],
    ["it exited with an error", 1, { running: true, scanFailed: false }],
  ])("is still a failed start when %s", async (_what, code, details) => {
    exitCode = code;
    await expect(start(details)).rejects.toThrow(/exited immediately/);
  });
});

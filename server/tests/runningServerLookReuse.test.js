// The status pages, the watchdog and the performance poll each asked the
// operating system for the whole process list on every look: on Windows a
// PowerShell and a WMI query, about 11 a minute with five pages open. While
// the server's process is still there, a found "running" now answers for them.
// These tests count the looks.
import { spawn } from "node:child_process";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ServerManager, liveProcessIdentity, parseWin32ProcessCsvRow } from "../services/serverManager.js";
import { resolvePzMemoryBytes } from "../utils/pzProcessMemory.js";

const children = [];
function liveProcess() {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  children.push(child);
  return new Promise((resolve) => child.once("spawn", () => resolve(child)));
}
function end(child) {
  return new Promise((resolve) => {
    child.once("exit", resolve);
    child.kill("SIGKILL");
  });
}

function managerWith(scan) {
  const manager = new ServerManager();
  manager.configLoaded = true;
  manager.serverName = "alpha";
  manager._tryPidFileFastPath = async () => null;
  manager._scanDedicatedServerProcesses = vi.fn(scan);
  return manager;
}
const running = (pid) => ({
  running: true,
  matched: [{ pid: String(pid), cmd: "java zombie.network.GameServer -servername alpha", memoryBytes: 1234 }],
});

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(children.splice(0).filter((c) => c.exitCode === null && c.signalCode === null).map(end));
});

describe("getServerProcessDetails({ reuseRunning })", () => {
  it("looks once while the process lives, and gives the same answer", async () => {
    const child = await liveProcess();
    const manager = managerWith(async () => running(child.pid));
    const first = await manager.getServerProcessDetails({ reuseRunning: true });
    const next = await manager.getServerProcessDetails({ reuseRunning: true });
    expect(next).toEqual(first);
    expect(next.running).toBe(true);
    expect(manager._scanDedicatedServerProcesses).toHaveBeenCalledTimes(1);
  });

  it("looks again as soon as the process is gone", async () => {
    const child = await liveProcess();
    let answer = running(child.pid);
    const manager = managerWith(async () => answer);
    await manager.getServerProcessDetails({ reuseRunning: true });
    await end(child);
    answer = { running: false, matched: [] };
    const after = await manager.getServerProcessDetails({ reuseRunning: true });
    expect(after.running).toBe(false);
    expect(manager.isRunning).toBe(false);
    expect(manager._scanDedicatedServerProcesses).toHaveBeenCalledTimes(2);
  });

  it("always looks without the option", async () => {
    const manager = managerWith(async () => running(process.pid));
    await manager.getServerProcessDetails({ reuseRunning: true });
    await manager.getServerProcessDetails();
    await manager.getServerProcessDetails();
    expect(manager._scanDedicatedServerProcesses).toHaveBeenCalledTimes(3);
  });

  it("never reuses a stopped or an unknown answer", async () => {
    for (const answer of [{ running: false, matched: [] }, { running: false, matched: [], scanFailed: true }]) {
      const manager = managerWith(async () => answer);
      await manager.getServerProcessDetails({ reuseRunning: true });
      await manager.getServerProcessDetails({ reuseRunning: true });
      expect(manager._scanDedicatedServerProcesses).toHaveBeenCalledTimes(2);
    }
  });

  it("identifies the process again after a while, in case its PID was given to another", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    const manager = managerWith(async () => running(process.pid));
    await manager.getServerProcessDetails({ reuseRunning: true });
    vi.setSystemTime(Date.now() + 80_000);
    await manager.getServerProcessDetails({ reuseRunning: true });
    expect(manager._scanDedicatedServerProcesses).toHaveBeenCalledTimes(2);
  });

  it("does not answer for another server", async () => {
    const manager = managerWith(async () => running(process.pid));
    await manager.getServerProcessDetails({ reuseRunning: true });
    manager.serverName = "beta";
    const details = await manager.getServerProcessDetails({ reuseRunning: true });
    expect(details.running).toBe(false);
    expect(manager._scanDedicatedServerProcesses).toHaveBeenCalledTimes(2);
  });

  it("shares one look between readers that ask together", async () => {
    let release;
    const manager = managerWith(() => new Promise((resolve) => { release = () => resolve({ running: false, matched: [] }); }));
    const all = Promise.all([1, 2, 3].map(() => manager.getServerProcessDetails({ reuseRunning: true })));
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    release();
    expect((await all).map((d) => d.running)).toEqual([false, false, false]);
    expect(manager._scanDedicatedServerProcesses).toHaveBeenCalledTimes(1);
  });
});

describe("liveProcessIdentity", () => {
  it("knows a live process from a dead one", async () => {
    const child = await liveProcess();
    expect(liveProcessIdentity(child.pid)).toBeTruthy();
    await end(child);
    expect(liveProcessIdentity(child.pid)).toBeNull();
    expect(liveProcessIdentity("not a pid")).toBeNull();
  });
});

describe("memory from the Windows process look", () => {
  it("reads WorkingSetSize from the row", () => {
    expect(parseWin32ProcessCsvRow('"7","java","1700000000000","5368709120"')).toEqual({
      pid: "7", cmd: "java", startedMs: 1700000000000, memoryBytes: 5368709120,
    });
    expect(parseWin32ProcessCsvRow('"7","java","1700000000000",')).not.toHaveProperty("memoryBytes");
  });

  it("asks for no second reading when the look has it", async () => {
    const readMemory = vi.fn(async () => 1);
    const manager = managerWith(async () => running(process.pid));
    expect(await resolvePzMemoryBytes({ activeServer: {}, serverManager: manager, readMemory })).toBe(1234);
    expect(readMemory).not.toHaveBeenCalled();
  });
});

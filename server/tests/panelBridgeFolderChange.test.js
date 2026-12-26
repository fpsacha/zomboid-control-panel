import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

vi.mock("../database/init.js", () => ({
  getActiveServer: vi.fn(async () => null),
  logPlayerAction: vi.fn(async () => {}),
  recordPlayerSession: vi.fn(async () => {}),
}));

const { PanelBridge } = await import("../services/panelBridge.js");

let root;
let bridge;
const lua = (name) => path.join(root, "Lua", "panelbridge", name);
const modStorage = (name) => path.join(root, "mod_storage", "zcpb", "panelbridge", name);
function writeStatus(folder, secondsAgo = 0) {
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, "status.json.txt");
  fs.writeFileSync(file, JSON.stringify({ version: "1", playerCount: 0, players: [] }));
  const time = new Date(Date.now() - secondsAgo * 1000);
  fs.utimesSync(file, time, time);
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-folder-"));
  bridge = new PanelBridge();
});
afterEach(() => {
  if (bridge.isRunning) bridge.stop();
  fs.rmSync(root, { recursive: true, force: true });
});

describe("following the bridge to its 42.23 folder", () => {
  it("keeps running on the old folder when the new one can't be used, and tries again later", () => {
    writeStatus(lua("srv"), 10);
    bridge.configure(lua("srv"), true);
    bridge.start();
    writeStatus(modStorage("srv"));
    // Stands in for a folder the game made as another user.
    const blocker = path.join(modStorage("srv"), "inbox");
    fs.writeFileSync(blocker, "");

    // Called from a timer: a throw here ended the panel.
    expect(() => bridge.checkModStatus()).not.toThrow();
    expect(bridge.isRunning).toBe(true);
    expect(bridge.bridgePath).toBe(lua("srv"));

    fs.rmSync(blocker);
    bridge.checkModStatus();
    expect(bridge.bridgePath).toBe(lua("srv")); // not on every check
    bridge.followRetryAt = 0;
    bridge.checkModStatus();
    expect(bridge.isRunning).toBe(true);
    expect(bridge.bridgePath).toBe(modStorage("srv"));
  });

  it("keeps the command numbers, which the two folders share", () => {
    writeStatus(lua("srv"), 10);
    bridge.configure(lua("srv"), true);
    bridge.start();
    bridge.queueState.nextCommandSeq = 50;
    bridge.queueState.lastConsumedResultSeq = 40;
    writeStatus(modStorage("srv"));
    bridge.checkModStatus();
    expect(bridge.bridgePath).toBe(modStorage("srv"));
    expect(bridge.queueState).toMatchObject({ nextCommandSeq: 50, lastConsumedResultSeq: 40 });
  });
});

it("another server's folder starts from its own numbers, not the last server's", () => {
  bridge.configure(lua("one"), true);
  bridge.start();
  bridge.queueState.nextCommandSeq = 50;
  bridge.queueState.lastConsumedResultSeq = 40;
  bridge.stop();
  bridge.configure(lua("two"), true);
  bridge.start();
  expect(bridge.queueState).toMatchObject({ nextCommandSeq: 1, lastConsumedResultSeq: 0, nextResultSeq: 1 });
});

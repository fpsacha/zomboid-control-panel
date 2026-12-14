import { afterEach, describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { scanLooseBridgeRefused } from "../utils/workshopLogScan.js";

const roots = [];
function withConsole(text) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "loose-"));
  roots.push(root);
  fs.writeFileSync(path.join(root, "server-console.txt"), text);
  return root;
}
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

// Lines as a 42.23 server printed them with PanelBridge.lua in the game folder.
const REFUSED = [
  "\tjava.lang.IllegalStateException: getFileWriter is only for mods, which get their own storage; the game's own Lua uses GameFile at LuaManager.legacyModStorage(LuaManager.java:1413).",
  "LOG  : Lua          f:0> [PanelBridge] ERROR: could not write panelbridge/smoke/.init.txt in the Lua folder",
].join("\n");

describe("a Local bridge refused by Project Zomboid 42.23", () => {
  it("is recognised in the start log", () => {
    expect(scanLooseBridgeRefused(withConsole(REFUSED))).toBe(true);
  });

  it("is not another mod's refusal, or a plain write failure", () => {
    expect(scanLooseBridgeRefused(withConsole(REFUSED.split("\n")[0]))).toBe(false);
    expect(scanLooseBridgeRefused(withConsole(REFUSED.split("\n")[1]))).toBe(false);
  });
});

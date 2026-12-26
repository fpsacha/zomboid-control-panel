// Project Zomboid 42.23 refuses getFileReader/getFileWriter to Lua that isn't
// a mod's. The loose PanelBridge.lua then runs the panel's server-only mod
// copy (<data folder>/mods/ZCPB) with the game's reloadLuaFile(), and that
// copy gets the mod's storage. Engine facts stubbed below, read from the
// 42.23.0 jar and seen on a live server:
//   - getModInfoByID(id) also finds a mod that isn't in Mods=;
//   - reloadLuaFile(path) runs a file in a mod folder and returns its value;
//   - while it runs, Events.X.Add() does nothing (LuaCompiler.rewriteEvents).
import { describe, expect, it } from "vitest";
import fs from "fs";
import { fileURLToPath } from "url";
import { loadPanelBridge } from "./helpers/panelBridgeLua.js";

const LUA_PATH = fileURLToPath(new URL("../../pz-mod/PanelBridge/media/lua/server/PanelBridge.lua", import.meta.url));
const LOOSE = "D:/PZServer/media/lua/server/PanelBridge.lua";
const COPY_DIR = "D:\\Zomboid\\mods\\ZCPB\\common";
const COPY = "D:/Zomboid/mods/ZCPB/common/media/lua/server/PanelBridge.lua";

function load({ running = LOOSE, modStorage = true, copy = true, copyExists = true, copySource = fs.readFileSync(LUA_PATH, "utf8") } = {}) {
  const stubs = `
RUNNING, RELOADS, RELOADING, EVENT_ADDS = ${JSON.stringify(running)}, {}, false, {}
Events = setmetatable({}, { __index = function(_, name)
  return { Add = function() if not RELOADING then EVENT_ADDS[#EVENT_ADDS + 1] = name end end }
end })
getFilenameOfClosure = function() return RUNNING end
${modStorage ? "getModStorage = function() error('only for mods') end" : ""}
MOD_INFO_CALLS = 0
getModInfoByID = function(id)
  MOD_INFO_CALLS = MOD_INFO_CALLS + 1
  if id ~= "ZCPB" or not ${copy} then return nil end
  local info = {}
  function info:getCommonDir() return ${JSON.stringify(COPY_DIR)} end
  function info:getModVersion() return "1.0.0" end
  function info:getWorkshopID() return nil end
  return info
end
fileExists = function(path) return ${copyExists} and path == ${JSON.stringify(COPY)} end
reloadLuaFile = function(path)
  RELOADS[#RELOADS + 1] = path
  local before = RUNNING
  RUNNING, RELOADING = path, true
  local result = load([=====[${copySource}]=====])()
  RUNNING, RELOADING = before, false
  return result
end
`;
  const bridge = loadPanelBridge(LUA_PATH, stubs);
  bridge.run("RELOAD_COUNT = #RELOADS; EVENT_COUNT = #EVENT_ADDS; LOADED = PanelBridgeModule ~= nil");
  return {
    bridge,
    reloads: bridge.getGlobal("RELOAD_COUNT"),
    events: bridge.getGlobal("EVENT_COUNT"),
    loaded: bridge.getGlobal("LOADED"),
  };
}

const ONCE = load({ modStorage: false }).events;

describe("the loose bridge on Project Zomboid 42.23", () => {
  it("runs the mod copy, whose events are registered exactly once", () => {
    const { bridge, reloads, events, loaded } = load();
    bridge.run("FIRST = RELOADS[1]; RUNNING = FIRST; HOW = PanelBridgeModule.detectDelivery()");
    expect(reloads).toBe(1);
    expect(bridge.getGlobal("FIRST")).toBe(COPY);
    expect(loaded).toBe(true);
    expect(ONCE).toBeGreaterThan(0);
    expect(events).toBe(ONCE);
    // Still the panel's own delivery, not a mod from Mods=.
    expect(bridge.getGlobal("HOW")).toMatchObject({ method: "loose", handOff: true });
  });

  it("doesn't run a second bridge when the loose file is run again", () => {
    const { bridge } = load();
    bridge.run(`load([=====[${fs.readFileSync(LUA_PATH, "utf8")}]=====])(); AGAIN = #RELOADS; ADDS = #EVENT_ADDS`);
    expect(bridge.getGlobal("AGAIN")).toBe(1);
    expect(bridge.getGlobal("ADDS")).toBe(ONCE);
  });

  it.each([
    ["an older game", { modStorage: false }],
    ["no mod copy", { copy: false }],
    ["a mod copy without its Lua", { copyExists: false }],
    ["the mod itself, loaded through Mods=", { running: COPY }],
    ["the mod itself, with the path in another case", { running: COPY.toLowerCase() }],
  ])("runs itself with %s", (_label, options) => {
    const { reloads, events, loaded } = load(options);
    expect(reloads).toBe(0);
    expect(loaded).toBe(true);
    expect(events).toBe(ONCE);
  });

  it("doesn't even look for the copy on an older game", () => {
    const { bridge } = load({ modStorage: false });
    expect(bridge.getGlobal("MOD_INFO_CALLS")).toBe(0);
  });

  it("falls back to itself when the copy doesn't return a bridge", () => {
    const { reloads, events, loaded } = load({ copySource: "return nil" });
    expect(reloads).toBe(1);
    expect(loaded).toBe(true);
    expect(events).toBe(ONCE);
  });
});

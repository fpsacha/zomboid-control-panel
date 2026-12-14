import { afterEach, describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { liveBridgePath, modStorageBridgePath } from "../utils/modStoragePath.js";

const roots = [];
function zomboid() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "modstorage-"));
  roots.push(root);
  return {
    lua: path.join(root, "Lua", "panelbridge", "servertest"),
    mod: path.join(root, "mod_storage", "zcpb", "panelbridge", "servertest"),
  };
}
function status(folder, seconds) {
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, "status.json.txt");
  fs.writeFileSync(file, "{}");
  fs.utimesSync(file, seconds, seconds);
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("the bridge folder on Project Zomboid 42.23", () => {
  it("is the mod's own storage, under the lower-cased mod id", () => {
    const { lua, mod } = zomboid();
    expect(modStorageBridgePath(lua)).toBe(mod);
  });

  it("moves there once the mod writes its status there", () => {
    const { lua, mod } = zomboid();
    status(lua, 1000);
    expect(liveBridgePath(lua)).toBe(lua);
    status(mod, 2000);
    expect(liveBridgePath(lua)).toBe(mod);
  });

  it("moves back after a rollback of the game", () => {
    const { lua, mod } = zomboid();
    status(mod, 2000);
    status(lua, 3000);
    expect(liveBridgePath(mod)).toBe(lua);
  });

  it("leaves a folder of another shape alone", () => {
    const { lua } = zomboid();
    const custom = path.join(path.dirname(path.dirname(lua)), "cache");
    expect(liveBridgePath(custom)).toBe(custom);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import fengari from "fengari";
import { mockGetRoleByName } from "./helpers/mockPermissionsDb.js";
import { runServerFilesRoute } from "./helpers/serverFilesRoute.js";

// The Spawn Regions form rewrites the whole file from what the panel read of
// it. The old line-by-line reader missed entries (several lines, two on one
// line, single quotes), and saving deleted them.
const getActiveServer = vi.fn();
vi.mock("../database/init.js", () => ({
  getActiveServer,
  getAllSettings: vi.fn(async () => ({})),
  getRoleByName: mockGetRoleByName,
}));

const {
  default: router,
  parseSpawnPoints,
  parseSpawnRegions,
  toSpawnPoints,
  toSpawnRegions,
} = await import("../routes/serverFiles.js");

const { lauxlib, to_luastring } = fengari;
function compiles(source) {
  return lauxlib.luaL_loadstring(lauxlib.luaL_newstate(), to_luastring(source)) === 0;
}

const VANILLA = `function SpawnRegions()
\treturn {
\t\t{ name = "Muldraugh, KY", file = "media/maps/Muldraugh, KY/spawnpoints.lua" },
\t\t-- Uncomment the line below to add a custom spawnpoint for this server.
--\t\t{ name = "Twiggy's Bar", serverfile = "pz_spawnpoints.lua" },
\t}
end
`;

describe("parseSpawnRegions", () => {
  it("reads the file the game writes, without its commented line", () => {
    expect(parseSpawnRegions(VANILLA)).toEqual({
      regions: [
        { name: "Muldraugh, KY", file: "media/maps/Muldraugh, KY/spawnpoints.lua", isServerFile: false },
      ],
      complete: true,
    });
  });

  it("reads entries over several lines, two on one line, and single quotes", () => {
    const { regions, complete } = parseSpawnRegions(`function SpawnRegions() return {
      { name = "A", file = "a.lua" }, { name = "B", serverfile = "b.lua" },
      { name = 'C', file = 'c.lua' },
      {
        name = "D",
        file = "d.lua",
      },
    } end`);
    expect(complete).toBe(true);
    expect(regions.map((r) => [r.name, r.file, r.isServerFile])).toEqual([
      ["A", "a.lua", false],
      ["B", "b.lua", true],
      ["C", "c.lua", false],
      ["D", "d.lua", false],
    ]);
  });

  it("gives back quotes and backslashes as they were saved", () => {
    const regions = [{ name: `The "Bar" \\ it's`, file: "x.lua", isServerFile: false }];
    expect(compiles(toSpawnRegions(regions))).toBe(true);
    expect(parseSpawnRegions(toSpawnRegions(regions))).toEqual({ regions, complete: true });
  });

  it.each([
    ["a region with its own points", `function SpawnRegions() return { { name = "A", points = {} } } end`],
    ["an extra key", `function SpawnRegions() return { { name = "A", file = "a.lua", x = 1 } } end`],
    ["Lua code", `function SpawnRegions() local r = {} return r end`],
    ["a file that does not parse", `function SpawnRegions() return { { name = "A" `],
  ])("says %s is not complete", (_label, content) => {
    expect(parseSpawnRegions(content).complete).toBe(false);
  });

  it("has nothing to lose in an empty file", () => {
    expect(parseSpawnRegions("-- nothing here\n")).toEqual({ regions: [], complete: true });
  });
});

describe("spawn points", () => {
  it("reads Build 42 points, which have no worldX or worldY", () => {
    const points = parseSpawnPoints(`function SpawnPoints()
  return {
    unemployed = {
      { posX = 2152, posY = 6089, posZ = 0 },
      { worldX = 40, worldY = 22, posX = 67, posY = 201 },
    }
  }
end`);
    expect(points).toEqual({
      unemployed: [
        { posX: 2152, posY: 6089, posZ: 0 },
        { worldX: 40, worldY: 22, posX: 67, posY: 201, posZ: 0 },
      ],
    });
  });

  it("writes several points and professions as Lua that loads, and reads them back", () => {
    const professions = {
      unemployed: [
        { posX: 2152, posY: 6089, posZ: 1 },
        { worldX: 40, worldY: 22, posX: 67, posY: 201, posZ: 0 },
      ],
      burglar: [{ posX: 1, posY: 2, posZ: 0 }],
    };
    const lua = toSpawnPoints(professions);
    expect(compiles(lua)).toBe(true);
    expect(lua.match(/worldX/g)).toHaveLength(1);
    expect(parseSpawnPoints(lua)).toEqual(professions);
  });
});

describe("PUT /spawnregions", () => {
  let dataDir;
  let file;

  beforeEach(() => {
    dataDir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "zcp-spawn-")), "Zomboid");
    fs.mkdirSync(path.join(dataDir, "Server"), { recursive: true });
    file = path.join(dataDir, "Server", "pz_spawnregions.lua");
    getActiveServer.mockResolvedValue({
      id: "s1",
      serverName: "pz",
      zomboidDataPath: dataDir,
      serverConfigPath: path.join(dataDir, "Server"),
      isRemote: false,
    });
  });

  afterEach(() => {
    fs.rmSync(path.dirname(dataDir), { recursive: true, force: true });
  });

  async function save(spawnregions) {
    let status = 200;
    let body;
    const res = {
      status(code) { status = code; return res; },
      json(payload) { body = payload; return res; },
    };
    await runServerFilesRoute(
      router, "/spawnregions", "put",
      { body: { spawnregions }, params: {}, query: {}, user: { role: "admin" } },
      res,
    );
    return { status, body };
  }

  it("refuses, and writes nothing, when the file holds an entry the form can't show", async () => {
    const content = `function SpawnRegions() return { { name = "A", points = { { posX = 1 } } } } end`;
    fs.writeFileSync(file, content);
    const { status, body } = await save([{ name: "B", file: "b.lua" }]);
    expect(status).toBe(409);
    expect(body.code).toBe("SPAWNREGIONS_NEEDS_RAW_EDITOR");
    expect(fs.readFileSync(file, "utf-8")).toBe(content);
  });

  it("saves the game's own file from the form", async () => {
    fs.writeFileSync(file, VANILLA);
    const { status, body } = await save([{ name: "B", file: "b.lua" }]);
    expect({ status, success: body.success }).toEqual({ status: 200, success: true });
    expect(parseSpawnRegions(fs.readFileSync(file, "utf-8")).regions).toEqual([
      { name: "B", file: "b.lua", isServerFile: false },
    ]);
  });
});

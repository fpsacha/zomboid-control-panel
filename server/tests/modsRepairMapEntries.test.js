import fs from "fs";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRouteRunner, makeServerFixture } from "./helpers/modsRouteHarness.js";

// "Repair map entries" used to know the listed Workshop items' maps and six
// town names only: it deleted the maps of local mods, the other Build 42
// towns, and the map of any listed item the server had not downloaded yet.

vi.mock("../database/init.js", () => ({
  getActiveServer: vi.fn(),
  getSetting: vi.fn(async () => null),
}));

const { getActiveServer } = await import("../database/init.js");
const { default: router } = await import("../routes/mods.js");
const runRoute = createRouteRunner(router);

const ITEM = "2222222222";
const NOT_DOWNLOADED = "3333333333";

function writeMapFolder(modDir, mapFolder) {
  const dir = path.join(modDir, "media", "maps", mapFolder);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "0_0.lotheader"), "");
}

const repair = async () => (await runRoute("/repair-map-entries", "post", { body: {} })).getBody();

describe("POST /repair-map-entries", () => {
  let fx;

  beforeEach(() => {
    fx = makeServerFixture({ prefix: "mods-repair-maps-" });
    writeMapFolder(fx.writeMod(ITEM, "Town", "name=Town\nid=Town\n"), "Townsville");
    getActiveServer.mockReset().mockResolvedValue(fx.activeServer);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fx.cleanup();
  });

  it("removes a map nothing ships and keeps the vanilla, local, staged and game maps", async () => {
    writeMapFolder(path.join(fx.dataRoot, "mods", "MyTown"), "Local Town");
    writeMapFolder(path.join(fx.dataRoot, "mods", "MyTown42", "42.0"), "Local Town 42");
    writeMapFolder(path.join(fx.dataRoot, "Workshop", "Staged", "Contents", "mods", "S"), "Staged Town");
    writeMapFolder(fx.installPath, "Future Town, KY");
    const good = "Townsville;Local Town;Local Town 42;Staged Town;Future Town, KY;Brandenburg, KY;Echo Creek, KY;Muldraugh, KY";
    fx.writeIni(`WorkshopItems=${ITEM}\nMap=Gone Town;${good}\n`);

    const body = await repair();
    expect(body.removed).toEqual(["Gone Town"]);
    expect(body.added).toEqual([]);
    expect(fx.iniValue("Map")).toBe(good);
  });

  it("removes nothing while a listed item is not downloaded", async () => {
    fx.writeIni(`WorkshopItems=${ITEM};${NOT_DOWNLOADED}\nMap=Its Map;Muldraugh, KY\n`);
    const body = await repair();
    expect(body.removed).toEqual([]);
    expect(body.added).toEqual(["Townsville"]);
    expect(fx.iniValue("Map")).toBe("Its Map;Townsville;Muldraugh, KY");
  });

  it("removes nothing when the local mods folder cannot be read", async () => {
    fx.writeIni(`WorkshopItems=${ITEM}\nMap=Local Town;Townsville;Muldraugh, KY\n`);
    const modsFolder = path.join(fx.dataRoot, "mods");
    const readdirSync = fs.readdirSync;
    vi.spyOn(fs, "readdirSync").mockImplementation((dir, ...rest) => {
      if (dir === modsFolder) throw Object.assign(new Error("EACCES"), { code: "EACCES" });
      return readdirSync(dir, ...rest);
    });
    expect((await repair()).removed).toEqual([]);
    expect(fx.iniValue("Map")).toBe("Local Town;Townsville;Muldraugh, KY");
  });

  it("writes the Map= line when the ini has none", async () => {
    fx.writeIni(`WorkshopItems=${ITEM}\n`);
    expect((await repair()).added).toEqual(["Townsville"]);
    expect(fx.iniValue("Map")).toBe("Townsville;Muldraugh, KY");
  });
});

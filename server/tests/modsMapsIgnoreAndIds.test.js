import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRouteRunner, makeServerFixture } from "./helpers/modsRouteHarness.js";

// Mods coming (back) into the server ini: their maps join Map=, their items
// leave the ignore list, and mod ids with spaces, brackets or non-Latin
// letters are accepted and read whole.

const db = vi.hoisted(() => ({ presets: [], groups: [] }));
vi.mock("../database/init.js", () => ({
  getActiveServer: vi.fn(),
  getSetting: vi.fn(async () => null),
  getModPresets: vi.fn(async () => db.presets),
  getModGroups: vi.fn(async () => db.groups),
  getIgnoredMods: vi.fn(async () => []),
  removeIgnoredMod: vi.fn(async () => true),
  removeIgnoredMods: vi.fn(async () => 1),
  addTrackedMod: vi.fn(async () => {}),
  addIgnoredModPair: vi.fn(async (a, b) => ({ mod_a: a, mod_b: b })),
  removeIgnoredModPair: vi.fn(async () => true),
}));

const { getActiveServer, removeIgnoredMods, addIgnoredModPair, removeIgnoredModPair } = await import("../database/init.js");
const { default: router, extractWorkshopModId, findPathIgnoringCase, modIdsFromDescription } = await import("../routes/mods.js");
const runRoute = createRouteRunner(router);

const BASE = "1111111111";
const MAP_ITEM = "2222222222";
const ODD_ID = "Arsenal(26)GunFighter[MAIN MOD 2.0]";

let fx;
const post = (route, body, params = {}) => runRoute(route, "post", { body, params });

beforeEach(() => {
  fx = makeServerFixture({ prefix: "mods-return-", ini: `Mods=Base\nWorkshopItems=${BASE}\nMap=Muldraugh, KY\n` });
  fx.writeMod(BASE, "Base", "name=Base\nid=Base\n");
  const mapDir = path.join(fx.writeMod(MAP_ITEM, "Town", "name=Town\nid=Town\n"), "media", "maps", "Townsville");
  fs.mkdirSync(mapDir, { recursive: true });
  fs.writeFileSync(path.join(mapDir, "0_0.lotheader"), "");
  getActiveServer.mockReset().mockResolvedValue(fx.activeServer);
  removeIgnoredMods.mockClear();
  // No test here may reach Steam.
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  fx.cleanup();
});

describe("Map= of a mod that is added", () => {
  it("add-mod-advanced writes the maps the dialog found when the server has not downloaded the item", async () => {
    const res = await post("/add-mod-advanced", {
      workshopId: "3333333333",
      selectedModIds: ["Far"],
      mapFolders: ["Far Town", "bad;name", "a=b", 5],
    });
    expect(res.getBody().mapFoldersAdded).toEqual(["Far Town"]);
    expect(fx.iniValue("Map")).toBe("Far Town;Muldraugh, KY");
  });

  it("add-mod-advanced trusts the item's own files over the list sent along", async () => {
    await post("/add-mod-advanced", { workshopId: MAP_ITEM, selectedModIds: ["Town"], mapFolders: ["Other"] });
    expect(fx.iniValue("Map")).toBe("Townsville;Muldraugh, KY");
  });

  it("enable-disk-mod puts the maps back", async () => {
    await post("/enable-disk-mod", { workshopId: MAP_ITEM });
    expect(fx.iniValue("Mods")).toBe("Base;Town");
    expect(fx.iniValue("Map")).toBe("Townsville;Muldraugh, KY");
  });

  it("resolve-orphan-workshop puts the maps of the items it enables back", async () => {
    fx.writeIni(`Mods=Base\nWorkshopItems=${BASE};${MAP_ITEM}\nMap=Muldraugh, KY\n`);
    await post("/resolve-orphan-workshop", { workshopIds: [MAP_ITEM] });
    expect(fx.iniValue("Mods")).toBe("Base;Town");
    expect(fx.iniValue("Map")).toBe("Townsville;Muldraugh, KY");
  });
});

describe("an item brought back leaves the ignore list", () => {
  it.each([
    ["preset", () => {
      db.presets = [{ id: "p1", name: "P", workshop_ids: [BASE, MAP_ITEM], mods: ["Base", "Town"] }];
      return post("/presets/:id/apply", {}, { id: "p1" });
    }],
    ["group", () => {
      db.groups = [{ id: "g1", name: "G", modIds: ["Town"] }];
      return post("/groups/:id/enable", {}, { id: "g1" });
    }],
    ["add-to-ini", () => post("/add-to-ini", { workshopId: MAP_ITEM })],
    ["add-missing-dep", () => post("/add-missing-dep", { workshopId: MAP_ITEM, modId: "Town" })],
    ["add-all-resolved-deps", () => post("/add-all-resolved-deps", { deps: [{ workshopId: MAP_ITEM, modId: "Town" }] })],
  ])("%s", async (_name, run) => {
    const res = await run();
    expect(res.getStatusCode()).toBe(200);
    expect(fx.iniValue("WorkshopItems")).toBe(`${BASE};${MAP_ITEM}`);
    expect(removeIgnoredMods).toHaveBeenCalledExactlyOnceWith([MAP_ITEM]);
  });

  it("a failing ignore list does not fail the add", async () => {
    removeIgnoredMods.mockRejectedValueOnce(new Error("disk"));
    expect((await post("/add-to-ini", { workshopId: MAP_ITEM })).getStatusCode()).toBe(200);
  });
});

describe("mod ids with brackets, apostrophes or non-Latin letters", () => {
  it("are accepted by the ignored pairs and add-missing-dep", async () => {
    const pair = { modIdA: ODD_ID, modIdB: "Brita's Pack" };
    expect((await post("/ignored-pairs", pair)).getStatusCode()).toBe(200);
    expect(addIgnoredModPair).toHaveBeenCalledWith(ODD_ID, "Brita's Pack", null);
    expect((await runRoute("/ignored-pairs", "delete", { body: pair })).getStatusCode()).toBe(200);
    expect(removeIgnoredModPair).toHaveBeenCalledWith(ODD_ID, "Brita's Pack");

    await post("/add-missing-dep", { workshopId: "3333333333", modId: ODD_ID });
    expect(fx.iniValue("Mods")).toBe(`Base;${ODD_ID}`);
  });

  it("still refuses what Mods= cannot hold", async () => {
    for (const modId of ["a;b", "a=b", "a\nb"]) {
      expect((await post("/add-missing-dep", { workshopId: MAP_ITEM, modId })).getStatusCode()).toBe(400);
      expect((await post("/ignored-pairs", { modIdA: modId, modIdB: "B" })).getStatusCode()).toBe(400);
    }
  });

  it("can be compared, whatever the case of the file's name on disk", async () => {
    fx.writeIni(`Mods=${ODD_ID};Base\nWorkshopItems=4444444444;${BASE}\n`);
    const odd = fx.writeMod("4444444444", "odd", `name=Odd\nid=${ODD_ID}\n`);
    const base = path.join(fx.workshopFolder(BASE), "mods", "Base");
    for (const [dir, text] of [[odd, "a = 1\n"], [base, "a = 2\n"]]) {
      fs.mkdirSync(path.join(dir, "media", "lua", "Client"), { recursive: true });
      fs.writeFileSync(path.join(dir, "media", "lua", "Client", "MyFile.lua"), text);
    }
    const res = await runRoute("/conflicts/diff", "get", {
      query: { file: "lua/client/myfile.lua", modA: ODD_ID, modB: "Base" },
    });
    expect(res.getStatusCode()).toBe(200);
    expect(res.getBody()).toMatchObject({ type: "text" });
  });
});

// Windows opens a path in any case, so the names it finds are compared.
describe("findPathIgnoringCase", () => {
  it("returns the path as it is on disk, or null", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "mods-case-"));
    try {
      fs.mkdirSync(path.join(root, "Lua", "Client"), { recursive: true });
      fs.writeFileSync(path.join(root, "Lua", "Client", "MyFile.lua"), "");
      expect(findPathIgnoringCase(root, "lua/client/myfile.lua")).toBe(path.join(root, "Lua", "Client", "MyFile.lua"));
      expect(findPathIgnoringCase(root, "lua/client/none.lua")).toBeNull();
      expect(findPathIgnoringCase(root, "../lua")).toBeNull();
      expect(findPathIgnoringCase(root, "")).toBeNull();
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("mod ids read from a Workshop description", () => {
  const link = "https://steamcommunity.com/sharedfiles/filedetails/?id=2313387159";

  it("extractWorkshopModId never takes a link's Workshop id", () => {
    expect(extractWorkshopModId(`Needs ${link}\nMod ID: Authentic Z - Current`, "")).toBeNull();
    expect(extractWorkshopModId(`Needs ${link}\nid=RealMod`, "")).toBe("RealMod");
    expect(extractWorkshopModId(`Needs ${link}`, "2313387159")).toBeNull();
    expect(extractWorkshopModId("Mod ID: 2313387159\nMod ID: RealMod", "")).toBe("RealMod");
  });

  it("modIdsFromDescription offers whole ids only", () => {
    expect(
      modIdsFromDescription(
        `[b]Mod ID:[/b] Authentic Z - Current\r\nMod ID: ${ODD_ID}\r\n[*]Mod ID: Plain[/*]\nWorkshop ID: 2313387159\nMap Folder: Town\nsee ${link}`,
      ),
    ).toEqual(["Authentic Z - Current", ODD_ID, "Plain"]);
    expect(modIdsFromDescription("Mod ID: Foo Extra\nMod ID: Foo\nMod ID: Foo")).toEqual(["Foo Extra", "Foo"]);
    expect(modIdsFromDescription("Workshop ID: 1 Mod ID: One Mod ID: Two\nMod ID:\nWorkshop ID: 5")).toEqual(["One", "Two"]);
    expect(modIdsFromDescription("id=My Mod\nuse id=Inline in the file, not id=Cut(26)")).toEqual(["My Mod", "Inline"]);
    expect(modIdsFromDescription(null)).toEqual([]);
  });

  it("modIdsFromDescription stays fast on a hostile description", () => {
    const started = performance.now();
    for (const text of ["Mod ID: ".repeat(2000), "id=".repeat(5000), `Mod${" ".repeat(16000)}`, "[b=".repeat(5000), `id=${"a".repeat(16000)}(`]) {
      modIdsFromDescription(text);
    }
    expect(performance.now() - started).toBeLessThan(1500);
  });
});

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";

// Moving the data folder (Debug > paths) copies db.json at once, but the
// running panel kept writing to the folder it started with only: whatever was
// changed before the restart was missing after it. Real database and paths, in
// this file's own temp folder (vitest.perFileDataDir.setup.mjs).
const db = await import("../database/init.js");
const { getDataPaths, setDataPaths } = await import("../utils/paths.js");

const readDb = (dir) => JSON.parse(fs.readFileSync(path.join(dir, "db.json"), "utf8"));
const tmpFiles = (dir) => fs.readdirSync(dir).filter((name) => name.endsWith(".tmp"));

let root;
let oldDir;
let newDir;

beforeAll(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "zcp-move-"));
  oldDir = getDataPaths().dataDir;
  newDir = path.join(root, "moved");
  await db.getDb();
  await db.setSetting("probe", "before");
  await db.flushWrites();
});

afterEach(() => vi.restoreAllMocks());
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe("changes made between a data-folder move and the restart", () => {
  it("reach the moved database, and the old folder keeps its own copy", async () => {
    const result = await setDataPaths({ dataDir: newDir }, true);
    expect(result.filesMoved.data).toBe(true);
    await db.setSetting("probe", "during the move"); // not on disk yet
    await db.followMovedDatabase();
    expect(readDb(newDir).settings.probe).toBe("during the move");

    await db.setSetting("probe", "after");
    await db.flushWrites();
    expect(readDb(newDir).settings.probe).toBe("after");
    expect(readDb(oldDir).settings.probe).toBe("after");
  });

  it("a write the new folder refuses keeps both databases whole and is retried", async () => {
    const rename = fs.renameSync.bind(fs);
    const spy = vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (to === path.join(newDir, "db.json")) throw Object.assign(new Error("busy"), { code: "EBUSY" });
      return rename(from, to);
    });
    await db.setSetting("probe", "later");
    await db.flushWrites();
    expect(readDb(oldDir).settings.probe).toBe("later");
    expect(readDb(newDir).settings.probe).toBe("after");
    expect(tmpFiles(newDir)).toEqual([]);
    expect(db.getCircuitBreakerStatus().lastError).toBe("busy");

    spy.mockRestore();
    expect(await db.flushForShutdown()).toBe(true);
    expect(readDb(newDir).settings.probe).toBe("later");
  });

  it("never writes over the database of a folder chosen without moving the files", async () => {
    const other = path.join(root, "other");
    fs.mkdirSync(other);
    fs.writeFileSync(path.join(other, "db.json"), '{"settings":{"probe":"theirs"}}');
    expect((await setDataPaths({ dataDir: other }, false)).success).toBe(true);
    await db.setSetting("probe", "ours");
    await db.flushWrites();
    expect(readDb(other).settings.probe).toBe("theirs");
    expect(readDb(oldDir).settings.probe).toBe("ours");
  });
});

describe("validateData", () => {
  it("keeps the scanned item and vehicle catalogs, which every restart used to delete", () => {
    const itemCatalog = { items: [{ id: "Base.Axe" }], count: 1 };
    const vehicleCatalog = { vehicles: [{ id: "Base.Van" }], count: 1 };
    expect(db.validateData({ itemCatalog, vehicleCatalog })).toMatchObject({ itemCatalog, vehicleCatalog });
    expect(db.validateData({}).itemCatalog).toBeNull();
  });
});

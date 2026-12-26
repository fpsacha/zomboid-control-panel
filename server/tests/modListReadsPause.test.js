// Reading a 400-mod server's Workshop folders held the whole panel for up to
// 1.4 s (GET /mods/health, /mods/insights, /mods/current-config): no other
// request, socket or timer ran meanwhile. The loops now hand over between
// items. Counted, not timed: with a clock that says every item took 20 ms,
// the event loop must get a turn per item.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadModSmartContext } from "../services/modSmartContext.js";
import { locateModsOnDisk } from "../routes/mods.js";
import { createPause } from "../utils/timeSlice.js";

const ITEMS = 12;
let root;
let ids;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "zcp-pause-"));
  ids = Array.from({ length: ITEMS }, (_, i) => String(3000000000 + i));
  for (const [i, id] of ids.entries()) {
    const dir = path.join(root, "steamapps", "workshop", "content", "108600", id, "mods", `Mod${i}`, "42");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "mod.info"), `name=Mod ${i}\nid=Mod${i}\n`);
  }
  let clock = 0;
  vi.spyOn(performance, "now").mockImplementation(() => (clock += 20));
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

// Turns the event loop gets while `work` runs.
async function turnsDuring(work) {
  let turns = 0;
  let going = true;
  const spin = () => {
    if (!going) return;
    turns++;
    setImmediate(spin);
  };
  setImmediate(spin);
  const result = await work();
  going = false;
  return { turns, result };
}

describe("long mod-list reads", () => {
  it("lets other work run between items, and still reads them all in order", async () => {
    const content = `Mods=${ids.map((_, i) => `\\Mod${i}`).join(";")}\nWorkshopItems=${ids.join(";")}\n`;
    const { turns, result } = await turnsDuring(() =>
      loadModSmartContext({ content, serverPath: root, catalogOnly: true }),
    );
    expect(result.catalog.map((mod) => mod.id)).toEqual(ids.map((_, i) => `Mod${i}`));
    expect(turns).toBeGreaterThanOrEqual(ITEMS - 1);
  });

  it("does the same while looking for a mod on disk", async () => {
    const { turns, result } = await turnsDuring(() => locateModsOnDisk([`Mod${ITEMS - 1}`], ids, root));
    expect([...result]).toEqual([[`Mod${ITEMS - 1}`, ids[ITEMS - 1]]]);
    expect(turns).toBeGreaterThanOrEqual(ITEMS - 1);
  });
});

describe("createPause", () => {
  it("gives no turn away before the slice is used up", async () => {
    vi.spyOn(performance, "now").mockReturnValue(5);
    const immediate = vi.spyOn(globalThis, "setImmediate");
    const pause = createPause(15);
    await pause();
    await pause();
    expect(immediate).not.toHaveBeenCalled();
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";

// A backup's date used to be the file's birthtime. File systems that have
// none can report 1970, and "delete backups older than N days" then deleted
// every backup, including one made a minute ago.

vi.mock("../database/init.js", () => ({
  getActiveServer: vi.fn(async () => null),
  getServers: vi.fn(async () => []),
  getSetting: vi.fn(async () => null),
  setSetting: vi.fn(async () => {}),
  logServerEvent: vi.fn(async () => {}),
}));
vi.mock("../routes/chunks.js", () => ({ invalidateMapFolderScan: vi.fn() }));

const { BackupService } = await import("../services/backupService.js");
const { backupCreatedAt } = await import("../services/backupNames.js");

const DAY = 24 * 60 * 60 * 1000;
const stampOf = (date) => date.toISOString().replace(/[:.]/g, "-").slice(0, 23);

let root;
let backupsPath;
let savesPath;
let service;

function writeBackup(name, mtime = new Date()) {
  const file = path.join(backupsPath, name);
  fs.writeFileSync(file, "zip");
  fs.utimesSync(file, mtime, mtime);
}

// What fs.stat() gives on a file system without creation times.
function withoutBirthtime() {
  const realStat = fs.promises.stat.bind(fs.promises);
  vi.spyOn(fs.promises, "stat").mockImplementation(async (p) => {
    const real = await realStat(p);
    return Object.create(real, { birthtimeMs: { value: 0 }, birthtime: { value: new Date(0) } });
  });
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "zcp-backup-date-"));
  backupsPath = path.join(root, "backups");
  savesPath = path.join(root, "Saves", "Multiplayer", "servertest");
  fs.mkdirSync(backupsPath, { recursive: true });
  fs.mkdirSync(savesPath, { recursive: true });
  service = new BackupService();
  service.getBackupsPath = async () => backupsPath;
  service.getSavesPath = async () => savesPath;
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

describe("the date of a backup", () => {
  it("is the UTC time in its name, whatever the file's own times say", () => {
    const stats = { mtime: new Date("2020-01-01T00:00:00Z"), birthtime: new Date(0) };
    const expected = "2026-08-20T21:05:09.123Z";
    for (const name of [
      "servertest_2026-08-20T21-05-09-123.zip",
      "servertest_2026-08-20T21-05-09-123-2.zip",
      "pre-wipe-servertest_2026-08-20T21-05-09-123.zip",
    ]) {
      expect(backupCreatedAt(name, stats).toISOString(), name).toBe(expected);
    }
  });

  it("is the mtime when the name holds no date", () => {
    const stats = { mtime: new Date("2026-01-02T03:04:05Z"), birthtime: new Date(0) };
    expect(backupCreatedAt("uploaded-world.zip", stats)).toEqual(stats.mtime);
    expect(backupCreatedAt("world_2026-99-99T99-99-99-999.zip", stats)).toEqual(stats.mtime);
  });

  it("keeps new backups and deletes only old ones where creation times are missing", async () => {
    const now = Date.now();
    const fresh = `servertest_${stampOf(new Date(now - DAY))}.zip`;
    const old = `servertest_${stampOf(new Date(now - 40 * DAY))}.zip`;
    writeBackup(fresh);
    writeBackup(old); // copied to a new disk today: its name still says 40 days
    writeBackup("uploaded-fresh.zip");
    writeBackup("uploaded-old.zip", new Date(now - 40 * DAY));
    withoutBirthtime();

    const result = await service.deleteBackupsOlderThan(30, null);

    expect(result.success).toBe(true);
    expect(fs.readdirSync(backupsPath).sort()).toEqual([fresh, "uploaded-fresh.zip"].sort());
  });
});

describe("backup progress", () => {
  it("counts files, not folders, and ends on the total", async () => {
    // 60 folders with one file each: more entries than files.
    for (let i = 0; i < 60; i++) {
      fs.mkdirSync(path.join(savesPath, "map", String(i)), { recursive: true });
      fs.writeFileSync(path.join(savesPath, "map", String(i), "0.bin"), "x");
    }
    const updates = [];
    const io = { to: () => io, emit: (_event, data) => updates.push(data) };

    expect((await service.createBackup({ io })).success).toBe(true);

    const counted = updates.filter((u) => u?.filesProcessed !== undefined);
    expect(counted.length).toBeGreaterThan(0);
    for (const u of counted) expect(u.filesProcessed).toBeLessThanOrEqual(u.totalFiles);
    const last = counted.at(-1);
    expect(last.filesProcessed).toBe(last.totalFiles);
    expect(last.totalFiles).toBe(61); // the panel's own server snapshot is a file too
  });
});

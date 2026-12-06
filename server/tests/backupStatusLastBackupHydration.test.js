import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";

const settings = new Map();

vi.mock("../database/init.js", () => ({
  getActiveServer: async () => null,
  getSetting: async (key) => settings.get(key),
  setSetting: async (key, value) => {
    settings.set(key, value);
  },
  logServerEvent: async () => {},
}));

vi.mock("../services/backupRecords.js", () => ({
  addBackupRecord: async () => {},
  removeBackupRecord: async () => {},
  listBackupRecords: async () => [],
}));

const initDir = fs.mkdtempSync(path.join(os.tmpdir(), "zcp-backup-lastbackup-seed-"));
let tmpDir = initDir;
vi.mock("../utils/paths.js", () => ({
  getDataPaths: () => ({ dataDir: tmpDir, logsDir: tmpDir }),
}));

vi.mock("../utils/logger.js", () => ({
  createLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  }),
}));

const { BackupService } = await import("../services/backupService.js");

function writeBackup(backupsPath, name) {
  const filePath = path.join(backupsPath, name);
  fs.writeFileSync(filePath, "dummy");
}

describe("BackupService.getStatus() -- lastBackup self-heals from disk instead of staying a false 'Never'", () => {
  let service;
  let backupsPath;

  beforeEach(async () => {
    settings.clear();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zcp-backup-lastbackup-"));
    service = new BackupService();
    // Only a caller about to write creates the folder (PT1, 2026-10-05).
    backupsPath = await service.getBackupsPath(undefined, { create: true });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("hydrates lastBackup from the newest real file on disk when this.lastBackup is still null (the restart case)", async () => {
    const olderName = "world_2025-01-01T00-00-00-000.zip";
    const newerName = "world_2025-01-02T00-00-00-000.zip";
    writeBackup(backupsPath, olderName);
    writeBackup(backupsPath, newerName);

    expect(service.lastBackup).toBeNull(); // fresh instance, exactly the post-restart state

    const status = await service.getStatus();

    expect(status.lastBackup).not.toBeNull();
    expect(status.lastBackup.name).toBe(newerName);
    // Exact shape a raw disk entry produces -- listBackups() strips its
    // internal sortKey before returning, so this also guards against a
    // stray internal field leaking into what the UI renders.
    expect(Object.keys(status.lastBackup).sort()).toEqual(["created", "name", "path", "size"]);
    expect(typeof status.lastBackup.created).toBe("string");

    expect((await service.deleteBackup(newerName)).success).toBe(true);
    expect((await service.getStatus()).lastBackup.name).toBe(olderName);
    expect((await service.deleteBackup(olderName)).success).toBe(true);
    expect(await service.getStatus()).toMatchObject({ lastBackup: null, backupCount: 0 });
  });

  it("stays null with zero backups on disk -- the UI's 'Never' must mean a real empty state, not a hydration miss", async () => {
    const status = await service.getStatus();

    expect(status.lastBackup).toBeNull();
    expect(status.backupCount).toBe(0);
  });

  it("never overwrites a backup this process actually just made with an older file from disk", async () => {
    const name = "world_2025-01-02T00-00-00-000.zip";
    writeBackup(backupsPath, "world_2025-01-01T00-00-00-000.zip");
    writeBackup(backupsPath, name);
    const sessionBackup = {
      name,
      path: path.join(backupsPath, name),
      size: 5,
      created: new Date(Date.now() + 5_000).toISOString(),
    };
    service.lastBackup = sessionBackup; // simulates createBackup() having already run this session

    const status = await service.getStatus();

    expect(status.lastBackup).toEqual(sessionBackup);
  });

  it("reports the new profile's own archive after an active profile switch", async () => {
    const name = "shared-name.zip";
    writeBackup(backupsPath, name);
    const first = await service.getStatus();
    service.lastBackup = first.lastBackup;
    const nextProfile = path.join(tmpDir, "other-profile");
    fs.mkdirSync(nextProfile);
    writeBackup(nextProfile, name);
    service.getBackupsPath = async () => nextProfile;

    const next = await service.getStatus();
    expect(next.lastBackup.path).toBe(path.join(nextProfile, name));
    expect(next.backupCount).toBe(1);
  });
});

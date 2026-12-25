import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { StreamingZipWriter } from "../utils/streamingZip.js";

// unzipper's streaming parser ends an entry at the first 50 4B 07 08 it sees.
// Compressed data holds those bytes by chance about once in every 4 GB, so a
// large backup could be impossible to restore although the archive was fine.

vi.mock("../database/init.js", () => ({
  getActiveServer: vi.fn(async () => null),
  getServers: vi.fn(async () => []),
  getSetting: vi.fn(async () => null),
  setSetting: vi.fn(async () => {}),
  logServerEvent: vi.fn(async () => {}),
}));
vi.mock("../routes/chunks.js", () => ({ invalidateMapFolderScan: vi.fn() }));

const { BackupService } = await import("../services/backupService.js");
const { extractArchiveToStaging, createRestoreStagingDir } = await import("../services/backupRestoreExtract.js");
const unzip = await import("unzipper");

const { craftZip } = await import("./helpers/craftZip.js");

const SIGNATURE = Buffer.from([0x50, 0x4b, 0x07, 0x08]);
let root;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "zcp-descriptor-"));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

async function writeBackup(entries) {
  const file = path.join(root, "backup.zip");
  // Level 0 stores the bytes as they are, so the signature stays in the data.
  const writer = new StreamingZipWriter(file, { level: 0 });
  await writer.addDirectory("servertest/map");
  for (const [name, content] of entries) await writer.addBuffer(content, name);
  await writer.finalize();
  return file;
}

describe("restoring an archive whose data holds a descriptor signature", () => {
  it("extracts every file in full", async () => {
    const entries = [
      ["servertest/a.bin", Buffer.concat([Buffer.alloc(5000, 1), SIGNATURE, Buffer.alloc(5000, 2)])],
      ["servertest/empty.bin", Buffer.alloc(0)],
      ["servertest/map/b.bin", Buffer.concat([SIGNATURE, Buffer.alloc(200000, 3), SIGNATURE])],
      ["servertest/last.bin", Buffer.from("last")],
    ];
    const file = await writeBackup(entries);
    const staging = createRestoreStagingDir(root);
    const service = new BackupService();

    const limits = await service._restoreExtractionLimits(unzip, file, root);
    await extractArchiveToStaging(unzip, file, staging, limits);

    for (const [name, content] of entries) {
      expect(fs.readFileSync(path.join(staging, name)).equals(content), name).toBe(true);
    }
    expect((await service._verifyExtractedIntegrity(file, staging)).ok).toBe(true);
  });

  it("still extracts a zip whose headers already give the sizes", async () => {
    const file = path.join(root, "uploaded.zip");
    fs.writeFileSync(file, craftZip([{ path: "servertest/a.bin", data: Buffer.alloc(3000, 7) }]));
    const staging = createRestoreStagingDir(root);
    const limits = await new BackupService()._restoreExtractionLimits(unzip, file, root);
    await extractArchiveToStaging(unzip, file, staging, limits);
    expect(fs.readFileSync(path.join(staging, "servertest/a.bin")).length).toBe(3000);
  });
});

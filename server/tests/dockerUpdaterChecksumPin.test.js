import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";

// The all-in-one updater's optional UPDATE_SHA256 pin (#193). The panel only
// hears "update started" from the updater, after it has already stopped the
// game server, and /status needs the update token: when the pinned hash
// refused an archive, nothing anywhere said so. The refusal has to reach the
// container log (docker logs zomboid-panel-updater), and nothing past the
// download may run.
const require = createRequire(import.meta.url);
const childProcess = require("child_process");
const Module = require("module");
const UPDATER = require.resolve("../../docker/all-in-one/updater/server.js");

const ARCHIVE = Buffer.from("release source archive bytes");
const ARCHIVE_SHA256 = crypto.createHash("sha256").update(ARCHIVE).digest("hex");

const originalSpawn = childProcess.spawn;
const savedEnv = { ...process.env };
let tmpRoot;

// curl "downloads" ARCHIVE to its --output path; every other command just
// succeeds. Records what ran.
function stubSpawn({ onCommand = () => {}, failing = [] } = {}) {
  const calls = [];
  childProcess.spawn = (command, args) => {
    calls.push([command, ...args]);
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    setImmediate(() => {
      if (command === "curl") fs.writeFileSync(args[args.indexOf("--output") + 1], ARCHIVE);
      if (args[0] === "inspect") child.stdout.emit("data", "healthy\n");
      onCommand(command, args);
      child.emit("close", failing.includes(command) ? 1 : 0);
    });
    return child;
  };
  return calls;
}

// server.js is CommonJS in the updater image (no package.json there), but
// this repo's package.json says "type": "module", so require() would read it
// as ESM. Compile it as the CommonJS module it is in production; it reads
// its env at load, so each test gets a fresh copy.
function loadUpdater(env) {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "zcp-updater-"));
  Object.assign(process.env, { BUILD_ROOT: tmpRoot, SOURCE_DIR: path.join(tmpRoot, "source"), ...env });
  const updaterModule = new Module(UPDATER, null);
  updaterModule.filename = UPDATER;
  updaterModule.paths = Module._nodeModulePaths(path.dirname(UPDATER));
  updaterModule._compile(fs.readFileSync(UPDATER, "utf8"), UPDATER);
  return updaterModule.exports;
}

afterEach(() => {
  childProcess.spawn = originalSpawn;
  for (const key of Object.keys(process.env)) {
    if (!(key in savedEnv)) delete process.env[key];
  }
  Object.assign(process.env, savedEnv);
  vi.restoreAllMocks();
  if (tmpRoot) fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe("Docker updater UPDATE_SHA256 pin", () => {
  it("refuses an archive that does not match, logs why, and stops after the download", async () => {
    const calls = stubSpawn();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const updater = loadUpdater({ UPDATE_SHA256: "0".repeat(64) });

    await updater.update("1.4.4");

    expect(updater.getUpdateState()).toMatchObject({ status: "failed", version: "1.4.4" });
    expect(updater.getUpdateState().message).toMatch(/checksum mismatch for v1\.4\.4/);
    expect(calls.map(([command]) => command)).toEqual(["curl"]);
    expect(errors).toHaveBeenCalledWith(
      expect.stringMatching(/^\[updater\] update to v1\.4\.4 failed: Release archive checksum mismatch/),
    );
  });

  it("goes on to unpack an archive that matches the pin", async () => {
    const calls = stubSpawn();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    const updater = loadUpdater({ UPDATE_SHA256: ARCHIVE_SHA256.toUpperCase() });

    await updater.update("1.4.4");

    expect(calls.map(([command]) => command)).toContain("tar");
    expect(updater.getUpdateState().message).not.toMatch(/checksum/);
  });

  it("is off by default: an unpinned archive is unpacked, with a warning", async () => {
    const calls = stubSpawn();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const warnings = vi.spyOn(console, "warn").mockImplementation(() => {});
    delete process.env.UPDATE_SHA256;
    const updater = loadUpdater({});

    await updater.update("1.4.4");

    expect(calls.map(([command]) => command)).toContain("tar");
    expect(warnings).toHaveBeenCalledWith(expect.stringContaining("NOT checksum-verified"));
  });
});

// The updater runs as root. A source folder it left root-owned could not be
// replaced by the next bootstrap.sh run of the user who installed the panel.
describe("Docker updater: who owns the source folder it puts in place", () => {
  function unpackRelease(command, args) {
    if (command !== "tar") return;
    const dockerDir = path.join(args[args.indexOf("-C") + 1], "zomboid-control-panel-1.4.4", "docker", "all-in-one");
    fs.mkdirSync(dockerDir, { recursive: true });
    fs.writeFileSync(path.join(dockerDir, "Dockerfile"), "FROM scratch");
  }

  async function runUpdate(options) {
    const swappedWhenOwned = [];
    const calls = stubSpawn({
      onCommand(command, args) {
        unpackRelease(command, args);
        if (command === "chown") swappedWhenOwned.push(fs.existsSync(path.join(tmpRoot, "source.rollback")));
      },
      ...options,
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const warnings = vi.spyOn(console, "warn").mockImplementation(() => {});
    const updater = loadUpdater({});
    fs.mkdirSync(path.join(tmpRoot, "source"));
    const swapped = () => fs.existsSync(path.join(tmpRoot, "source", "docker", "all-in-one", "Dockerfile"));
    await updater.update("1.4.4");
    return { calls, swappedWhenOwned, swapped, warnings };
  }

  it("gives the new source the owner of the build folder before it is swapped in", async () => {
    const { calls, swappedWhenOwned, swapped } = await runUpdate();

    const { uid, gid } = fs.statSync(tmpRoot);
    const chown = calls.find(([command]) => command === "chown");
    expect(chown?.slice(0, 3)).toEqual(["chown", "-R", `${uid}:${gid}`]);
    expect(path.basename(chown[3])).toBe("zomboid-control-panel-1.4.4");
    expect(swappedWhenOwned).toEqual([false]);
    expect(swapped()).toBe(true);
  });

  it("updates anyway, with a warning, where the owner can't be changed", async () => {
    const { swapped, warnings } = await runUpdate({ failing: ["chown"] });

    expect(warnings).toHaveBeenCalledWith(expect.stringContaining("could not give the new source the owner"));
    expect(swapped()).toBe(true);
  });
});

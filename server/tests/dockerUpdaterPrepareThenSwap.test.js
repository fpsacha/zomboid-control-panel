import { EventEmitter } from "node:events";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";

// The all-in-one updater stopped the panel container (and the game servers in
// it) and only then built the new image, so everything was down for the whole
// build, and a failed build took a rollback to come back from. It now gets the
// image ready first and stops the panel only to swap the containers. Docker
// itself is a stub here: it keeps track of images and of the panel container.
const require = createRequire(import.meta.url);
const childProcess = require("child_process");
const Module = require("module");
const UPDATER = require.resolve("../../docker/all-in-one/updater/server.js");

const VERSION = "2026.12.5";
const PANEL = "zomboid-panel-allinone:latest";
const ROLLBACK = "zomboid-panel-allinone:rollback";
const STAGED = "zomboid-panel-allinone:next";
const PUBLISHED = `ghcr.io/fpsacha/zomboid-panel:aio-${VERSION}`;
const ARCHIVE = Buffer.from("release source archive bytes");

const originalSpawn = childProcess.spawn;
const savedEnv = { ...process.env };
let tmpRoot;

// `images` maps a tag to an image id; `container` is the image the panel runs.
function fakeDocker({ images = {}, published = null, buildFails = false, healthy = () => true, freeTimes = null, removeFails = false } = {}) {
  const docker = {
    images: { [PANEL]: "old", ...images },
    deleted: [],
    container: "old",
    // What ran while the panel was up, and while it was down.
    whileUp: [],
    whileDown: [],
  };
  const tagsOf = (id) => Object.keys(docker.images).filter((tag) => docker.images[tag] === id);
  const idOf = (ref) => docker.images[ref] ?? (Object.values(docker.images).includes(ref) || ref === docker.dangling ? ref : null);
  const answer = (args) => {
    const [verb, ...rest] = args;
    if (verb === "pull") {
      if (!published) return { error: "manifest unknown" };
      docker.images[rest[0]] = "pulled";
      return {};
    }
    if (verb === "build") {
      if (buildFails) return { error: "npm run build failed" };
      docker.images[rest[rest.indexOf("-t") + 1]] = "built";
      return {};
    }
    if (verb === "tag") {
      const id = idOf(rest[0]);
      if (!id) return { error: `No such image: ${rest[0]}` };
      const previous = docker.images[rest[1]];
      docker.images[rest[1]] = id;
      if (previous && tagsOf(previous).length === 0) docker.dangling = previous;
      return {};
    }
    if (verb === "image" && rest[0] === "rm") {
      if (removeFails) return { error: "image is in use" };
      for (const ref of rest.slice(1)) {
        const id = idOf(ref);
        if (!id) return { error: `No such image: ${ref}` };
        delete docker.images[ref];
        if (tagsOf(id).length === 0) docker.deleted.push(id);
      }
      return {};
    }
    if (verb === "image" && rest[0] === "inspect") {
      const format = rest[2];
      const id = idOf(rest[3]);
      if (!id) return { error: `No such image: ${rest[3]}` };
      if (format.includes(".Size")) return { out: String(freeTimes ? Math.round(freeBytes() * freeTimes) : 1000) };
      if (format.includes("Labels")) return { out: published };
      if (format.includes("RepoTags")) return { out: tagsOf(id).join("\n") };
      return { out: id };
    }
    if (verb === "inspect") {
      if (!docker.container) return { error: "No such container: zomboid-panel" };
      return { out: healthy(docker.container) ? "healthy" : "unhealthy" };
    }
    if (verb === "rm") docker.container = null;
    if (verb === "compose") docker.container = docker.images[PANEL];
    return {};
  };
  childProcess.spawn = (command, args) => {
    (docker.container && !docker.stopping ? docker.whileUp : docker.whileDown).push([command, ...args].join(" "));
    if (command === "docker" && args[0] === "stop") docker.stopping = true;
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    setImmediate(() => {
      let result = {};
      if (command === "docker") result = answer(args);
      if (command === "docker" && args[0] === "compose") docker.stopping = false;
      if (command === "curl") fs.writeFileSync(args[args.indexOf("--output") + 1], ARCHIVE);
      if (command === "tar") {
        const dir = path.join(args[args.indexOf("-C") + 1], `zomboid-control-panel-${VERSION}`, "docker", "all-in-one");
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, "Dockerfile"), "new");
      }
      if (result.out) child.stdout.emit("data", `${result.out}\n`);
      if (result.error) child.stderr.emit("data", result.error);
      child.emit("close", result.error ? 1 : 0, null);
    });
    return child;
  };
  return docker;
}

function freeBytes() {
  const disk = fs.statfsSync("/");
  return disk.bavail * disk.bsize;
}

function loadUpdater(env = {}) {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "zcp-updater-"));
  fs.mkdirSync(path.join(tmpRoot, "source", "docker", "all-in-one"), { recursive: true });
  fs.writeFileSync(path.join(tmpRoot, "source", "docker", "all-in-one", "Dockerfile"), "old");
  Object.assign(process.env, { BUILD_ROOT: tmpRoot, SOURCE_DIR: path.join(tmpRoot, "source"), UPDATE_SHA256: "", ...env });
  const updaterModule = new Module(UPDATER, null);
  updaterModule.filename = UPDATER;
  updaterModule.paths = Module._nodeModulePaths(path.dirname(UPDATER));
  updaterModule._compile(fs.readFileSync(UPDATER, "utf8"), UPDATER);
  for (const method of ["log", "warn", "error"]) vi.spyOn(console, method).mockImplementation(() => {});
  return updaterModule.exports;
}

const sourceInPlace = () => fs.readFileSync(path.join(tmpRoot, "source", "docker", "all-in-one", "Dockerfile"), "utf8");
const isGettingAnImage = (command) => /^docker (pull|build)|compose .*--build|^curl/.test(command);

afterEach(() => {
  childProcess.spawn = originalSpawn;
  for (const key of Object.keys(process.env)) {
    if (!(key in savedEnv)) delete process.env[key];
  }
  Object.assign(process.env, savedEnv);
  vi.restoreAllMocks();
  if (tmpRoot) fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe("Docker updater: the panel is down for the swap only", () => {
  it("builds the new image while the old panel runs", async () => {
    const docker = fakeDocker();
    const updater = loadUpdater();

    await updater.update(VERSION);

    expect(updater.getUpdateState()).toMatchObject({ status: "success", version: VERSION });
    expect(docker.container).toBe("built");
    expect(sourceInPlace()).toBe("new");
    expect(docker.whileUp.some((command) => command.startsWith("docker build"))).toBe(true);
    expect(docker.whileDown.filter(isGettingAnImage)).toEqual([]);
    expect(docker.whileDown.map((command) => command.split(" ").slice(0, 2).join(" "))).toEqual(["docker rm", "docker compose"]);
  });

  it("a failed build never touches the running panel, its image or its source", async () => {
    const docker = fakeDocker({ buildFails: true });
    const updater = loadUpdater();

    await updater.update(VERSION);

    expect(updater.getUpdateState()).toMatchObject({ status: "failed", version: VERSION });
    expect(updater.getUpdateState().message).toMatch(/npm run build failed/);
    expect(docker.whileUp.some((command) => /^docker (stop|rm|compose)/.test(command))).toBe(false);
    expect(docker.whileDown).toEqual([]);
    expect(docker.images).toEqual({ [PANEL]: "old" });
    expect(sourceInPlace()).toBe("old");
    expect(fs.readdirSync(tmpRoot)).toEqual(["source"]);
  });

  it("goes back to the old version when the new container is not healthy", async () => {
    const docker = fakeDocker({ healthy: (image) => image === "old" });
    const updater = loadUpdater();

    await updater.update(VERSION);

    expect(updater.getUpdateState()).toMatchObject({ status: "failed", version: VERSION });
    expect(updater.getUpdateState().message).not.toMatch(/rollback failed/);
    expect(docker.container).toBe("old");
    expect(docker.images[PANEL]).toBe("old");
    expect(sourceInPlace()).toBe("old");
    // The image that did not work does not stay behind on the disk.
    expect(docker.deleted).toContain("built");
  });
});

describe("Docker updater: where the new image comes from", () => {
  it("uses the image published with the release instead of building one", async () => {
    const docker = fakeDocker({ published: VERSION });
    const updater = loadUpdater();

    await updater.update(VERSION);

    expect(docker.container).toBe("pulled");
    expect([...docker.whileUp, ...docker.whileDown].some((command) => command.startsWith("docker build"))).toBe(false);
    // Its own tag would keep every release's image on the disk.
    expect(docker.images[PUBLISHED]).toBeUndefined();
  });

  it("builds when the published image is labelled as another version", async () => {
    const docker = fakeDocker({ published: "2026.12.4" });
    const updater = loadUpdater();

    await updater.update(VERSION);

    expect(docker.container).toBe("built");
  });

  it("with a pinned checksum, always builds from the archive that was checked", async () => {
    const docker = fakeDocker({ published: VERSION });
    const updater = loadUpdater({ UPDATE_SHA256: crypto.createHash("sha256").update(ARCHIVE).digest("hex") });

    await updater.update(VERSION);

    expect(docker.container).toBe("built");
    expect(docker.whileUp.some((command) => command.startsWith("docker pull"))).toBe(false);
  });
});

describe("Docker updater: POST /prepare", () => {
  it("gets the release ready and changes nothing; /update then only swaps", async () => {
    const docker = fakeDocker();
    const updater = loadUpdater();

    await updater.prepare(VERSION);

    expect(updater.getUpdateState()).toMatchObject({ status: "prepared", version: VERSION });
    expect(docker.container).toBe("old");
    expect(docker.images).toEqual({ [PANEL]: "old", [STAGED]: "built" });
    expect(sourceInPlace()).toBe("old");

    docker.whileUp.length = 0;
    await updater.update(VERSION);

    expect(updater.getUpdateState().status).toBe("success");
    expect(docker.container).toBe("built");
    expect([...docker.whileUp, ...docker.whileDown].filter(isGettingAnImage)).toEqual([]);
    expect(docker.images).toEqual({ [PANEL]: "built", [ROLLBACK]: "old" });
  });

  it("starts over for another version, or when the prepared image is gone", async () => {
    const docker = fakeDocker();
    const updater = loadUpdater();

    await updater.prepare("2026.12.4");
    docker.whileUp.length = 0;
    await updater.prepare(VERSION);
    expect(docker.whileUp.filter(isGettingAnImage).length).toBeGreaterThan(0);

    delete docker.images[STAGED];
    docker.whileUp.length = 0;
    await updater.update(VERSION);
    expect(docker.whileUp.some((command) => command.startsWith("docker build"))).toBe(true);
    expect(updater.getUpdateState().status).toBe("success");
  });
});

describe("Docker updater: disk space", () => {
  it("refuses before getting an image that would fill the disk the worlds are on", async () => {
    // Twice this image is more than what is free.
    const docker = fakeDocker({ freeTimes: 0.75 });
    const updater = loadUpdater();

    await updater.prepare(VERSION);

    expect(updater.getUpdateState().status).toBe("failed");
    expect(updater.getUpdateState().message).toMatch(/Not enough free disk space/);
    expect(docker.whileUp.some((command) => /^docker (pull|build)/.test(command))).toBe(false);
  });

  it("removes the rollback image of the update before, and keeps this one's", async () => {
    const docker = fakeDocker({ images: { [ROLLBACK]: "older" } });
    const updater = loadUpdater();

    await updater.update(VERSION);

    expect(docker.deleted).toEqual(["older"]);
    expect(docker.images[ROLLBACK]).toBe("old");
  });

  it("leaves that image alone when someone tagged it themselves", async () => {
    const docker = fakeDocker({ images: { [ROLLBACK]: "older", "my-backup:1": "older" } });
    const updater = loadUpdater();

    await updater.update(VERSION);

    expect(docker.deleted).toEqual([]);
    expect(docker.images["my-backup:1"]).toBe("older");
  });

  it("an old image that can't be removed does not fail the update", async () => {
    fakeDocker({ images: { [ROLLBACK]: "older" }, removeFails: true });
    const updater = loadUpdater();

    await updater.update(VERSION);

    expect(updater.getUpdateState().status).toBe("success");
  });
});

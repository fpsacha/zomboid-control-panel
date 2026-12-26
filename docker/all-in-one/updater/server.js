const crypto = require("crypto");
const fs = require("fs/promises");
const http = require("http");
const path = require("path");
const { spawn } = require("child_process");
const { recreatePanelContainer } = require("./containerLifecycle.cjs");

const PORT = Number(process.env.PORT || 3100);
const UPDATE_TOKEN = process.env.UPDATE_TOKEN || "";
const BUILD_ROOT = process.env.BUILD_ROOT || "/build";
const SOURCE_DIR = process.env.SOURCE_DIR || path.join(BUILD_ROOT, "source");
const COMPOSE_FILE = process.env.COMPOSE_FILE || path.join(BUILD_ROOT, "ctx", "docker-compose.yml");
const PANEL_SERVICE = process.env.PANEL_SERVICE || "panel";
const PANEL_CONTAINER = process.env.PANEL_CONTAINER || "zomboid-panel";
const PANEL_IMAGE = process.env.PANEL_IMAGE || "zomboid-panel-allinone:latest";
const GITHUB_REPOSITORY = process.env.GITHUB_REPOSITORY || "fpsacha/zomboid-control-panel";
// security audit M5: optional. When set, the downloaded release archive must
// match this SHA-256 or the update is refused. GitHub publishes checksums for
// release artifacts (checksums.txt) but not for source tarballs, so a
// deployment that wants verification pins the expected archive hash here.
const UPDATE_SHA256 = String(process.env.UPDATE_SHA256 || "").trim().toLowerCase();
// CI publishes each release's all-in-one image here; bootstrap.sh installs from
// the same place.
const PUBLISHED_PANEL_REPOSITORY = `ghcr.io/${GITHUB_REPOSITORY.split("/")[0].toLowerCase()}/zomboid-panel`;
const VERSION_LABEL = "org.opencontainers.image.version";
// What /status tells the panel it can ask for. "prepare": POST /prepare gets
// the new image ready while the panel and the game servers keep running, so
// the panel stops them only for the swap. A panel that finds no such entry
// (an updater from an older release) stops the game server first, as before.
const FEATURES = ["prepare"];
const HEALTH_TIMEOUT_MS = 120000;
// curl has no timeout of its own. A download that stalled (a dropped
// connection that never closes) left updateState "running" for good, and
// every later update was answered 409 until this container restarted. Give up
// on a host that does not answer, on a transfer that falls below
// --speed-limit bytes/s for --speed-time seconds, and on one that simply
// takes too long.
const DOWNLOAD_CONNECT_TIMEOUT_SEC = 30;
const DOWNLOAD_STALL_SEC = 60;
const DOWNLOAD_STALL_BYTES_PER_SEC = 1024;
const DOWNLOAD_MAX_SEC = 30 * 60;
// Neither has a limit of its own, and one that hangs would refuse every later
// update the same way.
const PULL_MAX_MS = 30 * 60 * 1000;
const BUILD_MAX_MS = 60 * 60 * 1000;

const STAGED_SOURCE = `${SOURCE_DIR}.next`;
const STAGED_IMAGE = siblingTag(PANEL_IMAGE, "next");
const ROLLBACK_IMAGE = siblingTag(PANEL_IMAGE, "rollback");

// status: idle, running, prepared (image ready, nothing stopped yet), success
// or failed. phase, while running: downloading, pulling, building or swapping.
let updateState = { status: "idle", phase: null, version: null, message: null, startedAt: null, completedAt: null };

// `options` go to spawn(); its `timeout` ends the command after that many ms.
function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], ...options });
    let output = "";
    const append = (chunk) => {
      output = `${output}${chunk.toString()}`.slice(-16000);
    };
    child.stdout.on("data", append);
    child.stderr.on("data", append);
    child.on("error", reject);
    child.on("close", (code, signal) => {
      if (code === 0) return resolve(output);
      const ending = signal ? `was ended by ${signal}` : `exited with ${code}`;
      reject(new Error(`${command} ${ending}: ${output.trim()}`));
    });
  });
}

function siblingTag(image, tag) {
  const separator = image.lastIndexOf(":");
  return separator > image.lastIndexOf("/")
    ? `${image.slice(0, separator)}:${tag}`
    : `${image}:${tag}`;
}

async function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  hash.update(await fs.readFile(filePath));
  return hash.digest("hex");
}

function isAuthorized(request) {
  const value = request.headers.authorization || "";
  const supplied = value.startsWith("Bearer ") ? value.slice(7) : "";
  if (!UPDATE_TOKEN || !supplied) return false;
  const expectedBuffer = Buffer.from(UPDATE_TOKEN);
  const suppliedBuffer = Buffer.from(supplied);
  return expectedBuffer.length === suppliedBuffer.length && crypto.timingSafeEqual(expectedBuffer, suppliedBuffer);
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
      if (body.length > 4096) request.destroy(new Error("Request body too large"));
    });
    request.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(new Error("Invalid JSON request body"));
      }
    });
    request.on("error", reject);
  });
}

function reply(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(body));
}

async function waitForHealthy() {
  const deadline = Date.now() + HEALTH_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const state = (await run("docker", ["inspect", "--format", "{{if .State.Health}}{{.State.Health.Status}}{{else}}no-health:{{.State.Status}}{{end}}", PANEL_CONTAINER])).trim();
    if (state === "healthy" || state === "no-health:running") return;
    if (state === "unhealthy" || state === "exited" || state === "dead") {
      throw new Error(`Panel container entered ${state} state`);
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw new Error("Timed out waiting for the updated panel container to become healthy");
}

async function imageId(image) {
  try {
    return (await run("docker", ["image", "inspect", "--format", "{{.Id}}", image])).trim() || null;
  } catch {
    return null;
  }
}

// The game servers write their worlds to this same disk while the image is
// prepared, so it must not fill up. "/" in this container is a layer on the
// disk Docker keeps its images on. Twice the current image covers the new one
// plus its compressed download, or what a local build leaves behind.
async function assertDiskSpace() {
  let needed;
  let free;
  try {
    needed = Number((await run("docker", ["image", "inspect", "--format", "{{.Size}}", PANEL_IMAGE])).trim()) * 2;
    const disk = await fs.statfs("/");
    free = disk.bavail * disk.bsize;
  } catch (error) {
    console.warn(`[updater] could not check the free disk space: ${error.message}`);
    return;
  }
  if (!(needed > 0) || !(free >= 0) || free >= needed) return;
  const megabytes = (bytes) => Math.round(bytes / 1024 / 1024);
  throw new Error(
    `Not enough free disk space for the new image: about ${megabytes(needed)} MB is needed where Docker keeps its images, ${megabytes(free)} MB is free. ` +
      "Free some space on the Docker host (docker system df shows what Docker uses), then try again.",
  );
}

// Leaves the new release's image as STAGED_IMAGE. The one CI published is
// preferred: a local build takes minutes of CPU and memory the running game
// server needs. A pinned UPDATE_SHA256 vouches for the source archive only,
// so with a pin the image is always built from that archive.
async function prepareImage(version, source) {
  // One prepared earlier and never applied.
  await run("docker", ["image", "rm", STAGED_IMAGE]).catch(() => {});
  if (!UPDATE_SHA256) {
    const published = `${PUBLISHED_PANEL_REPOSITORY}:aio-${version}`;
    updateState.phase = "pulling";
    updateState.message = "Downloading the new panel image";
    try {
      await run("docker", ["pull", published], { timeout: PULL_MAX_MS });
      const label = (await run("docker", ["image", "inspect", "--format", `{{index .Config.Labels "${VERSION_LABEL}"}}`, published])).trim();
      if (label !== version) throw new Error(`${published} is labelled version "${label}"`);
      await run("docker", ["tag", published, STAGED_IMAGE]);
      // Only the tag goes: kept, it would hold on to every release's image.
      await run("docker", ["image", "rm", published]).catch(() => {});
      return;
    } catch (error) {
      console.warn(`[updater] can't use the published image, building it here instead: ${error.message}`);
    }
  }
  updateState.phase = "building";
  updateState.message = "Building the new panel image";
  await run("docker", ["build", "-t", STAGED_IMAGE, "-f", path.join(source, "docker", "all-in-one", "Dockerfile"), source], { timeout: BUILD_MAX_MS });
}

// Everything that can be done while the old panel and the game servers run:
// the release source as STAGED_SOURCE and its image as STAGED_IMAGE. Nothing
// in use changes, so a failure here costs nothing.
async function stageRelease(version) {
  let workDir = null;
  try {
    // Inside the try of its caller: a BUILD_ROOT that is missing or not
    // writable used to reject after the 202, as an unhandled rejection that
    // left the state "running" (every later update refused) or killed the
    // process.
    workDir = await fs.mkdtemp(path.join(BUILD_ROOT, "update-"));
    const archivePath = path.join(workDir, "release.tar.gz");
    const extractedDir = path.join(workDir, "extract");
    await fs.mkdir(extractedDir, { recursive: true });
    await run("curl", [
      "--fail", "--location", "--silent", "--show-error",
      "--connect-timeout", String(DOWNLOAD_CONNECT_TIMEOUT_SEC),
      "--speed-limit", String(DOWNLOAD_STALL_BYTES_PER_SEC),
      "--speed-time", String(DOWNLOAD_STALL_SEC),
      "--max-time", String(DOWNLOAD_MAX_SEC),
      "--output", archivePath,
      `https://github.com/${GITHUB_REPOSITORY}/archive/refs/tags/v${version}.tar.gz`,
    ]);
    // security audit M5: verify the archive when a checksum is pinned, and say
    // so loudly when it is not. The updater holds the Docker socket, so an
    // unverified archive is a root-code path.
    const archiveSha256 = await sha256File(archivePath);
    if (UPDATE_SHA256) {
      if (archiveSha256 !== UPDATE_SHA256) {
        throw new Error(
          `Release archive checksum mismatch for v${version} (expected ${UPDATE_SHA256}, got ${archiveSha256}); refusing to update. ` +
            "UPDATE_SHA256 pins one release: if you meant to move to this version, verify its archive hash, set PANEL_DOCKER_UPDATE_SHA256 to it and recreate the updater container (see SECURITY.md).",
        );
      }
      console.log(`[updater] release archive checksum verified (${archiveSha256})`);
    } else {
      console.warn(`[updater] UPDATE_SHA256 is not set — release archive ${archiveSha256} was NOT checksum-verified. Set UPDATE_SHA256 to pin a release.`);
    }
    await run("tar", ["-xzf", archivePath, "-C", extractedDir]);
    const entries = await fs.readdir(extractedDir, { withFileTypes: true });
    const sourceEntry = entries.find((entry) => entry.isDirectory());
    if (!sourceEntry) throw new Error("Release archive did not contain source files");
    const incomingSource = path.join(extractedDir, sourceEntry.name);
    await fs.access(path.join(incomingSource, "docker", "all-in-one", "Dockerfile"));

    // This container runs as root. Left root-owned, the new source could not
    // be replaced by the next bootstrap.sh run of the user who installed it.
    try {
      const owner = await fs.stat(BUILD_ROOT);
      await run("chown", ["-R", `${owner.uid}:${owner.gid}`, incomingSource]);
    } catch (error) {
      // Some network shares refuse chown; that is no reason not to update.
      console.warn(`[updater] could not give the new source the owner of ${BUILD_ROOT}: ${error.message}`);
    }

    await assertDiskSpace();
    await prepareImage(version, incomingSource);
    await fs.rm(STAGED_SOURCE, { recursive: true, force: true });
    await fs.rename(incomingSource, STAGED_SOURCE);
  } finally {
    if (workDir) {
      await fs.rm(workDir, { recursive: true, force: true }).catch((error) => {
        console.error(`[updater] could not remove ${workDir}: ${error.message}`);
      });
    }
  }
}

// The image a finished update made obsolete: the rollback image of the update
// before it. Without this every update left one more old image on the disk.
// Only its untagged id and our own release tags go; `docker image rm` without
// --force refuses anything that is tagged otherwise or used by a container.
async function removeObsoleteImage(id) {
  if (!id) return;
  try {
    if (id === (await imageId(ROLLBACK_IMAGE)) || id === (await imageId(PANEL_IMAGE))) return;
    const tags = (await run("docker", ["image", "inspect", "--format", "{{range .RepoTags}}{{println .}}{{end}}", id])).split("\n").map((tag) => tag.trim()).filter(Boolean);
    if (tags.some((tag) => !tag.startsWith(`${PUBLISHED_PANEL_REPOSITORY}:aio-`))) return;
    await run("docker", ["image", "rm", ...(tags.length > 0 ? tags : [id])]);
  } catch (error) {
    console.warn(`[updater] could not remove the old image ${id}: ${error.message}`);
  }
}

// Swaps the staged release in: only here is the panel (and with it every game
// server in its container) stopped. Puts the old release back on a failure.
async function swapRelease(version) {
  const backupSource = `${SOURCE_DIR}.rollback`;
  const composeArgs = ["--env-file", path.join(BUILD_ROOT, "ctx", ".env"), "-f", COMPOSE_FILE, "up", "-d", "--no-build", "--no-deps"];
  let sourceSwapped = false;
  let recreating = false;
  const obsoleteImage = await imageId(ROLLBACK_IMAGE);

  updateState.phase = "swapping";
  updateState.message = "Recreating the panel container";
  // Before anything is replaced: without a rollback image there is no way back.
  await run("docker", ["tag", PANEL_IMAGE, ROLLBACK_IMAGE]);
  try {
    await fs.rm(backupSource, { recursive: true, force: true });
    await fs.rename(SOURCE_DIR, backupSource);
    sourceSwapped = true;
    await fs.rename(STAGED_SOURCE, SOURCE_DIR);
    await run("docker", ["tag", STAGED_IMAGE, PANEL_IMAGE]);
    recreating = true;
    await recreatePanelContainer(PANEL_CONTAINER, [...composeArgs, PANEL_SERVICE], run);
    updateState.message = "Waiting for panel health check";
    await waitForHealthy();
  } catch (error) {
    try {
      if (sourceSwapped) {
        await fs.rm(SOURCE_DIR, { recursive: true, force: true });
        await fs.rename(backupSource, SOURCE_DIR);
      }
      await run("docker", ["tag", ROLLBACK_IMAGE, PANEL_IMAGE]);
      if (recreating) {
        await recreatePanelContainer(PANEL_CONTAINER, [...composeArgs, "--force-recreate", PANEL_SERVICE], run);
      }
    } catch (rollbackError) {
      error.message = `${error.message}; rollback failed: ${rollbackError.message}`;
    }
    throw error;
  }

  // The new panel is up: what is left is tidying, and can't fail the update.
  await fs.rm(backupSource, { recursive: true, force: true }).catch((error) => {
    console.warn(`[updater] could not remove ${backupSource}: ${error.message}`);
  });
  await removeObsoleteImage(obsoleteImage);
}

// Runs one step at a time and records how it ended. "running" is set before
// the first await: the request handler starts this without awaiting it, and a
// second request in the meantime must get 409.
async function track(version, steps) {
  // Ready from an earlier /prepare whose update was then not applied (the
  // world could not be saved, say): not downloaded a second time.
  const ready = updateState.status === "prepared" && updateState.version === version;
  const startedAt = new Date().toISOString();
  updateState = { status: "running", phase: "downloading", version, message: "Downloading release source", startedAt, completedAt: null };
  try {
    if (!ready || !(await imageId(STAGED_IMAGE))) await stageRelease(version);
    const done = await steps();
    updateState = { status: done.status, phase: null, version, message: done.message, startedAt, completedAt: new Date().toISOString() };
  } catch (error) {
    // The panel only learns that the update started, and an older one never
    // asks /status, so the container log is where an operator finds out why
    // it did not happen (a refused checksum, a failed build, a rollback).
    console.error(`[updater] update to v${version} failed: ${error.message}`);
    updateState = { status: "failed", phase: null, version, message: error.message, startedAt, completedAt: new Date().toISOString() };
  }
}

function prepare(version) {
  return track(version, async () => ({ status: "prepared", message: `v${version} is ready to be applied` }));
}

// Prepares the release first when /prepare has not: an older panel only knows
// this one.
function update(version) {
  return track(version, async () => {
    try {
      await swapRelease(version);
    } finally {
      // The tag only: after a success the image is PANEL_IMAGE as well.
      await run("docker", ["image", "rm", STAGED_IMAGE]).catch(() => {});
    }
    return { status: "success", message: `Updated to v${version}` };
  });
}

// Starts an update (or only its preparation) without waiting for it. Anything
// it still throws ends the update as failed instead of becoming an unhandled
// rejection.
function startUpdate(version, action = update) {
  return action(version).catch((error) => {
    console.error(`[updater] update to v${version} failed: ${error.message}`);
    updateState = { status: "failed", phase: null, version, message: error.message, startedAt: updateState.startedAt, completedAt: new Date().toISOString() };
  });
}

const server = http.createServer(async (request, response) => {
  if (request.method === "GET" && request.url === "/health") return reply(response, 200, { status: "ok" });
  if (request.method === "GET" && request.url === "/status") {
    if (!isAuthorized(request)) return reply(response, 401, { error: "Unauthorized" });
    return reply(response, 200, { ...updateState, features: FEATURES });
  }
  const action = { "/prepare": prepare, "/update": update }[request.url];
  if (request.method !== "POST" || !action) return reply(response, 404, { error: "Not found" });
  if (!isAuthorized(request)) return reply(response, 401, { error: "Unauthorized" });
  if (updateState.status === "running") return reply(response, 409, { error: "An update is already in progress" });

  try {
    const { version } = await readJson(request);
    if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version)) {
      return reply(response, 400, { error: "A semantic release version is required" });
    }
    // Again after reading the body: another request may have started one
    // meanwhile (startUpdate sets "running" before it returns).
    if (updateState.status === "running") return reply(response, 409, { error: "An update is already in progress" });
    void startUpdate(version, action);
    return reply(response, 202, { message: `Docker update to v${version} started` });
  } catch (error) {
    return reply(response, 400, { error: error.message });
  }
});

// Listens only when run as the container's entrypoint (node server.js);
// tests require() it for update() alone.
if (require.main === module) {
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`Docker update controller listening on ${PORT}`);
  });
}

module.exports = { prepare, update, startUpdate, server, getUpdateState: () => updateState };

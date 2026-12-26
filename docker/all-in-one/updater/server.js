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

let updateState = { status: "idle", version: null, message: null, startedAt: null, completedAt: null };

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
    child.on("close", (code) => {
      if (code === 0) return resolve(output);
      reject(new Error(`${command} exited with ${code}: ${output.trim()}`));
    });
  });
}

function rollbackTag(image) {
  const separator = image.lastIndexOf(":");
  return separator > image.lastIndexOf("/")
    ? `${image.slice(0, separator)}:rollback`
    : `${image}:rollback`;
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

async function update(version) {
  const backupSource = `${SOURCE_DIR}.rollback`;
  const rollbackImage = rollbackTag(PANEL_IMAGE);
  let sourceSwapped = false;
  let workDir = null;

  // "running" before the first await: the request handler starts this
  // without awaiting it, and a second request in the meantime must get 409.
  updateState = { status: "running", version, message: "Downloading release source", startedAt: new Date().toISOString(), completedAt: null };
  try {
    // Inside the try: a BUILD_ROOT that is missing or not writable used to
    // reject here, after the 202, as an unhandled rejection that left the
    // state "running" (every later update refused) or killed the process.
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

    await fs.rm(backupSource, { recursive: true, force: true });
    await fs.rename(SOURCE_DIR, backupSource);
    await fs.rename(incomingSource, SOURCE_DIR);
    sourceSwapped = true;

    updateState.message = "Building and recreating panel container";
    await run("docker", ["tag", PANEL_IMAGE, rollbackImage]);
    await recreatePanelContainer(PANEL_CONTAINER, ["--env-file", path.join(BUILD_ROOT, "ctx", ".env"), "-f", COMPOSE_FILE, "up", "-d", "--build", "--no-deps", PANEL_SERVICE], run);
    updateState.message = "Waiting for panel health check";
    await waitForHealthy();

    await fs.rm(backupSource, { recursive: true, force: true });
    updateState = { status: "success", version, message: `Updated to v${version}`, startedAt: updateState.startedAt, completedAt: new Date().toISOString() };
  } catch (error) {
    if (sourceSwapped) {
      try {
        await fs.rm(SOURCE_DIR, { recursive: true, force: true });
        await fs.rename(backupSource, SOURCE_DIR);
        await run("docker", ["tag", rollbackImage, PANEL_IMAGE]);
        await recreatePanelContainer(PANEL_CONTAINER, ["--env-file", path.join(BUILD_ROOT, "ctx", ".env"), "-f", COMPOSE_FILE, "up", "-d", "--no-build", "--no-deps", "--force-recreate", PANEL_SERVICE], run);
      } catch (rollbackError) {
        error.message = `${error.message}; rollback failed: ${rollbackError.message}`;
      }
    }
    // The panel only learns that the update started, and /status needs the
    // token, so the container log is where an operator finds out why it did
    // not happen (a refused checksum, a failed build, a rollback).
    console.error(`[updater] update to v${version} failed: ${error.message}`);
    updateState = { status: "failed", version, message: error.message, startedAt: updateState.startedAt, completedAt: new Date().toISOString() };
  } finally {
    if (workDir) {
      await fs.rm(workDir, { recursive: true, force: true }).catch((error) => {
        console.error(`[updater] could not remove ${workDir}: ${error.message}`);
      });
    }
  }
}

// Starts an update without waiting for it. Anything update() still throws
// ends the update as failed instead of becoming an unhandled rejection.
function startUpdate(version) {
  return update(version).catch((error) => {
    console.error(`[updater] update to v${version} failed: ${error.message}`);
    updateState = { status: "failed", version, message: error.message, startedAt: updateState.startedAt, completedAt: new Date().toISOString() };
  });
}

const server = http.createServer(async (request, response) => {
  if (request.method === "GET" && request.url === "/health") return reply(response, 200, { status: "ok" });
  if (request.method === "GET" && request.url === "/status") {
    if (!isAuthorized(request)) return reply(response, 401, { error: "Unauthorized" });
    return reply(response, 200, updateState);
  }
  if (request.method !== "POST" || request.url !== "/update") return reply(response, 404, { error: "Not found" });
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
    void startUpdate(version);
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

module.exports = { update, startUpdate, server, getUpdateState: () => updateState };

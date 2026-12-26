import http from "http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handlePanelUpdateDownload } from "../index.js";
import { ServerManager } from "../services/serverManager.js";
import { PanelUpdateChecker } from "../services/panelUpdateChecker.js";
import { DockerUpdateProxy } from "../services/dockerUpdateProxy.js";
import { DockerUpdateJob, describeControllerStatus, shortenReason } from "../services/dockerUpdateJob.js";

// The panel saved the world and stopped the game server first and then asked
// the update controller for the update, so the server was down for as long as
// the new image took to build. With a controller that can prepare the image
// on its own, the server is stopped when that image is ready. A controller
// from an older release has no such step and gets the old order.

const VERSION = "9.9.9";
let controller;
let events;

// The controller of docker/all-in-one/updater/server.js, as far as the panel
// sees it. `outcome` is what /prepare and /update end with.
async function startController({ features = ["prepare"], prepareEndsAs = "prepared", updateEndsAs = "running" } = {}) {
  let status = { status: "idle", version: null };
  const server = http.createServer((req, res) => {
    const reply = (code, body) => {
      res.writeHead(code, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (req.url === "/health") return reply(200, { status: "ok" });
    if (req.url === "/status") {
      const answer = { ...status, ...(features ? { features } : {}) };
      // The next question finds the step finished.
      if (status.next) status = status.next;
      delete answer.next;
      return reply(200, answer);
    }
    events.push(`${req.method} ${req.url}`);
    const end = req.url === "/prepare" ? prepareEndsAs : updateEndsAs;
    status = {
      status: "running",
      phase: req.url === "/prepare" ? "building" : "swapping",
      version: VERSION,
      next: { status: end, version: VERSION, message: end === "failed" ? "docker exited with 1: no space left" : "" },
    };
    return reply(202, {});
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  controller = server;
  return `http://127.0.0.1:${server.address().port}`;
}

function makeChecker(url) {
  const checker = new PanelUpdateChecker();
  checker.currentVersion = "9.9.8";
  checker.updateAvailable = true;
  checker.latestRelease = { version: VERSION };
  const proxy = new DockerUpdateProxy();
  proxy.url = url;
  proxy.token = "secret";
  checker.dockerUpdateProxy = proxy;
  checker.dockerUpdateJob = new DockerUpdateJob({ pollIntervalMs: 5, maxSilenceMs: 50 });
  return checker;
}

function makeRcon({ connected = true, saved = { success: true } } = {}) {
  return {
    connected,
    save: vi.fn(async () => {
      events.push("save");
      return saved;
    }),
    quit: vi.fn(async () => {
      events.push("quit");
      running = false;
      return { success: true };
    }),
  };
}

async function clickUpdate(checker, rconService) {
  const response = { status: vi.fn(() => response), json: vi.fn() };
  const app = { get: (key) => ({ panelUpdateChecker: checker, rconService })[key] };
  await handlePanelUpdateDownload({ body: { confirm: true }, app }, response);
  return { status: response.status.mock.calls[0]?.[0] ?? 200, body: response.json.mock.calls[0][0] };
}

const waitFor = (check) => vi.waitFor(check, { timeout: 3000, interval: 5 });

let running;

beforeEach(() => {
  events = [];
  running = true;
  vi.spyOn(ServerManager.prototype, "scanHostForServerProcesses").mockResolvedValue({ matched: [], scanFailed: false });
  vi.spyOn(ServerManager.prototype, "getServerProcessDetails").mockImplementation(async () => ({ running, scanFailed: false }));
  vi.spyOn(ServerManager.prototype, "sleep").mockResolvedValue();
});

afterEach(async () => {
  vi.restoreAllMocks();
  if (controller) {
    controller.closeAllConnections();
    await new Promise((resolve) => controller.close(resolve));
  }
  controller = null;
});

describe("Docker panel update: the game server is stopped once the new image is ready", () => {
  it("prepares, then saves and stops, then swaps", async () => {
    const checker = makeChecker(await startController());

    const answer = await clickUpdate(checker, makeRcon());

    expect(answer).toMatchObject({ status: 202, body: { success: true, preparing: true } });
    await waitFor(() => expect(events).toEqual(["POST /prepare", "save", "quit", "POST /update"]));
    await waitFor(async () => expect(await checker.getDockerUpdate()).toMatchObject({ state: "running", phase: "swapping", version: VERSION }));
    // No second update meanwhile.
    expect((await clickUpdate(checker, makeRcon())).body).toMatchObject({ success: false, code: "apply_in_progress" });
  });

  it("a build that fails leaves the game server running, and says why", async () => {
    const checker = makeChecker(await startController({ prepareEndsAs: "failed" }));

    await clickUpdate(checker, makeRcon());

    await waitFor(async () => expect((await checker.getDockerUpdate()).state).toBe("failed"));
    expect(await checker.getDockerUpdate()).toMatchObject({ error: expect.stringContaining("no space left"), serverStopped: false });
    expect(events).toEqual(["POST /prepare"]);
    expect(checker.getDownloadRefusal()).toBeNull();
  });

  it("a world that can't be saved: the update ends there, with the refusal's code", async () => {
    const checker = makeChecker(await startController());

    await clickUpdate(checker, makeRcon({ saved: { success: false, error: "timeout" } }));

    await waitFor(async () => expect((await checker.getDockerUpdate()).state).toBe("failed"));
    expect(await checker.getDockerUpdate()).toMatchObject({ code: "save_failed", params: { reason: "timeout" }, serverStopped: false });
    expect(events).toEqual(["POST /prepare", "save"]);
  });

  it("a swap that fails before this container is replaced: says the server was stopped", async () => {
    const checker = makeChecker(await startController({ updateEndsAs: "failed" }));

    await clickUpdate(checker, makeRcon());

    await waitFor(async () => expect((await checker.getDockerUpdate()).state).toBe("failed"));
    expect(await checker.getDockerUpdate()).toMatchObject({ serverStopped: true });
  });

  it("RCON down with the server running: refused at once, nothing prepared", async () => {
    const checker = makeChecker(await startController());

    const answer = await clickUpdate(checker, makeRcon({ connected: false }));

    expect(answer).toMatchObject({ status: 409, body: { code: "SERVER_RUNNING_RCON_UNAVAILABLE" } });
    expect(events).toEqual([]);
  });

  it("a controller that goes silent ends the update instead of blocking the next one", async () => {
    const checker = makeChecker(await startController());
    checker.dockerUpdateProxy.readStatus = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    });

    await checker.dockerUpdateJob.start({ proxy: checker.dockerUpdateProxy, version: VERSION, stopServer: vi.fn() });

    expect(checker.dockerUpdateJob.state).toMatchObject({ state: "failed", error: expect.stringContaining("stopped answering") });
  });
});

describe("Docker panel update with an updater from an older release", () => {
  it("still updates, in the old order, and the preflight says what to do about it", async () => {
    const checker = makeChecker(await startController({ features: null }));

    const answer = await clickUpdate(checker, makeRcon());

    expect(answer.body).toMatchObject({ success: true });
    expect(answer.body.preparing).toBeUndefined();
    expect(events).toEqual(["save", "quit", "POST /update"]);
    expect((await checker.preflight()).warningDetails).toEqual([{ key: "updates.preflight.dockerUpdaterOutdated", params: {} }]);
  });

  it("no warning with a current updater, or when it can't be asked", async () => {
    const checker = makeChecker(await startController());
    expect((await checker.preflight()).warnings).toEqual([]);

    checker.dockerUpdateProxy.url = "http://127.0.0.1:1";
    expect((await checker.preflight()).warnings).toEqual([]);
  });
});

describe("what the controller says, as the Updates page shows it", () => {
  const now = Date.parse("2026-12-26T12:00:00Z");
  const at = "2026-12-26T11:30:00Z";
  const describeAt = (status, current) => describeControllerStatus(status, current, now);

  it("the panel that came back after a rollback learns why", () => {
    expect(describeAt({ status: "failed", version: "2.0.0", message: "unhealthy", completedAt: at }, "1.0.0")).toEqual({
      state: "failed", version: "2.0.0", error: "unhealthy", at,
    });
  });

  it("the panel that came back updated learns that it worked", () => {
    expect(describeAt({ status: "success", version: "2.0.0", completedAt: at }, "2.0.0")).toEqual({ state: "success", version: "2.0.0", at });
  });

  it("leaves out old news and results that no longer apply", () => {
    expect(describeAt({ status: "idle", version: null }, "1.0.0")).toBeNull();
    expect(describeAt({ status: "failed", version: "2.0.0", completedAt: at }, "2.0.0")).toBeNull();
    expect(describeAt({ status: "success", version: "2.0.0", completedAt: "2026-12-26T09:00:00Z" }, "2.0.0")).toBeNull();
    expect(describeAt({ status: "failed", version: "2.0.0", completedAt: "2026-12-20T09:00:00Z" }, "1.0.0")).toBeNull();
  });

  it("cuts a long build log down to its start and its end", () => {
    const text = shortenReason(`docker exited with 1: ${"x".repeat(5000)} the reason`);
    expect(text.length).toBeLessThan(650);
    expect(text).toMatch(/^docker exited with 1/);
    expect(text).toMatch(/the reason$/);
  });
});

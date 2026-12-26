import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const { recreatePanelContainer } = require("../../docker/all-in-one/updater/containerLifecycle.cjs");

describe("Docker updater container recreation", () => {
  it("removes an existing panel container before Compose recreates it", async () => {
    const run = vi.fn().mockResolvedValue("");

    await recreatePanelContainer("zomboid-panel", ["up", "-d", "panel"], run);

    expect(run.mock.calls).toEqual([
      ["docker", ["inspect", "zomboid-panel"]],
      ["docker", ["stop", "-t", "120", "zomboid-panel"]],
      ["docker", ["rm", "zomboid-panel"]],
      ["docker", ["compose", "up", "-d", "panel"]],
    ]);
  });

  it("gives the panel as long to stop as compose does, enough to save and quit the game servers", async () => {
    const compose = readFileSync(new URL("../../docker/all-in-one/docker-compose.yml", import.meta.url), "utf8");
    const graceSeconds = Number(compose.match(/^\s*stop_grace_period:\s*(\d+)s\s*$/m)[1]);
    const shutdown = readFileSync(new URL("../services/containerShutdown.js", import.meta.url), "utf8");
    const budgetSeconds = Number(shutdown.match(/CONTAINER_SHUTDOWN_BUDGET_MS = (\d+) \* 1000;/)[1]);
    const run = vi.fn().mockResolvedValue("");

    await recreatePanelContainer("zomboid-panel", ["up", "-d", "panel"], run);

    const [, , timeout] = run.mock.calls.find(([, args]) => args[0] === "stop")[1];
    expect(Number(timeout)).toBe(graceSeconds);
    expect(Number(timeout)).toBeGreaterThan(budgetSeconds);
  });

  it("runs Compose directly when the panel container is absent", async () => {
    const run = vi
      .fn()
      .mockRejectedValueOnce(new Error("No such object: zomboid-panel"))
      .mockResolvedValue("");

    await recreatePanelContainer("zomboid-panel", ["up", "-d", "panel"], run);

    expect(run.mock.calls).toEqual([
      ["docker", ["inspect", "zomboid-panel"]],
      ["docker", ["compose", "up", "-d", "panel"]],
    ]);
  });

  it("packages the lifecycle helper in the updater image", () => {
    const dockerfile = readFileSync(
      new URL("../../docker/all-in-one/updater/Dockerfile", import.meta.url),
      "utf8",
    );

    expect(dockerfile).toContain(
      "COPY docker/all-in-one/updater/containerLifecycle.cjs ./containerLifecycle.cjs",
    );
  });
});
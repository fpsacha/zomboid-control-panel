import { createLogger } from "../utils/logger.js";
import { sanitizeError } from "../utils/sanitize.js";

const log = createLogger("DockerUpdate");

const POLL_INTERVAL_MS = 3000;
// How long the update controller may stay silent before the panel gives up on
// it. It answers while it works, so this only covers a restart of its own.
const MAX_SILENCE_MS = 2 * 60 * 1000;
// A failed build quotes the end of its output; the page needs the reason, and
// the updater's container log has all of it.
const MAX_REASON_LENGTH = 600;
// The controller keeps its last result until it restarts. Old news after this.
const SUCCESS_SHOWN_MS = 60 * 60 * 1000;
const FAILURE_SHOWN_MS = 24 * 60 * 60 * 1000;

export function shortenReason(message) {
  const text = sanitizeError(String(message || "unknown error"));
  if (text.length <= MAX_REASON_LENGTH) return text;
  const half = MAX_REASON_LENGTH / 2;
  return `${text.slice(0, half)} […] ${text.slice(-half)}`;
}

/**
 * One all-in-one update as the panel drives it: the controller gets the new
 * image ready while everything keeps running, then `stopServer` saves and
 * stops the game server, then the controller swaps the containers. That last
 * step ends this process, so what became of it is read from the controller by
 * the panel that starts next (describeControllerStatus).
 */
export class DockerUpdateJob {
  constructor({ pollIntervalMs = POLL_INTERVAL_MS, maxSilenceMs = MAX_SILENCE_MS } = {}) {
    this.pollIntervalMs = pollIntervalMs;
    this.maxSilenceMs = maxSilenceMs;
    this.state = null;
  }

  get active() {
    return this.state?.state === "running";
  }

  /**
   * `stopServer` resolves { stopped } or { refusal: { error, code, params } }.
   * Returns at once; the promise is for tests.
   */
  start({ proxy, version, stopServer }) {
    this.state = { state: "running", phase: "downloading", version };
    return this.#run({ proxy, version, stopServer }).catch((error) => {
      log.error(`Docker update to v${version} was not applied: ${error.message}`);
      this.state = {
        state: "failed",
        version,
        error: shortenReason(error.message),
        ...(error.code ? { code: error.code, params: error.params } : {}),
        serverStopped: Boolean(error.serverStopped),
        at: new Date().toISOString(),
      };
    });
  }

  async #run({ proxy, version, stopServer }) {
    log.info(`Preparing the image of v${version}; the panel and the game servers keep running`);
    await proxy.prepare(version);
    await this.#follow(proxy, version, "prepared");

    this.state = { ...this.state, phase: "stopping" };
    log.info(`v${version} is ready; stopping the game server for the swap`);
    const result = await stopServer();
    if (result.refusal) {
      const { error, code, params } = result.refusal;
      throw Object.assign(new Error(error), { code, params });
    }

    this.state = { ...this.state, phase: "swapping" };
    try {
      await proxy.apply(version);
      // Ends with this process, unless the controller fails before it gets
      // to stopping this container.
      await this.#follow(proxy, version, "success");
    } catch (error) {
      error.serverStopped = result.stopped;
      throw error;
    }
  }

  async #follow(proxy, version, until) {
    let lastAnswer = Date.now();
    for (;;) {
      let status = null;
      try {
        status = await proxy.readStatus();
        lastAnswer = Date.now();
      } catch (error) {
        if (Date.now() - lastAnswer > this.maxSilenceMs) {
          throw new Error(`The Docker update controller stopped answering (${error.message}).`);
        }
      }
      if (status) {
        if (status.status === "failed") throw new Error(status.message || "The Docker update controller reported a failure");
        if (status.version !== version || (status.status !== "running" && status.status !== until)) {
          throw new Error("The Docker update controller was restarted before it finished.");
        }
        if (status.status === until) return;
        if (status.phase) this.state = { ...this.state, phase: status.phase };
      }
      await new Promise((resolve) => setTimeout(resolve, this.pollIntervalMs));
    }
  }
}

/** The controller's own /status as the Updates page shows it, or null. */
export function describeControllerStatus(status, currentVersion, now = Date.now()) {
  if (!status?.version) return null;
  const { version, completedAt } = status;
  if (status.status === "running") return { state: "running", phase: status.phase || null, version };
  const age = now - Date.parse(completedAt);
  if (status.status === "success" && version === currentVersion && age < SUCCESS_SHOWN_MS) {
    return { state: "success", version, at: completedAt };
  }
  if (status.status === "failed" && version !== currentVersion && age < FAILURE_SHOWN_MS) {
    return { state: "failed", version, error: shortenReason(status.message), at: completedAt };
  }
  return null;
}

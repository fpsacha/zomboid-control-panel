import http from "http";
import https from "https";

const REQUEST_TIMEOUT_MS = 15000;
// The readiness probe runs before the game server is stopped, so a controller
// that does not answer should fail fast rather than hold the request open.
const READINESS_TIMEOUT_MS = 5000;

function requestJson(method, urlString, token, payload, timeoutMs = REQUEST_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    let target;
    try {
      target = new URL(urlString);
    } catch {
      reject(new Error("Docker update controller URL is invalid"));
      return;
    }

    if (!['http:', 'https:'].includes(target.protocol)) {
      reject(new Error("Docker update controller URL must use HTTP or HTTPS"));
      return;
    }

    const body = payload === undefined ? null : JSON.stringify(payload);
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== null) {
      headers["Content-Type"] = "application/json";
      headers["Content-Length"] = Buffer.byteLength(body);
    }
    const client = target.protocol === "https:" ? https : http;
    const request = client.request(
      target,
      {
        method,
        headers,
        timeout: timeoutMs,
      },
      (response) => {
        let responseBody = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => {
          responseBody += chunk;
        });
        response.on("end", () => {
          let parsed = {};
          try {
            parsed = responseBody ? JSON.parse(responseBody) : {};
          } catch {
            reject(new Error("Docker update controller returned invalid JSON"));
            return;
          }

          if (response.statusCode < 200 || response.statusCode >= 300) {
            reject(
              Object.assign(
                new Error(
                  parsed.error ||
                    `Docker update controller returned HTTP ${response.statusCode}`,
                ),
                { statusCode: response.statusCode },
              ),
            );
            return;
          }
          resolve(parsed);
        });
      },
    );

    request.on("timeout", () => {
      request.destroy(new Error("Docker update controller timed out"));
    });
    request.on("error", reject);
    request.end(body ?? undefined);
  });
}

// An updater from an older release has no /prepare: it can only be told to do
// everything at once, with the panel down while it builds.
const canPrepare = (status) => Array.isArray(status?.features) && status.features.includes("prepare");

function postJson(urlString, token, payload) {
  return requestJson("POST", urlString, token, payload);
}

export class DockerUpdateProxy {
  constructor() {
    this.url = (process.env.PANEL_DOCKER_UPDATER_URL || "").replace(/\/+$/, "");
    this.token = process.env.PANEL_DOCKER_UPDATER_TOKEN || "";
    this.isApplying = false;
  }

  get enabled() {
    return Boolean(this.url && this.token);
  }

  get mode() {
    return this.enabled ? "docker" : "binary";
  }

  /**
   * Whether the update controller would take an update right now, asked
   * before the game server is saved and stopped for it: it must answer on
   * /health, accept the panel's token on /status and not be running an update
   * already. Changes nothing. Resolves { ok: true, canPrepare }, or
   * { ok: false, error, code? } with a message that says nothing was stopped.
   */
  async checkReady() {
    if (!this.enabled) {
      return {
        ok: false,
        error: "Docker update controller is not configured",
        code: "docker_updater_not_configured",
      };
    }
    if (this.isApplying) {
      return {
        ok: false,
        error: "A Docker update is already in progress",
        code: "apply_in_progress",
      };
    }
    try {
      await requestJson("GET", `${this.url}/health`, "", undefined, READINESS_TIMEOUT_MS);
    } catch (error) {
      return {
        ok: false,
        error: `The Docker update controller could not be reached (${error.message}), so the update was not started and the game server was not stopped. Check that the updater container is running.`,
      };
    }
    let status;
    try {
      status = await requestJson("GET", `${this.url}/status`, this.token, undefined, READINESS_TIMEOUT_MS);
    } catch (error) {
      return {
        ok: false,
        error:
          error.statusCode === 401
            ? "The Docker update controller did not accept the panel's update token, so the update was not started and the game server was not stopped. Check that PANEL_DOCKER_UPDATER_TOKEN matches in both containers."
            : `The Docker update controller did not answer its status check (${error.message}), so the update was not started and the game server was not stopped.`,
      };
    }
    if (status?.status === "running") {
      return {
        ok: false,
        error: "A Docker update is already in progress",
        code: "apply_in_progress",
      };
    }
    return canPrepare(status) ? { ok: true, canPrepare: true } : { ok: true };
  }

  /** The update controller's /status. Rejects when it can't be read. */
  async readStatus() {
    return requestJson("GET", `${this.url}/status`, this.token, undefined, READINESS_TIMEOUT_MS);
  }

  /**
   * Whether the updater container is from a release that can only stop the
   * panel first and build afterwards. False when that can't be told.
   */
  async isOutdated() {
    try {
      return !canPrepare(await this.readStatus());
    } catch {
      return false;
    }
  }

  /** Has the controller get the new image ready. Stops nothing. */
  async prepare(version) {
    await postJson(`${this.url}/prepare`, this.token, { version });
  }

  async apply(version) {
    if (!this.enabled) {
      return {
        success: false,
        error: "Docker update controller is not configured",
        code: "docker_updater_not_configured",
      };
    }
    if (this.isApplying) {
      return {
        success: false,
        error: "A Docker update is already in progress",
        code: "apply_in_progress",
      };
    }

    this.isApplying = true;
    try {
      const result = await postJson(`${this.url}/update`, this.token, {
        version,
      });
      // `success: true` here means only that the update controller ACCEPTED
      // the request (its own response is a plain HTTP 202) -- it does NOT
      // mean the update completed. The controller has its own
      // success/failed/rollback state machine (docker/all-in-one/updater's
      // own server.js) and can fail and roll itself back well after this
      // call already returned, with this process gone by then. The panel
      // that starts next reads the outcome from the controller (see
      // describeControllerStatus in dockerUpdateJob.js); this message must
      // never claim more than "started".
      return {
        success: true,
        message: `${result.message || `Docker update to v${version} started`} — the panel cannot confirm this Docker update completed; check the panel container's own status or logs.`,
      };
    } finally {
      this.isApplying = false;
    }
  }
}
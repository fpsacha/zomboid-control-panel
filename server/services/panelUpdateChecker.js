/**
 * Panel Update Checker
 *
 * Checks for new panel releases on GitHub and provides a self-update mechanism.
 * - Periodically checks github.com/fpsacha/zomboid-control-panel/releases
 * - Compares installed version vs latest GitHub release
 * - Downloads and replaces the binary for one-click updates (exe mode only)
 */

import fs from "fs";
import os from "os";
import path from "path";
import https from "https";
import crypto from "crypto";
import { spawn, execFile } from "child_process";
import { createLogger } from "../utils/logger.js";
import { sanitizeError } from "../utils/sanitize.js";
import { getSetting, setSetting } from "../database/init.js";
import { getDataPaths } from "../utils/paths.js";
import { restrictSecretFileSync } from "../utils/secretFileAcl.js";
import { DockerUpdateProxy } from "./dockerUpdateProxy.js";
import { DockerUpdateJob, describeControllerStatus } from "./dockerUpdateJob.js";
import { isContainerized } from "../utils/dockerDetect.js";
import { stageUpdateBundle } from "./updateBundle.js";

const log = createLogger("PanelUpdater");

const GITHUB_OWNER = "fpsacha";
const GITHUB_REPO = "zomboid-control-panel";
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000; // Check every 6 hours
const GITHUB_API_TIMEOUT_MS = 15000;
const DOWNLOAD_TIMEOUT_MS = 60000;
const MAX_GITHUB_RETRIES = 3;
const MAX_DOWNLOAD_REDIRECTS = 5;
// Add-Type compiles the P/Invoke shim fresh in every new powershell.exe
// process (no cross-process cache) -- generous on purpose. This only runs
// from preflight(), never a hot path, and already sits next to a GitHub
// network round-trip that takes longer than this on a bad connection.
const EXE_DELETE_PROBE_TIMEOUT_MS = 8000;
// Short on purpose: this is a HEAD reachability check, not a real download
// wait. A slow-but-working connection should time out into "inconclusive"
// (null) well before an operator would call the panel itself hung.
const DOWNLOAD_HOST_PROBE_TIMEOUT_MS = 8000;

// The root-owned home of install-linux-service.sh and the unit template it
// installs (docs/install/linux.md, Phase 6). Root must never run the copies
// inside the panel folder: the service account can rewrite them.
export const LINUX_SERVICE_INSTALLER_PATH =
  "/usr/local/lib/zomboid-panel/install-linux-service.sh";

// What the panel tells an operator to do to load a newer systemd unit after
// an update, or after the launcher swap below fails. It never names a file
// in the panel folder: the service account can rewrite those, and it can
// also make that swap fail on purpose to get this line logged, so a
// `sudo <panel folder>/install-linux-service.sh` here was root escalation
// (security sweep 2026-10-04, DOCKER-1 residual). The two files come from a
// release archive the operator downloaded and extracted as their own user,
// same as docs/install/linux.md Phase 6.
export function linuxServiceReinstallGuidance(exeDir) {
  const trustedDir = path.posix.dirname(LINUX_SERVICE_INSTALLER_PATH);
  return (
    "To load a newer systemd unit, download this release's archive yourself, extract it as your own user, " +
    `and copy install-linux-service.sh and zomboid-panel.service from there (never from ${exeDir}) ` +
    `to ${trustedDir}, then run: sudo ${LINUX_SERVICE_INSTALLER_PATH} --enable (docs/install/linux.md).`
  );
}

export function getPanelFolderPermissionGuidance(platform, detail) {
  const prefix = `Panel folder is not writable by this process: ${detail}.`;
  if (platform === "win32") {
    return `${prefix} Try running as Administrator, or move the panel out of a protected folder.`;
  }
  if (platform === "linux") {
    return `${prefix} Check that the panel service user owns the installation directory and can write to it.`;
  }
  return `${prefix} Check the installation directory permissions for the account running the panel.`;
}

// A Linux install whose loaded systemd unit predates KillMode=process (or
// whose launcher predates start.sh's own process-group isolation) reads as
// "at risk": a panel restart signals the whole cgroup, which can also kill
// every running game server. PANEL_SUPERVISOR_V/PANEL_PRESERVE_GAME_SERVERS
// are set by the NEW start.sh only, so their absence under an orchestrator
// means the OLD unit/launcher shape is still the one actually loaded —
// see remediationCommand below for what an operator does about it.
export function getRestartAssessment({
  platform = process.platform,
  packaged = typeof process.pkg !== "undefined",
  environment = process.env,
  launcherProtected =
    environment.PANEL_SUPERVISOR_V === "2" &&
    environment.PANEL_PRESERVE_GAME_SERVERS === "1",
} = {}) {
  const orchestrated = Boolean(
    environment.INVOCATION_ID || environment.NOTIFY_SOCKET || environment.RC_SVCNAME,
  );

  if (!packaged) {
    return {
      gameServers: "unknown",
      requiresConfirmation: true,
      reason: "development-runtime",
    };
  }
  if (platform === "win32") {
    return {
      gameServers: "preserved",
      requiresConfirmation: false,
      reason: "detached-windows-process",
    };
  }
  if (platform === "linux" && orchestrated && launcherProtected) {
    return {
      gameServers: "preserved",
      requiresConfirmation: false,
      reason: "isolated-linux-supervisor",
    };
  }
  if (platform === "linux" && orchestrated) {
    return {
      gameServers: "at-risk",
      requiresConfirmation: true,
      reason: "service-cgroup-may-stop-children",
      // install-linux-service.sh is idempotent (no-ops if the unit already
      // matches) and never invokes sudo itself. This names the root-owned
      // copy docs/install/linux.md has the operator keep outside the panel
      // folder, never the copy next to the binary: the service account can
      // rewrite that one, and root running it would hand that account root.
      remediationCommand: `sudo ${LINUX_SERVICE_INSTALLER_PATH} --enable`,
    };
  }
  return {
    gameServers: platform === "linux" ? "preserved" : "unknown",
    requiresConfirmation: platform !== "linux",
    reason: platform === "linux" ? "detached-linux-process" : "unknown-runtime",
  };
}

// "In dev mode, pull the latest code with git" is only true for a real git
// checkout run with plain `node server/index.js`. Someone running the
// published Docker image has no checkout to pull — the correct next step is
// to pull and recreate the image via Compose.
export function getDevModeUpgradeInstruction(containerized = isContainerized()) {
  return containerized
    ? "Pull the newer image and recreate the container: docker compose pull && docker compose up -d."
    : "In dev mode, pull the latest code with git.";
}

function addPreflightMessage(messages, details, key, params, fallback) {
  messages.push(fallback);
  details.push({ key, params });
}

export function createUpdateDataBackup(dataPaths, version, fsModule = fs) {
  const dbPath = dataPaths?.dbPath;
  if (!dbPath || !fsModule.existsSync(dbPath)) return null;
  const safeVersion = String(version || "unknown").replace(/[^a-zA-Z0-9._-]/g, "_");
  const baseBackupPath = `${dbPath}.pre-update-${safeVersion}-${Date.now()}`;
  // Same collision-suffix convention as every other timestamp-named backup
  // in this codebase (configBackup.js, autoExportPlayer, world backups,
  // the pre-import snapshot). Date.now() is millisecond-resolution, and
  // this function's only caller (POST /api/panel/restart, server/index.js)
  // runs it BEFORE checker.isApplying is set -- a double-submit of that
  // request (the exact trigger already guarded against for the pre-import
  // snapshot elsewhere in this codebase) can reach this twice before either
  // request's copy completes, computing the identical path both times. The
  // second renameSync would otherwise silently replace the first snapshot.
  let backupPath = baseBackupPath;
  for (let collision = 2; fsModule.existsSync(backupPath); collision++) {
    backupPath = `${baseBackupPath}-${collision}`;
  }
  const tempPath = `${backupPath}.tmp`;
  fsModule.copyFileSync(dbPath, tempPath);
  restrictSecretFileSync(tempPath); // Windows: a copy takes its folder's ACL
  try {
    fsModule.renameSync(tempPath, backupPath);
  } catch (error) {
    try { fsModule.unlinkSync(tempPath); } catch { /* best effort */ }
    throw error;
  }
  return backupPath;
}

/**
 * Restore db.json from a pre-update snapshot (see createUpdateDataBackup()
 * above) after a rollback that can only be needed on ONE path: the update
 * bundle journal's version-mismatch rollback (updateBundle.js's
 * acknowledgeUpdateBundle()), which fires AFTER the new binary has already
 * completed its own startup -- including any database migration -- and
 * only rolls the BINARY and CLIENT back. Without this, that rollback is a
 * half-rollback: the previous binary running against a database the NEW
 * version already migrated. The bundle-transaction's OWN mid-apply rollback
 * (applyUpdateBundle() failing before the new binary ever ran) never needs
 * this -- nothing could have touched the database yet at that point.
 *
 * Returns false (never throws for a missing/absent backup -- that's the
 * caller's own thing to log, not this function's) when there is nothing to
 * restore. Propagates a real copy failure so the caller can tell the two
 * apart.
 */
export function restorePreUpdateDataBackup(dataPaths, backupPath, fsModule = fs) {
  const dbPath = dataPaths?.dbPath;
  if (!dbPath || !backupPath || !fsModule.existsSync(backupPath)) return false;
  // Same shape as createUpdateDataBackup() above: copy to a temp name first,
  // then rename into place, instead of overwriting dbPath directly. A direct
  // copyFileSync(backupPath, dbPath) has no atomicity -- a crash or kill
  // partway through leaves dbPath half-written, and the OLD binary this
  // restore exists to hand back to (see server/index.js's version-mismatch
  // catch, which calls this right before its own process exits) would find
  // an unparsable database on its very next startup. The rename makes dbPath
  // always either the pre-restore content or the fully-restored snapshot,
  // never a partial file.
  const tempPath = `${dbPath}.restoring-${process.pid}`;
  fsModule.copyFileSync(backupPath, tempPath);
  try {
    fsModule.renameSync(tempPath, dbPath);
  } catch (error) {
    try { fsModule.unlinkSync(tempPath); } catch { /* best effort */ }
    throw error;
  }
  return true;
}

export function validateReleaseManifest(
  manifest,
  expectedVersion,
  artifactName,
  artifactHash,
) {
  if (!manifest || typeof manifest !== "object") {
    return "Release archive does not contain a valid release manifest.";
  }
  if (manifest.version !== expectedVersion) {
    return `Release archive version ${manifest.version || "unknown"} does not match release v${expectedVersion}.`;
  }
  if (!artifactName) return null;

  const artifact = Array.isArray(manifest.artifacts)
    ? manifest.artifacts.find((candidate) => candidate?.file === artifactName)
    : null;
  if (!artifact) {
    return `Release manifest is missing the ${artifactName} artifact.`;
  }
  if (
    artifactHash &&
    String(artifact.sha256).toLowerCase() !== artifactHash.toLowerCase()
  ) {
    return `Release manifest checksum does not match downloaded ${artifactName}.`;
  }
  return null;
}

// The parts of the update status that describe this host rather than the
// update: the helper's apply log (it quotes install paths), the panel folder
// and the staged binary's path. GET /api/panel/update-apply-log needs
// panel.settings for exactly that content, so update-status (polled by every
// role for the Dashboard and Layout badges) and the panel:updateApplyFailed
// broadcast drop them for everyone else (#193). Pure; never mutates.
export function redactApplyResult(result) {
  if (!result || typeof result !== "object") return result ?? null;
  const { helperLog: _helperLog, panelFolder: _panelFolder, ...rest } = result;
  return rest;
}

// SECURITY (2026-10-05, H4): lastError too. It is a raw err.message, and a
// failed download or staging quotes the staged binary's or the panel
// folder's path in it (EACCES/ENOSPC/EBUSY on <panel folder>\...).
export function redactUpdateStatus(status) {
  if (!status || typeof status !== "object") return status;
  const redacted = { ...status };
  if (redacted.stagedUpdate) redacted.stagedUpdate = { version: redacted.stagedUpdate.version };
  if (redacted.lastApplyResult) redacted.lastApplyResult = redactApplyResult(redacted.lastApplyResult);
  if (typeof redacted.lastError === "string" && redacted.lastError) {
    redacted.lastError = sanitizeError(redacted.lastError);
  }
  return redacted;
}

export class PanelUpdateChecker {
  constructor(io) {
    this.io = io;
    this.checkInterval = null;
    this.initialTimeout = null;
    this.latestRelease = null;
    this.currentVersion = null;
    this.updateAvailable = false;
    this.isChecking = false;
    this.isDownloading = false;
    this.downloadProgress = 0;
    this.lastCheck = null;
    this.lastError = null;
    this.dockerUpdateProxy = new DockerUpdateProxy();
    this.dockerUpdateJob = new DockerUpdateJob();
    this.controllerStatus = null;
    // Set when a Windows apply helper has been spawned (or Linux apply has
    // started). Prevents a second concurrent /api/panel/restart from
    // spawning a second helper that would race for the staged file.
    this.isApplying = false;
    // panel-update-download-temp-path-is-per-process-not-per-call,
    // 2026-09-10: monotonic per-process counter, incremented once per
    // downloadAndStageUpdate() call, so its temp paths are per-CALL, not
    // merely per-process (see nextPartialCallId() below for why
    // process.pid alone wasn't enough). NOT a bare timestamp -- two calls
    // landing in the same millisecond is real, not theoretical (two files
    // with an identical fs birthtime, same night, same real Windows disk,
    // in an unrelated part of this codebase).
    this._downloadAttemptSeq = 0;
  }

  // A fresh id for this attempt's temp files: process.pid alone is stable
  // for the whole process lifetime, so a failed download followed by an
  // operator retry (same process, no restart) reused the exact same
  // tmpDownloadPath/tmpClientArchivePath. That let the FIRST attempt's own
  // deferred cleanup (downloadFile()'s fail(): the destroyed write
  // stream's "close" event fires the actual unlink, arbitrarily later --
  // see its own comment for why the unlink can't happen immediately) land
  // on the SECOND attempt's actively-writing file, if that deferred close
  // happened to arrive mid-retry. Appending a monotonic counter makes each
  // call's id unique regardless of how long the previous attempt's
  // cleanup takes to actually fire. cleanupOrphanPartials()'s own patterns
  // are updated to match this shape in the same commit -- see its comment
  // for why that pairing is not optional.
  nextPartialCallId() {
    this._downloadAttemptSeq += 1;
    return `${process.pid}-${this._downloadAttemptSeq}`;
  }

  /**
   * Start the panel update checker
   */
  async start(currentVersion) {
    this.currentVersion = currentVersion || "0.0.0";
    log.info(`Panel update checker started (current: v${this.currentVersion})`);

    // Load persisted staged-version cache BEFORE reconcile so the banner
    // reports the correct staged version even if `latestRelease` has drifted.
    await this.loadStagedVersionCache();

    // Confirm or report on any update that was pending from a previous run.
    // This runs once at startup so the client can see a success/failure banner.
    try {
      await this.reconcilePendingUpdate();
    } catch (err) {
      log.warn(`Could not reconcile pending panel update: ${err.message}`);
    }

    // Legacy Windows applies may leave helper scripts in the runtime temp
    // directory. Keep the last few logs for post-mortem debugging and remove
    // older ones so they do not accumulate forever on long-running installs.
    try {
      this.cleanupOldHelperArtifacts();
    } catch (err) {
      log.debug(`Helper artifact cleanup failed: ${err.message}`);
    }

    // Sweep orphan .partial.* files left over from downloads that were
    // killed mid-stream (panel crashed, machine rebooted, etc). These are
    // safe to delete: a real .partial belonging to an in-progress download
    // would be inside our own process — we just started up, so nothing is
    // in-progress yet.
    try {
      this.cleanupOrphanPartials();
    } catch (err) {
      log.debug(`Orphan partial cleanup failed: ${err.message}`);
    }

    // Sweep orphaned client-staging directories a rollback left behind on
    // either platform (see cleanupOrphanStagedClientDirs()'s own comment).
    // Runs after reconcilePendingUpdate() above, so any journal state that
    // reconciliation itself changes on this same boot is what gets read.
    try {
      this.cleanupOrphanStagedClientDirs();
    } catch (err) {
      log.debug(`Orphan staged client-dir cleanup failed: ${err.message}`);
    }

    // Initial check after 30 seconds
    this.initialTimeout = setTimeout(() => this.checkForUpdate(), 30000);

    // Periodic checks
    this.checkInterval = setInterval(
      () => this.checkForUpdate(),
      CHECK_INTERVAL_MS,
    );
  }

  /**
   * Stop the checker
   */
  stop() {
    if (this.initialTimeout) {
      clearTimeout(this.initialTimeout);
      this.initialTimeout = null;
    }
    if (this.checkInterval) {
      clearInterval(this.checkInterval);
      this.checkInterval = null;
    }
  }

  /**
   * Check GitHub for the latest release
   */
  async checkForUpdate() {
    if (this.isChecking) return this.getStatus();
    this.isChecking = true;
    this.lastCheck = new Date().toISOString();

    try {
      const release = await this.fetchLatestRelease();
      if (!release) {
        this.lastError = null;
        this.isChecking = false;
        return this.getStatus();
      }

      const releaseVersion = this.extractVersion(release.tag_name);
      if (!releaseVersion) {
        throw new Error(
          "Latest GitHub release is missing a valid version tag.",
        );
      }

      this.latestRelease = {
        version: releaseVersion,
        tag: release.tag_name,
        name:
          typeof release.name === "string" ? release.name : release.tag_name,
        body: typeof release.body === "string" ? release.body : "",
        publishedAt: release.published_at || null,
        htmlUrl: release.html_url || null,
        assets: (release.assets || []).map((a) => ({
          name: a.name,
          size: a.size,
          downloadUrl: a.browser_download_url,
        })),
      };

      this.updateAvailable = this.isNewer(
        this.latestRelease.version,
        this.currentVersion,
      );
      this.lastError = null;

      if (this.updateAvailable) {
        log.info(
          `Panel update available: v${this.currentVersion} → v${this.latestRelease.version}`,
        );
        this.io?.emit("panel:updateAvailable", {
          currentVersion: this.currentVersion,
          latestVersion: this.latestRelease.version,
          releaseUrl: this.latestRelease.htmlUrl,
        });
      } else {
        log.debug(`Panel is up to date (v${this.currentVersion})`);
      }
    } catch (error) {
      this.lastError = error.message;
      log.warn(`Panel update check failed: ${error.message}`);
    } finally {
      this.isChecking = false;
    }

    return this.getStatus();
  }

  /**
   * Fetch the latest release from GitHub API
   */
  fetchLatestRelease() {
    return this.requestGitHubReleaseWithRetry();
  }

  async requestGitHubReleaseWithRetry() {
    let lastError = null;

    for (let attempt = 1; attempt <= MAX_GITHUB_RETRIES; attempt += 1) {
      try {
        return await this.fetchLatestReleaseOnce();
      } catch (error) {
        lastError = error;
        if (
          !this.isRetryableGitHubError(error) ||
          attempt === MAX_GITHUB_RETRIES
        ) {
          break;
        }

        const backoffMs = attempt * 1000;
        log.warn(
          `Panel update check attempt ${attempt} failed (${error.message}). Retrying in ${backoffMs}ms...`,
        );
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
      }
    }

    throw lastError || new Error("Unknown GitHub update check failure");
  }

  fetchLatestReleaseOnce() {
    return new Promise((resolve, reject) => {
      const options = {
        hostname: "api.github.com",
        path: `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`,
        headers: {
          "User-Agent": `ZomboidControlPanel/${this.currentVersion}`,
          Accept: "application/vnd.github.v3+json",
        },
      };

      const req = https.get(options, (res) => {
        // Both branches below only ever resolve/reject from res's own
        // "data"/"end" events -- if the connection dies mid-body-read (the
        // response already exists, only its body is incomplete) in a way
        // Node surfaces on `res` rather than re-propagating to `req`'s own
        // "error" listener below, neither branch's "end" fires and this
        // promise never settles. checkForUpdate()'s try/finally only resets
        // isChecking once its `await` on this actually settles, so an
        // unsettled promise here latches isChecking true forever and no
        // later scheduled check ever runs. Settling is idempotent (a
        // Promise only honors its first resolve/reject), so this is safe to
        // wire unconditionally alongside the two branches' own resolve/reject
        // calls without an extra guard flag.
        res.on("error", reject);
        res.on("aborted", () => reject(new Error("GitHub response aborted")));

        const statusCode = res.statusCode || 0;

        if (statusCode === 404) {
          // continuous-bug-hunt, 2026-09-18 (update-check-truth round): this
          // used to resolve(null) on ANY 404, unconditionally, on the
          // assumption that api.github.com only ever returns 404 here for
          // "this repo genuinely has no releases yet" -- a real, legitimate
          // state early in a fork's life that checkForUpdate() correctly
          // treats as "nothing to compare against, not an error" (clears
          // lastError, no exception). But nothing here actually confirmed
          // the response WAS from api.github.com's own release-lookup logic
          // rather than some other 404 that merely arrived with that status
          // code -- a captive portal, an SSL-inspecting corporate proxy, a
          // misconfigured DNS override, or GitHub itself briefly serving an
          // unrelated error page all produce a plain 404 too, and every one
          // of those got silently reported as "checked, nothing new" with
          // lastError cleared -- the exact "failed fetch shown as up to
          // date" this file otherwise goes out of its way to avoid for
          // every OTHER non-200 status just below. GitHub's real "no
          // releases" 404 has a specific, documented JSON body shape
          // ({"message":"Not Found","documentation_url":...}); anything
          // else on a 404 is treated as a genuine failure instead, same as
          // every other unexpected status.
          let notFoundBody = "";
          res.on("data", (chunk) => {
            notFoundBody += chunk.toString();
            if (notFoundBody.length > 4096) notFoundBody = notFoundBody.slice(0, 4096);
          });
          res.on("end", () => {
            let looksLikeGitHubNotFound = false;
            try {
              const parsed = JSON.parse(notFoundBody);
              looksLikeGitHubNotFound =
                parsed &&
                typeof parsed === "object" &&
                typeof parsed.message === "string" &&
                parsed.message.toLowerCase().includes("not found");
            } catch {
              looksLikeGitHubNotFound = false;
            }
            if (looksLikeGitHubNotFound) {
              resolve(null);
              return;
            }
            const err = new Error(
              "GitHub API returned 404 for an unexpected reason (not a normal 'no releases published' response) -- check network/proxy configuration",
            );
            err.statusCode = 404;
            reject(err);
          });
          return;
        }

        if (statusCode !== 200) {
          let body = "";
          res.on("data", (chunk) => {
            body += chunk.toString();
            if (body.length > 4096) body = body.slice(0, 4096);
          });
          res.on("end", () => {
            const err = new Error(
              statusCode === 403
                ? "GitHub API rate limited"
                : `GitHub API returned ${statusCode}`,
            );
            err.statusCode = statusCode;
            if (body.includes("rate limit")) {
              err.rateLimited = true;
            }
            reject(err);
          });
          return;
        }

        let data = "";
        res.on("data", (chunk) => {
          data += chunk.toString();
        });
        res.on("end", () => {
          try {
            const parsed = JSON.parse(data);
            if (!parsed || typeof parsed !== "object") {
              throw new Error("Invalid GitHub release payload");
            }
            resolve(parsed);
          } catch (_) {
            reject(new Error("Failed to parse GitHub response"));
          }
        });
      });

      req.on("error", reject);
      req.setTimeout(GITHUB_API_TIMEOUT_MS, () => {
        const timeoutError = new Error("GitHub API timeout");
        timeoutError.code = "ETIMEDOUT";
        req.destroy(timeoutError);
      });
    });
  }

  isRetryableGitHubError(error) {
    const statusCode = error?.statusCode;
    const code = error?.code;
    if ([408, 429, 500, 502, 503, 504].includes(statusCode)) return true;
    if (
      code &&
      ["ETIMEDOUT", "ECONNRESET", "EAI_AGAIN", "ENOTFOUND"].includes(code)
    )
      return true;
    return Boolean(error?.rateLimited);
  }

  extractVersion(tag) {
    if (typeof tag !== "string") return null;
    const match = tag.match(/(\d+)\.(\d+)\.(\d+)(?:\.(\d+))?/);
    if (!match) return null;
    return match[4]
      ? `${match[1]}.${match[2]}.${match[3]}.${match[4]}`
      : `${match[1]}.${match[2]}.${match[3]}`;
  }

  /**
   * Compare semver-ish versions (supports 3 or 4 parts). Returns true if latest > current.
   */
  isNewer(latest, current) {
    const normalize = (v) => {
      const match = v.match(/(\d+)\.(\d+)\.(\d+)(?:\.(\d+))?/);
      if (!match) return [0, 0, 0, 0];
      return [
        parseInt(match[1]),
        parseInt(match[2]),
        parseInt(match[3]),
        parseInt(match[4] || "0"),
      ];
    };

    const [lMajor, lMinor, lPatch, lHotfix] = normalize(latest);
    const [cMajor, cMinor, cPatch, cHotfix] = normalize(current);

    if (lMajor !== cMajor) return lMajor > cMajor;
    if (lMinor !== cMinor) return lMinor > cMinor;
    if (lPatch !== cPatch) return lPatch > cPatch;
    return lHotfix > cHotfix;
  }

  /**
   * The refusal downloadUpdate() would return right now before it does any
   * work, or null when none applies. The Docker update route asks first, so
   * it never saves and stops the game server for an update that is then
   * refused (an update that is no longer available, a download or an apply
   * already under way).
   */
  getDownloadRefusal() {
    if (this.isDownloading) {
      // See "Should the download request be held open at all?" (Pam's
      // 0924a187, god-dispatched 2026-09-07): POST /panel/update-download
      // still blocks the whole HTTP request for the full transfer today, so
      // this branch is reachable only from a second, overlapping click. The
      // client is not wired to treat this as "still going" yet -- that's a
      // client-contract change for whoever picks up the fire-and-poll
      // redesign, not something to do unilaterally from this side. What IS
      // safe to add here, additively, without changing any existing field:
      // downloadProgress, so a retry click at least carries live progress
      // instead of a bare "already in progress" the client can only treat
      // as an error today.
      return {
        success: false,
        error: "Download already in progress",
        code: "already_downloading",
        downloadProgress: this.downloadProgress,
      };
    }
    if (this.isApplying || this.dockerUpdateJob.active) {
      // Refuse to start a new download while a helper is mid-apply — that
      // could overwrite the staged file the helper is about to rename.
      return {
        success: false,
        error: "An update apply is already in progress",
        code: "apply_in_progress",
      };
    }
    if (!this.updateAvailable || !this.latestRelease) {
      return {
        success: false,
        error: "No update available",
        code: "no_update",
      };
    }
    return null;
  }

  /**
   * Starts a Docker update that stops nothing until the new image is ready
   * (the controller must have answered canPrepare). `stopServer` is called
   * then; see DockerUpdateJob. Returns at once.
   */
  startDockerUpdate(stopServer) {
    const refusal = this.getDownloadRefusal();
    if (refusal) return refusal;
    const { version } = this.latestRelease;
    this.lastError = null;
    void this.dockerUpdateJob.start({ proxy: this.dockerUpdateProxy, version, stopServer });
    return { success: true, preparing: true, message: `Preparing the Docker update to v${version}` };
  }

  /**
   * The Docker update that is under way or that ended last, or null: this
   * panel's own while it has one, else what the controller says. A panel that
   * came back after the swap, or after a rollback, only has the latter.
   */
  async getDockerUpdate() {
    if (!this.dockerUpdateProxy.enabled) return null;
    if (this.dockerUpdateJob.state) return this.dockerUpdateJob.state;
    // Several open pages ask every few seconds: one question for all.
    if (!this.controllerStatus || Date.now() - this.controllerStatus.at > 2000) {
      this.controllerStatus = {
        at: Date.now(),
        answer: this.dockerUpdateProxy.readStatus().catch(() => null),
      };
    }
    return describeControllerStatus(await this.controllerStatus.answer, this.currentVersion);
  }

  /**
   * Download the update binary and prepare for restart
   */
  async downloadUpdate() {
    const refusal = this.getDownloadRefusal();
    if (refusal) return refusal;

    // Claim the guard NOW, before the first `await` below, not after it.
    // preflight() is async (real disk/permission checks), so the old code
    // left a TOCTOU window open from here until whichever branch first set
    // isDownloading further down: a second call arriving during that await
    // sees isDownloading still false and passes this same guard too.
    // Confirmed reachable, not theoretical: two near-simultaneous downloadUpdate()
    // calls (e.g. a double-click) both got past the guard and both proceeded
    // into asset lookup / the real download in a repro. Both downloads would
    // still land on DIFFERENT temp paths since 2026-09-10 (each call gets its
    // own id from nextPartialCallId() -- see its own comment), but two
    // uncoordinated downloads sharing one `isDownloading`/`downloadProgress`
    // state and both racing to stage over the same stagedPath is still worth
    // rejecting outright, not just no-longer-corrupting-a-single-file. Every
    // return below that does NOT go on to actually download resets
    // isDownloading before returning, mirroring the finally-based reset the
    // real download itself already used only for its own errors.
    this.isDownloading = true;

    // Preflight gates the download — we refuse to stage anything if we already
    // know the apply step will fail (no write permission, no disk space, etc).
    const pre = await this.preflight();
    if (!pre.ok) {
      this.isDownloading = false;
      return {
        success: false,
        error: pre.blockers[0] || "Preflight check failed",
        preflight: pre,
      };
    }

    if (this.dockerUpdateProxy.enabled) {
      const version = this.latestRelease.version;
      try {
        return await this.dockerUpdateProxy.apply(version);
      } catch (error) {
        this.lastError = error.message;
        return { success: false, error: error.message };
      } finally {
        this.isDownloading = false;
      }
    }

    const isWindows = process.platform === "win32";
    const isPackaged = typeof process.pkg !== "undefined";

    if (!isPackaged) {
      this.isDownloading = false;
      return {
        success: false,
        error: `Self-update is only available for standalone exe/binary builds. ${getDevModeUpgradeInstruction()}`,
      };
    }

    // Stage the executable separately and refresh client/dist from the matching
    // archive. Standalone builds serve that directory beside the binary.
    //
    // Captured together with `asset`/`clientArchive` below, synchronously and
    // before any further `await` -- this download can run for a real amount
    // of time (two file downloads, two checksum verifications, an archive
    // extraction), and checkForUpdate() can land during any of it, on its own
    // periodic 6-hour timer or a manual "Check for Updates" click. It
    // reassigns `this.latestRelease` wholesale to a new object, so re-reading
    // `this.latestRelease.version` afterward (as this code used to, several
    // times, further down) can observe a DIFFERENT release than the one
    // whose binary/archive were actually downloaded and verified in this
    // call.
    //
    // Traced, not assumed: stageClientDist() has its own internal read of
    // this same field, checked against the staged archive's real
    // manifest.version -- a race landing before that point gets caught
    // there (a loud, if confusingly-worded, "version does not match"
    // failure) rather than silently mislabeling anything, and there is no
    // `await` between that check and this function's own journal-write, so
    // the persisted `stageUpdateBundle({ version: ... })` and
    // `_stagedVersionCache` were already effectively protected by that
    // combination -- fragile protection, though, since it depends on no
    // future edit ever adding an `await` in that stretch. What is NOT
    // protected, confirmed via panelUpdateDownloadVersionRace.test.js: every
    // read of `this.latestRelease.version` AFTER the `await setSetting(...)`
    // a few lines below that persists the staged version -- the "staged at
    // ..." log line, the `panel:updateReady` socket emit the client renders
    // as a toast, and this call's own returned success `message`. A race
    // landing in that specific window used to make the panel tell the
    // operator "Update to v1.2.0 downloaded" for a binary that was actually
    // v1.1.0. `targetVersion` pins every one of these to the exact release
    // `asset`/`clientArchive` were resolved from, removing the reliance on
    // the no-intervening-await invariant for the persisted values and fixing
    // the genuinely reachable message/log/emit staleness outright.
    const targetVersion = this.latestRelease.version;
    // The release object itself, for the same reason: the checksum and
    // manifest checks below must read checksums.txt from the release these
    // files came from, not from whatever a background check put in
    // this.latestRelease meanwhile (that failed a valid download as
    // "corrupted or tampered").
    const targetRelease = this.latestRelease;
    const assetName = isWindows
      ? "ZomboidControlPanel.exe"
      : "ZomboidControlPanel";
    const isArchive = (name) => /\.(zip|tar\.gz|tgz|7z|rar)$/i.test(name || "");

    let asset = this.latestRelease.assets.find((a) => a.name === assetName);
    if (!asset) {
      // Conservative fallback: require the raw extension/shape and exclude archives.
      if (isWindows) {
        asset = this.latestRelease.assets.find(
          (a) => /\.exe$/i.test(a.name) && !isArchive(a.name),
        );
      } else {
        asset = this.latestRelease.assets.find(
          (a) =>
            !isArchive(a.name) &&
            !/\.exe$/i.test(a.name) &&
            a.name.toLowerCase().includes("linux"),
        );
      }
    }

    if (!asset) {
      this.isDownloading = false;
      return {
        success: false,
        error: `No ${isWindows ? "Windows" : "Linux"} binary found in release (looked for ${assetName})`,
      };
    }

    const archiveName = isWindows
      ? "ZomboidControlPanel-windows.zip"
      : "ZomboidControlPanel-linux.tar.gz";
    const clientArchive = this.latestRelease.assets.find(
      (candidate) => candidate.name === archiveName,
    );
    if (!clientArchive) {
      this.isDownloading = false;
      return {
        success: false,
        error: `Release is missing ${archiveName}, required to update the web interface safely.`,
      };
    }

    this.downloadProgress = 0;
    this.lastError = null;

    const exePath = process.execPath;
    const exeDir = path.dirname(exePath);
    // Since v1.0.17 the apply helper launches the staged file in place (no
    // rename) so AV never sees a fresh write at the canonical .exe path. That
    // means the *currently running* process may itself be a staged file
    // (ends in .new or .new2). We must stage into a slot that is NOT the file
    // we're running from, otherwise we'd try to overwrite our own binary.
    const stagedPath = this.getStageSlotPath();
    // panel-update-download-temp-path-is-per-process-not-per-call,
    // 2026-09-10: was `.partial.${process.pid}` alone -- stable for the
    // whole process, so a failed download followed by an operator retry
    // (same process, no restart) reused the identical temp path, letting
    // the FIRST attempt's own deferred cleanup unlink the SECOND attempt's
    // actively-writing file. See nextPartialCallId()'s own comment for the
    // full mechanism. Both temp paths share one call id -- they're always
    // created and cleaned up together within a single downloadAndStageUpdate()
    // call, so there's no reason to burn two counter values on one attempt.
    const partialCallId = this.nextPartialCallId();
    const tmpDownloadPath = `${stagedPath}.partial.${partialCallId}`;
    const clientArchiveExtension = isWindows ? ".zip" : ".tar.gz";
    const tmpClientArchivePath = path.join(
      exeDir,
      `.client-dist-${targetVersion}.partial.${partialCallId}${clientArchiveExtension}`,
    );
    let incomingClientPath = null;

    try {
      // 2026-08-29: the pre-update database snapshot used to be taken HERE,
      // at download/stage time. That was correct back when download and
      // apply were one atomic user action -- taking it right before that
      // one action began WAS taking it right before the destructive step.
      // The bundle-journal rewrite decoupled the two: an operator can
      // download/stage now and click "Restart and Apply" hours or days
      // later, making a download-time snapshot stale by the time it would
      // actually matter (it would be missing every operator-state change
      // made in between). The snapshot is now taken in server/index.js's
      // POST /api/panel/restart, immediately before either platform's
      // actual destructive apply step -- see createUpdateDataBackup()'s own
      // call site there for why.
      log.info(
        `Downloading update: ${asset.name} (${(asset.size / 1024 / 1024).toFixed(1)} MB)`,
      );
      this.io?.emit("panel:downloadProgress", {
        progress: 0,
        status: "downloading",
      });

      // Clear any prior staged file so we always download fresh
      try {
        if (fs.existsSync(tmpDownloadPath)) fs.unlinkSync(tmpDownloadPath);
      } catch (cleanErr) {
        log.debug(`Failed to clean partial file: ${cleanErr.message}`);
      }

      await this.downloadFile(asset.downloadUrl, tmpDownloadPath, asset.size);

      log.info("Download complete, staging update...");
      this.io?.emit("panel:downloadProgress", {
        progress: 100,
        status: "preparing",
      });

      // Cryptographic integrity check against the published checksums.txt.
      // Size + magic bytes already ruled out HTML error pages and wrong-asset
      // confusion. SHA256 additionally rules out silent corruption in transit
      // and supply-chain tampering on the mirror edge. Older releases may not
      // ship checksums.txt — treat that as a warning, not a failure.
      try {
        const verified = await this.verifyChecksum(
          tmpDownloadPath,
          asset.name,
          targetRelease,
        );
        if (verified === false) {
          throw new Error(
            "SHA256 checksum mismatch — download corrupted or tampered with",
          );
        }
        if (verified === null) {
          // Fail CLOSED, not open: a release with no checksums.txt (or no
          // entry for this asset) could be a tampered/mis-published release,
          // and integrity would otherwise rest entirely on the GitHub
          // account + TLS. release.ps1 always publishes checksums.txt, so a
          // release missing it is unexpected and should not be auto-applied.
          throw new Error(
            `Release v${targetVersion} does not publish a checksums.txt entry for ${asset.name} — refusing to apply an unverified update`,
          );
        }
        log.info(`SHA256 verified against release checksums.txt`);
      } catch (verifyErr) {
        // Any thrown error from verifyChecksum is a hard stop: either the
        // checksum mismatched or the verification logic failed fatally.
        try {
          fs.unlinkSync(tmpDownloadPath);
        } catch {
          /* best effort */
        }
        throw verifyErr;
      }

      await this.downloadFile(
        clientArchive.downloadUrl,
        tmpClientArchivePath,
        clientArchive.size,
        "archive",
      );
      const archiveVerified = await this.verifyChecksum(
        tmpClientArchivePath,
        clientArchive.name,
        targetRelease,
      );
      if (archiveVerified !== true) {
        throw new Error(
          `Could not verify ${clientArchive.name}; refusing to replace the web interface`,
        );
      }
      const stagedClient = await this.stageClientDist(
        tmpClientArchivePath,
        isWindows,
        tmpDownloadPath,
        asset.name,
        targetVersion,
      );
      incomingClientPath = stagedClient.incomingClientPath;
      fs.unlinkSync(tmpClientArchivePath);

      // Promote .partial → .new atomically. If a stale .new exists, drop it first.
      try {
        if (fs.existsSync(stagedPath)) fs.unlinkSync(stagedPath);
      } catch (cleanErr) {
        log.debug(`Failed to clean stale staged file: ${cleanErr.message}`);
      }
      fs.renameSync(tmpDownloadPath, stagedPath);

      if (!isWindows) {
        try {
          fs.chmodSync(stagedPath, 0o755);
        } catch (chmodErr) {
          log.warn(`Could not chmod staged binary: ${chmodErr.message}`);
        }
      }

      const exeBasePath = this.getExeBasePath();
      const journalPath = stageUpdateBundle({
        installDir: exeDir,
        version: targetVersion,
        binaryPath: exeBasePath,
        stagedBinaryPath: stagedPath,
        liveClientPath: path.join(exeDir, "client", "dist"),
        incomingClientPath,
        metadata: stagedClient.metadata,
      });
      fs.rmSync(incomingClientPath, { recursive: true, force: true });
      incomingClientPath = null;

      // NOTE: We intentionally do NOT set `pendingPanelUpdate` here. That
      // setting is the "we actually committed to apply this" marker used by
      // reconcilePendingUpdate() on next boot. Setting it at download time
      // would cause a false-positive "Update Failed to Apply" banner if the
      // user downloads but never clicks Restart and Apply. The restart
      // endpoint writes it right before exit instead.
      //
      // But we DO persist the staged version separately so `getStagedUpdate()`
      // can report it accurately even if `latestRelease` later refreshes to a
      // newer version between download and apply. Update the in-memory cache
      // too — without this, a background update check that publishes a newer
      // release would make `getStagedUpdate()` fall back to the fresher
      // `latestRelease.version` and misreport the version actually on disk.
      // Uses `targetVersion` (captured above, before this download's own
      // awaits), not `this.latestRelease.version` -- see targetVersion's own
      // comment for why re-reading the live field here is exactly the
      // staleness this paragraph already warns about.
      this._stagedVersionCache = targetVersion;
      // A failed apply's result (canRetryApply:false, "re-download first")
      // described the bundle this download just replaced. Left in place it
      // kept "Restart and Apply" disabled after the very re-download it asked
      // for.
      if (this.lastApplyResult?.status === "failed") {
        this.lastApplyResult = null;
      }
      try {
        await setSetting("stagedPanelUpdateVersion", targetVersion);
      } catch (persistErr) {
        log.debug(`Could not persist staged version: ${persistErr.message}`);
      }

      log.info(
        `Update to v${targetVersion} staged at ${stagedPath}. Restart to apply.`,
      );
      this.io?.emit("panel:updateReady", {
        version: targetVersion,
      });

      return {
        success: true,
        message: `Update to v${targetVersion} downloaded. Restart the panel to apply.`,
        journal: path.basename(journalPath),
      };
    } catch (error) {
      this.lastError = error.message;
      log.error(`Update download failed: ${error.message}`);
      // Clean up any partial on failure
      try {
        if (fs.existsSync(tmpDownloadPath)) fs.unlinkSync(tmpDownloadPath);
      } catch (delErr) {
        log.debug(`Failed to clean partial after error: ${delErr.message}`);
      }
      try {
        if (fs.existsSync(tmpClientArchivePath)) fs.unlinkSync(tmpClientArchivePath);
      } catch (delErr) {
        log.debug(`Failed to clean client archive after error: ${delErr.message}`);
      }
      if (incomingClientPath) {
        fs.rmSync(incomingClientPath, { recursive: true, force: true });
      }
      if (
        fs.existsSync(stagedPath) &&
        !fs.existsSync(path.join(exeDir, "update-bundle.json"))
      ) {
        fs.rmSync(stagedPath, { force: true });
      }
      // Every Updates card showed "Downloading" since the 0% event above;
      // without a closing event it stayed there after the failure. Path-free
      // message: this goes to every signed-in socket.
      this.io?.emit("panel:downloadProgress", {
        progress: this.downloadProgress,
        status: "failed",
        message: sanitizeError(error.message),
      });
      return { success: false, error: error.message, code: error.code };
    } finally {
      this.isDownloading = false;
    }
  }

  /**
   * Supervisor (Start.bat v2+) hand-off. When the panel was launched by the
   * v2 supervisor batch, we don't run an in-process helper to swap the exe
   * at all — we just drop a marker file next to the exe and exit with code
   * 75. The supervisor sees the marker (or the exit code), renames the
   * staged .new/.new2 over the canonical .exe, then relaunches the panel.
   *
   * This sidesteps every Windows failure mode of the old helper:
   *   - No detached cmd.exe child (Defender / ASR can't kill it mid-flight).
   *   - No taskkill of our own PID (no behavioral signature).
   *   - No `start "" foo.exe.new` (no broken extension association).
   *   - The swap happens BETWEEN runs of the panel, so there's no TIME_WAIT
   *     race on port 3001.
   *   - The supervisor is a plain-text .bat the user already launches —
   *     fully visible, no hidden process, no UNC redirector games.
   *
   * The marker is intentionally a plain JSON sentinel; the .bat only needs
   * to see that it exists. The payload is for human post-mortems and for
   * reconcilePendingUpdate() on the next boot.
   */
  isSupervisorAvailable() {
    return (
      process.platform === "win32" && process.env.PANEL_SUPERVISOR_V === "2"
    );
  }

  writeSupervisorMarker(staged) {
    const exeDir = path.dirname(this.getExeBasePath());
    const markerPath = path.join(exeDir, ".update-pending");
    const payload = {
      version: staged?.version || null,
      stagedFile: staged?.stagedPath ? path.basename(staged.stagedPath) : null,
      journalFile: staged?.journalPath
        ? path.basename(staged.journalPath)
        : "update-bundle.json",
      stagedAt: new Date().toISOString(),
      requestedBy: `panel-pid-${process.pid}`,
    };
    fs.writeFileSync(markerPath, JSON.stringify(payload, null, 2), {
      encoding: "utf8",
    });
    log.info(`Wrote supervisor marker: ${markerPath} (v${payload.version})`);
    return markerPath;
  }

  /**
   * Resolve the "base" exe path by stripping any .new/.new2 suffix from
   * process.execPath. After a launch-in-place apply, the running process's
   * execPath is the staged file (e.g. ...\ZomboidControlPanel.exe.new), but
   * callers that want the canonical filename for packaging lookups want the
   * non-suffixed version.
   */
  getExeBasePath() {
    return process.execPath.replace(/\.new2?$/i, "");
  }

  /**
   * Pick a staging slot (.new or .new2) that is NOT the file we're currently
   * running from. Alternates between the two slots so we never try to
   * overwrite our own binary. Windows file locks prevent that anyway, but
   * this gives the apply helper a predictable name to launch.
   */
  getStageSlotPath() {
    const base = this.getExeBasePath();
    const primary = `${base}.new`;
    const secondary = `${base}.new2`;
    const self = path.resolve(process.execPath);
    return path.resolve(primary) === self ? secondary : primary;
  }

  /**
   * Find any staged file on disk (.new or .new2) that is NOT the one we're
   * currently running from. Returns the full path, or null.
   */
  findStagedFileOnDisk() {
    const base = this.getExeBasePath();
    const selfResolved = path.resolve(process.execPath);
    const candidates = [`${base}.new`, `${base}.new2`].filter((p) => {
      try {
        return path.resolve(p) !== selfResolved && fs.existsSync(p);
      } catch {
        return false;
      }
    });
    if (!candidates.length) return null;
    // Prefer the newer file if both slots are populated.
    candidates.sort((a, b) => {
      try {
        return fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs;
      } catch {
        return 0;
      }
    });
    return candidates[0];
  }

  /**
   * Check if a downloaded-but-not-applied update is staged next to the exe.
   * Returns null if nothing is staged, or { stagedPath, exePath, version }.
   */
  getStagedUpdate() {
    if (typeof process.pkg === "undefined") return null;
    const exePath = process.execPath;
    const journalPath = path.join(
      path.dirname(this.getExeBasePath()),
      "update-bundle.json",
    );
    if (!fs.existsSync(journalPath)) return null;
    let journal;
    try {
      journal = JSON.parse(fs.readFileSync(journalPath, "utf8"));
    } catch (error) {
      log.warn(`Ignoring invalid update bundle journal: ${error.message}`);
      return null;
    }
    if (journal.phase !== "staged") return null;
    const stagedPath = journal.paths?.stagedBinary;
    if (!stagedPath || !fs.existsSync(journal.paths?.stagedClient || "")) {
      log.warn("Ignoring incomplete staged update bundle");
      return null;
    }
    let size;
    try {
      const stats = fs.statSync(stagedPath);
      size = stats.size;
      if (stats.size < 1024 * 1024) {
        // Sanity: any real build is many MB. Anything smaller is a failed download.
        log.warn(
          `Staged update at ${stagedPath} is suspiciously small (${stats.size} bytes); ignoring.`,
        );
        return null;
      }
    } catch (err) {
      log.debug(`Could not stat staged update: ${err.message}`);
      return null;
    }
    // Prefer the version we recorded at stage time. Fall back to the current
    // latestRelease if we somehow never persisted it (older builds, manual
    // file drops). Reading the setting synchronously from the in-memory DB
    // is fine — this method is called often and must stay non-async.
    let version = journal.version || this._stagedVersionCache || null;
    if (!version) version = this.latestRelease?.version || null;
    // Someone put a newer build in place by hand after this was downloaded:
    // applying it at the next restart would take the panel back.
    if (version && this.currentVersion && !this.isNewer(version, this.currentVersion)) {
      log.debug(`Ignoring staged update v${version}: already running v${this.currentVersion}`);
      return null;
    }
    return { stagedPath, exePath, version, size, journalPath, journal };
  }

  /**
   * Load the persisted staged-update version into memory. Called at start()
   * so getStagedUpdate() (sync) can surface it without a DB round-trip.
   */
  async loadStagedVersionCache() {
    try {
      this._stagedVersionCache = await getSetting("stagedPanelUpdateVersion");
    } catch (err) {
      log.debug(`Could not load staged version cache: ${err.message}`);
      this._stagedVersionCache = null;
    }
  }

  /**
   * On Windows we spawn an external helper that:
   *   1. Waits for this panel process to exit
   *   2. Launches the staged .new binary in place (no rename, AV-safe)
   *   3. Falls back to the previous .exe if staged won't start
   *
   * v1.0.21+ rewrite: the helper is a plain `.cmd` batch file written next
   * to the panel exe (not a `.ps1` in %TEMP%). Rationale:
   *   - ASR rules and Defender heuristics treat scripts in %TEMP% much more
   *     aggressively than files in the app's own install folder. In v1.0.20
   *     we saw a PS1 in TEMP get blocked BEFORE PowerShell could even load
   *     it — no log line was written at all.
   *   - cmd.exe is a first-party Windows binary that is not ASR-blockable.
   *     A plain `.cmd` has essentially no heuristic surface.
   *   - The panel install folder is the folder users/admins are most likely
   *     to have already AV-excluded.
   *
   * On Linux the caller should just overwrite the running binary directly —
   * the running process keeps its inode, and the new binary takes effect on
   * the next spawn. This helper is Windows-only.
   */
  async spawnWindowsApplyHelper() {
    if (process.platform !== "win32") {
      throw new Error("spawnWindowsApplyHelper is Windows-only");
    }
    // Guard against a second restart-and-apply landing while the first
    // helper is already running. Two helpers watching the same PID would
    // both wait, both win the wait, then race to start the staged exe.
    if (this.isApplying) {
      const err = new Error("An update apply is already in progress");
      err.code = "apply_in_progress";
      throw err;
    }
    const staged = this.getStagedUpdate();
    if (!staged) {
      throw new Error("No staged update found");
    }

    const { stagedPath, exePath } = staged;
    const ts = Date.now();
    let logsDir;
    try {
      logsDir = getDataPaths().logsDir;
    } catch {
      logsDir = path.join(path.dirname(exePath), "logs");
    }
    try {
      fs.mkdirSync(logsDir, { recursive: true });
    } catch {
      /* non-fatal */
    }
    const logPath = path.join(logsDir, `panel-update-${ts}.log`);
    const stableLogPath = path.join(logsDir, "panel-update-last.log");

    // Helper lives next to the exe. Create a dot-prefixed subfolder so it
    // doesn't clutter the install dir but stays inside any AV exclusion the
    // user set for the panel folder.
    const helperDir = path.join(path.dirname(exePath), ".panel-helpers");
    try {
      fs.mkdirSync(helperDir, { recursive: true });
    } catch {
      /* non-fatal */
    }
    const cmdPath = path.join(helperDir, `apply-update-${ts}.cmd`);

    // Pre-spawn sentinel: write a marker line to the STABLE log BEFORE we
    // spawn the helper. If, after relaunch, the stable log still contains
    // only this line (no entries from the helper itself), we know the helper
    // was blocked from running at all (ASR / AV / group policy). That is a
    // different failure mode than "helper ran and failed" and gets its own
    // UI hint.
    const spawnSentinel =
      `[${new Date().toISOString()}] [PRE-SPAWN] Panel is about to spawn apply helper: ${cmdPath}\r\n` +
      `[${new Date().toISOString()}] [PRE-SPAWN] If no further lines appear below, the helper was blocked from running (AV / ASR / policy).\r\n` +
      `[${new Date().toISOString()}] [PRE-SPAWN] Recovery: close any running panel, then double-click Start.bat in ${path.dirname(exePath)}\r\n`;
    try {
      fs.writeFileSync(stableLogPath, spawnSentinel, { encoding: "utf8" });
    } catch (err) {
      log.debug(`Could not write pre-spawn sentinel: ${err.message}`);
    }

    // Build the .cmd helper. Uses only cmd.exe built-ins (tasklist, start,
    // timeout, netstat) — no PowerShell, no third-party tools. Paths must
    // not contain literal double-quotes; Windows file paths never can, so
    // that's safe. We strip any quotes defensively.
    //
    // Path encoding hardening:
    //   - Strip stray `"` (paranoia; Windows paths can't legally contain it).
    //   - Double `%` to `%%` so a literal `%` in a username/folder doesn't
    //     trigger env-var expansion at parse time and silently truncate the
    //     path. Real-world example: `C:\Users\foo%bar\Desktop\panel\` would
    //     become `C:\Users\foo` without this.
    //   - File is written as plain ASCII. Empirically cmd.exe does NOT honor
    //     a UTF-8 BOM (it errors on `@echo off` if the BOM is present), so
    //     non-ASCII paths are unsupported here. ASCII paths are by far the
    //     common case; the failure mode for non-ASCII is a clean error in
    //     `if not exist` rather than a silent mis-apply.
    const safePath = (s) => String(s).replace(/"/g, "").replace(/%/g, "%%");
    const workDir = path.dirname(exePath);
    const cmd = [
      "@echo off",
      "setlocal ENABLEEXTENSIONS",
      `set "PID_WATCH=${process.pid}"`,
      `set "EXE_PATH=${safePath(exePath)}"`,
      `set "STAGED=${safePath(stagedPath)}"`,
      `set "WORK_DIR=${safePath(workDir)}"`,
      `set "LOG=${safePath(logPath)}"`,
      `set "STABLE=${safePath(stableLogPath)}"`,
      `set "SELF=${safePath(cmdPath)}"`,
      "",
      "rem === Helper is alive. Overwrite stable log so we know this ran. ===",
      "rem === Avoid parens in messages -- cmd.exe IF/ELSE blocks can mis-parse them. ===",
      'call :stamp "Apply helper started cmd mode pid to watch %PID_WATCH%" NEW',
      'call :stamp "exePath=%EXE_PATH%"',
      'call :stamp "stagedPath=%STAGED%"',
      'if not exist "%STAGED%" (',
      '  call :stamp "ERROR: staged file missing before helper began"',
      "  goto :end_fail",
      ")",
      "",
      "rem === Wait up to 60s for panel process to exit. ===",
      "rem === Use findstr (not find) -- find can block on stdin in edge cases. ===",
      "",
      "set /a TRIES=0",
      ":waitloop",
      'tasklist /NH /FI "PID eq %PID_WATCH%" 2>nul | findstr /C:"%PID_WATCH%" >nul',
      "if errorlevel 1 goto panel_gone",
      "set /a TRIES+=1",
      "if %TRIES% geq 60 goto panel_timeout",
      "timeout /t 1 /nobreak >nul 2>&1",
      "goto waitloop",
      "",
      ":panel_timeout",
      'call :stamp "WARNING panel did not exit within 60s, force-killing pid %PID_WATCH%"',
      "taskkill /F /PID %PID_WATCH% >nul 2>&1",
      "timeout /t 2 /nobreak >nul 2>&1",
      "goto after_wait",
      "",
      ":panel_gone",
      'call :stamp "Panel process exited"',
      "",
      ":after_wait",
      "rem === Verify staged file still on disk (AV could eat it during wait). ===",
      'if not exist "%STAGED%" (',
      '  call :stamp "CRITICAL: staged file vanished during wait (AV quarantine)"',
      '  if exist "%EXE_PATH%" (',
      '    call :stamp "Relaunching previous .exe as fallback"',
      '    start "" /D "%WORK_DIR%" "%EXE_PATH%"',
      "  ) else (",
      '    call :stamp "CRITICAL: previous .exe is also gone -- user must add AV exclusion and restore from .bak-*"',
      "",
      "  )",
      "  goto :end_fail",
      ")",
      "",
      "rem === Launch staged binary in place. ===",
      'call :stamp "Launching staged binary in place: %STAGED%"',
      'start "" /D "%WORK_DIR%" "%STAGED%"',
      "if errorlevel 1 (",
      '  call :stamp "start command returned errorlevel %errorlevel% -- staged launch may have failed"',
      '  if exist "%EXE_PATH%" (',
      '    call :stamp "Falling back to previous .exe"',
      '    start "" /D "%WORK_DIR%" "%EXE_PATH%"',
      "  )",
      "  goto :end_fail",
      ")",
      "",
      "rem === Give the new panel a moment to start, then verify it ran. ===",
      "rem === If start succeeded but the staged exe crashed on load, the   ===",
      "rem === filename will not appear in tasklist a few seconds later.    ===",
      'rem === HOWEVER: tasklist /FI "IMAGENAME eq foo.exe.new" is unreliable',
      "rem === because the Windows IMAGENAME filter does not consistently   ===",
      "rem === match files whose extension is not literally .exe. We saw    ===",
      "rem === false negatives in the wild where the staged binary was      ===",
      "rem === actually running but the filter returned no rows, causing    ===",
      'rem === the helper to "fall back" by launching the canonical .exe -- ===',
      "rem === resulting in TWO panels racing for port 3001 and EADDRINUSE. ===",
      "rem === Detect the process using a more permissive search instead.   ===",
      'for %%I in ("%STAGED%") do set "STAGED_NAME=%%~nxI"',
      "timeout /t 4 /nobreak >nul 2>&1",
      "rem Try multiple detection paths -- any hit confirms the staged exe is alive.",
      'tasklist /NH 2>nul | findstr /I /C:"%STAGED_NAME%" >nul && goto staged_alive',
      'tasklist /NH /FI "IMAGENAME eq %STAGED_NAME%" 2>nul | findstr /I /C:"%STAGED_NAME%" >nul && goto staged_alive',
      "rem Last-resort: check the listening socket. If port 3001 is bound, a",
      "rem panel started successfully -- almost certainly the staged one we",
      "rem just launched, since the previous panel exited cleanly above.",
      'netstat -ano -p tcp 2>nul | findstr /R /C:":3001 .*LISTENING" >nul && goto staged_alive',
      "goto staged_unverified",
      "",
      ":staged_alive",
      'call :stamp "Update applied -- staged version is running. Reconcile will confirm on next boot."',
      'call :stamp "Apply helper done"',
      "goto :end_ok",
      "",
      ":staged_unverified",
      "rem === We could not confirm the staged binary is running. Do NOT     ===",
      "rem === relaunch the previous .exe -- if the staged binary actually   ===",
      "rem === DID start (and our detection was just wrong) the fallback     ===",
      "rem === would create two panels racing for port 3001. Better to       ===",
      "rem === leave the user with a clear failure they can recover from    ===",
      "rem === manually via Start.bat than to silently corrupt the run.      ===",
      'call :stamp "Staged binary not detected after 4s -- not relaunching previous exe to avoid port conflict"',
      'call :stamp "If the panel is not running, double-click Start.bat in the panel folder to recover"',
      "goto :end_fail",
      "",
      ":end_fail",
      'call :stamp "Apply helper exiting with failure"',
      '(goto) 2>nul & del /f /q "%SELF%" >nul 2>&1',
      "exit /b 3",
      "",
      ":end_ok",
      '(goto) 2>nul & del /f /q "%SELF%" >nul 2>&1',
      "exit /b 0",
      "",
      "rem === Helpers ===",
      "rem === Goto-based branching avoids the cmd.exe IF/ELSE parens parser ===",
      'rem === bug that truncates messages containing ")".                   ===',
      "",
      ":stamp",
      'rem %~1 = message, %~2 = "NEW" to overwrite stable log, else append',
      'for /f "tokens=1-3 delims=:.," %%a in ("%time%") do set "NOW=%date% %%a:%%b:%%c"',
      'if /I "%~2"=="NEW" goto :stamp_new',
      'echo [%NOW%] %~1>> "%STABLE%"',
      "goto :stamp_log",
      ":stamp_new",
      'echo [%NOW%] %~1> "%STABLE%"',
      ":stamp_log",
      'echo [%NOW%] %~1>> "%LOG%"',
      "exit /b 0",
    ].join("\r\n");

    // Write the helper as plain ASCII. cmd.exe interprets a UTF-8 BOM as
    // part of the first command and breaks `@echo off`, so we cannot use it.
    // Non-ASCII paths are not supported — if `set` ends up with a mojibake
    // value the subsequent `if not exist` will fail clean rather than silently
    // mis-applying.
    fs.writeFileSync(cmdPath, cmd, { encoding: "ascii" });

    log.info(`Spawning update apply helper: ${cmdPath} (log: ${logPath})`);

    // Mark applying BEFORE spawn so a concurrent restart sees the guard
    // even before spawn() returns.
    this.isApplying = true;

    // Spawn cmd.exe DIRECTLY (not via `start "" /B`) so the helper gets its
    // own process group + hidden console and is fully detached from the
    // panel's console. When the panel calls process.exit(), its console
    // window closes immediately — it does not wait for the helper.
    //   - detached: true        -> new process group, survives parent exit
    //   - windowsHide: true     -> CREATE_NO_WINDOW flag, no console window
    //   - stdio: 'ignore'       -> no inherited handles keeping parent alive
    const child = spawn(process.env.ComSpec || "cmd.exe", ["/c", cmdPath], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      cwd: path.dirname(cmdPath),
    });
    child.unref();

    return { helperPath: cmdPath, logPath };
  }

  /**
   * Download a file with progress tracking
   */
  async stageClientDist(
    archivePath,
    isWindows,
    binaryPath,
    artifactName,
    expectedVersion = this.latestRelease?.version,
  ) {
    const exeDir = path.dirname(process.execPath);
    const extractDir = fs.mkdtempSync(path.join(os.tmpdir(), "zpanel-update-"));
    const escapePowerShellLiteral = (value) => String(value).replace(/'/g, "''");
    let extractArchivePath = archivePath;
    let windowsArchiveCopy = null;

    try {
      if (isWindows) {
        // Expand-Archive rejects a valid ZIP when its staging name lacks a
        // .zip suffix. Keep this defensive copy for callers from older paths.
        if (path.extname(extractArchivePath).toLowerCase() !== ".zip") {
          windowsArchiveCopy = `${extractArchivePath}.zip`;
          fs.copyFileSync(extractArchivePath, windowsArchiveCopy);
          extractArchivePath = windowsArchiveCopy;
        }
        await this.runUpdateCommand("powershell.exe", [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          `Expand-Archive -LiteralPath '${escapePowerShellLiteral(extractArchivePath)}' -DestinationPath '${escapePowerShellLiteral(extractDir)}' -Force`,
        ]);
      } else {
        await this.runUpdateCommand("tar", ["-xzf", extractArchivePath, "-C", extractDir]);
      }

      let manifest;
      try {
        manifest = JSON.parse(
          fs.readFileSync(path.join(extractDir, "release-manifest.json"), "utf8"),
        );
      } catch (error) {
        throw new Error(`Release archive manifest is invalid: ${error.message}`);
      }
      const manifestError = validateReleaseManifest(
        manifest,
        expectedVersion,
        artifactName,
        binaryPath ? (await this.sha256File(binaryPath)).toLowerCase() : null,
      );
      if (manifestError) throw new Error(manifestError);

      const incoming = path.join(extractDir, "client", "dist");
      if (!fs.existsSync(path.join(incoming, "index.html"))) {
        throw new Error("Release archive does not contain client/dist/index.html");
      }
      const metadata = {
        panelVersion: manifest.version,
        buildSha: manifest.buildSha,
        apiContractVersion: manifest.apiContractVersion,
      };
      if (
        !metadata.buildSha ||
        Number(metadata.apiContractVersion) !== 1
      ) {
        throw new Error("Release archive is missing compatible build metadata");
      }
      const clientMetadata = JSON.parse(
        fs.readFileSync(path.join(incoming, "build-info.json"), "utf8"),
      );
      if (
        clientMetadata.panelVersion !== metadata.panelVersion ||
        clientMetadata.buildSha !== metadata.buildSha ||
        Number(clientMetadata.apiContractVersion) !== metadata.apiContractVersion
      ) {
        throw new Error("Release frontend metadata does not match its backend artifact");
      }
      const incomingClientPath = path.join(
        exeDir,
        `.update-client-incoming-${process.pid}`,
      );
      fs.rmSync(incomingClientPath, { recursive: true, force: true });
      fs.cpSync(incoming, incomingClientPath, { recursive: true });
      log.info("Staged verified client bundle without changing live client/dist");

      // Stage the managed launcher/service files too, but do NOT swap them
      // live here. This method only STAGES — the binary and client dist it
      // just prepared above don't become live until applyUpdateBundle()
      // runs (and can still be rolled back after that, until the NEW
      // process acknowledges startup). Swapping start.sh/the unit file
      // eagerly at stage time, as the pre-merge version of this method did,
      // would put them ahead of a binary that might never actually apply,
      // or leave them upgraded after a version-mismatch rollback puts the
      // binary and client back — a half-rollback of exactly the kind
      // restorePreUpdateDataBackup() exists to prevent for the database.
      // Copied into a fixed, deterministic location (not extractDir, which
      // this method's own `finally` below deletes before apply can ever
      // run) so activateStagedLinuxLauncherFiles() can find it later,
      // however long "later" turns out to be.
      if (!isWindows) {
        this.stageLinuxLauncherFiles(extractDir, exeDir);
      }

      return { incomingClientPath, metadata };
    } finally {
      if (windowsArchiveCopy) {
        fs.rmSync(windowsArchiveCopy, { force: true });
      }
      fs.rmSync(extractDir, { recursive: true, force: true });
    }
  }

  static LINUX_LAUNCHER_FILES = [
    { name: "start.sh", mode: 0o755 },
    { name: "zomboid-panel.service", mode: 0o644 },
    { name: "install-linux-service.sh", mode: 0o755 },
  ];

  // Fixed, deterministic location — not a per-pid or per-transaction name —
  // so activateStagedLinuxLauncherFiles() can find it on a later boot
  // without needing anything threaded through updateBundle.js's journal.
  static getLinuxLauncherStageDir(exeDir) {
    return path.join(exeDir, ".update-linux-files-staged");
  }

  // Called from stageClientDist() at STAGE time, once per download. Copies
  // only — never touches the live start.sh/unit file. See the comment at
  // this method's one call site for why activation is deferred.
  stageLinuxLauncherFiles(extractDir, exeDir) {
    const stageDir = PanelUpdateChecker.getLinuxLauncherStageDir(exeDir);
    for (const file of PanelUpdateChecker.LINUX_LAUNCHER_FILES) {
      if (!fs.existsSync(path.join(extractDir, file.name))) {
        throw new Error(`Release archive does not contain ${file.name}`);
      }
    }
    fs.rmSync(stageDir, { recursive: true, force: true });
    fs.mkdirSync(stageDir, { recursive: true });
    for (const file of PanelUpdateChecker.LINUX_LAUNCHER_FILES) {
      fs.copyFileSync(path.join(extractDir, file.name), path.join(stageDir, file.name));
    }
  }

  // Called from server/index.js ONLY after acknowledgeUpdateBundle() has
  // confirmed the new binary/client are good and deleted their own journal
  // — the one point in the whole update lifecycle where a rollback of the
  // binary/client can no longer happen, so swapping these files here can
  // never land ahead of a binary that gets rolled back later. Best-effort:
  // a failure here does not undo the (already-committed) binary/client
  // update, it just leaves the old launcher/unit in place for this cycle —
  // logged clearly, with the same remediation command getRestartAssessment()
  // already gives an operator for exactly this state.
  //
  // The unit template and installer swapped in here are reference copies
  // only. They sit in a folder the service account owns, so root must never
  // run or install them; the log line below says where the trusted copy
  // lives and never points root at this folder.
  activateStagedLinuxLauncherFiles(exeDir) {
    const stageDir = PanelUpdateChecker.getLinuxLauncherStageDir(exeDir);
    if (!fs.existsSync(stageDir)) return false;

    const swapped = [];
    try {
      for (const file of PanelUpdateChecker.LINUX_LAUNCHER_FILES) {
        const source = path.join(stageDir, file.name);
        const target = path.join(exeDir, file.name);
        const staged = `${target}.new`;
        const backup = `${target}.previous`;
        fs.rmSync(staged, { force: true });
        fs.rmSync(backup, { force: true });
        fs.copyFileSync(source, staged);
        fs.chmodSync(staged, file.mode);
        // state-machine sweep, 2026-09-07: backing up via COPY (not the
        // rename-then-rename-back this used to do) means `target` is never
        // absent from disk even for an instant -- a crash right here still
        // leaves the OLD file in place, not a gap. The final
        // fs.renameSync(staged, target) is a same-directory rename onto an
        // EXISTING destination, which POSIX guarantees is atomic: the
        // directory entry flips from old to new in one operation, so
        // `target` is always either the old file or the new one, never
        // neither -- unlike applyUpdateBundle()'s binary swap (fix
        // 03431c65), which has to remove the live file first because it is
        // swapping between two DIFFERENT directory entries it must
        // reconcile via a temporary backup name.
        if (fs.existsSync(target)) fs.copyFileSync(target, backup);
        fs.renameSync(staged, target);
        swapped.push({ target, backup });
      }
    } catch (error) {
      for (const { target, backup } of swapped.reverse()) {
        try {
          fs.rmSync(target, { force: true });
          if (fs.existsSync(backup)) fs.renameSync(backup, target);
        } catch (rollbackError) {
          log.error(`Could not roll back ${target}: ${rollbackError.message}`);
        }
      }
      throw error;
    }
    for (const { backup } of swapped) fs.rmSync(backup, { force: true });
    fs.rmSync(stageDir, { recursive: true, force: true });
    log.info(
      "Updated Linux launcher and reference service templates from verified release archive. " +
        `The installed systemd unit is unchanged. ${linuxServiceReinstallGuidance(exeDir)}`,
    );
    return true;
  }

  runUpdateCommand(command, args) {
    return new Promise((resolve, reject) => {
      const child = spawn(command, args, { windowsHide: true });
      let stderr = "";
      child.stderr?.on("data", (chunk) => {
        stderr += chunk.toString();
      });
      child.on("error", reject);
      child.on("close", (code) => {
        if (code === 0) resolve();
        else reject(new Error(`${command} exited with code ${code}: ${stderr.trim()}`));
      });
    });
  }

  downloadFile(url, destPath, expectedSize, expectedKind = "binary") {
    return new Promise((resolve, reject) => {
      let settled = false;
      // Assigned once the response arrives and the write stream is opened;
      // referenced here (outer scope) so fail() -- reachable from a
      // timeout/abort that fires mid-download, before or after that point --
      // can actually close it.
      let file = null;

      const fail = (error) => {
        if (settled) return;
        settled = true;
        // On a timeout/abort partway through, the piped write stream was
        // never told the source died -- pipe() only auto-ends a destination
        // on a normal source end, never on a source error -- so it stayed
        // open, holding the file descriptor. Deleting the file first and
        // leaving the stream running left destPath potentially still
        // writable by an orphaned handle, and on Windows an unlink against
        // a still-open handle can silently fail (the callback below
        // swallows the error), leaving the corrupt partial download on disk
        // for a later attempt to trip over. Destroy the stream and wait for
        // its own close before unlinking, so the delete has an actual
        // chance to succeed.
        if (file && !file.destroyed) {
          file.once("close", () => fs.unlink(destPath, () => {}));
          file.destroy();
        } else {
          fs.unlink(destPath, () => {});
        }
        reject(error);
      };

      const succeed = () => {
        if (settled) return;
        settled = true;
        resolve();
      };

      const isAllowedRedirectHost = (downloadUrl) => {
        try {
          const parsed = new URL(downloadUrl);
          const host = parsed.hostname.toLowerCase();
          return (
            host === "github.com" ||
            host === "api.github.com" ||
            host === "objects.githubusercontent.com" ||
            host === "github-releases.githubusercontent.com" ||
            host.endsWith(".githubusercontent.com")
          );
        } catch (e) {
          log.debug(`Invalid download URL: ${e.message}`);
          return false;
        }
      };

      const follow = (downloadUrl, redirectCount = 0) => {
        if (redirectCount > MAX_DOWNLOAD_REDIRECTS) {
          return fail(
            new Error(`Too many redirects (max ${MAX_DOWNLOAD_REDIRECTS})`),
          );
        }

        if (!downloadUrl.startsWith("https://")) {
          return fail(new Error("Download URL must use HTTPS"));
        }

        if (!isAllowedRedirectHost(downloadUrl)) {
          return fail(new Error("Download host is not trusted"));
        }

        const req = https.get(
          downloadUrl,
          {
            headers: {
              "User-Agent": `ZomboidControlPanel/${this.currentVersion}`,
            },
          },
          (res) => {
            // Follow redirects (GitHub uses them for asset downloads)
            if (
              res.statusCode === 301 ||
              res.statusCode === 302 ||
              res.statusCode === 307 ||
              res.statusCode === 308
            ) {
              const location = res.headers.location;
              if (!location)
                return fail(new Error("Redirect without location"));
              if (!location.startsWith("https://"))
                return fail(new Error("Redirect to non-HTTPS URL rejected"));
              res.resume();
              follow(location, redirectCount + 1);
              return;
            }

            if (res.statusCode !== 200) {
              res.resume();
              return fail(new Error(`Download failed: HTTP ${res.statusCode}`));
            }

            const totalBytes = parseInt(
              res.headers["content-length"] || expectedSize,
              10,
            );
            let receivedBytes = 0;
            file = fs.createWriteStream(destPath);

            let lastEmittedProgress = -1;
            res.on("data", (chunk) => {
              receivedBytes += chunk.length;
              if (totalBytes > 0) {
                this.downloadProgress = Math.round(
                  (receivedBytes / totalBytes) * 100,
                );
                // Throttle progress updates to every 5% increment
                const bucket = Math.floor(this.downloadProgress / 5) * 5;
                if (bucket > lastEmittedProgress) {
                  lastEmittedProgress = bucket;
                  this.io?.emit("panel:downloadProgress", {
                    progress: this.downloadProgress,
                    status: "downloading",
                    received: receivedBytes,
                    total: totalBytes,
                  });
                }
              }
            });

            res.on("error", fail);
            res.pipe(file);
            file.on("finish", () => {
              file.close(() => {
                if (expectedSize > 0 && receivedBytes !== expectedSize) {
                  return fail(
                    new Error(
                      `Downloaded file size mismatch (expected ${expectedSize}, got ${receivedBytes})`,
                    ),
                  );
                }
                // Reject HTML/JSON error pages and partially-written blobs.
                // Standalone updates download both an executable and the
                // matching client archive, which have different signatures.
                const magicErr =
                  expectedKind === "archive"
                    ? this.validateArchiveMagic(destPath)
                    : this.validateBinaryMagic(destPath);
                if (magicErr) {
                  return fail(
                    new Error(
                      `Downloaded file failed integrity check: ${magicErr}`,
                    ),
                  );
                }
                succeed();
              });
            });
            file.on("error", (err) => {
              fail(err);
            });
          },
        );

        req.on("error", fail);
        req.setTimeout(DOWNLOAD_TIMEOUT_MS, () => {
          const timeoutError = new Error("Download timed out");
          timeoutError.code = "ETIMEDOUT";
          req.destroy(timeoutError);
        });
      };

      follow(url);
    });
  }

  /**
   * Get current status
   */
  getStatus() {
    const staged = this.getStagedUpdate();
    // Drop stale apply results: if a previous "success" was recorded for a
    // version we are no longer running, it's no longer relevant.
    let lastApplyResult = this.lastApplyResult || null;
    if (
      lastApplyResult &&
      lastApplyResult.status === "success" &&
      lastApplyResult.appliedVersion &&
      this.currentVersion &&
      lastApplyResult.appliedVersion !== this.currentVersion
    ) {
      lastApplyResult = null;
    }
    return {
      currentVersion: this.currentVersion,
      updateAvailable: this.updateAvailable,
      latestVersion: this.latestRelease?.version || null,
      releaseUrl: this.latestRelease?.htmlUrl || null,
      releaseNotes: this.latestRelease?.body || null,
      publishedAt: this.latestRelease?.publishedAt || null,
      isChecking: this.isChecking,
      isDownloading: this.isDownloading,
      downloadProgress: this.downloadProgress,
      lastCheck: this.lastCheck,
      lastError: this.lastError,
      updateMode: this.dockerUpdateProxy.mode,
      stagedUpdate: staged
        ? { version: staged.version, path: staged.stagedPath }
        : null,
      lastApplyResult,
    };
  }

  // ──────────────────────────────────────────────────────────────────────────
  // Hardening: preflight, validation, post-apply confirmation, log surfacing
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Run preflight checks before download/apply. Returns:
  *   { ok, blockers: string[], warnings: string[], blockerDetails: [], warningDetails: [], info: {...} }
   * Blockers prevent the update from proceeding; warnings are shown to the user.
   */
  async preflight() {
    const blockers = [];
    const warnings = [];
    const blockerDetails = [];
    const warningDetails = [];
    const info = {};

    const isWindows = process.platform === "win32";
    const isPackaged = typeof process.pkg !== "undefined";
    info.isPackaged = isPackaged;
    info.platform = process.platform;
    info.updateMode = this.dockerUpdateProxy.mode;
    info.restartAssessment = getRestartAssessment();
    info.temporaryDirectory = os.tmpdir();
    info.applyLogPath = path.join(getDataPaths().logsDir, "panel-update-last.log");

    if (this.dockerUpdateProxy.enabled) {
      info.dockerUpdater = true;
      // Everything binary mode checks below (disk space, write permissions,
      // database readability) is about THIS process's own filesystem
      // access -- none of it applies here, since a separate update
      // controller container does the build/health-check/rollback for
      // docker mode. Returning bare ok:true with empty warnings used to
      // look identical to "we checked, you are fine" when the truth is "we
      // cannot check this from here" -- checksPerformed:false is the
      // honest, machine-readable core of that fix and must stay true for
      // every docker preflight, not just failing ones.
      //
      // The explanation text is informational, not a warning: it is the
      // SAME sentence on every single docker preflight, forever, regardless
      // of the operator's actual setup -- god's 2026-09-04 review call on
      // 2b043928. A `warnings` entry that always fires isn't a warning, it's
      // a label, and it spends the one channel we'll need later to tell a
      // docker operator something is actually wrong with their install (by
      // which point they'll have been trained for months that this screen's
      // warnings are furniture). Kept out of `warnings`/`warningDetails` on
      // purpose; surfaced instead as a self-contained informational field in
      // the same {key, params, message} shape translatePanelUpdateMessages
      // already knows how to translate, for whenever the client wants it.
      info.checksPerformed = false;
      info.dockerNotChecked = {
        key: "updates.preflight.dockerNotChecked",
        params: {},
        message:
          "Docker updates are applied by a separate update controller container. The panel does not run its own preflight checks (disk space, permissions, etc.) for this mode -- those are the controller's responsibility.",
      };
      // This one is a real warning: it says what is wrong with this install,
      // and it goes away once the operator has done what it says.
      if (await this.dockerUpdateProxy.isOutdated?.()) {
        addPreflightMessage(
          warnings,
          warningDetails,
          "updates.preflight.dockerUpdaterOutdated",
          {},
          "The updater container is from an older release: it stops the panel and the game server before it builds the new version, which can take several minutes. Run bootstrap.sh on the Docker host once instead; that updates the panel and the updater, and later updates only need a short stop.",
        );
      }
      return { ok: true, blockers, warnings, blockerDetails, warningDetails, info };
    }

    if (!isPackaged) {
      const containerized = isContainerized();
      addPreflightMessage(
        blockers,
        blockerDetails,
        containerized
          ? "updates.preflight.packagedBuildDocker"
          : "updates.preflight.packagedBuildGit",
        {},
        `Self-update is only available in packaged builds. ${getDevModeUpgradeInstruction(containerized)}`,
      );
      return { ok: false, blockers, warnings, blockerDetails, warningDetails, info };
    }

    if (!this.latestRelease) {
      addPreflightMessage(
        warnings,
        warningDetails,
        "updates.preflight.noReleaseInfo",
        {},
        "No release info cached yet — click Check for Updates first.",
      );
      return { ok: blockers.length === 0, blockers, warnings, blockerDetails, warningDetails, info };
    }

    if (!this.updateAvailable) {
      info.alreadyCurrent = true;
    }

    const exePath = process.execPath;
    const exeDir = path.dirname(exePath);
    info.exePath = exePath;
    info.exeDir = exeDir;

    // Keep the update tied to the data directory the running panel actually
    // uses. A resumed Windows update must not silently become a fresh install.
    const dataPaths = getDataPaths();
    info.dataDir = dataPaths.dataDir;
    info.dbPath = dataPaths.dbPath;
    if (fs.existsSync(dataPaths.dbPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(dataPaths.dbPath, "utf8"));
        info.databaseUsers = Array.isArray(parsed.users) ? parsed.users.length : 0;
        info.databaseServers = Array.isArray(parsed.servers) ? parsed.servers.length : 0;
        info.databaseReadable = true;
      } catch (err) {
        info.databaseReadable = false;
        addPreflightMessage(
          blockers,
          blockerDetails,
          "updates.preflight.databaseUnreadable",
          { error: err.message },
          // Every other blocker in this function names a concrete operator
          // action; this one used to just dump the raw parse error with
          // nothing to do about it. Restarting is the real, verified fix:
          // getDb() (database/init.js) only attempts recovery from the
          // backup ring once, on the FIRST call after process start (guarded
          // by `if (!db)`) -- a corruption discovered here, mid-run, by this
          // preflight check's own fresh read has never gone through that
          // path yet, so a restart is not a generic "have you tried turning
          // it off and on again" but the one action that actually invokes
          // the recovery this codebase already has.
          `Panel database cannot be read before update: ${err.message}. Restart the panel first -- it automatically tries to recover db.json from its own backups in data/backups on startup.`,
        );
      }
    } else {
      info.databaseReadable = false;
      addPreflightMessage(
        warnings,
        warningDetails,
        "updates.preflight.databaseMissing",
        {},
        "No data/db.json was found beside the running panel. This looks like a fresh install; verify the data folder before applying the update.",
      );
    }

    // Resolve the asset so we can size-check.
    const assetName = isWindows
      ? "ZomboidControlPanel.exe"
      : "ZomboidControlPanel";
    const isArchive = (name) => /\.(zip|tar\.gz|tgz|7z|rar)$/i.test(name || "");
    let asset = this.latestRelease.assets.find((a) => a.name === assetName);
    if (!asset) {
      if (isWindows) {
        asset = this.latestRelease.assets.find(
          (a) => /\.exe$/i.test(a.name) && !isArchive(a.name),
        );
      } else {
        asset = this.latestRelease.assets.find(
          (a) =>
            !isArchive(a.name) &&
            !/\.exe$/i.test(a.name) &&
            a.name.toLowerCase().includes("linux"),
        );
      }
    }
    if (!asset) {
      const platform = isWindows ? "Windows" : "Linux";
      addPreflightMessage(
        blockers,
        blockerDetails,
        "updates.preflight.binaryMissing",
        { platform },
        `No ${isWindows ? "Windows" : "Linux"} binary found in the latest release.`,
      );
    } else {
      info.asset = { name: asset.name, size: asset.size };

      // Gap #2 (god-dispatched, 2026-09-08): the GitHub API round-trip that
      // populated this.latestRelease only proves api.github.com was
      // reachable -- it says nothing about asset.downloadUrl, which
      // resolves to a different host. See probeDownloadHostReachable's own
      // comment for the tri-state discipline; only a DEFINITIVE DNS/connect
      // failure becomes a warning, and it can never block.
      if (asset.downloadUrl) {
        try {
          info.downloadHostReachable = await this.probeDownloadHostReachable(
            asset.downloadUrl,
          );
        } catch (err) {
          info.downloadHostReachable = null;
          log.debug(`Download-host reachability probe failed: ${err.message}`);
        }
        if (info.downloadHostReachable === false) {
          const downloadHost = (() => {
            try {
              return new URL(asset.downloadUrl).hostname;
            } catch {
              return "the download host";
            }
          })();
          addPreflightMessage(
            warnings,
            warningDetails,
            "updates.preflight.downloadHostUnreachable",
            { host: downloadHost },
            `Could not reach ${downloadHost}, the host the update binary downloads from. A firewall or proxy that allows checking for updates but blocks this host will cause the download to fail even though this check passed.`,
          );
        }
      }
    }

    // Write permission probe — try to create + remove a test file next to the exe.
    const probePath = path.join(exeDir, `.panel-write-probe.${process.pid}`);
    let probeCreated = false;
    try {
      fs.writeFileSync(probePath, "ok");
      probeCreated = true;
      info.writable = true;
    } catch (err) {
      info.writable = false;
      const permissionKey =
        process.platform === "win32"
          ? "updates.preflight.folderNotWritableWindows"
          : process.platform === "linux"
            ? "updates.preflight.folderNotWritableLinux"
            : "updates.preflight.folderNotWritableOther";
      addPreflightMessage(
        blockers,
        blockerDetails,
        permissionKey,
        { detail: err.code || err.message },
        getPanelFolderPermissionGuidance(process.platform, err.code || err.message),
      );
    } finally {
      if (probeCreated) {
        try {
          fs.unlinkSync(probePath);
        } catch (unlinkErr) {
          log.debug(
            `Could not remove write probe ${probePath}: ${unlinkErr.message}`,
          );
        }
      }
    }

    // Free disk space check — need ~2x asset size (staged + rename buffer).
    // 2026-09-04, Dwight's finding: `free !== null && free < needed` reads as
    // careful, but the other half of that condition is silent -- a null free
    // (statfs unsupported, or getFreeDiskSpace's own try/catch swallowing a
    // real error) or a thrown error here both fell through with NO warning
    // at all, same as no check had ever run. That is the exact shape the
    // Docker preflight path was deliberately built NOT to have
    // (checksPerformed:false, an honest "we did not check" rather than a
    // bare ok:true) -- this check just never got the same treatment. Now an
    // unknown free-space result surfaces as a warning instead of silence.
    if (asset?.size) {
      try {
        const free = await this.getFreeDiskSpace(exeDir);
        info.freeBytes = free;
        const needed = asset.size * 2;
        if (free === null) {
          addPreflightMessage(
            warnings,
            warningDetails,
            "updates.preflight.diskSpaceUnknown",
            {},
            "Could not determine free disk space before update. Proceeding without this check — verify you have enough free space manually if the apply fails partway through.",
          );
        } else if (free < needed) {
          const neededMb = (needed / 1024 / 1024).toFixed(0);
          const freeMb = (free / 1024 / 1024).toFixed(0);
          addPreflightMessage(
            blockers,
            blockerDetails,
            "updates.preflight.diskSpace",
            { neededMb, freeMb },
            `Not enough free disk space. Need ~${(needed / 1024 / 1024).toFixed(0)} MB, have ${(free / 1024 / 1024).toFixed(0)} MB.`,
          );
        }
      } catch (err) {
        info.freeBytes = null;
        addPreflightMessage(
          warnings,
          warningDetails,
          "updates.preflight.diskSpaceUnknown",
          {},
          "Could not determine free disk space before update. Proceeding without this check — verify you have enough free space manually if the apply fails partway through.",
        );
        log.debug(`Free-space check failed: ${err.message}`);
      }
    }

    // OneDrive/sync warning — this is the exact failure from the bug report.
    if (isWindows) {
      const lowered = exeDir.toLowerCase();
      const inOneDrive =
        lowered.includes("\\onedrive\\") || lowered.includes("\\onedrive -");
      const onDesktop = /\\desktop(\\|$)/.test(lowered);
      const inDocuments = /\\documents(\\|$)/.test(lowered);
      if (inOneDrive) {
        addPreflightMessage(
          warnings,
          warningDetails,
          "updates.preflight.oneDrive",
          {},
          "Panel lives inside a OneDrive-synced folder. Sync can briefly lock the exe while it is being replaced. Pause OneDrive before clicking Restart and Apply, or move the panel to a non-synced location (e.g. C:\\ZomboidPanel).",
        );
        info.oneDrive = true;
      } else if (onDesktop || inDocuments) {
        addPreflightMessage(
          warnings,
          warningDetails,
          "updates.preflight.syncSuspect",
          {},
          "Panel lives on the Desktop or in Documents. If you use OneDrive Backup/Known Folder Move, that folder is sync-backed and may lock the exe during apply. Consider moving the panel to a non-synced location.",
        );
        info.syncSuspect = true;
      }

      const inProgramFiles = /^c:\\program files/i.test(exeDir);

      // Precise version of the path-string heuristic below: does DELETE
      // actually resolve against the live exe's own ACL, rather than
      // guessing from where it happens to be installed. See
      // probeExeDeleteAccess()'s own comment for why this checks DELETE,
      // not WRITE, and why it can never mutate the file.
      info.exeDeleteAccess = await this.probeExeDeleteAccess(exePath);

      if (info.exeDeleteAccess === false) {
        // A verified denial is a strictly stronger signal than the path
        // guess below -- and fires regardless of path, catching a per-file
        // AV/ACL block anywhere, not only under Program Files.
        addPreflightMessage(
          blockers,
          blockerDetails,
          "updates.preflight.exeNotRenameable",
          {},
          "Windows will not let this process rename its own program file. Try running as Administrator, or move the panel out of a protected folder.",
        );
      } else if (inProgramFiles && info.exeDeleteAccess !== true) {
        // Fall back to the original heads-up ONLY when the probe couldn't
        // give a real verdict (blocked/unavailable) -- unchanged behavior
        // for that case. A verified `true` means we KNOW this install is
        // fine despite the path, so keeping the generic "might need admin"
        // warning would be actively wrong information, not caution.
        addPreflightMessage(
          warnings,
          warningDetails,
          "updates.preflight.programFiles",
          {},
          "Panel is installed under Program Files — Windows requires Administrator rights to replace files there. If apply fails, relaunch the panel as Administrator.",
        );
        info.programFiles = true;
      }
    }

    // Existing staged file?
    const staged = this.getStagedUpdate();
    if (staged) {
      info.stagedUpdate = { version: staged.version, path: staged.stagedPath };
      addPreflightMessage(
        warnings,
        warningDetails,
        "updates.preflight.previousUpdateStaged",
        { version: staged.version || "?" },
        `A previous update (v${staged.version || "?"}) is already staged and ready to apply on next restart.`,
      );
    }

    // Lingering backup from a prior apply. The bundle-journal rewrite
    // renamed this suffix from ".old" to ".bundle-previous" (see
    // updateBundle.js's backupBinaryPath and build.js's BIN_BACKUP), but
    // this probe was never updated to match -- it has been checking a
    // filename nothing writes anymore since that rewrite landed, so it can
    // never fire for the current mechanism. That silence reads as "nothing
    // lingering" when the actual current risk (a .bundle-previous a failed
    // or incomplete rollback left behind -- exactly the class of bug fixed
    // in acb202b1) goes completely unchecked here. Checking both: the
    // current suffix as the real signal, the legacy one only so a
    // long-unapplied pre-rewrite install still gets a warning too.
    try {
      const bundlePreviousPath = `${exePath}.bundle-previous`;
      const legacyOldPath = `${exePath}.old`;
      const lingeringPath = fs.existsSync(bundlePreviousPath)
        ? bundlePreviousPath
        : fs.existsSync(legacyOldPath)
          ? legacyOldPath
          : null;
      if (lingeringPath) {
        info.oldPath = lingeringPath;
        addPreflightMessage(
          warnings,
          warningDetails,
          "updates.preflight.previousBackup",
          {},
          "A previous backup is present next to the exe. It will be cleaned up on the next successful apply.",
        );
      }
    } catch (err) {
      log.debug(`Previous-backup probe failed: ${err.message}`);
    }

    return { ok: blockers.length === 0, blockers, warnings, blockerDetails, warningDetails, info };
  }

  /**
   * Windows-only. Answers "can this process rename its own binary" WITHOUT
   * mutating it -- deliberately not a write-open, and deliberately not a
   * rename-there-and-back dance.
   *
   * Not a write-open: exePath is process.execPath, the CURRENTLY EXECUTING
   * binary. Windows refuses to open any mapped-for-execution .exe for WRITE
   * no matter the ACL or elevation -- an image-section lock, not a
   * permission check -- so an fs.open(path, 'r+') probe here would report
   * "denied" on every install, healthy or not. That would be worse than not
   * checking at all: a diagnostic that always fires trains the operator to
   * ignore it. build.js's generateStartBat() renames the live exe
   * successfully every day without ever opening it for write, because
   * rename doesn't need WRITE -- it needs DELETE (Windows rename = remove-
   * directory-entry, gated by the DELETE right on the source file), and
   * DELETE is enforced independently of the execution lock. So this probes
   * exactly that: open a handle requesting ONLY DELETE, then close it
   * immediately. Succeeds -> the right is granted, and nothing was ever
   * renamed, deleted, or written -- the handle is just closed. Fails ->
   * confirmed denied, same non-effect. Dies between the two calls -> the OS
   * releases the handle on process exit; the file's name and content were
   * never touched in either branch.
   *
   * Node's fs module has no delete-only open, so this shells to PowerShell
   * (same execFile('powershell.exe', ...) pattern as diskSpace.js/
   * swapInfo.js, not a new native dependency) for a small inline C#
   * CreateFile/CloseHandle P/Invoke.
   *
   * Returns:
   *   true  -- DELETE granted (renameable).
   *   false -- DELETE explicitly denied by the OS (ERROR_ACCESS_DENIED,
   *            code 5). The only value that may become a preflight BLOCKER.
   *   null  -- inconclusive: wrong platform, powershell.exe missing/
   *            blocked/timed out, the probe script itself threw, or any
   *            other error code. This is the environments-with-AV-and-
   *            policy case the probe exists to help diagnose ALSO restrict
   *            the tool used to ask -- so "could not ask" must read as
   *            unknown, never as a confident false. Never treated as a
   *            blocker or a warning (same "checksPerformed:false" posture
   *            as the Docker preflight branch above: a signal nothing can
   *            act on must stay silent, not become furniture the operator
   *            learns to ignore).
   *
   * An instance method (not a bare export) so tests can vi.spyOn(checker,
   * "probeExeDeleteAccess") the way every other preflight()-called probe in
   * this class already is (see getFreeDiskSpace below) -- preflight() calls
   * it unconditionally on Windows, and this repo's own test machine IS
   * Windows, so an unmocked run would really shell out to powershell.exe on
   * every single preflight() test.
   */
  async probeExeDeleteAccess(exePath) {
    if (process.platform !== "win32") return null;
    const escaped = String(exePath).replace(/'/g, "''");
    const script = `
$ErrorActionPreference = 'Stop'
try {
  Add-Type -Namespace DwightExeProbe -Name Native -MemberDefinition @'
[DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
public static extern System.IntPtr CreateFile(string lpFileName, uint dwDesiredAccess, uint dwShareMode, System.IntPtr lpSecurityAttributes, uint dwCreationDisposition, uint dwFlagsAndAttributes, System.IntPtr hTemplateFile);
[DllImport("kernel32.dll", SetLastError = true)]
public static extern bool CloseHandle(System.IntPtr hObject);
'@
  $DELETE = 0x00010000
  $shareAll = 0x1 -bor 0x2 -bor 0x4
  $handle = [DwightExeProbe.Native]::CreateFile('${escaped}', $DELETE, $shareAll, [System.IntPtr]::Zero, 3, 0, [System.IntPtr]::Zero)
  if ($handle.ToInt64() -eq -1) {
    $errCode = [System.Runtime.InteropServices.Marshal]::GetLastWin32Error()
    Write-Output "DENIED:$errCode"
  } else {
    [DwightExeProbe.Native]::CloseHandle($handle) | Out-Null
    Write-Output "GRANTED"
  }
} catch {
  Write-Output "PROBE_ERROR"
}
`;
    const result = await new Promise((resolve) => {
      try {
        execFile(
          "powershell.exe",
          ["-NoProfile", "-NonInteractive", "-Command", script],
          { timeout: EXE_DELETE_PROBE_TIMEOUT_MS, windowsHide: true },
          (err, stdout) => resolve({ ok: !err, stdout: stdout || "" }),
        );
      } catch {
        resolve({ ok: false, stdout: "" });
      }
    });
    const out = result.stdout.trim();
    if (!result.ok || !out) return null;
    if (out === "GRANTED") return true;
    if (out.startsWith("DENIED:")) {
      // ERROR_ACCESS_DENIED = 5. Anything else (file vanished mid-probe =
      // 2, a sharing violation = 32, etc.) isn't a permission verdict.
      const code = parseInt(out.slice("DENIED:".length), 10);
      return code === 5 ? false : null;
    }
    return null;
  }

  /**
   * Preflight already proves api.github.com was reachable, at the LAST
   * check-for-updates call -- it never proves the actual binary download
   * host is. GitHub serves release assets from a different host
   * (objects.githubusercontent.com, or another *.githubusercontent.com),
   * and a firewall/proxy that allowlists the API host but not the CDN
   * passes preflight clean and only fails once Restart and Apply actually
   * tries to fetch the binary -- the worst possible place to discover it.
   *
   * Same tri-state discipline as probeExeDeleteAccess above, and for the
   * same reason: a connectivity probe that can misfire on a slow proxy or
   * a captive portal trains the operator to ignore it, so this can only
   * ever become a WARNING, never a blocker, and only on a truly definitive
   * failure -- everything else, including a timeout, must read as unknown.
   *
   * Returns:
   *   true  -- the host accepted a TCP connection and returned an HTTP
   *            response (any status). This only asks "is the host
   *            reachable," not "does it serve this exact file."
   *   false -- DNS resolution or the connection was definitively refused
   *            (ENOTFOUND, ECONNREFUSED). The only value that may become a
   *            preflight warning.
   *   null  -- inconclusive: untrusted/non-HTTPS URL, timeout, reset, or
   *            any other error code. Never surfaced.
   *
   * An instance method (not a bare export) so tests can vi.spyOn(checker,
   * "probeDownloadHostReachable") the same way every other network-hitting
   * preflight() probe in this class already is -- an unmocked run would
   * really hit the network on every preflight() test otherwise.
   */
  async probeDownloadHostReachable(downloadUrl) {
    let parsed;
    try {
      parsed = new URL(downloadUrl);
    } catch {
      return null;
    }
    if (parsed.protocol !== "https:") return null;

    return new Promise((resolve) => {
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      let req;
      try {
        req = https.request(
          downloadUrl,
          {
            method: "HEAD",
            headers: { "User-Agent": `ZomboidControlPanel/${this.currentVersion}` },
          },
          (res) => {
            res.resume();
            finish(true);
          },
        );
      } catch {
        finish(null);
        return;
      }
      req.on("error", (err) => {
        if (err && (err.code === "ENOTFOUND" || err.code === "ECONNREFUSED")) {
          finish(false);
        } else {
          finish(null);
        }
      });
      req.setTimeout(DOWNLOAD_HOST_PROBE_TIMEOUT_MS, () => {
        req.destroy();
        finish(null);
      });
      req.end();
    });
  }

  /**
   * Best-effort free-disk-space probe. Returns bytes, or null on failure.
   * Uses a statfs API where available; falls back to null rather than throw.
   */
  async getFreeDiskSpace(dirPath) {
    try {
      if (typeof fs.promises.statfs === "function") {
        const stat = await fs.promises.statfs(dirPath);
        return Number(stat.bavail) * Number(stat.bsize);
      }
    } catch (err) {
      log.debug(`statfs failed: ${err.message}`);
    }
    return null;
  }

  /**
   * Validate that a downloaded file is actually a binary for the current platform.
   * Returns null if valid, or an error message describing the mismatch.
   */
  validateBinaryMagic(filePath) {
    try {
      const fd = fs.openSync(filePath, "r");
      const header = Buffer.alloc(4);
      let bytesRead;
      try {
        bytesRead = fs.readSync(fd, header, 0, 4, 0);
      } finally {
        try {
          fs.closeSync(fd);
        } catch (_) {
          /* ignore */
        }
      }
      if (bytesRead < 2) return "file is shorter than a file header";

      if (process.platform === "win32") {
        // PE/EXE: starts with 'MZ' (0x4D 0x5A).
        if (header[0] !== 0x4d || header[1] !== 0x5a) {
          return `not a Windows executable (expected MZ header, got 0x${header[0].toString(16)}${header[1].toString(16)})`;
        }
      } else {
        // ELF: 0x7F 'E' 'L' 'F'.
        if (
          bytesRead < 4 ||
          header[0] !== 0x7f ||
          header[1] !== 0x45 ||
          header[2] !== 0x4c ||
          header[3] !== 0x46
        ) {
          return "not a Linux ELF executable";
        }
      }
      return null;
    } catch (err) {
      return `could not read downloaded file: ${err.message}`;
    }
  }

  /** Validate the ZIP (Windows) or gzip (Linux) release package signature. */
  validateArchiveMagic(filePath) {
    try {
      const header = fs.readFileSync(filePath, { encoding: null }).subarray(0, 4);
      if (header.length < 2) return "file is shorter than an archive header";

      if (process.platform === "win32") {
        // ZIP: PK followed by a local header, empty archive, or data descriptor.
        if (
          header[0] !== 0x50 ||
          header[1] !== 0x4b ||
          ![0x03, 0x05, 0x07].includes(header[2])
        ) {
          return "not a ZIP archive";
        }
      } else if (header[0] !== 0x1f || header[1] !== 0x8b) {
        return "not a gzip archive";
      }
      return null;
    } catch (err) {
      return `could not read downloaded archive: ${err.message}`;
    }
  }

  /**
   * Compute the SHA256 digest of a file as a lowercase hex string.
   */
  sha256File(filePath) {
    return new Promise((resolve, reject) => {
      const hash = crypto.createHash("sha256");
      const stream = fs.createReadStream(filePath);
      stream.on("error", reject);
      stream.on("data", (chunk) => hash.update(chunk));
      stream.on("end", () => resolve(hash.digest("hex")));
    });
  }

  /**
   * Fetch a small text asset (e.g. checksums.txt) to memory. Enforces the same
   * host allow-list and redirect cap as downloadFile, and caps the body at
   * 64KB so a compromised mirror can't pin memory.
   */
  fetchReleaseText(url, maxBytes = 64 * 1024) {
    return new Promise((resolve, reject) => {
      const allowedHost = (u) => {
        try {
          const host = new URL(u).hostname.toLowerCase();
          return (
            host === "github.com" ||
            host === "api.github.com" ||
            host === "objects.githubusercontent.com" ||
            host === "github-releases.githubusercontent.com" ||
            host.endsWith(".githubusercontent.com")
          );
        } catch {
          return false;
        }
      };

      const follow = (u, hops) => {
        if (hops > MAX_DOWNLOAD_REDIRECTS)
          return reject(new Error("Too many redirects"));
        if (!u.startsWith("https://"))
          return reject(new Error("Non-HTTPS URL rejected"));
        if (!allowedHost(u)) return reject(new Error("Untrusted host"));

        const req = https.get(
          u,
          {
            headers: {
              "User-Agent": `ZomboidControlPanel/${this.currentVersion}`,
            },
          },
          (res) => {
            if ([301, 302, 307, 308].includes(res.statusCode)) {
              const loc = res.headers.location;
              res.resume();
              if (!loc) return reject(new Error("Redirect without location"));
              return follow(loc, hops + 1);
            }
            if (res.statusCode !== 200) {
              res.resume();
              return reject(new Error(`HTTP ${res.statusCode}`));
            }
            let size = 0;
            const chunks = [];
            res.on("data", (chunk) => {
              size += chunk.length;
              if (size > maxBytes) {
                res.destroy(new Error(`Response exceeds ${maxBytes} bytes`));
                return;
              }
              chunks.push(chunk);
            });
            res.on("error", reject);
            res.on("end", () =>
              resolve(Buffer.concat(chunks).toString("utf8")),
            );
          },
        );
        req.on("error", reject);
        // timeout-handling-consistency-sweep, 2026-09-10: this was the only
        // GITHUB_API_TIMEOUT_MS call site that didn't tag .code="ETIMEDOUT"
        // the way its two siblings (line 491 above, line ~1714's download
        // timeout) both do -- isRetryableGitHubError() branches on .code, so
        // a checksum-fetch timeout here silently fell into the non-retryable
        // bucket while an identical timeout anywhere else was retried.
        req.setTimeout(GITHUB_API_TIMEOUT_MS, () => {
          const timeoutError = new Error("Timed out");
          timeoutError.code = "ETIMEDOUT";
          req.destroy(timeoutError);
        });
      };

      follow(url, 0);
    });
  }

  /**
   * Verify a downloaded file against checksums.txt from the release.
   * Returns:
   *   true  = checksum present and matched
   *   false = checksum present and did NOT match (throwable by caller)
   *   null  = checksum file not published in this release (skip w/ warning)
   *
   * Throws if checksums.txt IS published but cannot be fetched. Silently
   * skipping on fetch failure would let a network-level attacker disable
   * verification just by blocking one request.
   *
   * `release` is the release the file was downloaded from. downloadUpdate()
   * passes the one it captured before downloading, so a background update
   * check that swaps this.latestRelease mid-download cannot make a valid
   * file look tampered with.
   */
  async verifyChecksum(filePath, assetName, release = this.latestRelease) {
    if (!release?.assets) return null;
    const checksumAsset = release.assets.find(
      (a) => a.name === "checksums.txt",
    );
    if (!checksumAsset) return null;

    let text;
    try {
      text = await this.fetchReleaseText(checksumAsset.downloadUrl);
    } catch (err) {
      throw new Error(
        `Release publishes checksums.txt but it could not be fetched: ${err.message}`,
      );
    }

    // Format: `<hex>  <filename>` per line. Tolerate extra whitespace and
    // comments. We only compare to the entry for our exact asset.
    const want = text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#"))
      .map((line) => {
        const m = line.match(/^([a-fA-F0-9]{64})\s+\*?(.+?)\s*$/);
        return m ? { hash: m[1].toLowerCase(), name: m[2] } : null;
      })
      .filter(Boolean)
      .find((entry) => entry.name === assetName);

    if (!want) {
      log.warn(`checksums.txt present but has no entry for ${assetName}`);
      return null;
    }

    const got = (await this.sha256File(filePath)).toLowerCase();
    if (got !== want.hash) {
      log.error(
        `SHA256 mismatch for ${assetName}: expected ${want.hash}, got ${got}`,
      );
      return false;
    }
    return true;
  }

  /**
   * Reconcile a pending update recorded before the last restart.
   * - If currentVersion matches the pending one → success (emit + clear).
   * - If staged file is still present → apply failed; capture helper log.
   * - Otherwise → apply may have silently failed or was never run.
   */
  async reconcilePendingUpdate() {
    const pending = await getSetting("pendingPanelUpdate");
    if (!pending) return;

    log.info(
      `Reconciling pending panel update: was v${pending}, now v${this.currentVersion}`,
    );

    // Happy path: we are running EXACTLY the pending version. We deliberately
    // do NOT accept "newer than pending" as success — that can happen when a
    // user manually recovers from a failed apply by dropping a later build on
    // disk, and we'd rather surface that as still-failed than silently green.
    if (this.currentVersion === pending) {
      this.lastApplyResult = {
        status: "success",
        appliedVersion: pending,
        at: new Date().toISOString(),
      };
      await setSetting("pendingPanelUpdate", null);
      await setSetting("stagedPanelUpdateVersion", null);
      this._stagedVersionCache = null;
      log.info(`Panel update applied successfully → v${this.currentVersion}`);
      this.io?.emit("panel:updateApplied", this.lastApplyResult);
      return;
    }

    // Apply failed. Gather as much context as we can for the UI.
    const helperLog = this.readMostRecentApplyLog();
    const staged = this.getStagedUpdate();
    const stagedStillPresent = Boolean(staged);

    // A manual installation can move the panel past an older pending marker
    // while also removing the old staged binary. There is then nothing left
    // to retry, and keeping the marker turns a successful recovery into a
    // permanent false failure banner on every startup.
    if (!stagedStillPresent && this.isNewer(this.currentVersion, pending)) {
      await setSetting("pendingPanelUpdate", null);
      await setSetting("stagedPanelUpdateVersion", null);
      this._stagedVersionCache = null;
      this.lastApplyResult = null;
      log.info(
        `Cleared superseded pending panel update: running v${this.currentVersion}, pending v${pending}`,
      );
      return;
    }

    // Heuristic: the helper ran, reported "Update applied", and then the exe
    // vanished or the relaunch failed "cannot find the file specified". That
    // is the AV / Controlled Folder Access signature. Surface it as a hint so
    // the UI can show recovery guidance without the user having to read logs.
    const likelyCause = this.classifyApplyFailure(
      helperLog,
      stagedStillPresent,
    );

    this.lastApplyResult = {
      status: "failed",
      pendingVersion: pending,
      currentVersion: this.currentVersion,
      at: new Date().toISOString(),
      stagedStillPresent,
      helperLog,
      likelyCause,
      // Only meaningful when likelyCause is "rollback_failed" -- see
      // isRollbackRetryLikely()'s own doc comment. Omitted for every other
      // cause rather than always including an irrelevant false.
      ...(likelyCause === "rollback_failed"
        ? { rollbackRetryLikely: this.isRollbackRetryLikely(helperLog) }
        : {}),
      // Tell the UI whether "click Restart to retry" will work. If the staged
      // file is gone, the user has to re-download first.
      canRetryApply: stagedStillPresent,
      panelFolder: path.dirname(process.execPath),
    };
    log.warn(
      `Panel update apply appears to have failed (pending v${pending}, running v${this.currentVersion}, cause: ${likelyCause})`,
    );
    // Every signed-in socket gets the event; the helper log and host path
    // stay behind GET /api/panel/update-status for panel.settings holders.
    this.io?.emit("panel:updateApplyFailed", redactApplyResult(this.lastApplyResult));

    // Don't clear pendingPanelUpdate — keep it so the user can retry apply
    // when the staged file is still on disk. If it isn't, the next successful
    // download will overwrite the pending marker at restart time.
  }

  /**
   * Look at the helper log + disk state and guess why apply failed. Used
   * purely to help the UI render a useful hint. Never throws.
   *   'helper_blocked' — helper script was blocked from even starting (ASR)
   *   'av_quarantine' — placed file vanished / relaunch couldn't find it
   *   'rename_locked' — could not rename the running exe (file in use)
   *   'permission'    — access denied on move/copy
   *   'no_helper_log' — no log found at all
   *   'unknown'       — log exists but doesn't match a known pattern
   *   'powershell_unavailable' — a hash-check step got no output at all, and
   *                     a follow-up probe confirmed PowerShell itself won't
   *                     run (execution policy / AppLocker / Group Policy)
   *   'startup_handshake_failed' — the swap itself succeeded (exe + client
   *                     dist both activated) but the new binary exited
   *                     before acknowledging startup -- version_mismatch,
   *                     invalid_bundle, or an unrelated crash all look
   *                     identical to Start.bat, so this names ONLY that it
   *                     rolled back cleanly, not why the new binary exited
   *
   * Order matters: check permission before lock, and check AV signatures
   * first because "cannot find path" / "system cannot find the file" can
   * appear inside a failed Move-Item message where the real cause is AV
   * having deleted the source between operations, not a plain file-lock.
   */
  classifyApplyFailure(helperLog, stagedStillPresent) {
    if (!helperLog) return "no_helper_log";
    const l = helperLog.toLowerCase();

    // 2026-09-04, Dwight's finding + god's follow-up: readMostRecentApplyLog()
    // prefers supervisor.log (build.js's generateStartBat(), "Supervisor v2")
    // whenever it exists, and only falls back to panel-update-last.log (the
    // spawnWindowsApplyHelper() .cmd helper -- itself dead code, never called
    // in production) for an un-upgraded pre-v1.0.21 install. Checked, by
    // grepping build.js for every phrase in the prose lists below: NONE of
    // them occur in it, so none of these branches can ever fire against a
    // real current install's log.
    //
    // Only the [pre-spawn]/"apply helper started" pair genuinely matches
    // spawnWindowsApplyHelper()'s own wording. The rest of the prose below
    // (av_quarantine/permission/rename_locked) matches nothing currently in
    // this repository, including that dead function -- `git log -S"quarantined
    // by av"` shows it was introduced once, at v1.0.14, and never touched
    // since, through two later apply-mechanism rewrites. Whatever wrote that
    // wording at v1.0.14 is gone; the classifier was never updated either
    // time its producer changed underneath it. That's why Dwight saw
    // "unknown" while the log plainly said `staged binary missing or
    // quarantined [av_quarantine]`: the classifier was entirely keyed to
    // wording nothing has written in at least two apply-mechanism
    // generations.
    //
    // Supervisor v2 already stamps a stable bracketed code on every FAILURE
    // line it writes (see build.js's `:apply_update`/`:rollback_update`
    // labels) -- exactly the "producer emits a code, classifier matches the
    // code" shape that should have existed from the start. Checked first,
    // ahead of the legacy prose fallbacks below, because it's the current,
    // most specific, most authoritative signal when present. Only the last
    // occurrence is used: a real log can carry an earlier informational tag
    // from an unrelated prior step, and the final stamped line is the one
    // that actually ended the run (`goto :eof` follows every one of these).
    //
    // Three of Supervisor v2's codes get mapped to an existing or new
    // client-recognised cause here -- av_quarantine (exact name match,
    // Dwight's actual case), binary_swap_failed (both of its trigger
    // lines are a failed `ren` on the live/staged exe, which is precisely
    // what 'rename_locked' already means per this function's own doc
    // comment above), and rollback_failed (its own bucket -- see
    // isRollbackRetryLikely() below for why one value can carry this
    // honestly across all eight of its trigger lines). The remaining codes
    // -- version_mismatch, startup_handshake_failed, frontend_swap_failed,
    // bundle_apply_failed -- have no existing bucket that honestly
    // describes them, and client/src/lib/api.ts's likelyCause union type
    // doesn't know about them; inventing new values here would just move
    // this exact defect shape (a value nothing on the other end consumes)
    // to the client instead of fixing it. Left unmapped on purpose -- they
    // fall through to 'unknown' below, exactly like today, not a
    // regression -- as a named, deliberate gap for a follow-up that
    // extends the client-side vocabulary, not a silent one.
    const supervisorTags = [
      ...helperLog.matchAll(
        /\[(av_quarantine|version_mismatch|startup_handshake_failed|frontend_swap_failed|binary_swap_failed|bundle_apply_failed|rollback_failed|powershell_unavailable)\]/gi,
      ),
    ].map((m) => m[1].toLowerCase());
    const lastSupervisorTag = supervisorTags[supervisorTags.length - 1];
    if (lastSupervisorTag === "av_quarantine") return "av_quarantine";
    if (lastSupervisorTag === "binary_swap_failed") {
      return this.classifyBinarySwapFailure(helperLog);
    }
    if (lastSupervisorTag === "rollback_failed") return "rollback_failed";
    // 2026-09-08, god-dispatched fix: generateStartBat()'s hash checks used
    // to stamp [av_quarantine] unconditionally whenever the powershell hash
    // command produced no output at all -- indistinguishable from a real
    // hash mismatch, so an operator whose PowerShell is blocked (execution
    // policy / AppLocker / Group Policy -- the exact v1.0.20 ASR/Defender
    // shape spawnWindowsApplyHelper()'s own history documents, never
    // revisited when the supervisor's outer script moved to cmd.exe) got
    // sent at AV exclusions instead of the actual fix. The supervisor now
    // probes with a trivial PowerShell command, ONLY after that refusal has
    // already happened, and stamps this distinct tag when the probe ALSO
    // comes back empty -- same refusal either way, precise reported cause.
    if (lastSupervisorTag === "powershell_unavailable") return "powershell_unavailable";
    // GH#149, 2026-09-08 (god-dispatched, reported-shape-first): the swap
    // itself can succeed completely (exe backed up, exe renamed, client dist
    // activated -- every :stamp on the happy path present) and the panel
    // still exit before acknowledging startup, for reasons ranging from a
    // real version_mismatch/invalid_bundle throw (inspectPendingPanelUpdate(),
    // server/index.js) to an unrelated crash. Start.bat's own :run_loop
    // cannot tell those apart -- it only knows the marker was still
    // ".update-applying" when the child exited -- so it stamps this ONE tag
    // for all of them. Giving it its own bucket rather than folding it into
    // av_quarantine/rename_locked/rollback_failed (none of which are true
    // here) means the UI stops saying "unknown" when the log names the exact
    // condition three lines away, without CLAIMING to know the underlying
    // throw code it genuinely doesn't have (see readMostRecentApplyLog()'s
    // own error.log tail below for the closest this function gets to that).
    if (lastSupervisorTag === "startup_handshake_failed") {
      return "startup_handshake_failed";
    }

    // Helper was blocked from running at all (ASR / AV / Group Policy).
    // The PRE-SPAWN sentinel line written by the main panel is there, but
    // no lines from the helper itself. Unique signature of the v1.0.21+
    // helper framework — we can tell the user exactly what to do. Legacy
    // path: spawnWindowsApplyHelper() is dead in production (see above),
    // kept here only in case an un-upgraded pre-v1.0.21 install is still
    // writing panel-update-last.log.
    if (l.includes("[pre-spawn]") && !l.includes("apply helper started")) {
      return "helper_blocked";
    }

    // Legacy AV / Controlled Folder Access wording (see the class-level
    // comment above): file vanished between helper steps.
    // Patterns cover: post-place verify failure, rollback copy wiped, staged
    // gone before we started, and the Windows "cannot find" messages that
    // surface as Move-Item failures when the source was deleted mid-apply.
    if (
      l.includes("quarantined by av") ||
      l.includes("disappeared or is empty") ||
      l.includes("controlled folder access") ||
      l.includes("cannot find the file specified") ||
      l.includes("cannot find path") ||
      l.includes("staged path is already missing") ||
      l.includes("backup .old is also missing") ||
      l.includes("rollback did not stick") ||
      l.includes("rollback copy failed")
    ) {
      return "av_quarantine";
    }

    // Permission: check BEFORE rename-lock because "access is denied" on a
    // rename attempt is a permission problem, not a transient file lock.
    if (
      l.includes("access is denied") ||
      l.includes("access denied") ||
      l.includes("unauthorized")
    ) {
      return "permission";
    }

    // File locked by another process — either the rename (exe → .old) or the
    // place (.new → exe) was blocked by AV scan, OneDrive sync, or another
    // holder of the exe handle.
    if (
      l.includes("could not rename running exe") ||
      l.includes("rename attempt") ||
      l.includes("place attempt") ||
      l.includes("being used by another process") ||
      l.includes("it is being used by")
    ) {
      // If rename failed AND there is no staged file left on disk, AV most
      // likely deleted .new between download and apply — treat as quarantine
      // so the UI surfaces the exclusion hint instead of a generic lock msg.
      if (
        !stagedStillPresent &&
        (l.includes("rename attempt") ||
          l.includes("could not rename running exe"))
      ) {
        return "av_quarantine";
      }
      return "rename_locked";
    }

    return "unknown";
  }

  /**
   * Sub-classify a "binary_swap_failed" bracket tag into "permission" vs the
   * default "rename_locked". god-dispatched, 2026-09-08: both of build.js's
   * binary_swap_failed sites (the backup-rename of the live exe, and the
   * activation-rename of the staged exe) redirect the `ren` command's own
   * stderr into the log via `>>"%LOG_FILE%" 2>&1` on the line immediately
   * BEFORE the `call :stamp` line that writes the bracket tag -- so the
   * discriminating cmd.exe text (8f939c1b) sits in a small window right
   * before the tag, not scattered across the whole log. Mirrors
   * isRollbackRetryLikely()'s established pattern below: a SECONDARY check
   * run in ADDITION to the primary bracket match in classifyApplyFailure(),
   * scoped to the LAST occurrence of this one specific tag, never replacing
   * the primary match for any other tag or changing behaviour for a log
   * where this sub-check finds neither string.
   *
   * NOTE this asymmetry is deliberate, not an oversight: frontend_swap_failed
   * has no equivalent early return in classifyApplyFailure() -- it already
   * falls through to the legacy whole-log prose checks below, which already
   * discriminate permission vs rename_locked for it. Only binary_swap_failed
   * short-circuited past that discrimination, which is the actual bug.
   *
   * Never throws.
   */
  classifyBinarySwapFailure(helperLog) {
    const lines = helperLog.split(/\r?\n/);
    let lastTagIndex = -1;
    for (let i = 0; i < lines.length; i++) {
      if (/\[binary_swap_failed\]/i.test(lines[i])) lastTagIndex = i;
    }
    if (lastTagIndex === -1) return "rename_locked";

    const window = lines
      .slice(Math.max(0, lastTagIndex - 3), lastTagIndex)
      .join(" ")
      .toLowerCase();
    if (
      window.includes("access is denied") ||
      window.includes("access denied") ||
      window.includes("unauthorized")
    ) {
      return "permission";
    }
    return "rename_locked";
  }

  /**
   * For a "rollback_failed" apply, whether the operator should expect the
   * SAME failure to recur automatically on a later restart/relaunch, as
   * opposed to a fully-recovered state with only a harmless leftover
   * update-bundle.json.
   *
   * Never throws.
   *
   * god's 2026-09-04 review: one likelyCause value ("rollback_failed") must
   * not lie in any of its eight build.js trigger lines. Traced the full
   * :rollback_update label (build.js ~605-678): 7 of the 8 lines fire before
   * -- or because -- the pending-update marker files (.update-pending /
   * .update-applying) failed to clear, and Supervisor v2's run_loop watches
   * those files to decide whether to retry (a stuck .update-pending
   * re-triggers a fresh swap attempt; a stuck .update-applying re-triggers
   * the rollback itself via the startup-handshake check -- two different
   * mechanisms, same operator-facing symptom: the identical failure keeps
   * happening on its own). Only the 8th line ("...could not remove
   * journal") is reached with both marker files already successfully
   * cleared -- a cosmetic update-bundle.json leftover with no retry risk,
   * and the only one of the eight this must return false for.
   *
   * Checks the LAST rollback_failed-tagged line specifically (not just
   * whether the tag appears anywhere), for the same reason
   * classifyApplyFailure() does: build.js always stamps its "rollback
   * incomplete" summary line last whenever the restore itself failed, so an
   * earlier, different rollback_failed line earlier in the same log must
   * not override the line that actually ended the run.
   */
  isRollbackRetryLikely(helperLog) {
    if (!helperLog) return false;
    const rollbackLines = helperLog
      .split(/\r?\n/)
      .filter((line) => /\[rollback_failed\]/i.test(line));
    if (rollbackLines.length === 0) return false;
    const last = rollbackLines[rollbackLines.length - 1].toLowerCase();
    return !last.includes("could not remove journal");
  }

  /**
   * GH#149, 2026-09-08 (god-dispatched, item 2 of the shape report): the
   * bracket tag Start.bat stamps on a startup-handshake failure (or any
   * other Supervisor v2 tag) is the most SPECIFIC signal supervisor.log
   * carries, but it is not the MOST INFORMATIVE one available on disk --
   * index.js's own `log.error("Update startup validation failed [<code>]:
   * <message>")` (the real inspectPendingPanelUpdate() throw, naming the
   * exact version_mismatch/invalid_bundle variant) lands in logs/error.log
   * via the panel's winston logger, never in supervisor.log, and
   * readMostRecentApplyLog() below never looked there. Appending its tail
   * gives the classifier's consumers (the "Show Helper Log" UI, any future
   * support triage) a chance at the real cause even though classifyApplyFailure()
   * itself still only trusts the bracket tag -- best-effort, same posture as
   * every other read in this file: a missing/unreadable error.log is not an
   * error, it just means this function returns what it already had.
   */
  readErrorLogTail(maxBytes = 4 * 1024) {
    try {
      const errorLogPath = path.join(getDataPaths().logsDir, "error.log");
      if (!fs.existsSync(errorLogPath)) return null;
      const stat = fs.statSync(errorLogPath);
      if (stat.size === 0) return null;
      if (stat.size <= maxBytes) {
        const content = fs.readFileSync(errorLogPath, "utf8");
        return content.trim() ? content : null;
      }
      const fd = fs.openSync(errorLogPath, "r");
      try {
        const buf = Buffer.alloc(maxBytes);
        fs.readSync(fd, buf, 0, maxBytes, stat.size - maxBytes);
        return `... (truncated, tail only)\n${buf.toString("utf8")}`;
      } finally {
        fs.closeSync(fd);
      }
    } catch (err) {
      log.debug(`readErrorLogTail failed: ${err.message}`);
      return null;
    }
  }

  /**
   * Read the most recent Windows apply-helper log from TEMP, if any.
   * Returns up to 8KB of log text (plus, when available, a bounded tail of
   * the panel's own logs/error.log -- see readErrorLogTail() above) or null.
   */
  readMostRecentApplyLog() {
    const primary = this._readSupervisorApplyLog();
    const errorTail = this.readErrorLogTail();
    if (!errorTail) return primary;
    if (!primary) return `--- Panel error.log (tail) ---\n${errorTail}`;
    return `${primary}\n\n--- Panel error.log (tail) ---\n${errorTail}`;
  }

  _readSupervisorApplyLog() {
    // Start.bat v2 writes apply diagnostics to supervisor.log. Older helper
    // versions (pre-v1.0.21) used panel-update-last.log or timestamped
    // files under logsDir, so those fallbacks are retained for upgraded
    // installations. The oldest fallback -- timestamped files under the
    // shared, world-writable os.tmpdir() -- is NOT retained: nothing in
    // this codebase still writes there (cleanupOldHelperArtifacts() only
    // prunes it, confirming it's dead even for pre-v1.0.21 installs), and
    // reading a predictably-named file from a directory shared with every
    // other local OS user is a symlink-following disclosure primitive
    // (CodeQL js/insecure-temporary-file #289) with no live caller left to
    // justify keeping it.
    try {
      const logsDir = getDataPaths().logsDir;
      const supervisor = path.join(logsDir, "supervisor.log");
      if (fs.existsSync(supervisor)) {
        const stat = fs.statSync(supervisor);
        const MAX_BYTES = 8 * 1024;
        if (stat.size <= MAX_BYTES) {
          const content = fs.readFileSync(supervisor, "utf8");
          if (content.trim()) return content;
        } else {
          const fd = fs.openSync(supervisor, "r");
          try {
            const buf = Buffer.alloc(MAX_BYTES);
            fs.readSync(fd, buf, 0, MAX_BYTES, stat.size - MAX_BYTES);
            return `... (truncated, tail only)\n${buf.toString("utf8")}`;
          } finally {
            fs.closeSync(fd);
          }
        }
      }
      const stable = path.join(logsDir, "panel-update-last.log");
      if (fs.existsSync(stable)) {
        const stat = fs.statSync(stable);
        const MAX_BYTES = 8 * 1024;
        if (stat.size <= MAX_BYTES) {
          const content = fs.readFileSync(stable, "utf8");
          if (content.trim()) return content;
        } else {
          const fd = fs.openSync(stable, "r");
          try {
            const buf = Buffer.alloc(MAX_BYTES);
            fs.readSync(fd, buf, 0, MAX_BYTES, stat.size - MAX_BYTES);
            return `... (truncated, tail only)\n${buf.toString("utf8")}`;
          } finally {
            fs.closeSync(fd);
          }
        }
      }
    } catch (err) {
      log.debug(`readMostRecentApplyLog (stable) failed: ${err.message}`);
    }
    try {
      const dir = getDataPaths().logsDir;
      const names = fs
        .readdirSync(dir)
        .filter((n) => /^panel-update-\d+\.log$/.test(n))
        .map((n) => {
          const fp = path.join(dir, n);
          try {
            const stat = fs.statSync(fp);
            return { fp, mtime: stat.mtimeMs, size: stat.size };
          } catch {
            return null;
          }
        })
        .filter(Boolean)
        // display-order-tie-breaks-nine-sites-cosmetic, 2026-09-09: on a
        // same-millisecond mtime tie this used to fall through to
        // fs.readdirSync's order, which has no ordering meaning and isn't
        // even guaranteed consistent across platforms -- tie-break on the
        // path itself so the choice is at least deterministic, same fix
        // shape as every other site in this card.
        .sort((a, b) => b.mtime - a.mtime || b.fp.localeCompare(a.fp));
      if (names.length) {
        const { fp, size } = names[0];
        const MAX_BYTES = 8 * 1024;
        if (size <= MAX_BYTES) return fs.readFileSync(fp, "utf8");
        const fd = fs.openSync(fp, "r");
        try {
          const buf = Buffer.alloc(MAX_BYTES);
          fs.readSync(fd, buf, 0, MAX_BYTES, size - MAX_BYTES);
          return `... (truncated, tail only)\n${buf.toString("utf8")}`;
        } finally {
          fs.closeSync(fd);
        }
      }
    } catch (err) {
      log.debug(`readMostRecentApplyLog (logs dir) failed: ${err.message}`);
    }
    return null;
  }

  /**
   * Remove old apply-helper artifacts. Each apply writes one .log and one
   * .cmd (or legacy .ps1). Prune:
   *   - .ps1 files in %TEMP% (legacy, pre-v1.0.21)
   *   - .cmd files in <exeDir>/.panel-helpers/ (v1.0.21+)
   *   - timestamped .log files in logsDir
   *
   * Keep the most recent `keep` of each so post-mortem debugging still works.
   */
  cleanupOldHelperArtifacts(keep = 5) {
    const tmpDir = os.tmpdir();
    const tmpPatterns = [
      /^zomboid-panel-update-\d+\.log$/,
      /^zomboid-panel-apply-\d+-\d+\.ps1$/,
    ];
    let tmpEntries;
    try {
      tmpEntries = fs.readdirSync(tmpDir);
    } catch (err) {
      log.debug(`Could not read TEMP dir: ${err.message}`);
      tmpEntries = [];
    }
    for (const pattern of tmpPatterns) {
      const matching = tmpEntries
        .filter((n) => pattern.test(n))
        .map((n) => {
          const fp = path.join(tmpDir, n);
          try {
            return { fp, mtime: fs.statSync(fp).mtimeMs };
          } catch {
            return null;
          }
        })
        .filter(Boolean)
        // display-order-tie-breaks-nine-sites-cosmetic, 2026-09-09: see
        // the same tie-break added to readMostRecentApplyLog() above --
        // a same-millisecond mtime tie here decides which artifact gets
        // pruned as "old", so falling through to readdir order (no
        // ordering meaning, platform-dependent) is worth a deterministic
        // tie-break even though the cost of guessing wrong is just a
        // stale post-mortem log, not data loss.
        .sort((a, b) => b.mtime - a.mtime || b.fp.localeCompare(a.fp));
      const toDelete = matching.slice(keep);
      for (const { fp } of toDelete) {
        try {
          fs.unlinkSync(fp);
        } catch (err) {
          log.debug(
            `Could not remove old helper artifact ${fp}: ${err.message}`,
          );
        }
      }
    }

    // Prune .cmd helpers in <exeDir>/.panel-helpers/ (v1.0.21+)
    try {
      const helperDir = path.join(
        path.dirname(process.execPath),
        ".panel-helpers",
      );
      if (fs.existsSync(helperDir)) {
        const cmdPattern = /^apply-update-\d+\.cmd$/;
        const cmdEntries = fs
          .readdirSync(helperDir)
          .filter((n) => cmdPattern.test(n))
          .map((n) => {
            const fp = path.join(helperDir, n);
            try {
              return { fp, mtime: fs.statSync(fp).mtimeMs };
            } catch {
              return null;
            }
          })
          .filter(Boolean)
          // display-order-tie-breaks-nine-sites-cosmetic, 2026-09-09: see
          // the same tie-break above in this function -- deterministic
          // over readdir order on a same-millisecond mtime tie.
          .sort((a, b) => b.mtime - a.mtime || b.fp.localeCompare(a.fp));
        const toDelete = cmdEntries.slice(keep);
        for (const { fp } of toDelete) {
          try {
            fs.unlinkSync(fp);
          } catch (err) {
            log.debug(`Could not remove old helper cmd ${fp}: ${err.message}`);
          }
        }
      }
    } catch (err) {
      log.debug(`Could not prune helper dir: ${err.message}`);
    }

    // Also prune timestamped logs in the panel's logs dir (keep the stable
    // panel-update-last.log forever).
    try {
      const logsDir = getDataPaths().logsDir;
      const logPattern = /^panel-update-\d+\.log$/;
      const logEntries = fs
        .readdirSync(logsDir)
        .filter((n) => logPattern.test(n))
        .map((n) => {
          const fp = path.join(logsDir, n);
          try {
            return { fp, mtime: fs.statSync(fp).mtimeMs };
          } catch {
            return null;
          }
        })
        .filter(Boolean)
        // display-order-tie-breaks-nine-sites-cosmetic, 2026-09-09: see
        // the same tie-break added to readMostRecentApplyLog() above --
        // a same-millisecond mtime tie here decides which artifact gets
        // pruned as "old", so falling through to readdir order (no
        // ordering meaning, platform-dependent) is worth a deterministic
        // tie-break even though the cost of guessing wrong is just a
        // stale post-mortem log, not data loss.
        .sort((a, b) => b.mtime - a.mtime || b.fp.localeCompare(a.fp));
      const toDelete = logEntries.slice(keep);
      for (const { fp } of toDelete) {
        try {
          fs.unlinkSync(fp);
        } catch (err) {
          log.debug(`Could not remove old log ${fp}: ${err.message}`);
        }
      }
    } catch (err) {
      log.debug(`Could not prune logs dir: ${err.message}`);
    }
  }

  /**
   * Remove orphan .partial.<callId> files left behind by interrupted
   * downloads. Called at start() — at that moment no download can be in
   * progress, so everything matching either partial pattern is safe to
   * delete.
   *
   * Two distinct naming shapes, both written by downloadAndStageUpdate():
   *   - the staged binary download: `<stagedPath>.partial.<callId>` (no
   *     further suffix -- matches partialPattern below).
   *   - the client archive download: `.client-dist-<version>.partial.<callId>.zip`
   *     (or `.tar.gz` on Linux) -- did NOT match partialPattern (its `$`
   *     anchor requires the callId to be the last characters in the name,
   *     but the archive extension follows them), so a process crash between
   *     a successful client-archive download and its own happy-path unlink
   *     (anywhere inside stageClientDist(), or the gap before line ~714's
   *     cleanup) left one of these behind on every exeDir readdirSync scan
   *     forever -- an accumulating, never-swept leak matching only the
   *     unlucky half of "interrupted download", not both halves.
   *
   * 2026-09-08, god-dispatched (harden-updater-fileops #2, destructive):
   * the staged-binary pattern was `/\.partial\.\d+$/` with NO prefix
   * requirement at all -- it matched ANY file in exeDir ending in
   * ".partial.<digits>", not only ones this code created. exeDir is
   * wherever the operator installed the panel (Desktop, a shared tools
   * folder, anywhere), not a directory this process owns exclusively; any
   * unrelated file sharing that suffix shape (another tool's own partial-
   * write convention, or literally a file the operator happened to name
   * that way) was silently deleted on every single start(). Anchored to
   * require the panel's own exe basename + ".new"/".new2" prefix, matching
   * exactly what downloadAndStageUpdate() actually names its own file and
   * nothing else -- same fix shape as the client-archive pattern below,
   * which was already correctly prefix-anchored.
   *
   * 2026-09-10 (panel-update-download-temp-path-is-per-process-not-per-call):
   * <callId> changed shape from a bare `<pid>` to `<pid>-<seq>` (see
   * nextPartialCallId()) so a retry within the same process gets its own
   * temp path instead of colliding with a still-pending deferred cleanup
   * from the attempt before it. This regex is a HARD dependency on that
   * shape: cleanup fails CLOSED (no match, no delete, no error), so if the
   * callId shape ever changes again without updating the pattern below in
   * the SAME commit, every orphan of the new shape leaks silently,
   * forever, on every single start() -- see
   * panelUpdateCleanupOrphanPartials.test.js's dedicated coverage for this
   * exact shape, which asserts the cleanup actually MATCHES it, not just
   * that the regex compiles. The trailing `-\d+` is optional so an orphan
   * left by a panel binary from BEFORE this change (bare `<pid>`, no
   * counter) still gets swept once the operator upgrades to a binary that
   * has this fix -- a one-time transitional file, not an ongoing shape
   * this code ever writes again after this commit.
   */
  cleanupOrphanPartials() {
    if (typeof process.pkg === "undefined") return;
    const exeDir = path.dirname(this.getExeBasePath());
    let entries;
    try {
      entries = fs.readdirSync(exeDir);
    } catch {
      return;
    }
    const exeBaseName = path.basename(this.getExeBasePath());
    const escapedBaseName = exeBaseName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const partialPatterns = [
      new RegExp(`^${escapedBaseName}\\.new2?\\.partial\\.\\d+(?:-\\d+)?$`),
      /^\.client-dist-.+\.partial\.\d+(?:-\d+)?\.(?:zip|tar\.gz)$/,
    ];
    for (const name of entries) {
      if (!partialPatterns.some((pattern) => pattern.test(name))) continue;
      const fp = path.join(exeDir, name);
      try {
        fs.unlinkSync(fp);
        log.info(`Removed orphan download partial: ${name}`);
      } catch (err) {
        log.debug(`Could not remove orphan partial ${fp}: ${err.message}`);
      }
    }
  }

  /**
   * god-dispatched, 2026-09-08 (harden-updater-fileops #1 follow-up):
   * stageUpdateBundle() (updateBundle.js) copies the verified client bundle
   * into `client/dist.new-<version>` -- a fresh, version-named directory
   * every time, never reusing a prior one. Neither rollback() (Linux) nor
   * build.js's :rollback_update (Windows) ever cleans this up on a failed
   * apply -- both only restore the LIVE binary/client from their backups.
   * Confirmed unreachable-by-construction before writing this: downloadUpdate()
   * always starts a fresh download+stage cycle (its own comment: "Clear any
   * prior staged file so we always download fresh"), and getStagedUpdate()
   * -- the ONLY gate anything uses to find a stageable update -- requires a
   * valid, currently-referencing journal. Once rollback deletes the journal
   * (or a crash happens before one was ever written), nothing in this
   * codebase can discover or re-apply the orphaned directory again; it is
   * pure wasted disk, not a retry path being thrown away. Unlike the staged
   * BINARY (a fixed .new/.new2 slot that self-recycles on the very next
   * download attempt regardless of version -- see getStageSlotPath()), this
   * is namespaced by version and therefore unbounded: a different future
   * release's dist.new-<version> never touches a stale one.
   *
   * Reads the CURRENT journal's paths.stagedClient (if any, whatever its
   * phase) and never removes that exact directory, matching
   * cleanupOrphanPartials()'s "an inconclusive signal never authorises a
   * destructive action" philosophy: an unreadable/missing journal means
   * sweep nothing conditioned on it existing at all is impossible to prove,
   * so a corrupt journal fails toward keeping everything rather than
   * guessing which directory it might still be protecting.
   */
  cleanupOrphanStagedClientDirs() {
    if (typeof process.pkg === "undefined") return;
    const exeDir = path.dirname(this.getExeBasePath());
    const clientDir = path.join(exeDir, "client");
    let entries;
    try {
      entries = fs.readdirSync(clientDir, { withFileTypes: true });
    } catch {
      return;
    }
    const journalPath = path.join(exeDir, "update-bundle.json");
    let keepPath = null;
    if (fs.existsSync(journalPath)) {
      try {
        const journal = JSON.parse(fs.readFileSync(journalPath, "utf8"));
        if (journal?.paths?.stagedClient) {
          keepPath = path.resolve(journal.paths.stagedClient);
        }
      } catch (err) {
        log.debug(
          `Could not read update-bundle.json for orphan client-dir sweep, skipping this pass: ${err.message}`,
        );
        return;
      }
    }
    const stagedClientDirPattern = /^dist\.new-.+$/;
    for (const entry of entries) {
      if (!entry.isDirectory() || !stagedClientDirPattern.test(entry.name)) {
        continue;
      }
      const fullPath = path.join(clientDir, entry.name);
      if (keepPath && path.resolve(fullPath) === keepPath) continue;
      try {
        fs.rmSync(fullPath, { recursive: true, force: true });
        log.info(`Removed orphaned staged client bundle: ${entry.name}`);
      } catch (err) {
        log.debug(
          `Could not remove orphaned staged client bundle ${fullPath}: ${err.message}`,
        );
      }
    }
  }

  /**
   * true if version `a` is the same or newer than `b` (semver-ish, 3-4 parts).
   */
  isSameOrNewer(a, b) {
    if (a === b) return true;
    return this.isNewer(a, b);
  }
}

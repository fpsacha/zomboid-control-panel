// The environment SteamCMD runs with on Linux: its bundled 32-bit libraries,
// and a HOME it can write to. Shared by the install, update and mod routes
// (routes/server.js) and the automatic update (services/updateChecker.js).
import fs from "fs";
import path from "path";
import { createLogger } from "./logger.js";
import { getDataPaths } from "./paths.js";
const log = createLogger("SteamCMD");

function usableHome(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
    return dir;
  } catch (err) {
    log.debug(`Could not use ${dir} as SteamCMD's HOME: ${err.message}`);
    return null;
  }
}

// GH #147: a real user's SteamCMD install kept failing with "Missing file
// permissions" (exit 8), then "Missing configuration" once he widened the
// GAME install directory's own permissions — a permission change that MOVES
// the error rather than fixing it means the first failure was real and the
// thing widened wasn't what SteamCMD was actually complaining about. His own
// log named it directly: `Redirecting stderr to
// '/home/pzuser/Steam/logs/stderr.txt'` -- SteamCMD resolves its OWN client
// state (login cache, depot/workshop staging, logs) from $HOME, entirely
// separate from wherever `+force_install_dir` points the actual game files.
// The panel's bundled systemd unit (zomboid-panel.service) sandboxes the
// service with `ProtectHome=read-only`, which makes every write under
// $HOME fail at the mount-namespace level regardless of the target's own
// filesystem permissions -- chown/chmod on the install path can't touch it,
// because the real blocker is a completely different path the install guide
// never mentions (it only documents the `ReadWritePaths` trap for the GAME
// install dir itself, not for SteamCMD's own home-relative state).
// Redirecting HOME to a folder inside SteamCMD's own directory sidesteps
// the sandboxed /home entirely -- that directory is already required to be
// writable (SteamCMD downloads and updates itself there), so this needs no
// unit-file edit from the user and no relaxing of ProtectHome.
//
// A distribution's own SteamCMD lives in a folder the panel can't write to
// (/usr/games): its HOME is then a folder in the panel's data directory, and
// the panel's own HOME when even that fails.
export function buildLinuxSteamCmdEnv(steamcmdBinDir) {
  const steamHome =
    usableHome(path.join(steamcmdBinDir, ".steamhome")) ||
    usableHome(path.join(getDataPaths().dataDir, "steamhome"));
  const ldPaths = [
    path.join(steamcmdBinDir, "linux32"),
    path.join(steamcmdBinDir, "linux64"),
    steamcmdBinDir,
    process.env.LD_LIBRARY_PATH || "",
  ]
    .filter(Boolean)
    .join(":");
  return {
    ...process.env,
    LD_LIBRARY_PATH: ldPaths,
    ...(steamHome ? { HOME: steamHome } : {}),
  };
}

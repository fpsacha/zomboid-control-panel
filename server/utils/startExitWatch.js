// Whether a server that was just started has exited again, asked on each step
// of the wait for its RCON: that wait refuses Start and Stop for the server,
// and used to go on for its full 5 minutes after a boot crash.
//
// Only a server the scan has seen running counts (one in another container
// never is), and only after two clean "not running" answers in a row, a few
// steps apart: a failed scan says nothing, and a service may be restarting it.
const CHECK_EVERY = 3;
const CONFIRMATIONS = 2;

// `seenRunning`: the caller has just seen it, so the first look can wait.
export function createStartExitWatch(readProcessDetails, { seenRunning = false } = {}) {
  let step = seenRunning ? 1 : 0;
  let gone = 0;
  return async function hasExited() {
    if (typeof readProcessDetails !== "function" || step++ % CHECK_EVERY !== 0) return false;
    let details;
    try {
      details = await readProcessDetails();
    } catch {
      details = null;
    }
    if (!details || details.scanFailed) {
      gone = 0;
      return false;
    }
    if (details.running) {
      seenRunning = true;
      gone = 0;
      return false;
    }
    gone += 1;
    return seenRunning && gone >= CONFIRMATIONS;
  };
}

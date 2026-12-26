import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { generateStartSh } from "../../build.js";

// A TERM ends start.sh's `wait` at once, while the panel is still shutting
// down. start.sh then left and deleted the pidfile, so `systemctl restart`
// started a second panel next to the first, and nothing could find the first.
//
// The whole generated script runs here, on Linux and under Windows' Git Bash
// (where a stub stands in for setsid). A bash driver sends the signals: Node
// can only kill outright on Windows.
const BASH_COMMAND =
  process.platform !== "win32"
    ? "bash"
    : [
        path.join(process.env.ProgramFiles || "C:\\Program Files", "Git", "bin", "bash.exe"),
        path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Git", "bin", "bash.exe"),
      ].find((candidate) => fs.existsSync(candidate)) || null;

const roots = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

// The panel stubs end by themselves, so a failing run leaves nothing behind.
function install(panelScript) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "zcp-stop-wait-"));
  roots.push(root);
  fs.writeFileSync(path.join(root, "start.sh"), generateStartSh(), { mode: 0o755 });
  fs.writeFileSync(path.join(root, "ZomboidControlPanel"), `#!/bin/bash\n${panelScript}\n`, { mode: 0o755 });
  if (process.platform === "win32") {
    fs.mkdirSync(path.join(root, "bin"));
    fs.writeFileSync(path.join(root, "bin", "setsid"), '#!/bin/bash\nexec "$@"\n');
  }
  return root;
}

const DRIVER_HELPERS = `
[ -d bin ] && export PATH="$PWD/bin:$PATH"
alive() { kill -0 "$1" 2>/dev/null && echo yes || echo no; }
wait_for() { for _ in $(seq 1 100); do [ -s "$1" ] && return 0; sleep 0.1; done; echo "never appeared: $1"; exit 9; }
`;

// Runs a driver script in the install folder; returns its KEY=value lines.
function drive(root, driver) {
  const output = execFileSync(BASH_COMMAND, ["-s"], {
    cwd: root,
    input: `${DRIVER_HELPERS}${driver}`,
    encoding: "utf8",
    timeout: 25_000,
  });
  return Object.fromEntries([...output.matchAll(/^(\w+)=(.*)$/gm)].map(([, key, value]) => [key, value.trim()]));
}

describe.skipIf(!BASH_COMMAND)("start.sh: stopping while the panel is still shutting down", () => {
  it("ends only once the panel is gone", () => {
    const root = install("trap 'sleep 2; echo saved > saved.marker; exit 0' TERM\necho $$ > panel.pid\nfor _ in $(seq 1 150); do sleep 0.1; done");

    const result = drive(root, `
bash start.sh > start.log 2>&1 &
supervisor=$!
wait_for panel.pid
wait_for .supervisor.pid
kill -TERM "$supervisor"
wait "$supervisor"
echo "exit=$?"
echo "panel_alive=$(alive "$(cat panel.pid)")"
echo "saved=$([ -f saved.marker ] && echo yes || echo no)"
echo "pidfile=$([ -f .supervisor.pid ] && echo yes || echo no)"
`);

    expect(result).toEqual({ exit: "0", panel_alive: "no", saved: "yes", pidfile: "no" });
  }, 30_000);

  it("gives up after the timeout, and keeps the pidfile for the next start to find the panel by", () => {
    const root = install("trap '' TERM\necho $$ > panel.pid\nfor _ in $(seq 1 150); do sleep 0.1; done");

    const result = drive(root, `
export PANEL_SUPERVISOR_STOP_TIMEOUT_SECONDS=1 PANEL_SUPERVISOR_RECLAIM_TIMEOUT_SECONDS=1
bash start.sh > start.log 2>&1 &
supervisor=$!
wait_for panel.pid
wait_for .supervisor.pid
panel=$(cat .supervisor.pid)
kill -TERM "$supervisor"
wait "$supervisor"
echo "exit=$?"
echo "kept=$([ "$(cat .supervisor.pid 2>/dev/null)" = "$panel" ] && echo yes || echo no)"
bash start.sh > second.log 2>&1
echo "second_exit=$?"
echo "refused=$(grep -c 'Refusing to start a second instance' second.log)"
echo "still_kept=$([ "$(cat .supervisor.pid 2>/dev/null)" = "$panel" ] && echo yes || echo no)"
kill -KILL "$panel"
while [ "$(alive "$panel")" = yes ]; do sleep 0.1; done
# The panel's own last \`sleep\` still holds this folder open on Windows.
sleep 0.5
`);

    expect(result).toEqual({ exit: "0", kept: "yes", second_exit: "1", refused: "1", still_kept: "yes" });
  }, 30_000);

  it("still relaunches after a restart request and after a crash, and cleans up after a clean exit", () => {
    const root = install("echo launch >> launches.log\ncase $(wc -l < launches.log | tr -d ' ') in 1) exit 75 ;; 2) exit 1 ;; *) exit 0 ;; esac");

    const result = drive(root, `
export PANEL_SUPERVISOR_BACKOFF_SECONDS=0
bash start.sh > start.log 2>&1
echo "exit=$?"
echo "launches=$(wc -l < launches.log)"
echo "pidfile=$([ -f .supervisor.pid ] && echo yes || echo no)"
`);

    expect(result).toEqual({ exit: "0", launches: "3", pidfile: "no" });
  }, 30_000);
});

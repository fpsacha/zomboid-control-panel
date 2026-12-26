import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { generateStartBat } from "../../build.js";

// The repo's own Start.bat (run from source), run for real with npm stubbed on
// PATH. "Run as administrator" starts it in System32, and `npm`
// without `call` never comes back to a batch file, so its closing `pause` was
// skipped and the window closed on the error it was there to show.
const START_BAT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../Start.bat");
const tempDirs = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const env = (binDir) => ({
  SystemRoot: process.env.SystemRoot,
  ComSpec: process.env.ComSpec,
  TEMP: os.tmpdir(),
  TMP: os.tmpdir(),
  PATHEXT: ".COM;.EXE;.BAT;.CMD",
  PATH: [binDir, ...["", "WindowsPowerShell\\v1.0"].map((dir) => path.join(process.env.SystemRoot, "System32", dir))].filter(Boolean).join(";"),
});

describe.skipIf(process.platform !== "win32")("Start.bat (run from source)", () => {
  it("works in its own folder whatever folder it was started from, and stays open when the panel fails", () => {
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "zcp-start-source-")));
    tempDirs.push(root);
    const bin = path.join(root, "bin");
    fs.mkdirSync(bin);
    const log = path.join(root, "npm.log");
    fs.writeFileSync(path.join(bin, "npm.cmd"), `@echo %*^|%CD%>>"${log}"\r\n@if "%1"=="start" exit /b 1\r\n@exit /b 0\r\n`);
    // A line after the last one, `pause`, shows the script got that far.
    fs.writeFileSync(path.join(root, "Start.bat"), `${fs.readFileSync(START_BAT, "utf8")}\r\necho REACHED THE END\r\n`);

    const output = execFileSync("cmd.exe", ["/d", "/c", path.join(root, "Start.bat")], {
      cwd: os.tmpdir(),
      env: env(`${bin};${path.dirname(process.execPath)}`),
      encoding: "utf8",
      input: "",
    });

    expect(fs.readFileSync(log, "utf8").trim().split(/\r?\n/)).toEqual([
      `run install:all|${root}`,
      `run build|${root}`,
      `start|${root}`,
    ]);
    expect(output).toContain("REACHED THE END");
  });
});

// The released Start.bat needs delayed expansion, which removes "!" from every
// path it expands: in such a folder it looked for the panel somewhere else and
// said the binary was missing.
describe.skipIf(process.platform !== "win32")("released Start.bat and its folder's name", () => {
  function start(folderName) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "zcp-start-folder-"));
    tempDirs.push(root);
    const folder = path.join(root, folderName);
    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder, "Start.bat"), generateStartBat());
    const result = spawnSync("cmd.exe", ["/d", "/c", ".\\Start.bat"], { cwd: folder, env: env(), encoding: "utf8", input: "" });
    return { ...result, folder };
  }

  it("names the exclamation mark as the reason it can't start there", () => {
    const { status, stdout, folder } = start("Panel!");

    expect(status).toBe(1);
    expect(stdout).toContain("exclamation mark in its path");
    expect(stdout).toContain(`Panel!\\"`);
    expect(fs.readdirSync(folder)).toEqual(["Start.bat"]);
  });

  it("gets past that check in any other folder", () => {
    const { stdout, folder } = start("Panel (x86) & co");

    // No panel binary in this folder, so this is as far as it can go.
    expect(stdout).toContain("No ZomboidControlPanel binary found");
    expect(stdout).not.toContain("exclamation mark");
    expect(fs.existsSync(path.join(folder, "logs", "supervisor.log"))).toBe(true);
  }, 30_000);
});

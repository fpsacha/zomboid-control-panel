import { describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { createRequire } from "module";
import {
  assertReleaseStaging,
  createEmbeddedClientBundle,
  getClientDistFileHashes,
  readSqlWasmBase64,
  resolveApiContractVersion,
  resolveBuildSha,
} from "../../build.js";

describe("release folder cleanup", () => {
  it("accepts generated placeholders and preserves local panel state", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "zcp-staging-"));
    const dir = path.join(root, "release");
    try {
      expect(() => assertReleaseStaging(dir)).not.toThrow();
      fs.mkdirSync(path.join(dir, "data"), { recursive: true });
      fs.mkdirSync(path.join(dir, "logs"));
      for (const name of ["data/db.example.json", "data/README.txt", "logs/.gitkeep"]) {
        fs.writeFileSync(path.join(dir, name), "");
      }
      expect(() => assertReleaseStaging(dir)).not.toThrow();
      for (const name of ["data/db.json", "data/jwt.secret", "logs/combined.log", "paths.config.json", ".env"]) {
        const file = path.join(dir, name);
        fs.writeFileSync(file, "keep");
        expect(() => assertReleaseStaging(dir), name).toThrow(/Preserve/);
        expect(fs.readFileSync(file, "utf8")).toBe("keep");
        fs.unlinkSync(file);
      }
      fs.mkdirSync(path.join(dir, "data", "backups"));
      expect(() => assertReleaseStaging(dir)).toThrow(/Preserve/);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("standalone build metadata", () => {
  it("uses the supplied build SHA so client and executable builds share provenance", () => {
    expect(resolveBuildSha({ PANEL_BUILD_SHA: "  release-sha  " })).toBe(
      "release-sha",
    );
  });

  it("uses the stable API contract default and rejects malformed overrides", () => {
    expect(resolveApiContractVersion({})).toBe(1);
    expect(resolveApiContractVersion({ PANEL_API_CONTRACT_VERSION: "2" })).toBe(2);
    expect(resolveApiContractVersion({ PANEL_API_CONTRACT_VERSION: "0" })).toBe(1);
    expect(resolveApiContractVersion({ PANEL_API_CONTRACT_VERSION: "nope" })).toBe(1);
  });

  it("refuses to embed a client build from a different release", () => {
    const clientDist = fs.mkdtempSync(path.join(os.tmpdir(), "zcp-build-metadata-"));
    try {
      fs.writeFileSync(path.join(clientDist, "index.html"), "old frontend");
      fs.writeFileSync(
        path.join(clientDist, "build-info.json"),
        JSON.stringify({ panelVersion: "1.2.10", buildSha: "old-build", apiContractVersion: 1 }),
      );

      expect(() =>
        createEmbeddedClientBundle(clientDist, {
          panelVersion: "1.2.13",
          buildSha: "new-build",
          apiContractVersion: 1,
        }),
      ).toThrow("does not match the executable build");
    } finally {
      fs.rmSync(clientDist, { recursive: true, force: true });
    }
  });

  it("records stable hashes for every client file", () => {
    const clientDist = fs.mkdtempSync(path.join(os.tmpdir(), "zcp-client-hashes-"));
    try {
      fs.mkdirSync(path.join(clientDist, "assets"));
      fs.writeFileSync(path.join(clientDist, "index.html"), "index");
      fs.writeFileSync(path.join(clientDist, "assets", "app.js"), "app");

      expect(getClientDistFileHashes(clientDist)).toEqual({
        "assets/app.js": expect.any(String),
        "index.html": expect.any(String),
      });
      expect(Object.keys(getClientDistFileHashes(clientDist))).toEqual([
        "assets/app.js",
        "index.html",
      ]);
    } finally {
      fs.rmSync(clientDist, { recursive: true, force: true });
    }
  });
});

// The exe carries sql.js's wasm inline (SQL_WASM_B64, see server/utils/sqlJs.js)
// instead of as a loose file the updater never shipped (2026-10-07 crash).
describe("embedded sql.js WebAssembly", () => {
  it("embeds exactly the installed sql.js package's wasm", () => {
    const wasmPath = createRequire(import.meta.url).resolve("sql.js/dist/sql-wasm.wasm");
    const embedded = Buffer.from(readSqlWasmBase64(), "base64");
    expect(embedded.equals(fs.readFileSync(wasmPath))).toBe(true);
  });

  it("fails the build rather than embed something that isn't WebAssembly", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zcp-build-wasm-"));
    try {
      const notWasm = path.join(dir, "sql-wasm.wasm");
      fs.writeFileSync(notWasm, "not wasm");
      expect(() => readSqlWasmBase64(notWasm)).toThrow(/is not a valid WebAssembly module/);
      expect(() => readSqlWasmBase64(path.join(dir, "missing.wasm"))).toThrow(/ENOENT/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

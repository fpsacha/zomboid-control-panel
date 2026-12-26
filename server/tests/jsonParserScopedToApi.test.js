import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "fs";
import http from "http";
import path from "path";
import zlib from "zlib";
import { fileURLToPath } from "url";
import express from "express";

// SECURITY: the app-wide 1 MB JSON parser had no path, while the /api rate
// limiter has one, so a POST to any other path had its body read and parsed
// before its 404 with no per-address limit; and a compressed body was only
// measured once inflated (a few bytes of brotli, 1 MB of parsing). The
// parser is now mounted where the limiter is, and refuses compressed
// bodies.
//
// The two blocks are lifted out of server/index.js and run against a test
// app, so an edit there changes this test. The limiter is a stand-in that
// marks the request: a body may be parsed only where it ran.

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const indexSource = fs.readFileSync(path.join(__dirname, "..", "index.js"), "utf8");

function lift(startMarker, endMarker) {
  const start = indexSource.indexOf(startMarker);
  const end = indexSource.indexOf(endMarker, start);
  if (start < 0 || end < 0) throw new Error(`marker not found in index.js: ${startMarker} / ${endMarker}`);
  return indexSource.slice(start, end + endMarker.length);
}

const limiterBlock = lift("const apiLimiter = rateLimit({", 'app.use("/api/", apiLimiter);');
const parserBlock = lift('app.use("/api/debug/client-errors", express.json(', "appJsonParser(req, res, next)));");

// The two routes with a larger body limit, whose parsers run after the login
// check (a stand-in here: the "signed-in" header).
const largeParserBlock = lift("const filesTextSaveJsonParser", "chunkDeleteJsonParser(req, res, next) : next(),");

let server;
let port;

beforeAll(async () => {
  const app = express();
  const rateLimit = () => (req, _res, next) => {
    req.limited = true;
    next();
  };
  new Function("app", "rateLimit", limiterBlock)(app, rateLimit);
  new Function("app", "express", `
    ${parserBlock}
    app.use((req, res, next) => (req.headers["signed-in"] === "no" ? res.status(401).json({ parsed: req.body !== undefined }) : next()));
    ${largeParserBlock});
  `)(app, express);
  app.post("/api/chunks/delete-chunks", (req, res) => res.json({ chunks: req.body?.chunks?.length }));
  app.use((req, res) => res.json({ limited: Boolean(req.limited), parsed: req.body !== undefined }));
  app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.type || "error" }));
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = server.address().port;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

// Raw http.request so the path is sent exactly as written (fetch would
// normalise "/api/../x" and friends).
function post(rawPath, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port, method: "POST", path: rawPath, headers: { "content-type": "application/json", ...headers } },
      (res) => {
        let text = "";
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(text) }));
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

describe("the app-wide JSON parser", () => {
  it("leaves the body of a request outside /api unread", async () => {
    for (const p of ["/", "/login", "/assets/x.js"]) {
      const res = await post(p, JSON.stringify({ a: 1 }));
      expect(res.body, p).toEqual({ limited: false, parsed: false });
    }
  });

  it("still parses an /api request, behind the limiter", async () => {
    const res = await post("/api/auth/login", JSON.stringify({ a: 1 }));
    expect(res.body).toEqual({ limited: true, parsed: true });
  });

  // Adversary pass: paths that might reach the parser but not the limiter.
  it("never parses a body the limiter did not see, whatever the path looks like", async () => {
    for (const p of ["/api", "/api/", "/API/x", "/Api/X", "/apix", "/api.x", "/%61pi/x", "//api/x", "/api/../x", "/x/../api/y", "/api%2Fx", "/api;x"]) {
      const res = await post(p, JSON.stringify({ a: 1 }));
      expect(res.status, p).toBe(200);
      if (res.body.parsed) expect(res.body.limited, `${p} parsed without the limiter`).toBe(true);
    }
  });

  it("refuses a compressed body instead of inflating it", async () => {
    const big = JSON.stringify(Array.from({ length: 50_000 }, () => ({})));
    for (const [encoding, data] of [
      ["gzip", zlib.gzipSync(big)],
      ["br", zlib.brotliCompressSync(big)],
      ["deflate", zlib.deflateSync(big)],
    ]) {
      const res = await post("/api/auth/login", data, { "content-encoding": encoding });
      expect(res.status, encoding).toBe(415);
    }
    const errors = await post("/api/debug/client-errors", zlib.gzipSync("{}"), { "content-encoding": "gzip" });
    expect(errors.status).toBe(415);
  });

  it("takes a deletion of the 100,000 chunks the route allows, after the login check only", async () => {
    const chunks = Array.from({ length: 100_000 }, (_, i) => ({ file: `${1000 + (i % 900)}/${1000 + (i % 800)}.bin`, x: 1000 + (i % 900), y: 1000 + (i % 800), source: "chunkdata", cellX: 40, cellY: 40 }));
    const body = JSON.stringify({ saveName: "s", chunks });
    expect(body.length).toBeGreaterThan(1024 * 1024);

    const res = await post("/api/chunks/delete-chunks", body);
    expect(res).toEqual({ status: 200, body: { chunks: 100_000 } });

    const signedOut = await post("/api/chunks/delete-chunks", JSON.stringify({ a: 1 }), { "signed-in": "no" });
    expect(signedOut).toEqual({ status: 401, body: { parsed: false } });
    // Every other route keeps the 1 MB limit.
    expect((await post("/api/chunks/delete-region", body)).status).toBe(413);
  });
});

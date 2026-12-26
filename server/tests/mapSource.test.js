import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import dns from "dns";
import express from "express";
import fs from "fs";
import http from "http";
import https from "https";
import path from "path";

// The map a server uses instead of the game's own (services/mapSource.js,
// utils/publicHttps.js, GET/PUT /api/map/source).

let activeServer;
let user;
vi.mock("../database/init.js", async (importOriginal) => ({
  ...(await importOriginal()),
  getActiveServer: vi.fn(async () => activeServer),
  updateServer: vi.fn(async (_id, updates) => (activeServer = { ...activeServer, ...updates })),
}));

const { getPublicHttps, isPublicAddress, publicOnlyLookup, PublicHttpsError } = await import("../utils/publicHttps.js");
const { customMapsDir, deepZoomBase, parseDeepZoomMap, parseTileTemplate, probeDeepZoom } = await import(
  "../services/mapSource.js"
);
const { default: mapRoutes } = await import("../routes/mapProxy.js");

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
// pzmap.org's own descriptors for 42.20.0, read 2026-12-26.
const ISO_INFO = { w: 2318656, h: 1019040, skip: 0, cell_size: 256, maxlayer: 30, minlayer: -17, x0: 1040384, y0: -139296, sqr: 128 };
const TOP_INFO = { w: 19968, h: 16128, skip: 0, cell_size: 256, maxlayer: 30, minlayer: -17, x0: 0, y0: 0, sqr: 1 };
const dzi = (width, height, tile, extra = 'Overlap="0"') =>
  `<?xml version="1.0"?><Image TileSize="${tile}" ${extra} Format="png"><Size Width="${width}" Height="${height}"/></Image>`;

let server;
let base;
beforeEach(async () => {
  user = { id: "1", role: "admin" };
  activeServer = { id: 7, serverName: "usa", isRemote: true };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = user;
    next();
  });
  app.use("/api/map", mapRoutes);
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}/api/map`;
});

afterEach(async () => {
  vi.restoreAllMocks();
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(customMapsDir(), { recursive: true, force: true });
});

const put = async (body) => {
  const res = await fetch(`${base}/source`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ serverId: 7, ...body }),
  });
  return { status: res.status, body: await res.json() };
};

function writeMap(folder, { under = "", info = TOP_INFO, name = "base_top", image = PNG } = {}) {
  const dir = path.join(customMapsDir(), folder, under, name);
  fs.mkdirSync(path.join(dir, "layer0_files", "8"), { recursive: true });
  fs.writeFileSync(path.join(dir, "map_info.json"), JSON.stringify(info));
  fs.writeFileSync(path.join(dir, "layer0.dzi"), dzi(info.w, info.h, 256));
  fs.writeFileSync(path.join(dir, "layer0_files", "8", "0_0.png"), image);
  return dir;
}

describe("addresses the panel may read", () => {
  it("accepts public addresses only", () => {
    for (const ok of ["1.1.1.1", "104.21.3.4", "2606:4700::1111"]) expect(isPublicAddress(ok), ok).toBe(true);
    for (const bad of [
      "0.0.0.0", "10.1.2.3", "100.64.0.1", "127.0.0.1", "169.254.169.254", "172.16.0.1", "172.31.255.255",
      "192.168.1.1", "198.18.0.1", "224.0.0.1", "255.255.255.255", "::", "::1", "fe80::1", "fd00::1",
      "::ffff:127.0.0.1", "::ffff:7f00:1", "0:0:0:0:0:ffff:c0a8:101", "::ffff:8.8.8.8", "::127.0.0.1", "0:0:0:0:0:0:0:1",
      "64:ff9b::7f00:1", "2002:7f00:1::", "2001:0:7f00:1::", "2001:db8::1", "fc00::1", "fec0::1", "ff02::1", "fe80::1%eth0",
      "example.com", "",
    ]) {
      expect(isPublicAddress(bad), bad).toBe(false);
    }
  });

  it("refuses other schemes, credentials and private literals without connecting", async () => {
    const get = vi.spyOn(https, "get");
    for (const [url, reason] of [
      ["http://example.com/", "invalid"],
      ["file:///etc/passwd", "invalid"],
      ["https://user:pw@example.com/", "invalid"],
      ["https://127.0.0.1/", "private"],
      ["https://2130706433/", "private"],
      ["https://0x7f.1/", "private"],
      ["https://0177.0.0.1/", "private"],
      ["https://169.254.169.254/latest/meta-data/", "private"],
      ["https://[fd00::1]/", "private"],
      ["https://[fe80::1]/", "private"],
      ["https://[::ffff:127.0.0.1]/", "private"],
      ["https://[::1]/", "private"],
      ["https://[::ffff:10.0.0.1]/", "private"],
    ]) {
      await expect(getPublicHttps(url, { maxBytes: 10 }), url).rejects.toMatchObject({ reason });
    }
    expect(get).not.toHaveBeenCalled();
  });

  it("checks every address of a name at connect time", async () => {
    const lookup = (addresses) => {
      vi.spyOn(dns, "lookup").mockImplementation((_host, _opts, cb) => cb(null, addresses));
      return new Promise((resolve) => publicOnlyLookup("maps.example", { all: true }, (err, list) => resolve(err || list)));
    };
    const pub = { address: "1.1.1.1", family: 4 };
    expect(await lookup([pub])).toEqual([pub]);
    expect(await lookup([pub, { address: "192.168.1.5", family: 4 }])).toBeInstanceOf(PublicHttpsError);
    expect(await lookup([])).toBeInstanceOf(PublicHttpsError);
    // The request itself goes through that check: a name that points home fails
    // before any socket is opened.
    vi.spyOn(dns, "lookup").mockImplementation((_host, _opts, cb) => cb(null, [{ address: "127.0.0.1", family: 4 }]));
    await expect(getPublicHttps("https://maps.example/x", { maxBytes: 10 })).rejects.toMatchObject({ reason: "private" });
  });

  it("does not follow redirects and stops at the size limit", async () => {
    const answers = { "/moved": [302, ""], "/big": [200, "x".repeat(5000)], "/ok": [200, "fine"] };
    const upstream = http.createServer((req, res) => {
      const [status, text] = answers[req.url];
      res.writeHead(status, { "Content-Type": "text/plain", Location: "https://127.0.0.1/" });
      res.end(text);
    });
    await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    // Plain http to a local server stands in for the TLS connection.
    vi.spyOn(https, "get").mockImplementation((url, options, cb) =>
      http.get({ port: upstream.address().port, host: "127.0.0.1", path: url.pathname, signal: options.signal }, cb),
    );
    const get = (p) => getPublicHttps(`https://maps.example${p}`, { maxBytes: 1000 });
    await expect(get("/moved")).rejects.toMatchObject({ reason: "redirect" });
    await expect(get("/big")).rejects.toMatchObject({ reason: "too-large" });
    expect((await get("/ok")).body.toString()).toBe("fine");
    await new Promise((resolve) => upstream.close(resolve));
  });
});

// The whole way from the admin's request to the socket. The stand-in for
// https.get asks the request's own lookup for addresses, as a socket does,
// then talks to a local server over plain http.
describe("checking a web address before it is saved", () => {
  let upstream;
  let files;
  let asked;
  let dnsAnswers;
  beforeEach(async () => {
    asked = [];
    files = {
      "/usa/base_top/map_info.json": { body: JSON.stringify(TOP_INFO) },
      "/usa/base_top/layer0.dzi": { body: dzi(19968, 16128, 256) },
      "/usa/base_top/layer0_files/8/0_0.png": { body: PNG, type: "image/png" },
    };
    upstream = http.createServer((req, res) => {
      asked.push(req.url);
      const file = files[req.url];
      res.writeHead(file ? file.status || 200 : 404, { "Content-Type": file?.type || "text/plain", ...file?.headers });
      res.end(file?.body);
    });
    await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    dnsAnswers = () => ["1.1.1.1"];
    let lookups = 0;
    vi.spyOn(dns, "lookup").mockImplementation((_host, _opts, cb) =>
      cb(null, dnsAnswers(lookups++).map((address) => ({ address, family: address.includes(":") ? 6 : 4 }))),
    );
    vi.spyOn(https, "get").mockImplementation((url, options, cb) =>
      http.get({
        host: url.hostname,
        port: upstream.address().port,
        path: url.pathname,
        agent: false,
        signal: options.signal,
        lookup: (host, opts, done) =>
          options.lookup(host, opts, (err) => {
            if (err) return done(err);
            return opts.all ? done(null, [{ address: "127.0.0.1", family: 4 }]) : done(null, "127.0.0.1", 4);
          }),
      }, cb),
    );
  });
  afterEach(() => new Promise((resolve) => upstream.close(resolve)));

  const save = async () => {
    const { status, body } = await put({ kind: "url", url: "https://maps.example/usa/", credit: "Someone" });
    return status === 200 ? "saved" : body.code;
  };

  it("saves a real map, with the pictures' address for the browser", async () => {
    expect(await save()).toBe("saved");
    expect(activeServer.mapSource).toMatchObject({ kind: "url", credit: "Someone" });
    const shown = await (await fetch(`${base}/source`)).json();
    expect(shown.top.tiles).toBe("https://maps.example/usa/base_top/layer{f}_files/{z}/{x}_{y}.png");
  });

  it("refuses a name whose address turns private between two requests, and never reaches it", async () => {
    dnsAnswers = (n) => (n < 1 ? ["1.1.1.1"] : ["127.0.0.1"]);
    expect(await save()).toBe("MAP_SOURCE_PRIVATE_ADDRESS");
    expect(asked.length).toBeLessThanOrEqual(1);
    expect(activeServer.mapSource).toBeUndefined();
  });

  it("refuses names with a private address in IPv4 or IPv6, also next to a public one", async () => {
    for (const addresses of [["10.0.0.8"], ["::1"], ["fd12::1"], ["::ffff:192.168.0.1"], ["1.1.1.1", "::1"], ["2606:4700::1111", "127.0.0.1"]]) {
      dnsAnswers = () => addresses;
      expect(await save(), addresses.join()).toBe("MAP_SOURCE_PRIVATE_ADDRESS");
    }
    expect(asked).toEqual([]);
  });

  it("refuses redirects without following them", async () => {
    for (const status of [301, 302, 303, 307, 308]) {
      asked.length = 0;
      for (const name of ["/usa/base/map_info.json", "/usa/base_top/map_info.json"]) {
        files[name] = { status, headers: { Location: "/secret" }, body: "" };
      }
      expect(await save(), String(status)).toBe("MAP_SOURCE_REDIRECTS");
      expect(asked).not.toContain("/secret");
    }
  });

  it("refuses answers that are too large or not a map picture", async () => {
    const good = files["/usa/base_top/layer0_files/8/0_0.png"];
    for (const [name, bad] of [
      ["/usa/base_top/map_info.json", { body: JSON.stringify(TOP_INFO) + " ".repeat(40 * 1024 * 1024) }],
      ["/usa/base_top/layer0_files/8/0_0.png", { body: "<html>Sign in</html>", type: "image/png" }],
      ["/usa/base_top/layer0_files/8/0_0.png", { body: '<svg xmlns="http://www.w3.org/2000/svg"/>', type: "image/svg+xml" }],
    ]) {
      const before = files[name];
      files[name] = bad;
      expect(await save(), name).toBe("MAP_SOURCE_NOT_A_MAP");
      files[name] = before;
    }
    expect(files["/usa/base_top/layer0_files/8/0_0.png"]).toBe(good);
    expect(activeServer.mapSource).toBeUndefined();
  });
});

describe("reading a map's geometry", () => {
  it("reads pzmap2dzi's isometric and top-down descriptors", () => {
    expect(parseDeepZoomMap(JSON.stringify(ISO_INFO), dzi(2318656, 1019040, 2048), { type: "iso" })).toEqual({
      type: "iso", tileSize: 2048, width: 2318656, height: 1019040, maxLevel: 22,
      squarePx: 128, originX: 1040384, originY: -139296, minFloor: -1, maxFloor: 7, ext: "png",
    });
    // A half-size render ("skip") of the same world.
    expect(
      parseDeepZoomMap(JSON.stringify({ ...ISO_INFO, x0: 1036288, skip: 1 }), dzi(1157312, 509520, 1024), { type: "iso" }),
    ).toMatchObject({ squarePx: 64, originX: 518144, originY: -69648, maxLevel: 21 });
    expect(parseDeepZoomMap(JSON.stringify(TOP_INFO), dzi(19968, 16128, 256), { type: "top" })).toMatchObject({
      squarePx: 1, originX: 0, maxLevel: 15, minFloor: 0, maxFloor: 0,
    });
  });

  it("refuses descriptors it could not place squares with", () => {
    const read = (info, text) => parseDeepZoomMap(JSON.stringify(info), text, { type: "top" });
    expect(read({ ...TOP_INFO, sqr: 0 }, dzi(100, 100, 256))).toBe(null);
    expect(read({ ...TOP_INFO, x0: undefined }, dzi(100, 100, 256))).toBe(null);
    expect(read(TOP_INFO, dzi(100, 100, 256, 'Overlap="1"'))).toBe(null);
    expect(read(TOP_INFO, dzi(1e12, 100, 256))).toBe(null);
    expect(parseDeepZoomMap("<html>", dzi(100, 100, 256), { type: "top" })).toBe(null);
  });

  it("takes the viewer page or either picture folder as the address", () => {
    for (const url of [
      "https://maps.example/usa/", "https://maps.example/usa/base/", "https://maps.example/usa/base_top/layer0.dzi",
      "https://maps.example/usa/pzmap.html?x=1#2",
    ]) {
      expect(deepZoomBase(url)).toBe("https://maps.example/usa");
    }
  });

  it("finds the map under html/map_data and needs a real picture", async () => {
    const files = {
      "html/map_data/base_top/map_info.json": JSON.stringify(TOP_INFO),
      "html/map_data/base_top/layer0.dzi": dzi(19968, 16128, 256),
      "html/map_data/base_top/layer0_files/8/0_0.png": PNG,
    };
    const read = async (rel) => (files[rel] === undefined ? null : Buffer.from(files[rel]));
    expect((await probeDeepZoom(read)).top).toMatchObject({ dir: "html/map_data/base_top", width: 19968 });
    files["html/map_data/base_top/layer0_files/8/0_0.png"] = "<html>not found</html>";
    expect(await probeDeepZoom(read)).toBe(null);
  });

  it("reads a z/x/y tile address", () => {
    const input = { url: "https://t.example/{z}/{x}/{y}.png", maxZoom: 13, squareZoom: 9, tileSize: 256, worldWidth: 120832, worldHeight: 77824 };
    expect(parseTileTemplate(input).view).toMatchObject({ type: "top", squarePx: 16, width: 1933312, height: 1245184, maxLevel: 13 });
    const code = (over) => {
      try {
        parseTileTemplate({ ...input, ...over });
      } catch (err) {
        return err.code;
      }
    };
    expect(code({ url: "https://t.example/{z}/{x}.png" })).toBe("MAP_SOURCE_INVALID_URL");
    expect(code({ url: "https://{z}.example/{x}/{y}.png" })).toBe("MAP_SOURCE_INVALID_URL");
    expect(code({ url: "https://10.0.0.1/{z}/{x}/{y}.png" })).toBe("MAP_SOURCE_PRIVATE_ADDRESS");
    expect(code({ worldWidth: 0 })).toBe("MAP_SOURCE_INVALID_NUMBERS");
    expect(code({ maxZoom: null })).toBe("MAP_SOURCE_INVALID_NUMBERS");
    expect(code({ maxZoom: 24, squareZoom: 0 })).toBe("MAP_SOURCE_INVALID_NUMBERS");
  });
});

describe("GET/PUT /api/map/source", () => {
  it("lets only an admin choose, and everyone signed in read", async () => {
    for (const role of ["technician", "moderator", "custom"]) {
      user = { id: "2", role };
      expect((await put({ kind: "grid" })).status, role).toBe(403);
      expect((await fetch(`${base}/source/folders`)).status, role).toBe(403);
      expect((await fetch(`${base}/source`)).status, role).toBe(200);
    }
    user = undefined;
    expect((await put({ kind: "grid" })).status).toBe(401);
    expect(activeServer.mapSource).toBeUndefined();
    user = { id: "1", role: "admin" };
    expect((await put({ kind: "grid" })).body.kind).toBe("grid");
    expect((await put({ kind: "vanilla" })).body).toMatchObject({ kind: "vanilla", serverId: 7 });
  });

  it("does not save on a server the page wasn't showing", async () => {
    const answer = await put({ kind: "grid", serverId: 8 });
    expect(answer).toMatchObject({ status: 409, body: { code: "MAP_SOURCE_SERVER_CHANGED" } });
    expect(activeServer.mapSource).toBeUndefined();
  });

  it("needs a credit for a map from a web address", async () => {
    const answer = await put({ kind: "url", url: "https://maps.example/usa", credit: "  " });
    expect(answer).toMatchObject({ status: 400, body: { code: "MAP_SOURCE_CREDIT_REQUIRED" } });
  });

  it("serves a map from the custom-maps folder, and nothing else in or around it", async () => {
    writeMap("usa");
    fs.writeFileSync(path.join(customMapsDir(), "secret.png"), PNG);
    expect((await (await fetch(`${base}/source/folders`)).json()).folders).toEqual(["usa"]);
    const saved = await put({ kind: "folder", folder: "usa" });
    expect(saved.status).toBe(200);
    expect(saved.body.top.tiles).toMatch(/^\/api\/map\/custom\/top\/\{f\}\/\{z\}\/\{x\}_\{y\}\.png\?v=\d+$/);
    const tile = (p) => fetch(`${base}/custom/${p}`);
    const ok = await tile("top/0/8/0_0.png");
    expect([ok.status, ok.headers.get("content-type")]).toEqual([200, "image/png"]);
    for (const p of [
      "top/0/8/1_0.png", "top/1/8/0_0.png", "top/0/99/0_0.png", "iso/0/8/0_0.png", "top/0/8/0_0.jpg",
      "top/0/8/..%2F..%2F..%2F..%2Fsecret.png", "top/..%2F..%2Fx/8/0_0.png", "constructor/0/8/0_0.png",
    ]) {
      expect((await tile(p)).status, p).toBe(404);
    }
    for (const folder of ["..", "../data", "usa/base_top", "C:\\Windows", "", ".hidden", null, "missing"]) {
      expect((await put({ kind: "folder", folder })).body.code, String(folder)).toBe("MAP_SOURCE_FOLDER_NOT_FOUND");
    }
  });

  it("knows whether the server's world is the game's own", async () => {
    const dir = path.join(customMapsDir(), "..", "Zomboid", "Server");
    fs.mkdirSync(dir, { recursive: true });
    activeServer = { id: 7, serverName: "usa", zomboidDataPath: path.dirname(dir) };
    const vanilla = async (ini) => {
      fs.writeFileSync(path.join(dir, "usa.ini"), ini);
      return (await (await fetch(`${base}/source`)).json()).vanillaWorld;
    };
    expect(await vanilla("Map=RUSA Spawn West;Real USA Country\n")).toBe(false);
    expect(await vanilla("Map=RavenCreek;Muldraugh, KY\n")).toBe(true);
    expect(await vanilla("PVP=true\n")).toBe(true);
    fs.rmSync(path.join(dir, "usa.ini"));
    expect((await (await fetch(`${base}/source`)).json()).vanillaWorld).toBe(null);
  });
});

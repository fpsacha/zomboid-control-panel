// Which picture World Map and Chunk Cleaner draw under a server's markers.
// The default is the game's own map (routes/mapProxy.js). A server whose world
// is another one can use:
//   - "tiles": a map rendered with pzmap2dzi (the renderer behind pzmap.org),
//     from a web address or from a folder in the panel's data folder, or any
//     z/x/y tile address with a top-down picture;
//   - "grid": no picture, only the squares.
//
// The panel never relays pictures of a web address: the viewer's browser loads
// them. It reads such an address once, when an admin saves it, to learn the
// map's geometry (utils/publicHttps.js: public https addresses only).
import fs from "fs";
import path from "path";
import { getDataPaths } from "../utils/paths.js";
import { ErrorCode } from "../utils/errorCodes.js";
import { getPublicHttps, parsePublicHttpsUrl, PublicHttpsError } from "../utils/publicHttps.js";
import { serverConfigDirOf } from "../utils/serverConfigPath.js";
import { readModLists } from "./modSmartContext.js";

const DESCRIPTOR_MAX_BYTES = 256 * 1024;
const TILE_MAX_BYTES = 16 * 1024 * 1024;
const MAX_PIXELS = 2 ** 27;
// The floors World Map offers (client worldMapFloorBounds.ts).
const FLOOR_MIN = -1;
const FLOOR_MAX = 7;
const VANILLA_MAP = "Muldraugh, KY";

const CONTENT_TYPES = {
  webp: "image/webp",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
};

export class MapSourceError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = "MapSourceError";
    this.code = code;
    this.status = status;
  }
}

const notAMap = () =>
  new MapSourceError(
    ErrorCode.MAP_SOURCE_NOT_A_MAP,
    "No usable map was found there. The panel needs a map made with pzmap2dzi (map_info.json and layer0.dzi), or the address of its picture tiles.",
  );

export function customMapsDir() {
  return path.join(getDataPaths().dataDir, "custom-maps");
}

const FOLDER_NAME_RE = /^[^\\/:*?"<>|\p{Cc}]{1,100}$/u;

function customMapRoot(folder) {
  if (typeof folder !== "string" || !FOLDER_NAME_RE.test(folder) || folder.startsWith(".")) return null;
  const root = path.resolve(customMapsDir());
  const full = path.resolve(root, folder);
  return path.dirname(full) === root ? full : null;
}

export async function listCustomMapFolders() {
  const entries = await fs.promises.readdir(customMapsDir(), { withFileTypes: true }).catch(() => []);
  return entries
    .filter((entry) => !entry.isFile() && customMapRoot(entry.name))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b))
    .slice(0, 200);
}

// A file of a custom map, or null when it isn't there. The real path has to
// stay inside the map's real folder.
async function readCustomMapFile(folder, relPath, maxBytes) {
  const mapRoot = customMapRoot(folder);
  if (!mapRoot) return null;
  try {
    const realRoot = await fs.promises.realpath(mapRoot);
    const real = await fs.promises.realpath(path.join(realRoot, relPath));
    if (!real.startsWith(realRoot + path.sep)) return null;
    const stat = await fs.promises.stat(real);
    if (!stat.isFile() || stat.size > maxBytes) return null;
    return await fs.promises.readFile(real);
  } catch {
    return null;
  }
}

export function isImage(buffer) {
  if (buffer.length < 12) return false;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return true;
  if (buffer.readUInt32BE(0) === 0x89504e47) return true;
  return buffer.toString("latin1", 0, 4) === "RIFF" && buffer.toString("latin1", 8, 12) === "WEBP";
}

const wholeNumber = (value, min, max) => {
  const n = typeof value === "number" || (typeof value === "string" && value.trim()) ? Number(value) : NaN;
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
};

/** Geometry from pzmap2dzi's two descriptors, or null when they don't fit. */
export function parseDeepZoomMap(infoText, dziText, { type }) {
  let info;
  try {
    info = JSON.parse(infoText);
  } catch {
    return null;
  }
  const attr = (name) => dziText.match(new RegExp(`\\b${name}="([^"]{1,20})"`))?.[1];
  const tileSize = wholeNumber(attr("TileSize"), 64, 8192);
  const width = wholeNumber(attr("Width"), 1, MAX_PIXELS);
  const height = wholeNumber(attr("Height"), 1, MAX_PIXELS);
  const ext = attr("Format")?.toLowerCase();
  const x0 = wholeNumber(info?.x0, -MAX_PIXELS, MAX_PIXELS);
  const y0 = wholeNumber(info?.y0, -MAX_PIXELS, MAX_PIXELS);
  const sqr = wholeNumber(info?.sqr, 1, 1024);
  const skip = wholeNumber(info?.skip ?? 0, 0, 10);
  if (!tileSize || !width || !height || !CONTENT_TYPES[ext] || (attr("Overlap") ?? "0") !== "0") return null;
  if (x0 === null || y0 === null || !sqr || skip === null) return null;
  const scale = 2 ** skip;
  // maxlayer is one past the last floor.
  const lowest = wholeNumber(info?.minlayer ?? 0, -64, 64) ?? 0;
  const above = wholeNumber(info?.maxlayer ?? 1, -64, 64) ?? 1;
  const isTop = type === "top";
  return {
    type,
    tileSize,
    width,
    height,
    maxLevel: Math.ceil(Math.log2(Math.max(width, height))),
    // One square in picture pixels, and where square 0,0 sits.
    squarePx: sqr / scale,
    originX: x0 / scale,
    originY: y0 / scale,
    minFloor: isTop ? 0 : Math.min(0, Math.max(FLOOR_MIN, lowest)),
    maxFloor: isTop ? 0 : Math.max(0, Math.min(FLOOR_MAX, above - 1)),
    ext,
  };
}

async function probeView(read, dir, type) {
  const at = (file) => (dir ? `${dir}/${file}` : file);
  const info = await read(at("map_info.json"), DESCRIPTOR_MAX_BYTES);
  if (!info) return null;
  const dzi = await read(at("layer0.dzi"), DESCRIPTOR_MAX_BYTES);
  if (!dzi) return null;
  const view = parseDeepZoomMap(info.toString("utf8"), dzi.toString("utf8"), { type });
  if (!view) return null;
  // The deepest level whose one tile holds the whole map.
  const level = Math.min(view.maxLevel, Math.floor(Math.log2(view.tileSize)));
  const tile = await read(at(`layer0_files/${level}/0_0.${view.ext}`), TILE_MAX_BYTES);
  return tile && isImage(tile) ? { ...view, dir } : null;
}

/** The isometric and top-down pictures under a pzmap2dzi output folder. */
export async function probeDeepZoom(read) {
  for (const root of ["", "map_data", "html/map_data"]) {
    const under = (name) => (root ? `${root}/${name}` : name);
    const [iso, top] = await Promise.all([
      probeView(read, under("base"), "iso"),
      probeView(read, under("base_top"), "top"),
    ]);
    if (iso || top) return { ...(iso && { iso }), ...(top && { top }) };
  }
  return null;
}

function translateFetchError(err) {
  if (!(err instanceof PublicHttpsError)) throw err;
  if (err.reason === "invalid") {
    throw new MapSourceError(
      ErrorCode.MAP_SOURCE_INVALID_URL,
      "Enter a complete address that starts with https://, without a user name or password in it.",
    );
  }
  if (err.reason === "private") {
    throw new MapSourceError(
      ErrorCode.MAP_SOURCE_PRIVATE_ADDRESS,
      "This address is inside a private network. The panel only reads maps from public addresses. For a map on your own machine, use a folder instead.",
    );
  }
  if (err.reason === "too-large") throw notAMap();
  if (err.reason === "redirect") {
    throw new MapSourceError(
      ErrorCode.MAP_SOURCE_REDIRECTS,
      "This address forwards to another one. Open it in your browser and enter the address you end up on.",
    );
  }
  throw new MapSourceError(
    ErrorCode.MAP_SOURCE_UNREACHABLE,
    "The panel could not reach this address. Check it and try again.",
    502,
  );
}

// Reads files of one web address: null for one that isn't there. The whole
// check has to end before the page gives up waiting for its answer (15 s).
const CHECK_DEADLINE_MS = 12_000;
const REQUEST_TIMEOUT_MS = 6_000;
function webReader() {
  const deadline = Date.now() + CHECK_DEADLINE_MS;
  return async (url, maxBytes) => {
    try {
      const timeoutMs = Math.max(1, Math.min(REQUEST_TIMEOUT_MS, deadline - Date.now()));
      const { status, body } = await getPublicHttps(url, { maxBytes, timeoutMs });
      if (status === 200) return body;
      if (status >= 500) throw new PublicHttpsError("unreachable", `HTTP ${status}`);
      return null;
    } catch (err) {
      return translateFetchError(err);
    }
  };
}

// What people paste: the viewer's page, or one of the two picture folders.
export function deepZoomBase(address) {
  let url;
  try {
    url = parsePublicHttpsUrl(address);
  } catch (err) {
    return translateFetchError(err);
  }
  url.search = "";
  url.hash = "";
  url.pathname = url.pathname
    .replace(/\/[^/]*\.(?:html?|json|dzi)$/i, "/")
    .replace(/\/+$/, "")
    .replace(/\/base(?:_top)?$/, "");
  return url.href.replace(/\/+$/, "");
}

async function resolveUrlSource(address) {
  const base = deepZoomBase(address);
  const get = webReader();
  const found = await probeDeepZoom((rel, maxBytes) => get(`${base}/${rel}`, maxBytes));
  if (!found) throw notAMap();
  return { url: base, views: found };
}

async function resolveFolderSource(folder) {
  const root = customMapRoot(folder);
  if (!root || !fs.existsSync(root)) {
    throw new MapSourceError(
      ErrorCode.MAP_SOURCE_FOLDER_NOT_FOUND,
      "This folder is not in the panel's custom-maps folder.",
      404,
    );
  }
  const found = await probeDeepZoom((rel, maxBytes) => readCustomMapFile(folder, rel, maxBytes));
  if (!found) throw notAMap();
  return { folder, views: found };
}

const fillTile = (template, z, x, y) =>
  template.replaceAll("{z}", String(z)).replaceAll("{x}", String(x)).replaceAll("{y}", String(y));

/** A z/x/y tile address: top-down, square 0,0 in the top left corner. */
export function parseTileTemplate(input) {
  const template = typeof input?.url === "string" ? input.url.trim() : "";
  if (template.length > 500 || !["{z}", "{x}", "{y}"].every((part) => template.includes(part))) {
    throw new MapSourceError(
      ErrorCode.MAP_SOURCE_INVALID_URL,
      "The tile address needs {z}, {x} and {y} in it.",
    );
  }
  let sample;
  try {
    sample = parsePublicHttpsUrl(fillTile(template, 0, 0, 0));
    // The parts that change must not pick the host.
    if (parsePublicHttpsUrl(fillTile(template, 1, 2, 3)).origin !== sample.origin) {
      throw new PublicHttpsError("invalid", "The host changes from tile to tile");
    }
  } catch (err) {
    return translateFetchError(err);
  }
  const maxZoom = wholeNumber(input.maxZoom, 0, 24);
  const squareZoom = wholeNumber(input.squareZoom, 0, 24);
  const tileSize = wholeNumber(input.tileSize ?? 256, 64, 4096);
  const worldWidth = wholeNumber(input.worldWidth, 1, 2 ** 20);
  const worldHeight = wholeNumber(input.worldHeight, 1, 2 ** 20);
  if (
    maxZoom === null || squareZoom === null || tileSize === null || worldWidth === null || worldHeight === null ||
    Math.max(worldWidth, worldHeight) * 2 ** (maxZoom - squareZoom) > MAX_PIXELS
  ) {
    throw new MapSourceError(
      ErrorCode.MAP_SOURCE_INVALID_NUMBERS,
      "Check the numbers: zoom levels from 0 to 24, a tile size from 64 to 4096, and the size of the world in squares.",
    );
  }
  const squarePx = 2 ** (maxZoom - squareZoom);
  return {
    template,
    view: {
      type: "top",
      tileSize,
      width: Math.max(1, Math.round(worldWidth * squarePx)),
      height: Math.max(1, Math.round(worldHeight * squarePx)),
      maxLevel: maxZoom,
      squarePx,
      originX: 0,
      originY: 0,
      minFloor: 0,
      maxFloor: 0,
    },
    fields: { maxZoom, squareZoom, tileSize, worldWidth, worldHeight },
  };
}

async function resolveTemplateSource(input) {
  const { template, view, fields } = parseTileTemplate(input);
  // The zoom at which one tile holds the whole map, then the map's middle a
  // little closer: not every map has pictures for the first one.
  const fit = Math.max(
    0,
    Math.min(view.maxLevel, view.maxLevel - Math.ceil(Math.log2(Math.max(view.width, view.height) / view.tileSize))),
  );
  const get = webReader();
  for (const zoom of [fit, Math.min(view.maxLevel, fit + 3)]) {
    const span = view.tileSize * 2 ** (view.maxLevel - zoom);
    const tile = await get(
      fillTile(template, zoom, Math.floor(view.width / 2 / span), Math.floor(view.height / 2 / span)),
      TILE_MAX_BYTES,
    );
    if (tile && isImage(tile)) return { url: template, ...fields, views: { top: view } };
  }
  throw notAMap();
}

/** Checks what an admin entered and returns the record to keep, or throws. */
export async function resolveMapSource(input) {
  const kind = input?.kind;
  if (kind === "vanilla") return null;
  if (kind === "grid") return { kind };
  const credit = typeof input?.credit === "string" ? input.credit.replace(/\p{Cc}/gu, " ").trim().slice(0, 200) : "";
  if (kind === "folder") {
    return { kind, credit, ...(await resolveFolderSource(input.folder)), savedAt: Date.now() };
  }
  if (kind !== "url" && kind !== "tiles") {
    throw new MapSourceError(ErrorCode.MAP_SOURCE_NOT_A_MAP, "Unknown kind of map");
  }
  // Someone else's pictures are never shown without saying whose they are.
  if (!credit) {
    throw new MapSourceError(
      ErrorCode.MAP_SOURCE_CREDIT_REQUIRED,
      "Say who made this map. The panel shows it on the map.",
    );
  }
  const resolved = kind === "url" ? await resolveUrlSource(input.url) : await resolveTemplateSource(input);
  return { kind, credit, ...resolved, savedAt: Date.now() };
}

/** The view as the browser needs it: geometry plus an address pattern. */
function clientView(source, name) {
  const view = source.views?.[name];
  if (!view) return undefined;
  const { dir, ext, ...geometry } = view;
  if (source.kind === "tiles") return { ...geometry, tiles: source.url };
  if (source.kind === "url") {
    return { ...geometry, tiles: `${source.url}/${dir}/layer{f}_files/{z}/{x}_{y}.${ext}` };
  }
  return { ...geometry, tiles: `/api/map/custom/${name}/{f}/{z}/{x}_{y}.${ext}?v=${source.savedAt}` };
}

// Whether the world this server loads is the game's own (its Map= line has
// Kentucky in it). null: unknown, e.g. a server on another machine.
async function hasVanillaWorld(server) {
  const name = server?.serverName;
  const dir = server && !server.isRemote ? serverConfigDirOf(server).dir : null;
  if (!dir || !name) return null;
  try {
    const ini = await fs.promises.readFile(path.join(dir, `${name}.ini`), "utf8");
    return readModLists(ini).maps.includes(VANILLA_MAP);
  } catch {
    return null;
  }
}

export async function describeMapSource(server) {
  const source = server?.mapSource;
  const base = { serverId: server?.id ?? null, vanillaWorld: await hasVanillaWorld(server) };
  if (!source) return { ...base, kind: "vanilla" };
  return {
    ...base,
    kind: source.kind,
    credit: source.credit || "",
    url: source.url,
    folder: source.folder,
    maxZoom: source.maxZoom,
    squareZoom: source.squareZoom,
    tileSize: source.tileSize,
    worldWidth: source.worldWidth,
    worldHeight: source.worldHeight,
    iso: clientView(source, "iso"),
    top: clientView(source, "top"),
  };
}

/** One tile of a map kept in the custom-maps folder, or null. */
export async function readCustomTile(source, { view: name, floor, level, tile }) {
  const view = source?.kind === "folder" ? source.views?.[name] : null;
  if (!view) return null;
  const f = wholeNumber(floor, view.minFloor, view.maxFloor);
  const z = wholeNumber(level, 0, view.maxLevel);
  const match = /^(\d{1,7}_\d{1,7})\.([a-z]{3,4})$/.exec(tile);
  if (f === null || z === null || !match || match[2] !== view.ext) return null;
  const body = await readCustomMapFile(
    source.folder,
    path.join(view.dir, `layer${f}_files`, String(z), `${match[1]}.${view.ext}`),
    TILE_MAX_BYTES,
  );
  return body && isImage(body) ? { body, contentType: CONTENT_TYPES[view.ext] } : null;
}

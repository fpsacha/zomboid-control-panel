import { EventEmitter } from "events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A refused Steam key (403) used to be swallowed: the empty result was cached
// and the page said the server list was genuinely empty. No network here:
// fetch and the UDP socket are both fake.
const sockets = [];
let onConnect = () => {};
vi.mock("dgram", () => {
  const createSocket = () => {
    const socket = new EventEmitter();
    socket.connect = (_port, _host, cb) => queueMicrotask(() => onConnect(socket, cb));
    socket.send = vi.fn();
    socket.close = vi.fn();
    sockets.push(socket);
    return socket;
  };
  return { default: { createSocket }, createSocket };
});
vi.mock("../services/steamApiKey.js", () => ({ getSteamApiKey: async () => "key" }));

const { default: router, queryMasterServer } = await import("../routes/serverFinder.js");

async function getList() {
  const layer = router.stack.find((entry) => entry.route?.path === "/");
  const res = { json: vi.fn() };
  res.status = vi.fn(() => res);
  await layer.route.stack.at(-1).handle({ query: {} }, res);
  return res.json.mock.calls[0][0];
}

const ok = (servers) => ({ ok: true, json: async () => ({ response: { servers } }) });
const refused = { ok: false, status: 403 };

beforeEach(() => {
  sockets.length = 0;
  onConnect = (socket) => socket.emit("error", new Error("no route"));
  vi.stubGlobal("fetch", vi.fn());
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("GET / when Steam refuses the key", () => {
  it("reports the failure, does not cache it, and caches the next good answer", async () => {
    fetch.mockResolvedValue(refused);
    const failed = await getList();
    expect(failed).toMatchObject({
      servers: [],
      steamApiFailure: "HTTP 403",
      emptyReason: "master-unreachable",
    });

    // One filter still failing: its short list is shown but asked for again.
    fetch.mockReset();
    fetch.mockResolvedValueOnce(ok([{ addr: "203.0.113.5:16261", name: "A" }])).mockResolvedValue(refused);
    expect(await getList()).toMatchObject({ cached: false, count: 1 });

    fetch.mockReset();
    fetch.mockResolvedValue(ok([{ addr: "203.0.113.5:16261", name: "A" }]));
    expect(await getList()).toMatchObject({ cached: false, count: 1 });
    expect(await getList()).toMatchObject({ cached: true, count: 1 });
  });
});

describe("queryMasterServer when time runs out", () => {
  it("rejects if the master never answered", async () => {
    vi.useFakeTimers();
    onConnect = (_socket, cb) => cb();
    const query = expect(queryMasterServer("master.test", 27011)).rejects.toThrow("did not respond");
    await vi.advanceTimersByTimeAsync(10000);
    await query;
  });

  it("keeps the servers it got if the master stopped part-way", async () => {
    vi.useFakeTimers();
    onConnect = (socket, cb) => {
      cb();
      socket.emit("message", Buffer.from([255, 255, 255, 255, 0x66, 0x0a, 203, 0, 113, 5, 0x69, 0x90]));
    };
    const query = queryMasterServer("master.test", 27011);
    await vi.advanceTimersByTimeAsync(10000);
    expect(await query).toEqual([{ ip: "203.0.113.5", port: 27024 }]);
  });
});

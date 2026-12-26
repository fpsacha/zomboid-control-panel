import { describe, expect, it, vi } from "vitest";

// GET /players/stats sent every player's last 50 sessions along: 2.7 MB with
// 1500 players, on every load of the Players page, which shows none of them.
// The list now leaves them out; one player's own answer still has them.
//
// Real, unmocked database/init.js: vitest.perFileDataDir.setup.mjs gives
// this file its own throwaway data folder.

vi.mock("../services/panelBridge.js", () => ({ default: { isRunning: false } }));

const { recordPlayerSession, getPlayerStats } = await import("../database/init.js");
const { default: router } = await import("../routes/players.js");

async function get(path, params = {}) {
  const layer = router.stack.find((entry) => entry.route?.path === path && entry.route.methods.get);
  const response = { status: vi.fn(() => response), json: vi.fn() };
  await layer.route.stack.at(-1).handle({ params, query: {}, app: { get: () => ({}) } }, response);
  return response.json.mock.calls[0][0];
}

describe("GET /players/stats", () => {
  it("lists every field but the sessions, which stay stored and on the player's own answer", async () => {
    await recordPlayerSession("Ann", "connect");
    await recordPlayerSession("Ann", "disconnect");

    const [stored] = await getPlayerStats();
    expect(stored.sessions).toHaveLength(1);
    const { sessions, ...rest } = stored;

    expect(await get("/stats")).toEqual({ success: true, stats: [rest] });
    expect((await get("/stats/:playerName", { playerName: "Ann" })).stat.sessions).toEqual(sessions);
    expect((await getPlayerStats())[0].sessions).toHaveLength(1);
  });
});

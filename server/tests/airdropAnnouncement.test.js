import { beforeEach, describe, expect, it, vi } from "vitest";

// "Announce to players" did nothing: the mod calls a function the game does
// not have. The panel announces the drop by RCON and says whether it did.

vi.mock("../database/init.js", () => ({
  getActiveServer: vi.fn(async () => ({ id: 1 })),
  getServer: vi.fn(async () => null),
  getServers: vi.fn(async () => []),
  getAllSettings: vi.fn(async () => ({})),
  setSetting: vi.fn(async () => {}),
  getDb: vi.fn(async () => ({ data: {} })),
  commitNow: vi.fn(async () => {}),
  logBridgeCommand: vi.fn(async () => {}),
  getRoleByName: vi.fn(async () => null),
}));

const bridge = vi.hoisted(() => ({ bridgePath: "/bridge", isRunning: true, sendCommand: vi.fn() }));
vi.mock("../services/panelBridge.js", () => ({ default: bridge }));

const { default: router } = await import("../routes/panelBridge.js");

const rcon = { connected: true, serverMessage: vi.fn() };

async function drop(args) {
  const res = { status: vi.fn(() => res), json: vi.fn() };
  const layer = router.stack.find((entry) => entry.route?.path === "/command" && entry.route.methods.post);
  const req = { body: { action: "airdrop", args }, app: { get: () => rcon } };
  await layer.route.stack.at(-1).handle(req, res, () => {});
  return { status: res.status.mock.calls[0]?.[0] ?? 200, body: res.json.mock.calls[0][0] };
}

beforeEach(() => {
  rcon.connected = true;
  rcon.serverMessage.mockReset().mockResolvedValue({ success: true });
  bridge.sendCommand.mockReset().mockResolvedValue({ success: true, data: { itemCount: 3 } });
});

describe("POST /command airdrop", () => {
  it("announces a preset drop and reports it", async () => {
    const { body } = await drop({ x: 100.7, y: 200, preset: "medical", announce: true });
    expect(rcon.serverMessage).toHaveBeenCalledWith(
      "[AIRDROP] Medical supply drop at coordinates 100, 200!",
      expect.anything(),
    );
    expect(body).toEqual({ success: true, data: { itemCount: 3, announced: true } });
  });

  it("names a drop of chosen items Custom", async () => {
    await drop({ x: 1, y: 2, items: [{ itemType: "Base.Axe", count: 1 }], announce: true });
    expect(rcon.serverMessage.mock.calls[0][0]).toContain("] Custom supply drop");
  });

  it("says nothing when not asked to", async () => {
    const { body } = await drop({ x: 1, y: 2, preset: "food", announce: false });
    expect(rcon.serverMessage).not.toHaveBeenCalled();
    expect(body.data).toEqual({ itemCount: 3 });
  });

  it.each([
    ["RCON is not connected", () => (rcon.connected = false)],
    ["RCON fails", () => rcon.serverMessage.mockRejectedValue(new Error("gone"))],
    ["the game refuses the message", () => rcon.serverMessage.mockResolvedValue({ success: false })],
  ])("still succeeds, with announced: false, when %s", async (_label, arrange) => {
    arrange();
    const { status, body } = await drop({ x: 1, y: 2, preset: "food", announce: true });
    expect(status).toBe(200);
    expect(body).toEqual({ success: true, data: { itemCount: 3, announced: false } });
  });

  it("does not announce a drop that failed", async () => {
    bridge.sendCommand.mockRejectedValue(new Error("Grid square not loaded"));
    expect((await drop({ x: 1, y: 2, preset: "food", announce: true })).status).toBe(500);
    expect(rcon.serverMessage).not.toHaveBeenCalled();
  });
});

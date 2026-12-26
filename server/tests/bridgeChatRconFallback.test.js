import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// On a dedicated server the mod can't reach the chat and answers "useRCON"
// (utils/bridgeChat.js). Up to 1.7.81 it answered success after player:Say,
// which no player saw: schedules and event sequences reported it as sent.
vi.mock("../database/init.js", () => ({
  getActiveServer: vi.fn(async () => null),
  getServer: vi.fn(),
  getServers: vi.fn(async () => []),
  getAllSettings: vi.fn(async () => ({})),
  getScheduledTasks: vi.fn(),
  updateTaskLastRun: vi.fn(async () => {}),
  logServerEvent: vi.fn(async () => {}),
  logScheduleExecution: vi.fn(async () => {}),
  setSetting: vi.fn(),
  getDb: vi.fn(),
  commitNow: vi.fn(),
  logBridgeCommand: vi.fn(async () => {}),
  getRoleByName: vi.fn(async () => ({ capabilities: ["bridge.command", "players.endanger_or_impersonate"] })),
}));

const { default: bridge } = await import("../services/panelBridge.js");
const { default: router } = await import("../routes/panelBridge.js");
const { Scheduler } = await import("../services/scheduler.js");

const useRcon = () => Promise.reject(new Error("useRCON"));
const oldModSay = () => Promise.resolve({ success: true, data: { method: "player:Say" } });

let sendCommand;
let rconService;

beforeEach(() => {
  bridge.isRunning = true;
  bridge.bridgePath = "/fake/bridge/path";
  sendCommand = vi.spyOn(bridge, "sendCommand");
  rconService = { connected: true, serverMessage: vi.fn(async () => ({ success: true })) };
});

afterEach(() => {
  vi.restoreAllMocks();
  bridge.isRunning = false;
  bridge.bridgePath = null;
});

async function post(routePath, body) {
  const layer = router.stack.find((entry) => entry.route?.path === routePath && entry.route.methods.post);
  const res = { status: vi.fn(), json: vi.fn() };
  res.status.mockReturnValue(res);
  await layer.route.stack.at(-1).handle(
    { user: { role: "admin" }, body, app: { get: (key) => (key === "rconService" ? rconService : undefined) } },
    res,
    () => {},
  );
  return { status: res.status.mock.calls[0]?.[0] ?? 200, body: res.json.mock.calls[0][0] };
}

const rconTexts = () => rconService.serverMessage.mock.calls.map(([text]) => text);

describe("chat routes when the mod answers useRCON", () => {
  it.each([
    ["/chat/admin", { message: "hi" }, "[ADMIN] hi"],
    ["/chat/general", { message: "hi", author: "Bob" }, "[Bob] hi"],
    ["/chat/alert", { message: "hi", alert: true }, "hi"],
    ["/message", { message: "hi" }, "hi"],
    ["/command", { action: "sendToServerChat", args: { message: "hi" } }, "hi"],
  ])("%s sends by RCON", async (routePath, body, text) => {
    sendCommand.mockImplementation(useRcon);
    const res = await post(routePath, body);
    expect(res.status).toBe(200);
    expect(res.body.data.method).toBe("RCON");
    expect(rconTexts()).toEqual([text]);
  });

  it("/chat/alert without RCON is refused, not answered with a bare useRCON", async () => {
    rconService.connected = false;
    sendCommand.mockImplementation(useRcon);
    const res = await post("/chat/alert", { message: "hi", alert: true });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("PANELBRIDGE_RCON_AND_BRIDGE_UNAVAILABLE");
  });
});

describe("scheduled chat actions", () => {
  const run = (command) => new Scheduler(rconService, { _serverId: null }).executeBridgeAction(command);

  it.each([
    ["the mod answers useRCON", useRcon],
    ["an older mod answers player:Say", oldModSay],
  ])("go out by RCON when %s", async (_label, answer) => {
    sendCommand.mockImplementation(answer);
    await run('bridge:sendToServerChat {"message":"Scheduled broadcast"}');
    await run('bridge:sendToAdminChat {"message":"Staff"}');
    expect(rconTexts()).toEqual(["Scheduled broadcast", "[ADMIN] Staff"]);
  });

  it("fail when RCON can't send them either", async () => {
    sendCommand.mockImplementation(useRcon);
    rconService.serverMessage.mockResolvedValue({ success: false });
    await expect(run('bridge:sendToServerChat {"message":"x"}')).rejects.toThrow(/was not sent/);
  });

  it("are not sent twice when the mod delivered them, nor after another error", async () => {
    sendCommand.mockResolvedValueOnce({ success: true, data: { method: "ChatServer" } });
    await run('bridge:sendToServerChat {"message":"x"}');
    sendCommand.mockRejectedValueOnce(new Error("Mod is not responding"));
    await expect(run('bridge:sendToServerChat {"message":"x"}')).rejects.toThrow("Mod is not responding");
    expect(rconTexts()).toEqual([]);
  });
});

describe("runEventSequence chat steps", () => {
  const steps = [
    { kind: "weather", weatherType: "storm" },
    { kind: "chat", channel: "general", message: "Storm!", author: "Bob" },
    { kind: "chat", channel: "admin", message: "Staff" },
    { kind: "chat", message: "All" },
  ];
  const sequence = () => post("/command", { action: "runEventSequence", args: { steps } });
  const weather = { index: 1, kind: "weather", success: true, data: {} };
  const partial = (results) => () => {
    const error = new Error("some steps failed");
    error.data = { executed: results.length, maxSteps: 20, failedCount: 3, results };
    return Promise.reject(error);
  };
  const chatFailed = [2, 3, 4].map((index) => ({ index, kind: "chat", success: false, error: "useRCON" }));

  it("reach the players by RCON, and the sequence succeeds", async () => {
    sendCommand.mockImplementation(partial([weather, ...chatFailed]));
    const res = await sequence();
    expect(res.status).toBe(200);
    expect(rconTexts()).toEqual(["[Bob] Storm!", "[ADMIN] Staff", "All"]);
    expect(res.body.data).toMatchObject({ failedCount: 0, executed: 4, message: "Event sequence executed" });
    expect(res.body.data.results.every((step) => step.success)).toBe(true);
  });

  it("do so with an older mod too", async () => {
    sendCommand.mockResolvedValue({
      success: true,
      data: { executed: 2, failedCount: 0, results: [weather, { index: 2, kind: "chat", success: true, data: { method: "player:Say" } }] },
    });
    await sequence();
    expect(rconTexts()).toEqual(["[Bob] Storm!"]);
  });

  it("show as failed without RCON", async () => {
    rconService.connected = false;
    sendCommand.mockImplementation(partial([weather, ...chatFailed]));
    const res = await sequence();
    expect(res.status).toBe(500);
    expect(res.body).toMatchObject({ failedCount: 3, executed: 4 });
    expect(res.body.results[1]).toMatchObject({ success: false, error: expect.stringMatching(/was not sent/) });
  });

  it("leave another failed step failed", async () => {
    sendCommand.mockImplementation(partial([{ ...weather, success: false, error: "no climate" }, chatFailed[0]]));
    const res = await sequence();
    expect(res.status).toBe(500);
    expect(res.body.failedCount).toBe(1);
  });
});

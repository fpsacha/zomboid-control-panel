// The mod's chat commands need the game's ChatServer, which Build 42 doesn't
// give Lua on a dedicated server. The mod then answers "useRCON" and the panel
// sends the text with RCON servermsg, which every player sees.

const CHAT_ACTIONS = new Set(["sendToServerChat", "sendToAdminChat", "sendToGeneralChat"]);
const NOT_SENT = "The message was not sent: PanelBridge can't reach the game chat on this server and RCON is not available.";

export function isBridgeChatAction(action) {
  return CHAT_ACTIONS.has(action);
}

// Mods up to 1.7.81 answered success after player:Say, which draws only on
// the server's own screen: no player saw it.
export function bridgeChatNeedsRcon({ success, data, error } = {}) {
  return success ? data?.method === "player:Say" : error === "useRCON";
}

function rconText(action, { message, author } = {}) {
  const text = String(message ?? "");
  if (action === "sendToAdminChat") return `[ADMIN] ${text}`;
  if (action === "sendToGeneralChat") {
    return `[${(typeof author === "string" && author.trim().slice(0, 64)) || "Server"}] ${text}`;
  }
  return text;
}

async function sent(sendRcon, text) {
  try {
    return (await sendRcon(text)) === true;
  } catch {
    return false;
  }
}

/**
 * bridge.sendCommand() for a chat action, by RCON when the mod can't.
 * @param {(text: string) => Promise<boolean>} sendRcon - Whether RCON sent it.
 */
export async function sendBridgeChat(bridge, action, args, sendRcon) {
  let result;
  try {
    result = await bridge.sendCommand(action, args);
  } catch (error) {
    if (!bridgeChatNeedsRcon({ success: false, error: error?.message })) throw error;
  }
  if (result && !bridgeChatNeedsRcon(result)) return result;
  if (!(await sent(sendRcon, rconText(action, args)))) throw new Error(NOT_SENT);
  return { success: true, data: { message: "Message sent via RCON (visible to all)", method: "RCON" } };
}

/**
 * bridge.sendCommand("runEventSequence"), with the chat steps the mod could
 * not deliver sent by RCON. Like the mod it fails, with the steps in
 * `error.data`, when any step did.
 */
export async function runBridgeEventSequence(bridge, args, sendRcon) {
  let result = null;
  let failure = null;
  try {
    result = await bridge.sendCommand("runEventSequence", args);
  } catch (error) {
    failure = error;
  }
  const data = failure ? failure.data : result?.data;
  const forRcon = (entry) => entry?.kind === "chat" && bridgeChatNeedsRcon(entry);
  if (!Array.isArray(data?.results) || !data.results.some(forRcon)) {
    if (failure) throw failure;
    return result;
  }

  const results = [];
  for (const entry of data.results) {
    if (!forRcon(entry)) {
      results.push(entry);
      continue;
    }
    // The mod counts the steps from 1.
    const step = args?.steps?.[entry.index - 1];
    const action = step?.channel === "admin" ? "sendToAdminChat"
      : step?.channel === "general" ? "sendToGeneralChat" : "sendToServerChat";
    results.push(step && await sent(sendRcon, rconText(action, step))
      ? { index: entry.index, kind: "chat", success: true, data: { message: "Message sent via RCON (visible to all)", method: "RCON" } }
      : { index: entry.index, kind: "chat", success: false, error: NOT_SENT });
  }

  const failedCount = results.filter((entry) => !entry?.success).length;
  const message = failedCount === 0
    ? "Event sequence executed"
    : `Event sequence completed with ${failedCount}/${data.executed ?? results.length} step(s) failed`;
  const summary = { ...data, message, failedCount, results };
  if (failedCount === 0) return { success: true, data: summary };
  const error = new Error(message);
  error.data = summary;
  throw error;
}

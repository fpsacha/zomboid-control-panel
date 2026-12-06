import { describe, expect, it } from "vitest";
import { loadSteamSyncPopup } from "./helpers/steamSyncPopup.js";

// Security audit R2-30 (2026-10-28): the Steam Sync popup kept one access
// token for whatever panel URL and username were saved next. Saving another
// panel's address and pressing Send handed panel A's token (an admin JWT,
// good for 15 minutes against panel A) to panel B. The token is now kept
// with the panel and username it came from and only ever sent back there.

const PANEL_A = "http://192.168.1.20:3001";
const PANEL_B = "https://vps.example:3001";

// Each panel signs its user in with its own token and takes the cookies.
function panels(request) {
  if (request.path === "/api/auth/login") {
    return { body: { accessToken: `token-for-${request.origin}-${request.body.username}` } };
  }
  return { body: { ok: true } };
}

const bearer = (request) => request.headers.Authorization;

async function signedInToPanelA({ rememberPassword = false } = {}) {
  const popup = loadSteamSyncPopup({ respond: panels });
  await popup.open();
  popup.fill({ panelUrl: PANEL_A, username: "admin", password: "panel-a-password", rememberPassword });
  await popup.test();
  expect(popup.setupStatus()).toMatch(/Login OK/);
  return popup;
}

describe("Steam Sync popup: the cached access token stays with its panel and username (R2-30)", () => {
  it("never sends panel A's token to panel B after the URL is changed and saved", async () => {
    const popup = await signedInToPanelA();
    popup.fill({ panelUrl: PANEL_B, password: "" });
    await popup.save();
    popup.requests.length = 0;

    await popup.send();

    expect(popup.requests.filter((request) => request.origin === new URL(PANEL_B).origin)).toEqual([]);
    expect(popup.sendStatus()).toMatch(/Password is required/);
  });

  it("signs in to panel B first when a password is at hand, and pushes with B's own token", async () => {
    const popup = await signedInToPanelA({ rememberPassword: true });
    popup.fill({ panelUrl: PANEL_B, password: "panel-b-password" });
    await popup.save();
    popup.requests.length = 0;

    await popup.send();

    expect(popup.requests.map((request) => request.path)).toEqual([
      "/api/auth/login",
      "/api/mods/collection/extension-push",
    ]);
    expect(popup.requests.every((request) => request.origin === new URL(PANEL_B).origin)).toBe(true);
    expect(bearer(popup.requests[1])).toBe(`Bearer token-for-${new URL(PANEL_B).origin}-admin`);
  });

  it("does not send one account's token as another on the same panel", async () => {
    const popup = await signedInToPanelA();
    popup.fill({ username: "moderator", password: "" });
    await popup.save();
    popup.requests.length = 0;

    await popup.send();

    expect(popup.requests.map(bearer).filter(Boolean)).toEqual([]);
  });

  it("ignores a token saved by an older version, which names no panel", async () => {
    const popup = loadSteamSyncPopup({ respond: panels });
    Object.assign(popup.storage, { panelUrl: PANEL_B, username: "admin", accessToken: "token-from-panel-a" });
    await popup.open();

    await popup.send();

    expect(popup.requests.map(bearer).filter(Boolean)).toEqual([]);
  });

  it("still reuses the token on the panel and account it came from", async () => {
    const popup = await signedInToPanelA();
    popup.fill({ password: "" });
    popup.requests.length = 0;

    await popup.send();

    expect(popup.requests.map((request) => request.path)).toEqual(["/api/mods/collection/extension-push"]);
    expect(bearer(popup.requests[0])).toBe(`Bearer token-for-${new URL(PANEL_A).origin}-admin`);
    expect(popup.sendStatus()).toMatch(/Cookies sent/);
  });

  // Adversary pass: the same panel written another way, or the URL changed
  // in the field without Save.
  it("treats the same panel and account written differently as the same, and anything else as another panel", async () => {
    const popup = await signedInToPanelA();
    popup.fill({ panelUrl: `${PANEL_A}/`, username: " Admin ", password: "" });
    await popup.save();
    popup.requests.length = 0;
    await popup.send();
    expect(bearer(popup.requests[0])).toBe(`Bearer token-for-${new URL(PANEL_A).origin}-admin`);

    popup.fill({ panelUrl: `${PANEL_A}/other` });
    await popup.save();
    popup.requests.length = 0;
    await popup.send();
    expect(popup.requests.map(bearer).filter(Boolean)).toEqual([]);
  });

  it("requires the edited address to be saved before sending to either panel", async () => {
    const popup = await signedInToPanelA();
    popup.fill({ panelUrl: PANEL_B, password: "" });
    popup.requests.length = 0;
    let prompted = false;
    popup.context.chrome.permissions.request = (_options, done) => {
      prompted = true;
      done(true);
    };

    await popup.send();

    expect(prompted).toBe(false);
    expect(popup.requests).toEqual([]);
    expect(popup.sendStatus()).toMatch(/Save or Test login/);
  });

  it.each([{ panelUrl: PANEL_B }, { username: "moderator" }])(
    "clears a remembered password when changing the panel or account (%o)",
    async (changes) => {
      const popup = loadSteamSyncPopup({ respond: panels });
      Object.assign(popup.storage, {
        panelUrl: PANEL_A, username: "admin", rememberPassword: true, password: "first-password",
      });
      await popup.open();
      expect(popup.element("password").value).toBe("first-password");
      popup.fill(changes);
      expect(popup.element("password").value).toBe("");
      await popup.send();
      expect(popup.sendStatus()).toMatch(/Save or Test login/);
      await popup.test();
      expect(popup.setupStatus()).toMatch(/Password is required/);
      await popup.save();
      expect(popup.storage.password).toBeFalsy();
      await popup.send();
      expect(popup.requests).toEqual([]);

      popup.fill({ password: "replacement-password" });
      await popup.test();
      expect(popup.setupStatus()).toMatch(/Login OK/);
      expect(popup.requests[0].body.password).toBe("replacement-password");
      expect(popup.storage.password).toBe("replacement-password");
    },
  );

  it("uses the connection captured on click while a permission prompt is open", async () => {
    const popup = loadSteamSyncPopup({ respond: panels });
    await popup.open();
    popup.fill({ panelUrl: PANEL_A, username: "first", password: "first-password" });
    let grant;
    popup.context.chrome.permissions.request = (_options, done) => { grant = done; };
    const testing = popup.test();
    popup.fill({ panelUrl: PANEL_B, username: "second", password: "second-password" });
    grant(true);
    await testing;
    expect(popup.requests[0]).toMatchObject({
      origin: PANEL_A, body: { username: "first", password: "first-password" },
    });
    expect(popup.storage.panelUrl).toBeUndefined();
    expect(popup.element("panel-url").value).toBe(PANEL_B);
  });

  it("keeps Send on the clicked panel and account when the form changes during permission approval", async () => {
    const popup = loadSteamSyncPopup({ respond: panels });
    await popup.open();
    popup.fill({ panelUrl: PANEL_A, username: "first", password: "first-password" });
    let grant;
    popup.context.chrome.permissions.request = (_options, done) => { grant = done; };
    const sending = popup.send();
    popup.fill({ panelUrl: PANEL_B, username: "second", password: "second-password" });
    grant(true);
    await sending;
    expect(popup.requests.map((request) => request.origin)).toEqual([PANEL_A, PANEL_A]);
    expect(popup.requests[0].body).toMatchObject({ username: "first", password: "first-password" });
    expect(bearer(popup.requests[1])).toBe(`Bearer token-for-${PANEL_A}-first`);
  });

  it("asks Firefox for the host during the click and keeps the panel port on all requests", async () => {
    const popup = loadSteamSyncPopup({ respond: panels });
    popup.context.location = { protocol: "moz-extension:" };
    await popup.open();
    popup.fill({ panelUrl: PANEL_A, username: "admin", password: "password" });
    let inClick = false;
    const permissions = [];
    popup.context.chrome.permissions.request = ({ origins }, done) => {
      permissions.push({ inClick, origins });
      done(inClick);
    };
    for (const action of [popup.test, popup.send]) {
      inClick = true;
      const operation = action();
      inClick = false;
      await operation;
    }
    expect(permissions).toEqual(Array(2).fill({ inClick: true, origins: ["http://192.168.1.20/*"] }));
    expect(popup.requests.map((request) => request.origin)).toEqual([PANEL_A, PANEL_A]);
    expect(popup.sendStatus()).toMatch(/Cookies sent/);
  });
});

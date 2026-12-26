import { describe, expect, it } from "vitest";
import { loadSteamSyncPopup } from "./helpers/steamSyncPopup.js";

// Unticking "Remember password" deleted the stored password but not the
// choice itself, so the box came back ticked the next time the popup opened,
// and the next Save or sign-in stored the password again.
describe("Steam Sync popup: unticking Remember password", () => {
  it("is still off when the popup is opened again without a Save", async () => {
    const popup = loadSteamSyncPopup();
    await popup.open();
    popup.fill({ panelUrl: "https://panel.example.com", username: "admin", password: "hunter2", rememberPassword: true });
    await popup.save();
    expect(popup.storage).toMatchObject({ rememberPassword: true, password: "hunter2" });

    await popup.element("remember-password").change(false);
    expect(popup.storage).not.toHaveProperty("password");

    const reopened = loadSteamSyncPopup({ storage: popup.storage });
    await reopened.open();
    expect(reopened.element("remember-password").checked).toBe(false);
    expect(reopened.element("username").value).toBe("admin");
  });
});

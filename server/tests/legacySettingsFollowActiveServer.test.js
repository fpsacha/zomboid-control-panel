import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createServer,
  deleteServer,
  getActiveServer,
  getServers,
  getSetting,
  setActiveServer,
  setSetting,
  updateServer,
} from "../database/init.js";

// The flat settings (serverPath, serverName, ...) mirror the active server for
// the code that still reads them. Deleting the active server promoted another
// one, and editing the active one's folder saved it, without updating them.
describe("the legacy settings follow the active server", () => {
  let previousId;
  let created;

  beforeEach(async () => {
    previousId = (await getActiveServer())?.id ?? null;
    created = [];
    for (const name of ["LegacyA", "LegacyB"]) {
      created.push(await createServer({ name, serverName: name, installPath: `/nonexistent/${name}` }));
    }
    await setActiveServer(created[0].id);
  });

  afterEach(async () => {
    for (const server of created) await deleteServer(server.id);
    if (previousId != null) await setActiveServer(previousId);
  });

  it("after an edit of its install folder", async () => {
    await updateServer(created[0].id, { installPath: "/nonexistent/moved" });
    expect(await getSetting("serverPath")).toBe("/nonexistent/moved");
    await updateServer(created[1].id, { installPath: "/nonexistent/other" });
    expect(await getSetting("serverPath")).toBe("/nonexistent/moved");
  });

  it("but keep the data folder a server without its own one runs on", async () => {
    await setSetting("zomboidDataPath", "/nonexistent/legacy-data");
    await updateServer(created[0].id, { name: "Renamed" });
    expect(await getSetting("zomboidDataPath")).toBe("/nonexistent/legacy-data");
    await updateServer(created[0].id, { isRemote: true });
    expect(await getSetting("zomboidDataPath")).toBeNull();
  });

  it("after it was deleted and another one took its place", async () => {
    await deleteServer(created[0].id);
    const active = await getActiveServer();
    expect((await getServers()).some((server) => server.id === created[0].id)).toBe(false);
    expect(await getSetting("serverPath")).toBe(active.installPath);
    expect(await getSetting("serverName")).toBe(active.serverName);
  });
});

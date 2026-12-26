import { beforeEach, describe, expect, it, vi } from "vitest";
import path from "path";
import { mockGetRoleByName } from "./helpers/mockPermissionsDb.js";

// The Update / Verify dialog preselects the branch a server's install is on.
// The update check knows the active server's only, and the stored `branch`
// stays "stable" for good, so an unstable install was offered public: one
// click downgraded it.

const getServer = vi.fn();
vi.mock("../database/init.js", () => ({
  getServers: vi.fn(async () => []),
  getServer,
  getActiveServer: vi.fn(async () => null),
  createServer: vi.fn(),
  updateServer: vi.fn(),
  deleteServer: vi.fn(),
  setActiveServer: vi.fn(),
  getAllSettings: vi.fn(async () => ({})),
  getSetting: vi.fn(async () => null),
  setSetting: vi.fn(),
  getRoleByName: mockGetRoleByName,
}));

const { default: router } = await import("../routes/servers.js");

const getInstalledBuildInfo = vi.fn();

async function installedBranch(server) {
  getServer.mockResolvedValue(server);
  const layer = router.stack.find((entry) => entry.route?.path === "/:id/installed-branch");
  const res = { json: vi.fn(), status: vi.fn(() => res) };
  await layer.route.stack.at(-1).handle(
    { params: { id: "2" }, app: { get: (name) => (name === "updateChecker" ? { getInstalledBuildInfo } : null) } },
    res,
  );
  return res.json.mock.calls[0][0];
}

beforeEach(() => {
  getInstalledBuildInfo.mockReset();
});

describe("GET /servers/:id/installed-branch", () => {
  it("reads the branch from that server's own install folder", async () => {
    getInstalledBuildInfo.mockResolvedValue({ buildId: "5", branch: "unstable" });
    const folder = path.join("srv", "other");
    expect(await installedBranch({ id: 2, installPath: path.join(folder, "StartServer64.bat"), branch: "stable" }))
      .toEqual({ branch: "unstable" });
    expect(getInstalledBuildInfo).toHaveBeenCalledWith(folder);
  });

  it.each([
    ["there is no manifest", { id: 2, installPath: "/srv/other", branch: "stable" }, null],
    ["the manifest has no build", { id: 2, installPath: "/srv/other" }, { buildId: null, branch: "public" }],
    ["the server is remote", { id: 2, installPath: "/srv/other", isRemote: true }, { buildId: "5", branch: "public" }],
  ])("answers null, not a guess, when %s", async (_case, server, info) => {
    getInstalledBuildInfo.mockResolvedValue(info);
    expect(await installedBranch(server)).toEqual({ branch: null });
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import http from "http";
import { once } from "events";
import { createListenAttempt } from "../utils/listenRetry.js";

const servers = [];
afterEach(() => Promise.all(servers.splice(0).map((s) => new Promise((resolve) => s.close(resolve)))));

function newServer() {
  const server = http.createServer();
  servers.push(server);
  return server;
}

describe("createListenAttempt", () => {
  it("runs the ready steps once, however many attempts found the port busy", async () => {
    const holder = newServer();
    holder.listen(0, "127.0.0.1");
    await once(holder, "listening");
    let port = holder.address().port;

    const server = newServer();
    const ready = vi.fn();
    // The host is fixed for the test; the panel passes only a port.
    const listen = server.listen.bind(server);
    server.listen = (p) => listen(p, "127.0.0.1");
    const attempt = createListenAttempt(server, () => port, ready);
    for (let i = 0; i < 3; i++) {
      const failed = once(server, "error");
      attempt();
      expect((await failed)[0].code).toBe("EADDRINUSE");
    }
    expect(ready).not.toHaveBeenCalled();

    port = 0;
    const listening = once(server, "listening");
    attempt();
    await listening;
    expect(ready).toHaveBeenCalledTimes(1);
  });
});

/**
 * A function that starts `server` listening on `getPort()`, to be called again
 * when the port is busy. `onListening` runs once, for the attempt that works:
 * a callback handed to every server.listen() stays registered when that
 * attempt fails, so the panel's "ready" steps ran once per attempt and opened
 * as many browser tabs.
 */
export function createListenAttempt(server, getPort, onListening) {
  server.once("listening", onListening);
  return () => server.listen(getPort());
}

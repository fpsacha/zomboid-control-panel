/**
 * For a loop that reads many small files in one request (a server with 400
 * mods): `await pause()` after each item gives the rest of the panel its turn
 * once the loop has held it for `sliceMs`. Without it, every other request,
 * socket and timer waited until the whole list was read. The items are still
 * read one at a time and in the same order.
 */
export function createPause(sliceMs = 15) {
  let since = performance.now();
  return async () => {
    if (performance.now() - since < sliceMs) return;
    await new Promise((resolve) => setImmediate(resolve));
    since = performance.now();
  };
}

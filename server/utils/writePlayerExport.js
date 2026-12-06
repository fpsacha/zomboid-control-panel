import fs from "fs";
import path from "path";

export function writePlayerExport(exportDir, exportBaseName, data) {
  const payload = JSON.stringify(data, null, 2);
  // Rotation can already have removed the unsuffixed file. Reusing it
  // would make this new export sort behind the surviving collision copies.
  let suffix = 1n;
  for (const name of fs.readdirSync(exportDir)) {
    if (!name.startsWith(exportBaseName)) continue;
    const tail = name.slice(exportBaseName.length);
    const match = /^(?:-(\d+))?\.json$/.exec(tail);
    if (!match) continue;
    const used = BigInt(match[1] || 1);
    if (used >= suffix) suffix = used + 1n;
  }
  for (;; suffix++) {
    const name = suffix === 1n ? exportBaseName : `${exportBaseName}-${suffix}`;
    const target = path.join(exportDir, `${name}.json`);
    let fd;
    try {
      fd = fs.openSync(target, "wx");
    } catch (error) {
      if (error.code === "EEXIST") continue;
      throw error;
    }
    try {
      try {
        fs.writeFileSync(fd, payload);
      } finally {
        fs.closeSync(fd);
      }
    } catch (error) {
      try {
        fs.unlinkSync(target);
      } catch {
        // Preserve the original write error.
      }
      throw error;
    }
    return target;
  }
}

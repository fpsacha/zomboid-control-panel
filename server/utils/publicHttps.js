// A small GET for an address a person typed in: https only, public addresses
// only, no redirects, bounded in time and size. Used to check a custom map
// before it is saved (services/mapSource.js); the pictures themselves are
// loaded by the browser and never pass through the panel.
//
// The address check runs inside the socket's own lookup, on the addresses the
// connection is about to use, so a name that resolves to a public address
// first and a private one a moment later (DNS rebinding) is refused too.
import dns from "dns";
import https from "https";
import net from "net";

const NOT_PUBLIC_V4 = new net.BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
]) {
  NOT_PUBLIC_V4.addSubnet(address, prefix, "ipv4");
}

// Global unicast is 2000::/3; the rest (loopback, link-local, unique local,
// IPv4-mapped, NAT64) is refused as a whole. Within it, Teredo and 6to4 carry
// an IPv4 address inside, and 2001:db8::/32 is for documentation.
const GLOBAL_V6 = new net.BlockList();
GLOBAL_V6.addSubnet("2000::", 3, "ipv6");
const NOT_PUBLIC_V6 = new net.BlockList();
NOT_PUBLIC_V6.addSubnet("2001::", 32, "ipv6");
NOT_PUBLIC_V6.addSubnet("2001:db8::", 32, "ipv6");
NOT_PUBLIC_V6.addSubnet("2002::", 16, "ipv6");

export function isPublicAddress(address) {
  if (net.isIPv4(address)) return !NOT_PUBLIC_V4.check(address, "ipv4");
  if (net.isIPv6(address)) {
    return GLOBAL_V6.check(address, "ipv6") && !NOT_PUBLIC_V6.check(address, "ipv6");
  }
  return false;
}

export class PublicHttpsError extends Error {
  /** @param {"invalid"|"private"|"unreachable"|"redirect"|"too-large"} reason */
  constructor(reason, message) {
    super(message);
    this.name = "PublicHttpsError";
    this.reason = reason;
  }
}

/** The URL object of an https address without credentials, or a throw. */
export function parsePublicHttpsUrl(value) {
  let url;
  try {
    url = new URL(String(value));
  } catch {
    throw new PublicHttpsError("invalid", "Not a web address");
  }
  if (url.protocol !== "https:" || url.username || url.password || !url.hostname) {
    throw new PublicHttpsError("invalid", "Not a plain https address");
  }
  const literal = url.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(literal) && !isPublicAddress(literal)) {
    throw new PublicHttpsError("private", "Not a public address");
  }
  return url;
}

// Every address the name has must be public, not only the first one.
export function publicOnlyLookup(hostname, options, callback) {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err);
    if (!addresses.length || !addresses.every((entry) => isPublicAddress(entry.address))) {
      return callback(new PublicHttpsError("private", "The name points to an address that is not public"));
    }
    if (options?.all) return callback(null, addresses);
    return callback(null, addresses[0].address, addresses[0].family);
  });
}

/**
 * GET one public https address.
 * @returns {Promise<{ status: number, contentType: string, body: Buffer }>}
 */
export function getPublicHttps(address, { maxBytes, timeoutMs = 8000 } = {}) {
  return new Promise((resolve, reject) => {
    const url = parsePublicHttpsUrl(address);
    const signal = AbortSignal.timeout(timeoutMs);
    const fail = (err) =>
      reject(
        err instanceof PublicHttpsError
          ? err
          : new PublicHttpsError("unreachable", err?.message || "Request failed"),
      );
    const req = https.get(
      url,
      {
        agent: false,
        lookup: publicOnlyLookup,
        signal,
        headers: {
          "User-Agent": "ZomboidControlPanel/1.0 (+https://github.com/fpsacha/zomboid-control-panel)",
          "Accept-Encoding": "identity",
        },
      },
      (res) => {
        const status = res.statusCode || 0;
        if (status >= 300 && status < 400) {
          res.destroy();
          return fail(new PublicHttpsError("redirect", "The address forwards to another one"));
        }
        if (status !== 200) {
          res.destroy();
          return resolve({ status, contentType: "", body: Buffer.alloc(0) });
        }
        const chunks = [];
        let size = 0;
        res.on("data", (chunk) => {
          size += chunk.length;
          if (size > maxBytes) {
            res.destroy();
            fail(new PublicHttpsError("too-large", "The answer is too large"));
            return;
          }
          chunks.push(chunk);
        });
        res.on("error", fail);
        res.on("end", () =>
          resolve({
            status,
            contentType: String(res.headers["content-type"] || "").split(";")[0].trim().toLowerCase(),
            body: Buffer.concat(chunks),
          }),
        );
      },
    );
    req.on("error", fail);
  });
}

/**
 * HTTPS Certificate Utility
 * Generates self-signed certificates for HTTPS support.
 * Also supports loading user-provided certificates.
 *
 * Certificates are stored in data/certs/ directory.
 */

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { createLogger } from '../utils/logger.js';
import { getDataPaths } from '../utils/paths.js';
import { listNonInternalIPv4Interfaces } from '../utils/networkInterfaces.js';
import { restrictSecretFileSync } from '../utils/secretFileAcl.js';

const log = createLogger('HTTPS');

const { dataDir } = getDataPaths();
const CERT_DIR = path.join(dataDir, 'certs');
const RENEW_BEFORE_MS = 30 * 24 * 60 * 60 * 1000;
const KEY_FILE = path.join(CERT_DIR, 'server.key');
const CERT_FILE = path.join(CERT_DIR, 'server.cert');

/**
 * Generate a self-signed certificate using Node.js crypto
 * Uses the X509Certificate API available in Node 15+
 */
function generateSelfSignedCert() {
  log.info('Generating self-signed certificate...');

  // Generate RSA key pair
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  // Create self-signed certificate using Node's built-in X509 support
  // Node 18+ has crypto.X509Certificate but not a signing API, so we use
  // a minimal ASN.1/DER approach via createSign
  const cert = createSelfSignedCertPEM(privateKey, publicKey);

  return { key: privateKey, cert };
}

// 2026-09-08, god-dispatched fix (GH#149 Tailscale investigation): the
// certificate previously carried NO SubjectAltName extension at all -- CN
// only. Chrome/Firefox both ignore CN and require SAN since ~2017, so
// hostname validation failed identically for EVERY host (localhost, LAN,
// tailnet alike) -- not a Tailscale-specific gap, but a universal one that
// happened to surface while chasing that theory. Fixed here rather than
// left as the UX-only issue it was first filed as, because god's follow-up
// question ("is there a non-browser client with no Advanced->Proceed")
// matters even though this investigation found none in this codebase today:
// a future caller would hit ERR_TLS_CERT_ALTNAME_INVALID with no bypass.
//
// Reuses ServerManager.listNetworkInterfaces()'s exact enumeration (now
// shared via utils/networkInterfaces.js) rather than a second one -- that
// function's own comment already names "one per VPN mesh (Tailscale,
// ZeroTier) plus the real LAN adapter" as its expected shape, so a tailnet
// address is covered for free, with no Tailscale-specific line here.
//
// getCurrentSanTargets() is the SINGLE source of truth for "what addresses
// should be in the SAN right now" -- both buildSubjectAltNameExtension()
// (encodes it into DER for a freshly-generated cert) and
// certCoversCurrentAddresses() (checks whether an EXISTING cached cert
// still covers it) call this same function, so the two can never drift
// apart into checking a different list than the one actually generated.
function getCurrentSanTargets() {
  const targets = [
    { kind: 'dns', value: 'localhost' },
    { kind: 'ip', value: '127.0.0.1' },
    { kind: 'ip', value: '::1' },
  ];
  for (const { address } of listNonInternalIPv4Interfaces()) {
    const octets = address.split('.').map(Number);
    const isValidIPv4 =
      octets.length === 4 &&
      octets.every((octet) => Number.isInteger(octet) && octet >= 0 && octet <= 255);
    if (isValidIPv4) {
      targets.push({ kind: 'ip', value: address });
    }
  }
  return targets;
}

function buildSubjectAltNameExtension() {
  const generalNames = getCurrentSanTargets().map(({ kind, value }) => {
    if (kind === 'dns') {
      return derTag(0x82, Buffer.from(value, 'ascii')); // dNSName [2]
    }
    // iPAddress [7]. '::1' is the only IPv6 value this function ever
    // produces (listNonInternalIPv4Interfaces() only returns IPv4), so a
    // hardcoded 16-byte loopback stands in for a general IPv6 parser this
    // codebase has no other use for.
    const bytes = value === '::1' ? new Array(15).fill(0).concat(1) : value.split('.').map(Number);
    return derTag(0x87, Buffer.from(bytes));
  });

  const extnValue = derOctetString(derSequence(generalNames));
  const subjectAltNameExtension = derSequence([
    derOID([2, 5, 29, 17]), // subjectAltName
    extnValue,
  ]);
  // [3] EXPLICIT Extensions ::= SEQUENCE OF Extension
  return derExplicit(3, derSequence([subjectAltNameExtension]));
}

// 2026-09-08, god-dispatched follow-up: checking merely that a SAN EXISTS
// let a self-heal miss the actual failure mode -- a SAN is a snapshot of
// interfaces at generation time, so a cert generated before Tailscale (or
// any VPN mesh) came up would have a real, present SAN that still lacks the
// address the operator is now browsing to, and the self-heal would never
// fire because "has a SAN" was already true. Fixed by checking COVERAGE of
// every currently-present address, not just presence of the extension.
//
// Deliberately asymmetric, per god's explicit ruling: regenerate if ANY
// currently-present address is MISSING from the SAN (the panel would be
// unreachable at that address); do NOT regenerate merely because the SAN
// contains an address that is no longer present (a stale entry is inert --
// nobody is browsing to it). Regenerating on any difference at all would
// mean a VPN adapter that comes and goes regenerates the cert on every
// toggle, which invalidates the browser exception the operator already
// clicked through -- repeatedly retraining them to click through a scary
// warning is worse than the stale-SAN gap this fixes.
function certCoversCurrentAddresses(subjectAltName) {
  if (!subjectAltName) return false;
  // Whole entries: "IP Address:10.0.0.1" is also the start of "...10.0.0.12".
  const entries = new Set(subjectAltName.split(', '));
  return getCurrentSanTargets().every(({ kind, value }) => {
    if (kind === 'dns') return entries.has(`DNS:${value}`);
    // node:crypto renders '::1' in its expanded form, not the compressed
    // literal -- this codebase's only IPv6 SAN entry, so hardcoded rather
    // than writing a general IPv6 canonicalizer for a single fixed value.
    const rendered = value === '::1' ? '0:0:0:0:0:0:0:1' : value;
    return entries.has(`IP Address:${rendered}`);
  });
}

/**
 * Create a minimal self-signed X.509 certificate in PEM format
 * This uses DER/ASN.1 encoding directly — no OpenSSL dependency needed.
 */
function createSelfSignedCertPEM(privateKeyPem, publicKeyPem) {
  // Parse the public key from PEM to DER
  const pubKeyDer = pemToDer(publicKeyPem, 'PUBLIC KEY');

  // Subject/Issuer: CN=Zomboid Control Panel
  const subject = derSequence([
    derSet([
      derSequence([
        derOID([2, 5, 4, 3]), // commonName
        derUTF8String('Zomboid Control Panel'),
      ]),
    ]),
  ]);

  // Validity: now to +365 days
  const now = new Date();
  const notAfter = new Date(now);
  notAfter.setFullYear(notAfter.getFullYear() + 1);

  const validity = derSequence([
    derUTCTime(now),
    derUTCTime(notAfter),
  ]);

  // Serial number (random)
  const serial = derInteger(crypto.randomBytes(8));

  // Signature algorithm: SHA-256 with RSA
  const sigAlgo = derSequence([
    derOID([1, 2, 840, 113549, 1, 1, 11]), // sha256WithRSAEncryption
    derNull(),
  ]);

  // TBS (To-Be-Signed) Certificate
  const tbs = derSequence([
    derExplicit(0, derInteger(Buffer.from([2]))), // version v3
    serial,
    sigAlgo,
    subject, // issuer = subject (self-signed)
    validity,
    subject, // subject
    pubKeyDer, // subjectPublicKeyInfo (already DER-encoded)
    buildSubjectAltNameExtension(), // [3] extensions -- SAN (2026-09-08)
  ]);

  // Sign the TBS with SHA-256 + RSA
  const signer = crypto.createSign('SHA256');
  signer.update(tbs);
  const signature = signer.sign(privateKeyPem);

  // Wrap signature in BIT STRING
  const sigBitString = Buffer.concat([
    Buffer.from([0x03, ...derLength(signature.length + 1), 0x00]),
    signature,
  ]);

  // Full certificate
  const cert = derSequence([tbs, sigAlgo, sigBitString]);

  // Convert to PEM
  const b64 = cert.toString('base64');
  const lines = b64.match(/.{1,64}/g) || [];
  return `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----\n`;
}

// ── ASN.1 DER encoding helpers ──

function derLength(len) {
  if (len < 128) return [len];
  const bytes = [];
  let tmp = len;
  while (tmp > 0) {
    bytes.unshift(tmp & 0xff);
    tmp >>= 8;
  }
  return [0x80 | bytes.length, ...bytes];
}

function derTag(tag, content) {
  const contentBuf = Buffer.isBuffer(content) ? content : Buffer.from(content);
  return Buffer.concat([
    Buffer.from([tag, ...derLength(contentBuf.length)]),
    contentBuf,
  ]);
}

function derSequence(items) {
  const content = Buffer.concat(items.map(i => (Buffer.isBuffer(i) ? i : Buffer.from(i))));
  return derTag(0x30, content);
}

function derSet(items) {
  const content = Buffer.concat(items.map(i => (Buffer.isBuffer(i) ? i : Buffer.from(i))));
  return derTag(0x31, content);
}

function derInteger(buf) {
  let b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  // Minimal-length DER INTEGER encoding. Two passes are both required:
  // first strip any REDUNDANT leading 0x00 byte(s) -- crypto.randomBytes()
  // starting with 0x00 (the serial number here, ~1/256 of the time)
  // produced a non-minimal encoding that OpenSSL's strict ASN.1 decoder
  // rejects with "illegal padding" (error:068000DD) whenever the next byte
  // ALSO didn't need the padding (high bit clear) -- reproduced directly:
  // Buffer.from([0x00,1,2,3,4,5,6,7]) as a cert's serial makes
  // https.createServer({key,cert}) throw that exact error, at exactly the
  // observed ~0.2% rate over 20000 trials. Then re-add exactly one 0x00
  // iff the remaining leading byte's high bit is set (needed to keep the
  // value positive) -- this is the ORIGINAL rule, still required for
  // e.g. Buffer.from([0x80,...]).
  let i = 0;
  while (i < b.length - 1 && b[i] === 0x00 && !(b[i + 1] & 0x80)) {
    i++;
  }
  b = b.slice(i);
  const needsPad = b[0] & 0x80;
  const content = needsPad ? Buffer.concat([Buffer.from([0x00]), b]) : b;
  return derTag(0x02, content);
}

function derOID(components) {
  const bytes = [40 * components[0] + components[1]];
  for (let i = 2; i < components.length; i++) {
    let val = components[i];
    if (val < 128) {
      bytes.push(val);
    } else {
      const encoded = [];
      encoded.unshift(val & 0x7f);
      val >>= 7;
      while (val > 0) {
        encoded.unshift((val & 0x7f) | 0x80);
        val >>= 7;
      }
      bytes.push(...encoded);
    }
  }
  return derTag(0x06, Buffer.from(bytes));
}

function derNull() {
  return Buffer.from([0x05, 0x00]);
}

function derOctetString(content) {
  return derTag(0x04, content);
}

function derUTF8String(str) {
  return derTag(0x0c, Buffer.from(str, 'utf8'));
}

function derUTCTime(date) {
  const y = (date.getUTCFullYear() % 100).toString().padStart(2, '0');
  const m = (date.getUTCMonth() + 1).toString().padStart(2, '0');
  const d = date.getUTCDate().toString().padStart(2, '0');
  const h = date.getUTCHours().toString().padStart(2, '0');
  const min = date.getUTCMinutes().toString().padStart(2, '0');
  const s = date.getUTCSeconds().toString().padStart(2, '0');
  return derTag(0x17, Buffer.from(`${y}${m}${d}${h}${min}${s}Z`, 'ascii'));
}

function derExplicit(tag, content) {
  const contentBuf = Buffer.isBuffer(content) ? content : Buffer.from(content);
  return Buffer.concat([
    Buffer.from([0xa0 | tag, ...derLength(contentBuf.length)]),
    contentBuf,
  ]);
}

function pemToDer(pem, label) {
  const b64 = pem
    .replace(`-----BEGIN ${label}-----`, '')
    .replace(`-----END ${label}-----`, '')
    .replace(/\s/g, '');
  return Buffer.from(b64, 'base64');
}

// ── Public API ──

/**
 * Ensure certificates exist (generate if needed) and return paths.
 * Returns null if HTTPS should not be used.
 */
export function loadOrCreateCerts(customKeyPath, customCertPath) {
  // Check for custom certs first. Never let a bad custom path (missing,
  // a directory instead of a file, unreadable) throw out of this
  // function -- existsSync alone doesn't rule out a directory, and a
  // path that was a valid file when the setting was saved can still be
  // moved/deleted/permission-changed before the panel next restarts.
  // Falling through to the self-signed branch below on ANY problem here
  // is what keeps a bad custom-cert setting from taking the whole panel
  // down (see server/routes/config.js's PUT /app-settings for the other
  // half of this fix -- validating at save time so this path is rarely
  // hit for real, not a substitute for it).
  if (customKeyPath && customCertPath) {
    try {
      const keyIsFile = fs.statSync(customKeyPath).isFile();
      const certIsFile = fs.statSync(customCertPath).isFile();
      if (keyIsFile && certIsFile) {
        log.info(`Using custom certificates: ${customCertPath}`);
        return {
          key: fs.readFileSync(customKeyPath),
          cert: fs.readFileSync(customCertPath),
        };
      }
      log.warn('Custom certificate paths specified but one or both are not regular files — falling back to self-signed');
    } catch (error) {
      log.warn(`Custom certificate paths specified but could not be read (${error.message}) — falling back to self-signed`);
    }
  }

  // Check for existing self-signed certs
  if (fs.existsSync(KEY_FILE) && fs.existsSync(CERT_FILE)) {
    const existingCert = fs.readFileSync(CERT_FILE);
    // 2026-09-08, god-dispatched: a cached cert generated before this fix
    // has no SubjectAltName at all (see buildSubjectAltNameExtension()'s
    // comment above) -- without this check, loadOrCreateCerts() would keep
    // reusing that broken cert on every restart FOREVER for any install
    // that had already generated one, and the fix would reach nobody who
    // needed it.
    //
    // 2026-09-08, follow-up in the SAME dispatch: checking mere PRESENCE of
    // a SAN is not enough. A SAN is a snapshot of the interfaces present at
    // GENERATION time -- a cert generated before Tailscale (or any VPN
    // mesh) came up would have a real, present SAN that still lacks the
    // address the operator is now browsing to, and this self-heal would
    // never fire because "has a SAN" was already true. That is precisely
    // the Tailscale-shaped failure this whole investigation was chasing,
    // manufactured freshly by an incomplete self-heal. Fixed by checking
    // COVERAGE (certCoversCurrentAddresses(), above) instead of presence.
    //
    // Deliberately asymmetric: regenerates only when a CURRENTLY-PRESENT
    // address is missing, never merely because the SAN contains a STALE
    // address that is no longer present -- see certCoversCurrentAddresses()'s
    // comment for why the other direction (regenerate on any difference)
    // would be actively worse than this gap (a VPN that comes and goes
    // would regenerate the cert, and therefore invalidate the operator's
    // already-clicked-through browser exception, on every toggle).
    //
    // Detected by parsing the actual bytes back (X509Certificate exposes
    // subjectAltName directly), not by a version/date heuristic -- a cert
    // this function itself wrote, before or after this fix, is the only
    // thing that decides this, and a directly-read property beats inferring
    // it. A cert that fails to parse at all is treated the same way
    // (does not cover) so a corrupt file also self-heals instead of
    // wedging HTTPS forever.
    let coversCurrentAddresses = false;
    // Renewed a month ahead: it is only looked at when the panel starts.
    let expiring = false;
    try {
      const parsed = new crypto.X509Certificate(existingCert);
      coversCurrentAddresses = certCoversCurrentAddresses(parsed.subjectAltName);
      expiring = Date.parse(parsed.validTo) - Date.now() < RENEW_BEFORE_MS;
    } catch (error) {
      log.warn(`Existing self-signed certificate could not be parsed (${error.message}) — regenerating`);
    }
    if (coversCurrentAddresses && !expiring) {
      log.info('Using existing self-signed certificate');
      return {
        key: fs.readFileSync(KEY_FILE),
        cert: existingCert,
      };
    }
    if (expiring) log.warn('Existing self-signed certificate has expired or expires within 30 days — regenerating');
    else log.warn('Existing self-signed certificate is missing SubjectAltName coverage for a currently-present network address (e.g. a VPN mesh connected after the cert was generated) — regenerating');
  }

  // Generate new self-signed cert
  try {
    if (!fs.existsSync(CERT_DIR)) {
      fs.mkdirSync(CERT_DIR, { recursive: true, mode: 0o700 });
    }
    try {
      fs.chmodSync(CERT_DIR, 0o700);
    } catch {
      /* best-effort: Windows / network shares */
    }

    const { key, cert } = generateSelfSignedCert();
    fs.writeFileSync(KEY_FILE, key, { mode: 0o600 });
    // mode above only applies when writeFileSync CREATES the file -- if
    // server.key already existed (e.g. only server.cert was missing, so
    // this branch regenerates both into a fresh pair) with a looser mode
    // from some earlier state, the fresh private key just written into it
    // would otherwise inherit that stale permission. Same explicit
    // chmodSync-after-write pattern as jwtSecret.js/uiSecretFile.js/
    // serverRconSecrets.js use for every other secret file.
    try {
      fs.chmodSync(KEY_FILE, 0o600);
    } catch {
      /* best-effort: Windows / network shares */
    }
    restrictSecretFileSync(KEY_FILE); // the Windows equivalent
    fs.writeFileSync(CERT_FILE, cert, { mode: 0o644 });

    log.info(`Self-signed certificate generated at ${CERT_DIR}`);
    return { key: Buffer.from(key), cert: Buffer.from(cert) };
  } catch (error) {
    log.error(`Failed to generate certificate: ${error.message}`);
    return null;
  }
}

/**
 * Get cert file paths
 */
export function getCertPaths() {
  return { keyPath: KEY_FILE, certPath: CERT_FILE, certDir: CERT_DIR };
}

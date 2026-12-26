import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { Readable } from "stream";
import crypto from "crypto";
import http from "http";
import net from "net";
import { once } from "events";
import express from "express";

// bug hunt 2026-09-05 (backup-restore-round-trip sweep, item #5): route
// coverage for POST /upload's switch from express.raw() (fully buffered)
// to streamUploadToFile() (streamed) -- server/tests/uploadStream.test.js
// already covers the streaming primitive itself in isolation; this file
// covers the route's own surrounding logic (content-type gate, name
// conflict, error-code-to-status mapping) still behaves the same way.

vi.mock("../database/init.js", () => ({ getActiveServer: vi.fn() }));

// Only the 413 test below needs this mocked (to exercise the route's
// error-code-to-status mapping without actually sending 4 GB) -- every
// other test in this file relies on the REAL streamUploadToFile() so the
// signature/size/streaming behavior itself stays covered against the real
// implementation, not a stand-in.
const streamUploadToFileMock = vi.fn();
vi.mock("../utils/uploadStream.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    streamUploadToFile: (...args) => streamUploadToFileMock(...args),
  };
});

// The free space the route reads before streaming (security audit
// 2026-10-20: the upload keeps the File Manager's 1 GiB free-space floor).
// null = unknown, which never blocks: the tests above it don't depend on the
// disk the suite happens to run on.
const freeBytesAtMock = vi.fn(async () => null);
vi.mock("../services/backupDiskSpace.js", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, freeBytesAt: (...args) => freeBytesAtMock(...args) };
});

const { getActiveServer } = await import("../database/init.js");
const { default: router } = await import("../routes/backup.js");
const { streamUploadToFile: realStreamUploadToFile } = await vi.importActual(
  "../utils/uploadStream.js",
);
// Default every test to the REAL implementation; the 413 test overrides
// this mock's return value for just that one call.
streamUploadToFileMock.mockImplementation(realStreamUploadToFile);

let root;
let backupsPath;

function createResponse() {
  const response = { status: vi.fn(), json: vi.fn() };
  response.status.mockReturnValue(response);
  return response;
}

function getUploadHandler() {
  const layer = router.stack.find((entry) => entry.route?.path === "/upload");
  return layer.route.stack.at(-1).handle;
}

function fakeRequest(chunks, headers) {
  const req = new Readable({
    read() {
      for (const chunk of chunks) this.push(chunk);
      this.push(null);
    },
  });
  req.headers = headers;
  return req;
}

function makeApp(backupService) {
  return { get: (key) => (key === "backupService" ? backupService : {}) };
}

afterEach(() => {
  if (root) fs.rmSync(root, { recursive: true, force: true });
  root = undefined;
  vi.restoreAllMocks();
  freeBytesAtMock.mockReset().mockResolvedValue(null);
});

describe("POST /upload streams the body to disk", () => {
  it("stores a valid zip byte-for-byte and reports its real size", async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "upload-route-"));
    backupsPath = path.join(root, "backups");
    fs.mkdirSync(backupsPath, { recursive: true });
    getActiveServer.mockResolvedValue({ isRemote: false });

    const body = Buffer.concat([
      Buffer.from([0x50, 0x4b, 0x03, 0x04]),
      crypto.randomBytes(200_000),
    ]);
    const req = fakeRequest([body], {
      "content-type": "application/zip",
      "x-backup-filename": "world.zip",
    });
    req.app = makeApp({ getBackupsPath: async () => backupsPath });
    const response = createResponse();

    await getUploadHandler()(req, response);

    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({ success: true, name: "uploaded-world.zip", size: body.length }),
    );
    const stored = fs.readFileSync(path.join(backupsPath, "uploaded-world.zip"));
    expect(stored.equals(body)).toBe(true);
    expect(fs.existsSync(path.join(backupsPath, "uploaded-world.zip.tmp"))).toBe(false);
  });

  it("refuses a non-application/zip content type before touching the body", async () => {
    getActiveServer.mockResolvedValue({ isRemote: false });
    const req = fakeRequest([Buffer.from("irrelevant")], { "content-type": "text/plain" });
    req.app = makeApp({});
    const response = createResponse();

    await getUploadHandler()(req, response);

    expect(response.status).toHaveBeenCalledWith(400);
  });

  it("refuses with 409 and never touches the stream when the target name already exists", async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "upload-route-"));
    backupsPath = path.join(root, "backups");
    fs.mkdirSync(backupsPath, { recursive: true });
    fs.writeFileSync(path.join(backupsPath, "uploaded-world.zip"), "existing");
    getActiveServer.mockResolvedValue({ isRemote: false });

    const req = fakeRequest([Buffer.from([0x50, 0x4b, 0x03, 0x04])], {
      "content-type": "application/zip",
      "x-backup-filename": "world.zip",
    });
    req.app = makeApp({ getBackupsPath: async () => backupsPath });
    const response = createResponse();

    await getUploadHandler()(req, response);

    expect(response.status).toHaveBeenCalledWith(409);
    expect(fs.readFileSync(path.join(backupsPath, "uploaded-world.zip"), "utf8")).toBe(
      "existing",
    );
  });

  it("rejects a bad zip signature with 400 and leaves no tmp file behind", async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "upload-route-"));
    backupsPath = path.join(root, "backups");
    fs.mkdirSync(backupsPath, { recursive: true });
    getActiveServer.mockResolvedValue({ isRemote: false });

    const req = fakeRequest([Buffer.from("not a zip at all")], {
      "content-type": "application/zip",
      "x-backup-filename": "world.zip",
    });
    req.app = makeApp({ getBackupsPath: async () => backupsPath });
    const response = createResponse();

    await getUploadHandler()(req, response);

    expect(response.status).toHaveBeenCalledWith(400);
    await vi.waitFor(() =>
      expect(fs.readdirSync(backupsPath)).toEqual([]),
    );
  });

  it("refuses 409 if a same-name upload lands DURING the stream, not just before it started", async () => {
    // 2026-09-06 (kevin, concatenated-identifier sweep): the earlier
    // existsSync(targetPath) check above only rules out a conflict at
    // request START -- it says nothing about a second upload for the same
    // x-backup-filename that finishes and lands its own file WHILE this
    // one is still streaming (a multi-GB upload can take minutes, a much
    // bigger window than the millisecond one this codebase already knows
    // to guard timestamped filenames against). Simulates that by writing
    // the "concurrent winner"'s file to targetPath from inside the mocked
    // streamUploadToFile() call, i.e. after this request's own existsSync
    // check already passed.
    root = fs.mkdtempSync(path.join(os.tmpdir(), "upload-route-"));
    backupsPath = path.join(root, "backups");
    fs.mkdirSync(backupsPath, { recursive: true });
    getActiveServer.mockResolvedValue({ isRemote: false });

    const body = Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]);
    streamUploadToFileMock.mockImplementationOnce(async (req, tmpPath) => {
      fs.writeFileSync(
        path.join(backupsPath, "uploaded-world.zip"),
        "concurrent winner",
      );
      fs.writeFileSync(tmpPath, body);
      return body.length;
    });

    const req = fakeRequest([body], {
      "content-type": "application/zip",
      "x-backup-filename": "world.zip",
    });
    req.app = makeApp({ getBackupsPath: async () => backupsPath });
    const response = createResponse();

    await getUploadHandler()(req, response);

    expect(response.status).toHaveBeenCalledWith(409);
    // The concurrent winner's file must survive untouched -- this
    // request's own (now-orphaned) upload must not clobber it.
    expect(
      fs.readFileSync(path.join(backupsPath, "uploaded-world.zip"), "utf8"),
    ).toBe("concurrent winner");
    // No leftover tmp file after the refusal -- the route's own EEXIST
    // catch cleans it up via fs.unlink(tmpPath, () => {}), which is a
    // fire-and-forget async call: it schedules the unlink and returns
    // before the callback actually fires, same asynchronous-cleanup shape
    // uploadStream.test.js already waits out (see its own comment there).
    await vi.waitFor(() =>
      expect(fs.readdirSync(backupsPath)).toEqual(["uploaded-world.zip"]),
    );
  });

  it("maps a size-limit rejection from streamUploadToFile() to 413", async () => {
    // The route's own MAX_UPLOAD_BYTES is 4 GB and not overridable from a
    // test -- exercising the real 413 path end-to-end would mean actually
    // sending 4 GB. server/tests/uploadStream.test.js already proves
    // streamUploadToFile() itself enforces an arbitrary limit correctly
    // against real streamed bytes; this test only needs to prove the
    // ROUTE maps that specific rejection code to a 413, so the one call
    // is mocked to reject the way the real function does on that path.
    root = fs.mkdtempSync(path.join(os.tmpdir(), "upload-route-"));
    backupsPath = path.join(root, "backups");
    fs.mkdirSync(backupsPath, { recursive: true });
    getActiveServer.mockResolvedValue({ isRemote: false });

    const { UPLOAD_TOO_LARGE_CODE } = await vi.importActual(
      "../utils/uploadStream.js",
    );
    streamUploadToFileMock.mockImplementationOnce(() =>
      Promise.reject(
        Object.assign(new Error("Upload exceeds the configured size limit."), {
          code: UPLOAD_TOO_LARGE_CODE,
        }),
      ),
    );

    const req = fakeRequest([Buffer.from([0x50, 0x4b, 0x03, 0x04])], {
      "content-type": "application/zip",
      "x-backup-filename": "world.zip",
    });
    req.app = makeApp({ getBackupsPath: async () => backupsPath });
    const response = createResponse();

    await getUploadHandler()(req, response);

    expect(response.status).toHaveBeenCalledWith(413);
  });
});

// Over a real connection: the refused upload used to be cut off before the
// answer was sent, so the browser showed a network error without a reason.
describe("a refused upload over a real HTTP connection", () => {
  async function upload(chunks) {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "upload-route-"));
    backupsPath = path.join(root, "backups");
    fs.mkdirSync(backupsPath, { recursive: true });
    getActiveServer.mockResolvedValue({ isRemote: false });

    const panel = express();
    panel.set("backupService", { getBackupsPath: async () => backupsPath });
    panel.post("/upload", (req, res) => getUploadHandler()(req, res));
    const server = http.createServer(panel);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      // Like a browser: the answer is read once the whole body has been sent.
      // (Node's own client stops sending as soon as an answer arrives.)
      const body = Buffer.concat(chunks);
      const socket = net.connect(server.address().port, "127.0.0.1");
      await once(socket, "connect");
      socket.pause();
      socket.write(
        "POST /upload HTTP/1.1\r\nHost: panel\r\nContent-Type: application/zip\r\n" +
          `Content-Length: ${body.length}\r\nX-Backup-Filename: world.zip\r\n\r\n`,
      );
      await new Promise((resolve, reject) => {
        socket.on("error", reject);
        socket.write(body, (err) => (err ? reject(err) : resolve()));
      });
      const answer = await new Promise((resolve, reject) => {
        let text = "";
        socket.on("error", reject);
        socket.on("data", (part) => {
          text += part;
          if (text.endsWith("}")) resolve(text);
        });
        socket.resume();
      });
      socket.destroy();
      const [head, json] = answer.split("\r\n\r\n");
      return { status: Number(head.split(" ")[1]), body: JSON.parse(json) };
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  }

  const rest = Array.from({ length: 64 }, () => Buffer.alloc(256 * 1024, 1));

  it("answers a file that isn't a zip with its code", async () => {
    const { status, body } = await upload([Buffer.from("not a zip"), ...rest]);
    expect(status).toBe(400);
    expect(body.code).toBe("BACKUP_UPLOAD_INVALID_ZIP_SIGNATURE");
    await vi.waitFor(() => expect(fs.readdirSync(backupsPath)).toEqual([]));
  });

  it("answers a body that reaches the size limit with its code", async () => {
    // The real 4 GB limit, lowered for this one upload.
    streamUploadToFileMock.mockImplementationOnce((req, tmp) => realStreamUploadToFile(req, tmp, 100_000));
    const { status, body } = await upload([Buffer.from([0x50, 0x4b, 0x03, 0x04]), ...rest]);
    expect(status).toBe(413);
    expect(body.code).toBe("BACKUP_UPLOAD_TOO_LARGE");
  });
});

describe("POST /upload keeps the disk's free-space floor", () => {
  const GiB = 1024 * 1024 * 1024;

  function setup() {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "upload-route-"));
    backupsPath = path.join(root, "backups");
    fs.mkdirSync(backupsPath, { recursive: true });
    getActiveServer.mockResolvedValue({ isRemote: false });
  }

  it("refuses up front when the announced size would leave less than 1 GiB free", async () => {
    setup();
    streamUploadToFileMock.mockClear();
    freeBytesAtMock.mockResolvedValue(GiB + 100_000);
    const req = fakeRequest([Buffer.from([0x50, 0x4b, 0x03, 0x04])], {
      "content-type": "application/zip",
      "content-length": "200000",
      "x-backup-filename": "world.zip",
    });
    req.app = makeApp({ getBackupsPath: async () => backupsPath });
    const response = createResponse();

    await getUploadHandler()(req, response);

    expect(response.status).toHaveBeenCalledWith(507);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: "BACKUP_INSUFFICIENT_DISK_SPACE", params: expect.objectContaining({ free: expect.any(String) }) }),
    );
    expect(streamUploadToFileMock).not.toHaveBeenCalled();
    expect(fs.readdirSync(backupsPath)).toEqual([]);
  });

  it("stops a body without Content-Length at the floor and leaves no tmp file", async () => {
    setup();
    streamUploadToFileMock.mockClear();
    freeBytesAtMock.mockResolvedValue(GiB + 50_000);
    const body = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), crypto.randomBytes(200_000)]);
    const req = fakeRequest([body], { "content-type": "application/zip", "x-backup-filename": "world.zip" });
    req.destroy = () => {};
    req.app = makeApp({ getBackupsPath: async () => backupsPath });
    const response = createResponse();

    await getUploadHandler()(req, response);

    expect(response.status).toHaveBeenCalledWith(507);
    expect(streamUploadToFileMock).toHaveBeenCalledWith(expect.anything(), expect.any(String), 50_000);
    await vi.waitFor(() => expect(fs.readdirSync(backupsPath)).toEqual([]));
  });

  it("accepts an upload that leaves the floor free", async () => {
    setup();
    freeBytesAtMock.mockResolvedValue(10 * GiB);
    const body = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), crypto.randomBytes(1000)]);
    const req = fakeRequest([body], {
      "content-type": "application/zip",
      "content-length": String(body.length),
      "x-backup-filename": "world.zip",
    });
    req.app = makeApp({ getBackupsPath: async () => backupsPath });
    const response = createResponse();

    await getUploadHandler()(req, response);

    expect(response.json).toHaveBeenCalledWith(expect.objectContaining({ success: true, size: body.length }));
  });
});

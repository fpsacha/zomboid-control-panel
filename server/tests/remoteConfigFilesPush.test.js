import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';

// getMirrorPath/pullRemoteConfigFiles read getDataPaths().dataDir -- mocked
// to a disposable temp dir per the same pattern panelBridgeSftp.test.js uses,
// so the mirror files this test writes never touch the real data directory.
const mockDataPaths = vi.hoisted(() => {
  const base = (process.env.TEMP || process.env.TMPDIR || '/tmp') + '/remote-config-push-test';
  return { dataDir: base + '/data', logsDir: base + '/logs' };
});
vi.mock('../utils/paths.js', () => ({ getDataPaths: () => mockDataPaths }));

// ssh2-sftp-client is mocked entirely -- these tests are about the ORDER of
// calls pushRemoteConfigFiles makes (posixRename first, move-aside fallback only
// as a fallback), not about a real SFTP transport.
const sftpInstances = vi.hoisted(() => ({ current: [] }));
vi.mock('ssh2-sftp-client', () => {
  return {
    // A plain `function`, not an arrow function -- vi.fn() calls this via
    // `new SftpClient(...)` in the real module, and arrow functions cannot
    // be used as constructors.
    default: vi.fn().mockImplementation(function () {
      const instance = {
        connect: vi.fn().mockResolvedValue(undefined),
        end: vi.fn().mockResolvedValue(undefined),
        lstat: vi.fn().mockResolvedValue({ isFile: true, mode: 0o100640, size: 3 }),
        get: vi.fn().mockResolvedValue(Buffer.from('old')),
        put: vi.fn().mockResolvedValue(undefined),
        posixRename: vi.fn().mockResolvedValue('ok'),
        rename: vi.fn().mockResolvedValue('ok'),
        delete: vi.fn().mockResolvedValue(undefined),
      };
      sftpInstances.current.push(instance);
      return instance;
    }),
  };
});

const { pushRemoteConfigFiles } = await import('../services/remoteConfigFiles.js');

const config = {
  host: 'pz.example.net',
  port: 22,
  username: 'panel',
  password: 'secret',
  configPath: '/home/pz/Server',
};

const temporaryDirectories = [];

afterEach(() => {
  vi.clearAllMocks();
  sftpInstances.current = [];
  for (const dir of temporaryDirectories.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function makeMirrorSession(serverName, fileContent) {
  const mirrorDir = fs.mkdtempSync(path.join(os.tmpdir(), 'remote-config-mirror-'));
  temporaryDirectories.push(mirrorDir);
  const fileName = `${serverName}.ini`;
  fs.writeFileSync(path.join(mirrorDir, fileName), fileContent, 'utf-8');
  const originalHash = crypto.createHash('sha256').update('old').digest('hex');
  return { mirrorDir, manifest: { [fileName]: originalHash } };
}

describe('pushRemoteConfigFiles remote replace safety', () => {
  it('uses posixRename (atomic replace) and never calls delete/rename when it succeeds', async () => {
    const session = makeMirrorSession('servertest', 'ModOptions=1\n');

    const result = await pushRemoteConfigFiles(config, 'servertest', session);

    expect(result.pushed).toEqual(['servertest.ini']);
    const client = sftpInstances.current[0];
    expect(client.put.mock.calls[0][2].writeStreamOptions.mode).toBe(0o640);
    expect(client.posixRename).toHaveBeenCalledTimes(1);
    expect(client.posixRename).toHaveBeenCalledWith(
      expect.stringMatching(/servertest\.ini\.[\da-f-]+\.panel-tmp$/),
      '/home/pz/Server/servertest.ini',
    );
    expect(client.delete).not.toHaveBeenCalled();
    expect(client.rename).not.toHaveBeenCalled();
  });

  it('moves the live file aside before installing its replacement on older servers', async () => {
    const session = makeMirrorSession('servertest', 'ModOptions=2\n');

    // Simulate an SFTP server old enough to lack posix-rename@openssh.com.
    const originalClientCtor = (await import('ssh2-sftp-client')).default;
    originalClientCtor.mockImplementationOnce(function () {
      const instance = {
        connect: vi.fn().mockResolvedValue(undefined),
        end: vi.fn().mockResolvedValue(undefined),
        lstat: vi.fn().mockResolvedValue({ isFile: true, mode: 0o100640, size: 3 }),
        get: vi.fn().mockResolvedValue(Buffer.from('old')),
        put: vi.fn().mockResolvedValue(undefined),
        posixRename: vi.fn().mockRejectedValue(new Error('Unsupported extension')),
        rename: vi.fn().mockResolvedValue('ok'),
        delete: vi.fn().mockResolvedValue(undefined),
      };
      sftpInstances.current.push(instance);
      return instance;
    });

    const result = await pushRemoteConfigFiles(config, 'servertest', session);

    expect(result.pushed).toEqual(['servertest.ini']);
    const client = sftpInstances.current[0];
    expect(client.posixRename).toHaveBeenCalledTimes(1);
    const [target, previous] = client.rename.mock.calls[0];
    expect(target).toBe('/home/pz/Server/servertest.ini');
    expect(previous).toMatch(/servertest\.ini\.[\da-f-]+\.previous$/);
    expect(client.delete).toHaveBeenCalledWith(previous);
    expect(client.delete).not.toHaveBeenCalledWith(target);
    expect(client.rename).toHaveBeenCalledWith(
      expect.stringMatching(/servertest\.ini\.[\da-f-]+\.panel-tmp$/),
      '/home/pz/Server/servertest.ini',
    );
  });

  it('installs a new file without replacing a concurrent creation', async () => {
    const session = makeMirrorSession('servertest', 'ModOptions=3\n');

    session.manifest['servertest.ini'] = null;
    const originalClientCtor = (await import('ssh2-sftp-client')).default;
    originalClientCtor.mockImplementationOnce(function () {
      const instance = {
        connect: vi.fn().mockResolvedValue(undefined),
        end: vi.fn().mockResolvedValue(undefined),
        lstat: vi.fn().mockRejectedValue(new Error('No such file')),
        put: vi.fn().mockResolvedValue(undefined),
        posixRename: vi.fn().mockRejectedValue(new Error('Unsupported extension')),
        rename: vi.fn().mockResolvedValue('ok'),
        delete: vi.fn(),
      };
      sftpInstances.current.push(instance);
      return instance;
    });

    const result = await pushRemoteConfigFiles(config, 'servertest', session);

    expect(result.pushed).toEqual(['servertest.ini']);
    const client = sftpInstances.current[0];
    expect(client.put.mock.calls[0][2].writeStreamOptions.mode).toBe(0o600);
    expect(client.rename).toHaveBeenCalledTimes(1);
    expect(client.posixRename).not.toHaveBeenCalled();
    expect(client.delete).not.toHaveBeenCalled();
  });
  it.each([
    [() => Promise.resolve({ isSymbolicLink: true, isFile: false }), 'symbolic link'],
    [() => Promise.reject(Object.assign(new Error('Permission denied: /not found/servertest.ini'), { code: 3 })), 'Permission denied'],
  ])('preserves a remote entry the editor cannot safely replace', async (lookup, message) => {
    const session = makeMirrorSession('servertest', 'replacement');
    const client = { connect: vi.fn(), end: vi.fn(), lstat: lookup, put: vi.fn() };
    const Client = (await import('ssh2-sftp-client')).default;
    Client.mockImplementationOnce(function () { return client; });
    await expect(pushRemoteConfigFiles(config, 'servertest', session)).rejects.toThrow(message);
    expect(client.put).not.toHaveBeenCalled();
  });

  it('preserves an external edit even when the remote file size stayed the same', async () => {
    const session = makeMirrorSession('servertest', 'replacement');
    session.manifest['servertest.ini'] = crypto.createHash('sha256').update('abc').digest('hex');
    await expect(pushRemoteConfigFiles(config, 'servertest', session)).rejects.toThrow('changed on the remote host');
    const client = sftpInstances.current[0];
    expect(client.posixRename).not.toHaveBeenCalled();
    expect(client.rename).not.toHaveBeenCalled();
    expect(client.delete).not.toHaveBeenCalledWith('/home/pz/Server/servertest.ini');
  });

  it('puts the previous file back if the replacement fails', async () => {
    const session = makeMirrorSession('servertest', 'new settings');
    const rename = vi.fn().mockResolvedValueOnce('moved').mockRejectedValueOnce(new Error('write failed')).mockResolvedValueOnce('restored');
    const client = {
      connect: vi.fn(), end: vi.fn(), lstat: vi.fn().mockResolvedValue({ isFile: true, mode: 0o100600, size: 3 }),
      get: vi.fn().mockResolvedValue(Buffer.from('old')), put: vi.fn(), delete: vi.fn(),
      posixRename: vi.fn().mockRejectedValue(new Error('Unsupported extension')), rename,
    };
    const Client = (await import('ssh2-sftp-client')).default;
    Client.mockImplementationOnce(function () { return client; });
    await expect(pushRemoteConfigFiles(config, 'servertest', session)).rejects.toThrow('write failed');
    const [target, previous] = rename.mock.calls[0];
    expect(rename).toHaveBeenNthCalledWith(3, previous, target);
    expect(client.delete).not.toHaveBeenCalledWith(previous);
    expect(client.delete).not.toHaveBeenCalledWith(target);
  });

});

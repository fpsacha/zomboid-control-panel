import { describe, expect, it, vi } from 'vitest';
import { PanelBridgeSftpTransport } from '../services/panelBridgeSftp.js';
import { remoteBridgeTwin } from '../utils/modStoragePath.js';

const legacy = '/srv/Zomboid/Lua/panelbridge/servertest';
const modStorage = '/srv/Zomboid/mod_storage/zcpb/panelbridge/servertest';

function follow(times, from = legacy) {
  const transport = new PanelBridgeSftpTransport();
  transport.remoteRoot = from;
  const client = {
    stat: vi.fn(async (file) => {
      if (!(file in times)) throw new Error('No such file');
      return { modifyTime: times[file] };
    }),
  };
  return transport.followModStorage(client).then(() => transport.remoteRoot);
}

describe('SFTP bridge on 42.23 mod storage', () => {
  it('maps each folder shape to the other', () => {
    expect(remoteBridgeTwin(legacy)).toBe(modStorage);
    expect(remoteBridgeTwin(modStorage)).toBe(legacy);
    expect(remoteBridgeTwin('/server-data/lua/panelbridge/x')).toBe('/server-data/mod_storage/zcpb/panelbridge/x');
    expect(remoteBridgeTwin('/somewhere/else')).toBeNull();
  });

  it('moves to the folder with the newer status file, and back', async () => {
    const newer = { [`${legacy}/status.json.txt`]: 1000, [`${modStorage}/status.json.txt`]: 2000 };
    expect(await follow(newer)).toBe(modStorage);
    const rolledBack = { [`${legacy}/status.json.txt`]: 3000, [`${modStorage}/status.json.txt`]: 2000 };
    expect(await follow(rolledBack, modStorage)).toBe(legacy);
  });

  it('stays put when the other folder has no status file', async () => {
    expect(await follow({ [`${legacy}/status.json.txt`]: 1000 })).toBe(legacy);
    expect(await follow({})).toBe(legacy);
  });
});

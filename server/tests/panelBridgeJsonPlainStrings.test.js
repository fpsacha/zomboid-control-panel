import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPanelBridge } from './helpers/panelBridgeLua.js';

// json.encode ran eight string.gsub passes over every key and every text, so
// answering one Leaderboard read with 2000 players held the game's main
// thread for about 0.9 s (timed in the game's own Lua engine). A string with
// nothing to escape now costs one look. Counted, not timed.

const LUA_PATH = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../pz-mod/PanelBridge/media/lua/server/PanelBridge.lua',
);

describe('PanelBridge.lua json.encode', () => {
  it('runs no replacement over strings that need none', () => {
    const bridge = loadPanelBridge(LUA_PATH);
    bridge.run(`
      local real, calls = string.gsub, 0
      string.gsub = function(...) calls = calls + 1 return real(...) end
      local text = PanelBridgeModule.json.encode({ username = "Bob's [Axe] 100%" })
      string.gsub = real
      __RESULT = { calls = calls, text = text }
    `);
    expect(bridge.getGlobal('__RESULT')).toEqual({ calls: 0, text: `{"username":"Bob's [Axe] 100%"}` });
  });

  it('still escapes every character that JSON needs escaped, wherever it is', () => {
    const bridge = loadPanelBridge(LUA_PATH);
    bridge.run(`
      __RESULT = {}
      for code = 0, 127 do
        local c = string.char(code)
        __RESULT[code + 1] = PanelBridgeModule.json.encode(c .. "a" .. c)
      end
    `);
    const encoded = bridge.getGlobal('__RESULT');
    expect(encoded).toHaveLength(128);
    encoded.forEach((text, code) => {
      const c = String.fromCharCode(code);
      expect(JSON.parse(text)).toBe(`${c}a${c}`);
    });
  });
});

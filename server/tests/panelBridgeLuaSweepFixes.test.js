import { describe, expect, it } from 'vitest';
import path from 'path';
import { fileURLToPath } from 'url';
import { loadPanelBridge } from './helpers/panelBridgeLua.js';
import { characterImportArgs } from '../utils/characterImport.js';

// The mod's side of the 2026-12 bug sweep. The engine facts behind the stubs
// come from the 42.23 jar: Item.InstanceItem copies the script's count onto
// every object (5 for Nails), AddItem sends no packet, PrintWriter hides
// write errors, and ChatServer is not exposed to Lua on a dedicated server.

const LUA_PATH = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..', '..', 'pz-mod', 'PanelBridge', 'media', 'lua', 'server', 'PanelBridge.lua',
);

const STUBS = `
NOW = 1000000
getTimestampMs = function() return NOW end
getServerName = function() return "TestServer" end
FILES = {}
DISK_FULL = false
getFileReader = function(path)
  local value = FILES[path]
  if value == nil then return nil end
  local reader = { done = false }
  function reader:readLine()
    if self.done then return nil end
    self.done = true
    return value
  end
  function reader:close() end
  return reader
end
getFileWriter = function(path)
  local writer = { value = "" }
  function writer:write(text) self.value = self.value .. text end
  function writer:close() FILES[path] = DISK_FULL and self.value:sub(1, 10) or self.value end
  return writer
end

local function list(items)
  local l = {}
  function l:size() return #items end
  function l:get(i) return items[i + 1] end
  return l
end

-- Containers and items: every new object carries its script's count.
SCRIPT_COUNT = { ["Base.Nails"] = 5 }
SENT = {}
sendAddItemToContainer = function(container, item)
  local inner = item.inner and #item.inner.items or 0
  table.insert(SENT, { container = container.name, type = item.fullType, inner = inner })
end
function newContainer(name)
  local c = { name = name, items = {} }
  function c:getItems() return list(self.items) end
  function c:AddItem(fullType)
    if fullType:match("^Fake") then return nil end
    local item = { fullType = fullType }
    if fullType:match("Bag") then item.inner = newContainer("bag") end
    function item:getFullType() return self.fullType end
    function item:getType() return self.fullType end
    function item:getName() return self.fullType end
    function item:getCount() return SCRIPT_COUNT[self.fullType] or 1 end
    function item:isFavorite() return false end
    function item:isEquipped() return false end
    function item:IsInventoryContainer() return self.inner ~= nil end
    function item:getItemContainer() return self.inner end
    table.insert(self.items, item)
    return item
  end
  return c
end

Perks = {}
Player = { inventory = newContainer("main"), said = 0 }
function Player:getUsername() return "Vet" end
function Player:getInventory() return self.inventory end
function Player:getPerkLevel(perk) return 4 end
function Player:Say(text) self.said = self.said + 1 end
Xp = {}
function Xp:getXP(perk) return 10 end
function Player:getXp() return Xp end
getOnlinePlayers = function() return list({ Player }) end

function countItems(container)
  local n = 0
  for _, item in ipairs(container.items) do
    n = n + 1
    if item.inner then n = n + countItems(item.inner) end
  end
  return n
end
`;

const load = (extra = '') => loadPanelBridge(LUA_PATH, STUBS + extra);
const itemsHeld = (bridge) => {
  bridge.run('HELD = countItems(Player.inventory)');
  return bridge.getGlobal('HELD');
};
const plain = (value) => JSON.parse(JSON.stringify(value));

describe('character export and import', () => {
  const carry20Nails = 'for i = 1, 20 do Player.inventory:AddItem("Base.Nails") end';

  it('restores 20 nails as 20', () => {
    const bridge = load();
    bridge.run(carry20Nails);
    const { data } = bridge.callHandler('exportPlayerData', { username: 'Vet' });
    expect(data.inventory.map((item) => item.count)).toEqual(Array(20).fill(1));

    const { args } = characterImportArgs({ username: 'Vet', data: plain(data) });
    bridge.run('Player.inventory.items = {}');
    const result = bridge.callHandler('importPlayerData', args);
    expect(result.data.restored.items).toBe(20);
    expect(result.data.truncated).toBe(false);
    expect(itemsHeld(bridge)).toBe(20);
  });

  // What bridges up to 1.7.81 saved for those 20 nails.
  const oldEntry = { fullType: 'Base.Nails', type: 'Nails', name: 'Nails', count: 5, isFavorite: false, isEquipped: false };
  const oldExport = { inventory: [{ ...oldEntry, fullType: 'Base.Bag', count: 1, contents: Array(20).fill(oldEntry) }] };

  it('restores a file an older bridge saved, through the panel', () => {
    const { args } = characterImportArgs({ username: 'Vet', data: oldExport });
    const bridge = load();
    bridge.callHandler('importPlayerData', args);
    expect(itemsHeld(bridge)).toBe(21);
  });

  it('restores such a file sent by a panel that forwards it whole', () => {
    const bridge = load();
    bridge.callHandler('importPlayerData', { username: 'Vet', data: oldExport });
    expect(itemsHeld(bridge)).toBe(21);
  });

  it('keeps the count of a hand-written list', () => {
    const { args } = characterImportArgs({ username: 'Vet', data: { inventory: [{ fullType: 'Base.Nails', count: 7 }] } });
    const bridge = load();
    bridge.callHandler('importPlayerData', args);
    expect(itemsHeld(bridge)).toBe(7);
  });

  it('says when the item limit cut the list short', () => {
    const bridge = load();
    const inventory = Array.from({ length: 6 }, () => ({ fullType: 'Base.Axe', count: 100 }));
    const result = bridge.callHandler('importPlayerData', { username: 'Vet', data: { inventory } });
    expect(result.data.restored.items).toBe(500);
    expect(result.data.truncated).toBe(true);
  });

  it('exports every Build 42 skill and the ones mods add, no categories', () => {
    const skills = ['SmallBlade', 'Husbandry', 'Butchering', 'Carving', 'FlintKnapping', 'Masonry',
      'Pottery', 'Glassmaking', 'Tracking', 'Blacksmith', 'ModSkill'];
    const bridge = load(`
local function perk(id, parent)
  local p = {}
  function p:getId() return id end
  function p:getParent() return parent end
  return p
end
local none = perk("None")
local crafting = perk("Crafting", none)
local all = { crafting }
Perks.Crafting = crafting
for _, id in ipairs({ ${skills.map((id) => `"${id}"`).join(', ')} }) do
  Perks[id] = perk(id, crafting)
  table.insert(all, Perks[id])
end
PerkFactory = { PerkList = {} }
function PerkFactory.PerkList:size() return #all end
function PerkFactory.PerkList:get(i) return all[i + 1] end
`);
    const { data } = bridge.callHandler('exportPlayerData', { username: 'Vet' });
    expect(Object.keys(data.perks).sort()).toEqual([...skills].sort());
    expect(data.perks.SmallBlade).toEqual({ level: 4, xp: 10 });
  });
});

describe('items the server adds are sent to the player', () => {
  const bag = { inventory: [{ fullType: 'Base.Bag', contents: [{ fullType: 'Base.Axe' }, { fullType: 'Base.Saw' }] }, { fullType: 'Base.Nails' }] };

  it('sends each imported item once, a bag with its contents in it', () => {
    const bridge = load();
    bridge.callHandler('importPlayerData', { username: 'Vet', data: bag });
    expect(plain(bridge.getGlobal('SENT'))).toEqual([
      { container: 'main', type: 'Base.Bag', inner: 2 },
      { container: 'main', type: 'Base.Nails', inner: 0 },
    ]);
  });

  it('sends each given item once', () => {
    const bridge = load();
    bridge.callHandler('giveItem', { username: 'Vet', itemType: 'Base.Axe', count: 3 });
    expect(bridge.getGlobal('SENT')).toHaveLength(3);
  });

  it.each([
    ['missing', 'sendAddItemToContainer = nil'],
    ['failing', 'sendAddItemToContainer = function() error("engine changed") end'],
  ])('still adds them with that function %s', (_label, stub) => {
    const bridge = load(stub);
    expect(bridge.callHandler('importPlayerData', { username: 'Vet', data: bag }).data.restored.items).toBe(4);
    expect(bridge.callHandler('giveItem', { username: 'Vet', itemType: 'Base.Axe', count: 2 }).data.count).toBe(2);
    expect(itemsHeld(bridge)).toBe(6);
  });
});

describe('chat without ChatServer', () => {
  it.each(['sendToServerChat', 'sendToAdminChat', 'sendToGeneralChat'])('%s hands over to RCON with players online', (action) => {
    const bridge = load();
    const result = bridge.callHandler(action, { message: 'hi' });
    expect(result.ok).toBe(false);
    expect(result.err).toBe('useRCON');
    bridge.run('SAID = Player.said');
    expect(bridge.getGlobal('SAID')).toBe(0);
  });

  it('checkAPI answers for ChatServer instead of crashing', () => {
    const result = load().callHandler('checkAPI', { object: 'ChatServer' });
    expect(result.ok).toBe(true);
    expect(result.data.available).toBe(false);
  });
});

describe('commands.json from a panel that writes no expiresAt', () => {
  const run = (timestamp) => {
    const bridge = load();
    bridge.run(`
      RAN = 0
      PanelBridgeModule.handlers.saveWorld = function() RAN = RAN + 1 return true, {} end
      FILES["panelbridge/TestServer/commands.json"] =
        '{"commands":[{"id":"old-1","action":"saveWorld","args":{},"timestamp":${timestamp}}]}'
      PanelBridgeModule.processCommands()
    `);
    return bridge.getGlobal('RAN');
  };

  it('runs a fresh command', () => expect(run(999000)).toBe(1));
  it('does not run one left from before the restart', () => expect(run(900000)).toBe(0));
});

it('a clock set back does not stop commands and status', () => {
  const bridge = load();
  bridge.run(`
    PanelBridgeModule.initialized = true
    TICKS, STATUS = 0, 0
    PanelBridgeModule.updateStatus = function() STATUS = STATUS + 1 end
    PanelBridgeModule.handlers.saveWorld = function() TICKS = TICKS + 1 return true, {} end
    PanelBridgeModule.onTick()
    local before = STATUS
    NOW = NOW - 600000
    FILES["panelbridge/TestServer/commands.json"] =
      '{"commands":[{"id":"c-1","action":"saveWorld","args":{},"timestamp":' .. NOW .. '}]}'
    PanelBridgeModule.onTick()
    STATUS = STATUS - before
  `);
  expect(bridge.getGlobal('TICKS')).toBe(1);
  expect(bridge.getGlobal('STATUS')).toBe(1);
});

describe('leaderboard', () => {
  it('a full disk never touches the last good copy', () => {
    const bridge = load();
    bridge.run(`
      local PB = PanelBridgeModule
      PB.leaderboardStore = { version = 1, worldId = "w", trackingStartedAt = 1, flushSeq = 1,
        players = { vet = { username = "Vet", allTimeKills = 7 } } }
      PB.leaderboardDirty = true
      PB.flushLeaderboard(true)
      GOOD = FILES["panelbridge/TestServer/leaderboard.2.json.txt"]
      DISK_FULL = true
      PB.leaderboardDirty = true
      FIRST = PB.flushLeaderboard(true)
      SECOND = PB.flushLeaderboard(true)
      KEPT = FILES["panelbridge/TestServer/leaderboard.2.json.txt"] == GOOD
      DISK_FULL = false
      THIRD = PB.flushLeaderboard(true)
      SAVED = FILES["panelbridge/TestServer/leaderboard.json.txt"]
    `);
    expect(bridge.getGlobal('GOOD')).toContain('"complete":true}');
    expect([bridge.getGlobal('FIRST'), bridge.getGlobal('SECOND')]).toEqual([false, false]);
    expect(bridge.getGlobal('KEPT')).toBe(true);
    expect(bridge.getGlobal('THIRD')).toBe(true);
    expect(bridge.getGlobal('SAVED')).toContain('"complete":true}');
  });

  it('returns the newest 100 audit entries without sorting or shifting them all', () => {
    const bridge = load();
    bridge.run(`
      local players = {}
      for p = 1, 20 do
        local audit = {}
        for i = 1, 20 do audit[i] = { at = (i - 1) * 20 + p, kind = "baseline" } end
        players["p" .. p] = { username = "P" .. p, allTimeKills = 1, killAudit = audit }
      end
      PanelBridgeModule.leaderboardStore = { version = 1, worldId = "w", trackingStartedAt = 1, flushSeq = 1, players = players }
      REMOVES = 0
      local remove = table.remove
      table.remove = function(...) REMOVES = REMOVES + 1 return remove(...) end
      SORTED = 0
      local sort = table.sort
      table.sort = function(t, ...) SORTED = math.max(SORTED, #t) return sort(t, ...) end
    `);
    const result = bridge.callHandler('getLeaderboard', {});
    expect(result.data.diagnostics.killAudit.map((entry) => entry.at)).toEqual(Array.from({ length: 100 }, (_, i) => 301 + i));
    expect(result.data.diagnostics.killAudit[0]).toMatchObject({ username: 'P1', kind: 'baseline' });
    expect(bridge.getGlobal('REMOVES')).toBe(0);
    expect(bridge.getGlobal('SORTED')).toBeLessThanOrEqual(100);
  });
});

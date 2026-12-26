import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ConfirmProvider } from '@/contexts/ConfirmContext'
import Mods from '../Mods'
import { modsApi, serversApi } from '@/lib/api'
import { openModsView } from './modsNav'

// The Mods page writes to whichever server is active when the request lands,
// so nothing of the previous server may stay clickable after a switch. The
// rest: dialogs that kept or lost what was typed, and lists that went on
// showing the state before a write.

const toastSpy = vi.fn()
vi.mock('@/components/ui/use-toast', async () => {
  const actual = await vi.importActual<typeof import('@/components/ui/use-toast')>('@/components/ui/use-toast')
  return { ...actual, useToast: () => ({ toast: toastSpy, toasts: [], dismiss: vi.fn() }) }
})

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u1', username: 'someone', role: 'admin', capabilities: [] },
    authEnabled: true,
    isAuthenticated: true,
    isLoading: false,
    needsSetup: false,
    logout: vi.fn(),
    getToken: () => 'fake-token',
    can: () => true,
  }),
}))

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return {
    ...actual,
    modsApi: {
      ...actual.modsApi,
      getTrackedMods: vi.fn(),
      getStatus: vi.fn(),
      getCurrentConfig: vi.fn(),
      getIgnoredMods: vi.fn(),
      getIgnoredModPairs: vi.fn(),
      collectionDiff: vi.fn(),
      getPresets: vi.fn(),
      getCachedConflicts: vi.fn(),
      listDiskOnly: vi.fn(),
      getModInsights: vi.fn(),
      getModHealth: vi.fn(),
      getOrderRules: vi.fn(),
      addOrderRule: vi.fn(),
      applyModHealthFix: vi.fn(),
      toggleModId: vi.fn(),
      saveModOrder: vi.fn(),
      checkUpdates: vi.fn(),
      setRestartOptions: vi.fn(),
      repairMapEntries: vi.fn(),
      importCollection: vi.fn(),
      addToIniBulk: vi.fn(),
      discoverModIds: vi.fn(),
    },
    serversApi: { ...actual.serversApi, getActive: vi.fn() },
  }
})

const socketHandlers = vi.hoisted(() => new Map<string, Set<() => void>>())
const fakeSocket = vi.hoisted(() => ({
  connected: true,
  on: (event: string, handler: () => void) => {
    if (!socketHandlers.has(event)) socketHandlers.set(event, new Set())
    socketHandlers.get(event)!.add(handler)
  },
  off: (event: string, handler: () => void) => { socketHandlers.get(event)?.delete(handler) },
  emit: vi.fn(),
}))
vi.mock('@/contexts/SocketContext', () => ({ useSocket: () => fakeSocket }))
const switchServer = () => act(() => { socketHandlers.get('activeServerChanged')?.forEach((h) => h()) })

Element.prototype.scrollIntoView = vi.fn()

const api = vi.mocked(modsApi)
const tracked = (id: string, name: string, extra = {}) => ({
  workshop_id: id, name, last_updated: null, last_checked: null, update_available: false, created_at: '', ...extra,
})
const entry = (id: string, name: string, enabled = true) => ({ id, name, enabled })
const CONFIG = {
  configured: true,
  modIds: ['modA', 'modB'],
  workshopIds: ['111', '222'],
  maps: ['Muldraugh, KY', 'GoneMap'],
  totalMods: 2,
  workshopModMap: { '111': [entry('modA', 'Mod Alpha')], '222': [entry('modB', 'Mod Beta')] },
}
const PAIR = {
  modA: { workshopId: '111', modId: 'modA', modName: 'Mod Alpha' },
  modB: { workshopId: '222', modId: 'modB', modName: 'Mod Beta' },
  files: [{ file: 'media/lua/shared/Conflict.lua', category: 'lua', severity: 'high' }],
  highCount: 1, mediumCount: 0, lowCount: 0,
  suggestion: { winner: 'modA', confidence: 'medium', reason: 'smallOverride', alreadyWinning: false, params: { files: 1, conflicting: 1, otherFiles: 9 } },
}
const scan = (snapshot: object) => ({
  totalConflicts: 1, identicalSkipped: 0, pairs: [PAIR], totalPairs: 1, modsScanned: 2,
  missingDeps: [], steamDeps: [], modLoadOrder: ['modA', 'modB'], ...snapshot,
})

beforeEach(() => {
  localStorage.clear()
  api.getTrackedMods.mockResolvedValue({ mods: [tracked('111', 'Item One'), tracked('222', 'Item Two')] } as never)
  api.getStatus.mockResolvedValue({
    totalModsTracked: 2, workshopAcfConfigured: true, autoRestartEnabled: true,
    restartWarningMinutes: 0, delayIfPlayersOnline: false, maxDelayMinutes: 30,
  } as never)
  api.getCurrentConfig.mockResolvedValue(CONFIG as never)
  api.getIgnoredMods.mockResolvedValue([] as never)
  api.getIgnoredModPairs.mockResolvedValue([] as never)
  api.collectionDiff.mockResolvedValue({ ok: true, collectionId: null, toAdd: [], toRemove: [], autoSync: false } as never)
  api.getPresets.mockResolvedValue([] as never)
  api.getCachedConflicts.mockResolvedValue(null as never)
  api.listDiskOnly.mockResolvedValue({ mods: [] } as never)
  api.getModInsights.mockResolvedValue({ mods: {}, workshopRequirements: [] } as never)
  api.getModHealth.mockResolvedValue({ checkedAt: '', counts: { critical: 0, warning: 0, info: 0 }, steamStatus: {}, issues: [] } as never)
  api.getOrderRules.mockResolvedValue({ rules: [], max: 2000 } as never)
  api.toggleModId.mockResolvedValue({} as never)
  api.saveModOrder.mockResolvedValue({} as never)
  api.setRestartOptions.mockResolvedValue({} as never)
  vi.mocked(serversApi.getActive).mockResolvedValue({ server: { id: 1, installPath: 'C:\\server', isRemote: false } } as never)
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  socketHandlers.clear()
})

async function renderMods() {
  render(
    <MemoryRouter>
      <TooltipProvider>
        <ConfirmProvider>
          <Mods />
        </ConfirmProvider>
      </TooltipProvider>
    </MemoryRouter>,
  )
  await waitFor(() => expect(api.getCurrentConfig).toHaveBeenCalled())
}

const toggleOf = (name: string) => screen.findByRole('checkbox', { name: new RegExp(`(en|dis)able ${name}`, 'i') })

describe('Active on server, when the active server changes', () => {
  it('drops the previous server\'s rows at once and shows the new server\'s', async () => {
    await renderMods()
    await openModsView('Active on server')
    await toggleOf('Mod Alpha')

    let answer: (value: unknown) => void = () => {}
    api.getCurrentConfig.mockReturnValueOnce(new Promise((resolve) => { answer = resolve }) as never)
    switchServer()

    expect(screen.queryByText('Mod Alpha')).toBeNull()
    expect(screen.queryByText('Server config file not found')).toBeNull()

    await act(async () => {
      answer({ ...CONFIG, modIds: ['modC'], workshopIds: ['333'], workshopModMap: { '333': [entry('modC', 'Mod Gamma')] } })
    })
    await toggleOf('Mod Gamma')
    expect(screen.queryByText('Mod Alpha')).toBeNull()
    // Nothing of the old order was merged into the new one.
    expect(screen.queryByRole('button', { name: /save order/i })).toBeNull()
  })

  it('does not toggle a mod while unsaved moves keep the previous list on screen', async () => {
    await renderMods()
    await openModsView('Load order')
    fireEvent.click(await screen.findByRole('button', { name: 'Move modA down' }))
    await openModsView('Active on server')
    switchServer()
    toastSpy.mockClear()

    fireEvent.click(await toggleOf('Mod Alpha'))

    expect(api.toggleModId).not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledWith(expect.objectContaining({ variant: 'destructive' }))
  })
})

describe('A mod that ships in two Workshop items', () => {
  it('is switched off in both, and on again only once', async () => {
    api.getCurrentConfig.mockResolvedValue({
      ...CONFIG,
      workshopModMap: { '111': [entry('modA', 'First Copy')], '222': [entry('modA', 'Second Copy')] },
      modIds: ['modA'],
    } as never)
    await renderMods()
    await openModsView('Active on server')

    fireEvent.click(await toggleOf('First Copy'))
    await waitFor(() => expect(api.toggleModId).toHaveBeenCalledWith('modA', false))
    await waitFor(async () => expect(await toggleOf('First Copy')).not.toBeChecked())
    expect(await toggleOf('Second Copy')).not.toBeChecked()

    fireEvent.click(await toggleOf('Second Copy'))
    await waitFor(async () => expect(await toggleOf('First Copy')).toBeChecked())
    await openModsView('Load order')
    expect(await screen.findAllByRole('button', { name: 'Move modA down' })).toHaveLength(1)
  })
})

describe('Conflict scan', () => {
  it('still reads as out of date after the load order is saved', async () => {
    api.getCachedConflicts.mockResolvedValue(scan({ _workshopIdsSnapshot: ['111'], _modIdsSnapshot: ['modA'] }) as never)
    await renderMods()
    await openModsView('Conflicts')
    expect(await screen.findByText(/mod list changed since this scan/i)).toBeInTheDocument()

    await openModsView('Load order')
    fireEvent.click(await screen.findByRole('button', { name: 'Move modA down' }))
    api.getCurrentConfig.mockResolvedValueOnce(CONFIG as never).mockResolvedValue({ ...CONFIG, modIds: ['modB', 'modA'] } as never)
    fireEvent.click(await screen.findByRole('button', { name: /save order/i }))
    await waitFor(() => expect(api.saveModOrder).toHaveBeenCalledWith(['modB', 'modA']))
    await waitFor(() => expect(screen.queryByRole('button', { name: /save order/i })).toBeNull())

    await openModsView('Conflicts')
    expect(await screen.findByText(/mod list changed since this scan/i)).toBeInTheDocument()
  })

  it('shows the winners of the saved order after a rule is pinned, not those of the scan', async () => {
    api.getCachedConflicts.mockResolvedValue(scan({ _workshopIdsSnapshot: ['111', '222'], _modIdsSnapshot: ['modA', 'modB'] }) as never)
    api.getCurrentConfig.mockResolvedValue({ ...CONFIG, modIds: ['modB', 'modA'] } as never)
    api.addOrderRule.mockResolvedValue({ rule: { id: 'r1', before: 'modB', after: 'modA' }, existing: false, replaced: [] } as never)
    await renderMods()
    await openModsView('Conflicts')
    const loser = () => [...new Set(screen.getAllByText(/^Mod (Alpha|Beta)$/).filter((el) => el.className.includes('line-through')).map((el) => el.textContent))]
    await waitFor(() => expect(loser()).toEqual(['Mod Alpha']))
    const trigger = screen.getAllByText('Mod Alpha').map((el) => el.closest('button[data-state]')).find(Boolean)
    fireEvent.click(trigger!)
    fireEvent.click((await screen.findAllByRole('button', { name: /Pin/i }))[0])

    await waitFor(() => expect(api.addOrderRule).toHaveBeenCalled())
    await waitFor(() => expect(loser()).toEqual(['Mod Beta']))
  })
})

describe('Auto-restart settings', () => {
  async function openSettings() {
    const trigger = await screen.findByRole('button', { name: /more actions/i })
    fireEvent.pointerDown(trigger, { button: 0, pointerId: 1 })
    fireEvent.click(trigger)
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: /auto-restart settings/i }))
    return screen.findByRole('dialog')
  }

  it('shows and keeps a warning time of 0 minutes', async () => {
    await renderMods()
    await screen.findByText('2 on server')
    const dialog = await openSettings()
    expect(within(dialog).getAllByRole('spinbutton')[0]).toHaveValue(0)
    fireEvent.click(within(dialog).getByRole('button', { name: /save/i }))
    await waitFor(() => expect(api.setRestartOptions).toHaveBeenCalledWith(expect.objectContaining({ warningMinutes: 0 })))
  })

  it('keeps what is being typed when the page reloads its data', async () => {
    await renderMods()
    await screen.findByText('2 on server')
    const dialog = await openSettings()
    const toggle = within(dialog).getByRole('switch', { name: /player/i })
    fireEvent.click(toggle)
    expect(toggle).toBeChecked()

    const before = api.getStatus.mock.calls.length
    const reload = [...socketHandlers.entries()].find(([event]) => event === 'mods:updates_available' || event === 'mods:update_detected')
    expect(reload).toBeDefined()
    await act(async () => { reload![1].forEach((h) => (h as (data: unknown) => void)({ mods: [] })) })
    await waitFor(() => expect(api.getStatus.mock.calls.length).toBeGreaterThan(before))
    await act(async () => { await Promise.resolve() })
    expect(toggle).toBeChecked()
  })
})

describe('Check for updates', () => {
  it('does not filter Installed to nothing when only a mod of another server was updated', async () => {
    api.checkUpdates.mockResolvedValue({ updated: true, mods: [{ workshopId: '999', name: 'Elsewhere' }] } as never)
    await renderMods()
    await screen.findByText('2 on server')
    fireEvent.click((await screen.findAllByRole('button', { name: /scan for updates/i }))[0])
    await waitFor(() => expect(api.checkUpdates).toHaveBeenCalled())
    await waitFor(() => expect(toastSpy).toHaveBeenCalled())
    expect(screen.getByRole('button', { name: /^Updates only/i, pressed: false })).toBeInTheDocument()
  })
})

describe('Inspector: adding a missing required item', () => {
  it('waits while the load order has unsaved moves, which the reload after it would drop', async () => {
    api.getModInsights.mockResolvedValue({
      mods: {}, constraints: [],
      workshopRequirements: [{ workshopId: '111', title: 'Item One', requires: [{ workshopId: '333', title: 'Needed', installed: false, enabled: false }] }],
    } as never)
    api.getModHealth.mockResolvedValue({
      checkedAt: '', counts: { critical: 0, warning: 1, info: 0 }, steamStatus: {},
      issues: [{
        id: 'req1', kind: 'requiredWorkshopItemMissing', severity: 'warning', modIds: [], workshopIds: ['333'], params: { workshopId: '333' },
        fixes: [{ action: 'addWorkshopItems', params: { workshopIds: ['333'] }, label: 'Add 333' }],
      }],
    } as never)
    api.applyModHealthFix.mockResolvedValue({ applied: true, health: null } as never)
    await renderMods()
    await openModsView('Load order')
    fireEvent.click(await screen.findByRole('button', { name: 'Move modA down' }))
    await openModsView('Active on server')
    await toggleOf('Mod Alpha')
    fireEvent.click(screen.getAllByText('Mod Alpha')[0])
    toastSpy.mockClear()
    fireEvent.click(await screen.findByRole('button', { name: 'Add Needed to the server' }))

    await waitFor(() => expect(toastSpy).toHaveBeenCalledWith(expect.objectContaining({ variant: 'destructive' })))
    expect(api.applyModHealthFix).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: /save order/i })).toBeInTheDocument()
  })
})

describe('Tools: repair Map=', () => {
  it('lists the maps that are left after a repair', async () => {
    await renderMods()
    await openModsView('Tools')
    await screen.findByText('GoneMap')
    api.repairMapEntries.mockResolvedValue({ removed: ['GoneMap'], remaining: ['Muldraugh, KY'], message: 'Removed 1 entry' } as never)
    api.getCurrentConfig.mockResolvedValue({ ...CONFIG, maps: ['Muldraugh, KY'] } as never)
    fireEvent.click(screen.getByRole('button', { name: /repair/i }))
    await waitFor(() => expect(screen.queryByText('GoneMap')).toBeNull())
  })
})

describe('Add mod dialog', () => {
  it('ticks a mod ID with one click on its checkbox', async () => {
    api.discoverModIds.mockResolvedValue({
      workshopId: '444444444', name: 'New Item', modIds: ['idOne', 'idTwo'], mapFolders: [], isMap: false, tags: [], description: null, isDownloaded: true,
    } as never)
    await renderMods()
    fireEvent.click(await screen.findByRole('button', { name: 'Add Mod' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByPlaceholderText(/paste workshop url or enter id/i), { target: { value: '444444444' } })
    fireEvent.click(within(dialog).getByRole('button', { name: /^discover$/i }))
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Review IDs' }))
    const box = await within(dialog).findByRole('checkbox', { name: /idTwo/ }, { timeout: 3000 })
    const was = box.getAttribute('aria-checked')
    fireEvent.click(box)
    expect(box.getAttribute('aria-checked')).not.toBe(was)
  })
})

describe('Import collection dialog', () => {
  async function importOne() {
    api.importCollection.mockResolvedValue({ mods: [{ workshopId: '555', name: 'Collection Map', isMap: true }] } as never)
    await renderMods()
    fireEvent.click(await screen.findByRole('button', { name: 'Add Mod' }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /import an entire collection/i }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('Collection URL or ID'), { target: { value: '987654321' } })
    fireEvent.click(within(dialog).getAllByRole('button').find((b) => b.querySelector('svg.lucide-download'))!)
    await within(dialog).findByText('Collection Map')
    return dialog
  }

  it('sends the map folder that was typed', async () => {
    api.addToIniBulk.mockResolvedValue({ success: true, added: 1, results: [{ workshopId: '555', status: 'added' }] } as never)
    const dialog = await importOne()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Edit IDs and Maps' }))
    fireEvent.change(within(dialog).getByLabelText(/map folder/i), { target: { value: 'Raven Creek; Bunker' } })
    fireEvent.click(within(dialog).getByRole('button', { name: /add.*mod/i }))
    await waitFor(() => expect(api.addToIniBulk).toHaveBeenCalledWith(
      [expect.objectContaining({ workshopId: '555', mapFolders: ['Raven Creek', 'Bunker'] })], true,
    ))
  })

  it('opens empty again after Cancel', async () => {
    const dialog = await importOne()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    fireEvent.click(await screen.findByRole('button', { name: 'Add Mod' }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /import an entire collection/i }))
    const again = await screen.findByRole('dialog')
    expect(within(again).getByLabelText('Collection URL or ID')).toHaveValue('')
    expect(within(again).queryByText('Collection Map')).toBeNull()
  })
})

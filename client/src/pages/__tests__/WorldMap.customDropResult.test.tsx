import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { TooltipProvider } from '@/components/ui/tooltip'
import { SocketContext } from '@/contexts/SocketContext'
import WorldMap from '../WorldMap'
import { panelBridgeApi, serversApi, updateApi, mapApi, type ServerInstance } from '@/lib/api'

// The Custom Drop dialog closed even when nothing was dropped, losing the
// typed list; refused modded ids the mod accepts; showed the viewed floor
// although drops always land on the ground; and reported more than 50 items
// as dropped although the mod stops at 50.

const toastSpy = vi.hoisted(() => vi.fn())
vi.mock('@/components/ui/use-toast', () => ({
  useToast: () => ({ toast: toastSpy, dismiss: vi.fn(), toasts: [] }),
}))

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
    serversApi: { ...actual.serversApi, getResolvedActive: vi.fn() },
    updateApi: { ...actual.updateApi, getStatus: vi.fn() },
    mapApi: { ...actual.mapApi, resolve: vi.fn(), vehicles: vi.fn() },
    panelBridgeApi: {
      ...actual.panelBridgeApi,
      getServerInfo: vi.fn(),
      getStatus: vi.fn(),
      sendCommand: vi.fn(),
      // Same simplification as WorldMap.capabilityGating.test.tsx: rejecting
      // the catalog fetch forces ItemPicker's manual-ID text-input fallback
      // deterministically, which is enough to drive the dialog's own
      // structure without needing its full autocomplete. The picker test
      // below resolves it instead; afterEach puts the rejection back.
      getCatalogItems: vi.fn().mockRejectedValue(new Error('no catalog in test env')),
      triggerAirdrop: vi.fn(),
    },
  }
})

const getResolvedActive = vi.mocked(serversApi.getResolvedActive)
const getUpdateStatus = vi.mocked(updateApi.getStatus)
const mapResolve = vi.mocked(mapApi.resolve)
const mapVehicles = vi.mocked(mapApi.vehicles)
const getServerInfo = vi.mocked(panelBridgeApi.getServerInfo)
const getBridgeStatus = vi.mocked(panelBridgeApi.getStatus)
const sendCommand = vi.mocked(panelBridgeApi.sendCommand)
const triggerAirdrop = vi.mocked(panelBridgeApi.triggerAirdrop)
const getCatalogItems = vi.mocked(panelBridgeApi.getCatalogItems)

const testServer: ServerInstance = {
  id: 1, name: 'Ashenwood', serverName: 'Ashenwood', installPath: '',
  zomboidDataPath: null, serverConfigPath: null, rconHost: '10.0.0.5', rconPort: 27015,
  rconPassword: 'hunter2', serverPort: 16261, minMemory: 2048, maxMemory: 4096,
  useNoSteam: false, useDebug: false, isRemote: false, isActive: true, startCommand: '',
  adminPassword: '', createdAt: '2026-01-01T00:00:00.000Z',
}

// Same StubResizeObserver as WorldMap.capabilityGating.test.tsx -- jsdom has
// no ResizeObserver, and WorldMap's canvas-sizing effect needs a real
// non-zero contentRect.
class StubResizeObserver {
  private cb: ResizeObserverCallback
  constructor(cb: ResizeObserverCallback) { this.cb = cb }
  observe() {
    this.cb([{ contentRect: { width: 800, height: 600 } } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver)
  }
  unobserve() {}
  disconnect() {}
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  getCatalogItems.mockRejectedValue(new Error('no catalog in test env'))
})

function renderWorldMap() {
  return render(
    <MemoryRouter>
      <TooltipProvider>
        <SocketContext.Provider value={null}>
          <WorldMap />
        </SocketContext.Provider>
      </TooltipProvider>
    </MemoryRouter>,
  )
}

async function setUp() {
  vi.stubGlobal('ResizeObserver', StubResizeObserver)
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
    addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
  }))
  getResolvedActive.mockResolvedValue({ server: testServer })
  getUpdateStatus.mockResolvedValue({} as Awaited<ReturnType<typeof updateApi.getStatus>>)
  mapResolve.mockResolvedValue({
    root: '/tiles', b42Dir: 'b42', b41Path: '/tiles/b41', tileSize: 1024,
    width: 1157312, height: 509520, maxLevel: 21, renderedMaxLevel: 10,
  })
  mapVehicles.mockResolvedValue({ vehicles: [] })
  getServerInfo.mockResolvedValue({ success: true, data: { players: [] } } as Awaited<ReturnType<typeof panelBridgeApi.getServerInfo>>)
  getBridgeStatus.mockResolvedValue({ modConnected: true, modStatus: { version: '1.7.40' } } as Awaited<ReturnType<typeof panelBridgeApi.getStatus>>)
  sendCommand.mockResolvedValue({ success: true, data: {} } as Awaited<ReturnType<typeof panelBridgeApi.sendCommand>>)
}

async function openDropDialog() {
  await setUp()
  renderWorldMap()

  await waitFor(() => expect(getBridgeStatus).toHaveBeenCalled())
  const canvas = await screen.findByRole('img', { name: /world map/i })
  fireEvent.contextMenu(canvas, { clientX: 10, clientY: 10 })
  fireEvent.click(await screen.findByRole('menuitem', { name: /custom drop/i }))
  return screen.findByRole('dialog', { name: /custom item drop/i })
}

const addItem = (dialog: HTMLElement, itemType: string, count = 1) => {
  const text = within(dialog).getAllByRole('textbox').at(-1)!
  fireEvent.change(text, { target: { value: itemType } })
  const qty = within(dialog).getAllByRole('spinbutton')
  fireEvent.change(qty.filter((el) => (el as HTMLInputElement).max === '20').at(-1)!, { target: { value: String(count) } })
}
const drop = (dialog: HTMLElement) => fireEvent.click(within(dialog).getByRole('button', { name: /^drop/i }))

describe('WorldMap -- Custom Drop result', () => {
  it('keeps the dialog and its list when the drop fails, and closes it when it works', async () => {
    const dialog = await openDropDialog()
    addItem(dialog, 'Base.Axe')
    triggerAirdrop.mockRejectedValueOnce(new Error('area not loaded'))
    drop(dialog)
    await waitFor(() => expect(toastSpy).toHaveBeenCalledWith(expect.objectContaining({ variant: 'destructive' })))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(screen.getByRole('dialog', { name: /custom item drop/i })).toBeInTheDocument()

    triggerAirdrop.mockResolvedValueOnce({ success: true, data: { failed: 0, announced: true } } as never)
    drop(dialog)
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /custom item drop/i })).not.toBeInTheDocument())
    expect(toastSpy.mock.lastCall![0].description).not.toMatch(/announcement could not be sent/i)
  })

  it.each(['Base.Mod-Item&2#a+b', '9mm.Thing', 'Mod_x.A.B'])('accepts %s, as the mod does, and says when the announcement was not sent', async (id) => {
    const dialog = await openDropDialog()
    addItem(dialog, id)
    triggerAirdrop.mockResolvedValueOnce({ success: true, data: { failed: 0, announced: false } } as never)
    drop(dialog)
    await waitFor(() => expect(triggerAirdrop).toHaveBeenCalledWith(expect.objectContaining({ items: [{ itemType: id, count: 1 }] })))
    await waitFor(() => expect(toastSpy).toHaveBeenCalledWith(
      expect.objectContaining({ description: expect.stringMatching(/announcement could not be sent/i) }),
    ))
  })

  it('refuses more than 50 items in total instead of reporting ones the mod leaves out', async () => {
    const dialog = await openDropDialog()
    addItem(dialog, 'Base.Item0', 20)
    for (const id of ['Base.Item1', 'Base.Item2']) {
      const before = within(dialog).getAllByRole('textbox').length
      fireEvent.click(within(dialog).getByRole('button', { name: /^add item/i }))
      // A new row shows its text box once its item list has failed to load.
      await waitFor(() => expect(within(dialog).getAllByRole('textbox')).toHaveLength(before + 1))
      addItem(dialog, id, 20)
    }
    drop(dialog)
    await waitFor(() => expect(toastSpy).toHaveBeenCalledWith(expect.objectContaining({ description: expect.stringContaining('60') })))
    expect(triggerAirdrop).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: /custom item drop/i })).toBeInTheDocument()
  })

  it('shows the ground floor, whatever floor is on the map', async () => {
    await setUp()
    renderWorldMap()
    await waitFor(() => expect(getBridgeStatus).toHaveBeenCalled())
    const canvas = await screen.findByRole('img', { name: /world map/i })
    fireEvent.click(screen.getByRole('button', { name: /floor up|up one floor|higher floor/i }))
    fireEvent.contextMenu(canvas, { clientX: 10, clientY: 10 })
    fireEvent.click(await screen.findByRole('menuitem', { name: /custom drop/i }))
    const dialog = await screen.findByRole('dialog', { name: /custom item drop/i })
    expect(within(dialog).getByText(/ground/i)).toBeInTheDocument()
  })
})

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { TooltipProvider } from '@/components/ui/tooltip'
import { SocketContext } from '@/contexts/SocketContext'
import WorldMap from '../WorldMap'
import { panelBridgeApi, serversApi, updateApi, mapApi, type ServerInstance } from '@/lib/api'

// A server whose world isn't Kentucky: the page says so, and only an admin can
// choose another map (PUT /api/map/source refuses everyone else).

const auth = vi.hoisted(() => ({ role: 'admin' as string | null, authEnabled: true }))
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: auth.role ? { id: 'u1', username: 'someone', role: auth.role, capabilities: [] } : null,
    authEnabled: auth.authEnabled,
    isAuthenticated: true,
    isLoading: false,
    needsSetup: false,
    logout: vi.fn(),
    getToken: () => 'fake-token',
    can: () => true,
  }),
}))

vi.mock('@/components/ui/use-toast', () => ({
  useToast: () => ({ toast: vi.fn(), dismiss: vi.fn(), toasts: [] }),
}))

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return {
    ...actual,
    serversApi: { ...actual.serversApi, getResolvedActive: vi.fn() },
    updateApi: { ...actual.updateApi, getStatus: vi.fn() },
    mapApi: { ...actual.mapApi, resolve: vi.fn(), vehicles: vi.fn(), source: vi.fn(), sourceFolders: vi.fn() },
    panelBridgeApi: {
      ...actual.panelBridgeApi,
      getServerInfo: vi.fn(),
      getStatus: vi.fn(),
      sendCommand: vi.fn(),
    },
  }
})

const testServer: ServerInstance = {
  id: 1,
  name: 'Ashenwood',
  serverName: 'Ashenwood',
  installPath: '',
  zomboidDataPath: null,
  serverConfigPath: null,
  rconHost: '10.0.0.5',
  rconPort: 27015,
  rconPassword: 'hunter2',
  serverPort: 16261,
  minMemory: 2048,
  maxMemory: 4096,
  useNoSteam: false,
  useDebug: false,
  isRemote: false,
  isActive: true,
  startCommand: '',
  adminPassword: '',
  createdAt: '2026-01-01T00:00:00.000Z',
}

class StubResizeObserver {
  private cb: ResizeObserverCallback
  constructor(cb: ResizeObserverCallback) {
    this.cb = cb
  }
  observe() {
    this.cb(
      [{ contentRect: { width: 800, height: 600 } } as unknown as ResizeObserverEntry],
      this as unknown as ResizeObserver,
    )
  }
  unobserve() {}
  disconnect() {}
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function setUp({ bridgeUp = true, players = [{ name: 'Kate', x: 10000, y: 10000, health: 40 }] }: {
  bridgeUp?: boolean
  players?: Array<Record<string, unknown>>
} = {}) {
  vi.stubGlobal('ResizeObserver', StubResizeObserver)
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }))
  vi.mocked(serversApi.getResolvedActive).mockResolvedValue({ server: testServer })
  vi.mocked(updateApi.getStatus).mockResolvedValue({} as Awaited<ReturnType<typeof updateApi.getStatus>>)
  vi.mocked(mapApi.resolve).mockResolvedValue({
    root: '/tiles',
    b42Dir: 'b42',
    b41Path: '/tiles/b41',
    tileSize: 1024,
    width: 1157312,
    height: 509520,
    maxLevel: 21,
    renderedMaxLevel: 10,
  })
  vi.mocked(mapApi.vehicles).mockResolvedValue({ vehicles: [] })
  if (bridgeUp) {
    vi.mocked(panelBridgeApi.getServerInfo).mockResolvedValue(
      { success: true, data: { players } } as Awaited<ReturnType<typeof panelBridgeApi.getServerInfo>>,
    )
    vi.mocked(panelBridgeApi.getStatus).mockResolvedValue(
      { modConnected: true, modStatus: { version: '1.7.40' } } as Awaited<ReturnType<typeof panelBridgeApi.getStatus>>,
    )
  } else {
    vi.mocked(panelBridgeApi.getServerInfo).mockRejectedValue(new Error('bridge down'))
    vi.mocked(panelBridgeApi.getStatus).mockResolvedValue(
      { modConnected: false } as Awaited<ReturnType<typeof panelBridgeApi.getStatus>>,
    )
  }
  vi.mocked(panelBridgeApi.sendCommand).mockResolvedValue({ success: true, data: {} } as Awaited<ReturnType<typeof panelBridgeApi.sendCommand>>)
}

function renderWorldMap(path = '/world-map') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <TooltipProvider>
        <SocketContext.Provider value={null}>
          <WorldMap />
        </SocketContext.Provider>
      </TooltipProvider>
    </MemoryRouter>,
  )
}

async function mapCanvas() {
  const canvas = await screen.findByRole('img', { name: /world map/i })
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
    left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, x: 0, y: 0, toJSON: () => ({}),
  })
  return canvas
}

const wait = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)))

describe('World Map on a server with another world', () => {
  const show = async (role: string | null, authEnabled = true, vanillaWorld: boolean | null = false) => {
    Object.assign(auth, { role, authEnabled })
    setUp()
    vi.mocked(mapApi.source).mockResolvedValue({ serverId: 1, kind: 'vanilla', vanillaWorld })
    vi.mocked(mapApi.sourceFolders).mockResolvedValue({ path: '/data/custom-maps', folders: [] })
    renderWorldMap()
    await screen.findByText('Map: pzmap.org')
  }

  it('says so, and lets an admin choose another map, also without sign-in', async () => {
    for (const [role, authEnabled] of [['admin', true], [null, false]] as const) {
      await show(role, authEnabled)
      expect(await screen.findByText("This server doesn't use the Kentucky map")).toBeInTheDocument()
      fireEvent.click(screen.getAllByRole('button', { name: 'Choose map' })[0])
      expect(await screen.findByRole('dialog', { name: 'Choose map' })).toBeInTheDocument()
      cleanup()
    }
  })

  it('points anyone else to an admin instead of offering a choice', async () => {
    await show('moderator')
    expect(await screen.findByText(/An admin can choose another map/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Choose map' })).not.toBeInTheDocument()
  })

  it("stays quiet when the world is the game's own or unknown", async () => {
    for (const known of [true, null]) {
      await show('admin', true, known)
      expect(screen.queryByText("This server doesn't use the Kentucky map")).not.toBeInTheDocument()
      cleanup()
    }
  })
})

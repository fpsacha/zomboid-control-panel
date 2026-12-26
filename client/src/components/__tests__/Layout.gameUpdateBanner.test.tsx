import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { Socket } from 'socket.io-client'
import { SocketContext } from '@/contexts/SocketContext'
import Layout from '../Layout'
import { serversApi, serverApi, updateApi, modsApi, panelUpdateApi } from '@/lib/api'

// The game-update banner: gone when another server becomes active (the update
// was the previous server's), and still dismissed after a reload.

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u1', username: 'someone', role: 'admin', capabilities: [] },
    authEnabled: false,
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
    serversApi: { ...actual.serversApi, getAll: vi.fn() },
    serverApi: { ...actual.serverApi, getStatus: vi.fn() },
    updateApi: { ...actual.updateApi, getStatus: vi.fn() },
    modsApi: { ...actual.modsApi, getStatus: vi.fn() },
    panelUpdateApi: { ...actual.panelUpdateApi, getStatus: vi.fn() },
  }
})

const ACTIVE_SERVER = {
  id: 1,
  name: 'the-active-server',
  serverName: 'a-cfg',
  installPath: '/srv/a',
  zomboidDataPath: '/srv/a/data',
  serverConfigPath: '/srv/a/data/Server/a.ini',
  rconHost: '127.0.0.1',
  rconPort: 27015,
  rconPassword: '',
  serverPort: 16261,
  minMemory: 2,
  maxMemory: 4,
  useNoSteam: false,
  useDebug: false,
  isRemote: false,
  isActive: true,
  startCommand: '',
  adminPassword: '',
  createdAt: new Date(0).toISOString(),
} as never

function fakeSocket() {
  const handlers = new Map<string, Set<(...args: unknown[]) => void>>()
  const socket = {
    on: vi.fn((event: string, handler: (...args: unknown[]) => void) => {
      if (!handlers.has(event)) handlers.set(event, new Set())
      handlers.get(event)!.add(handler)
      return socket
    }),
    off: vi.fn((event: string, handler: (...args: unknown[]) => void) => {
      handlers.get(event)?.delete(handler)
      return socket
    }),
    emit: vi.fn(),
    connected: true,
  }
  const fire = (event: string, payload?: unknown) => {
    for (const handler of handlers.get(event) ?? []) handler(payload)
  }
  return { socket: socket as unknown as Socket, fire }
}

const UPDATE = {
  updateAvailable: true,
  installed: { buildId: '100', branch: 'public', lastUpdated: null },
  latest: { buildId: '200', branch: 'public', timeUpdated: null, description: null },
  lastCheck: new Date(0).toISOString(),
}
const banner = () => screen.queryByText(/b200/)

function renderLayout(socket: Socket) {
  vi.mocked(serversApi.getAll).mockResolvedValue({ servers: [ACTIVE_SERVER] } as never)
  vi.mocked(serverApi.getStatus).mockResolvedValue({ running: true } as never)
  vi.mocked(updateApi.getStatus).mockResolvedValue({ updateAvailable: UPDATE } as never)
  vi.mocked(modsApi.getStatus).mockResolvedValue({ updatesAvailable: 0 } as never)
  vi.mocked(panelUpdateApi.getStatus).mockResolvedValue({ updateAvailable: false } as never)
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: true, json: async () => ({ version: '1.4.2' }) })),
  )
  return render(
    <MemoryRouter>
      <SocketContext.Provider value={socket}>
        <Layout>
          <div>page content</div>
        </Layout>
      </SocketContext.Provider>
    </MemoryRouter>,
  )
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('Layout.tsx: game-update banner', () => {
  it('goes away when another server becomes active, and comes back for that server\'s own update', async () => {
    const { socket, fire } = fakeSocket()
    renderLayout(socket)
    await waitFor(() => expect(banner()).toBeInTheDocument())
    await act(async () => { fire('activeServerChanged', { server: { id: 2 } }) })
    expect(banner()).not.toBeInTheDocument()
    act(() => fire('server:updateAvailable', UPDATE))
    expect(banner()).toBeInTheDocument()
  })

  it('stays dismissed after a reload', async () => {
    renderLayout(fakeSocket().socket)
    await waitFor(() => expect(banner()).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(banner()).not.toBeInTheDocument()

    cleanup()
    renderLayout(fakeSocket().socket)
    await screen.findByText('the-active-server')
    await act(async () => { await Promise.resolve() })
    expect(banner()).not.toBeInTheDocument()
  })
})

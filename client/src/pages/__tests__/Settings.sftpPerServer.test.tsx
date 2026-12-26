import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { TooltipProvider } from '@/components/ui/tooltip'
import Settings from '../Settings'
import { MASKED_SECRET } from '@/lib/maskedSecret'
import { configApi, panelUpdateApi, panelBridgeApi, serverApi, serversApi } from '@/lib/api'

// Every server has its own SFTP connection. After the active server changes,
// the page must not keep showing (and then test, connect or save) the previous
// server's.

const socketHandlers = new Map<string, Set<() => void>>()
const fakeSocket = {
  on: (event: string, handler: () => void) => {
    if (!socketHandlers.has(event)) socketHandlers.set(event, new Set())
    socketHandlers.get(event)!.add(handler)
  },
  off: (event: string, handler: () => void) => { socketHandlers.get(event)?.delete(handler) },
  emit: vi.fn(),
  connected: true,
}
vi.mock('@/contexts/SocketContext', () => ({ useSocket: () => fakeSocket }))

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u1', username: 'someone', role: 'admin', capabilities: [] },
    authEnabled: true, isAuthenticated: true, isLoading: false, needsSetup: false,
    logout: vi.fn(), getToken: () => 'fake-token', can: () => true,
  }),
}))

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return {
    ...actual,
    configApi: { ...actual.configApi, getAppSettings: vi.fn(), updateAppSettings: vi.fn(), getCorsDiagnostics: vi.fn() },
    serverApi: { ...actual.serverApi, getNetworkInterfaces: vi.fn() },
    panelUpdateApi: { ...actual.panelUpdateApi, getStatus: vi.fn(), preflight: vi.fn() },
    panelBridgeApi: {
      ...actual.panelBridgeApi,
      getStatus: vi.fn(), testSftp: vi.fn(), assignSftpConnection: vi.fn(), deleteUnassignedSftpConnection: vi.fn(),
    },
    serversApi: { ...actual.serversApi, getAll: vi.fn() },
  }
})

const getAppSettings = vi.mocked(configApi.getAppSettings)
const panelSettings = {
  panelPort: 8080, httpsEnabled: false, httpsPort: 8443, corsAllowedOrigins: '', autoReconnect: false, autoStartServer: false,
}
const connection = (host: string) => ({
  panelBridgeSftpHost: host, panelBridgeSftpPort: '2222', panelBridgeSftpUsername: 'pz',
  panelBridgeSftpPassword: MASKED_SECRET, panelBridgeSftpBridgePath: '/pz/bridge', panelBridgeSftpLogPath: '/pz/Logs',
})
let active = 'a'
let connections: Record<string, Record<string, unknown>> = {}
let extra: Record<string, unknown> = {}

function switchTo(id: string) {
  active = id
  act(() => socketHandlers.get('activeServerChanged')?.forEach((handler) => handler()))
}

beforeEach(() => {
  active = 'a'
  connections = { a: connection('a.example.net') }
  extra = {}
  getAppSettings.mockImplementation(async () => ({
    settings: { ...panelSettings, ...connections[active] }, sftpServerId: active, ...extra,
  }) as never)
  vi.mocked(serversApi.getAll).mockImplementation(async () => ({
    servers: ['a', 'b'].map((id) => ({ id, name: `Server ${id.toUpperCase()}`, isActive: id === active, isRemote: true })),
  }) as never)
  vi.mocked(panelUpdateApi.getStatus).mockResolvedValue({
    currentVersion: '1.0.0', updateAvailable: false, latestVersion: null,
    releaseUrl: null, releaseNotes: null, publishedAt: null, isChecking: false,
    isDownloading: false, downloadProgress: 0, lastCheck: null, lastError: null,
    updateMode: 'direct', stagedUpdate: null, lastApplyResult: null,
  } as never)
  vi.mocked(configApi.getCorsDiagnostics).mockResolvedValue({ diagnostics: null } as never)
  vi.mocked(configApi.updateAppSettings).mockResolvedValue({ success: true } as never)
  vi.mocked(serverApi.getNetworkInterfaces).mockResolvedValue({ interfaces: [] } as never)
  vi.mocked(panelBridgeApi.testSftp).mockResolvedValue({ success: true } as never)
  vi.mocked(panelBridgeApi.assignSftpConnection).mockResolvedValue({ success: true })
  vi.mocked(panelBridgeApi.deleteUnassignedSftpConnection).mockResolvedValue({ success: true })
  vi.mocked(panelBridgeApi.getStatus).mockResolvedValue({
    isRunning: false, modConnected: false, bridgePath: null, connection: null, hostKeyRefusals: [],
  } as never)
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  socketHandlers.clear()
})

async function openPage() {
  const { container } = render(
    <MemoryRouter initialEntries={['/settings?tab=bridge']}>
      <TooltipProvider>
        <Settings />
      </TooltipProvider>
    </MemoryRouter>,
  )
  const section = await screen.findByRole('button', { name: /remote connection/i })
  if (section.getAttribute('aria-expanded') === 'false') fireEvent.click(section)
  return (id: string) => container.querySelector('#' + id) as HTMLInputElement
}

describe('Settings: one SFTP connection per server', () => {
  it('names the server and sends its id with a test', async () => {
    const field = await openPage()
    await waitFor(() => expect(field('sftp-host')).toHaveValue('a.example.net'))
    const card = field('sftp-host').closest('#sftp-panelbridge') as HTMLElement
    expect(within(card).getByText('Server A')).toBeInTheDocument()
    expect(within(card).getByText(/This connection is only for this server/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /verify and prepare sftp/i }))
    await waitFor(() => expect(panelBridgeApi.testSftp).toHaveBeenCalledWith(
      expect.objectContaining({ serverId: 'a', host: 'a.example.net' }),
    ))
  })

  it('a switch replaces the fields, also with unsaved SFTP edits, and leaves nothing of the old server', async () => {
    const field = await openPage()
    await waitFor(() => expect(field('sftp-host')).toHaveValue('a.example.net'))
    fireEvent.change(field('sftp-host'), { target: { value: 'typed-for-a.example.net' } })

    switchTo('b')
    await waitFor(() => expect(field('sftp-host')).toHaveValue(''))
    expect(field('sftp-password')).toHaveValue('')
    const card = field('sftp-host').closest('#sftp-panelbridge') as HTMLElement
    await waitFor(() => expect(within(card).getByText('Server B')).toBeInTheDocument())

    fireEvent.change(field('sftp-host'), { target: { value: 'b.example.net' } })
    fireEvent.click(await screen.findByRole('button', { name: /^save/i }))
    await waitFor(() => expect(configApi.updateAppSettings).toHaveBeenCalledWith({ panelBridgeSftpHost: 'b.example.net' }, 'b'))
  })

  it('an answer for the previous server that arrives late is ignored', async () => {
    connections.b = connection('b.example.net')
    const field = await openPage()
    await waitFor(() => expect(field('sftp-host')).toHaveValue('a.example.net'))
    fireEvent.change(field('sftp-host'), { target: { value: 'edited.example.net' } })

    let answerLate: (value: unknown) => void = () => {}
    getAppSettings.mockImplementationOnce(() => new Promise((resolve) => { answerLate = resolve }) as never)
    switchTo('a')
    switchTo('b')
    await waitFor(() => expect(field('sftp-host')).toHaveValue('b.example.net'))
    await act(async () => answerLate({ settings: { ...panelSettings, ...connections.a }, sftpServerId: 'a' }))
    expect(field('sftp-host')).toHaveValue('b.example.net')
  })

  it('asks once whose an older connection is, and offers the servers without one', async () => {
    connections = {}
    const { panelBridgeSftpPassword: _password, ...unassigned } = connection('old.example.net')
    extra = { sftpUnassigned: unassigned, sftpAssignableServerIds: ['a', 'b'] }
    await openPage()
    const notice = (await screen.findByText('Which server does this SFTP connection belong to?')).closest('#sftp-unassigned') as HTMLElement
    expect(within(notice).getByText('pz@old.example.net:2222')).toBeInTheDocument()
    expect(within(notice).getByText('/pz/bridge')).toBeInTheDocument()

    extra = {}
    fireEvent.click(await within(notice).findByRole('button', { name: 'Server B' }))
    await waitFor(() => expect(panelBridgeApi.assignSftpConnection).toHaveBeenCalledWith('b'))
    await waitFor(() => expect(document.querySelector('#sftp-unassigned')).toBeNull())
  })

  it('deletes it only after a confirmation', async () => {
    extra = { sftpUnassigned: { panelBridgeSftpHost: 'old.example.net' }, sftpAssignableServerIds: [] }
    await openPage()
    expect(await screen.findByText(/Every server already has its own SFTP connection/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Delete it' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(panelBridgeApi.deleteUnassignedSftpConnection).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete it' }))
    await waitFor(() => expect(panelBridgeApi.deleteUnassignedSftpConnection).toHaveBeenCalledTimes(1))
  })
})

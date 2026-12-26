import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, act, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Toaster } from '@/components/ui/toaster'
import i18n from '@/i18n'
import Dashboard from '../Dashboard'
import {
  serverApi, serversApi, playersApi, panelBridgeApi, backupApi, configApi,
  debugApi, panelUpdateApi, modsApi, schedulerApi, type ServerInstance,
} from '@/lib/api'

// What the Dashboard keeps, or must not keep, when the active server or the
// language changes under it, and what it says before it knows the server.

vi.mock('@/hooks/useLifecycleState', () => ({ useLifecycleState: () => null }))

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
    serverApi: {
      ...actual.serverApi,
      getStatus: vi.fn(),
      getPanelInfo: vi.fn(),
      getConsoleErrorCount: vi.fn(),
    },
    serversApi: { ...actual.serversApi, getComposedStatus: vi.fn(), getResolvedActive: vi.fn(), discoverMounts: vi.fn() },
    playersApi: { ...actual.playersApi, getPlayers: vi.fn(), getActivityLogs: vi.fn() },
    panelBridgeApi: { ...actual.panelBridgeApi, getStatus: vi.fn(), getZombieCount: vi.fn(), getWorldStats: vi.fn() },
    backupApi: { ...actual.backupApi, getStatus: vi.fn(), createBackup: vi.fn() },
    configApi: { ...actual.configApi, getAppSettings: vi.fn(), updateAppSettings: vi.fn() },
    debugApi: { ...actual.debugApi, getPerformanceHistory: vi.fn() },
    panelUpdateApi: { ...actual.panelUpdateApi, getStatus: vi.fn() },
    modsApi: { ...actual.modsApi, getStatus: vi.fn() },
    schedulerApi: { ...actual.schedulerApi, getTasks: vi.fn(), getStatus: vi.fn() },
  }
})

// Stable-identity fake socket -- same as Dashboard.activeServerRaceOrder.
// test.tsx: a fresh object literal per useSocket() call would thrash the
// activeServerChanged effect on every render.
const socketHandlers = vi.hoisted(() => new Map<string, Set<(...args: unknown[]) => void>>())
const fakeSocket = vi.hoisted(() => ({
  connected: true,
  on: (event: string, handler: (...args: unknown[]) => void) => {
    if (!socketHandlers.has(event)) socketHandlers.set(event, new Set())
    socketHandlers.get(event)!.add(handler)
  },
  off: (event: string, handler: (...args: unknown[]) => void) => {
    socketHandlers.get(event)?.delete(handler)
  },
  emit: vi.fn(),
}))
vi.mock('@/contexts/SocketContext', () => ({
  useSocket: () => fakeSocket,
}))
function switchTo(server: ServerInstance) {
  socketHandlers.get('activeServerChanged')?.forEach((h) => h({ server }))
}

const getStatus = vi.mocked(serverApi.getStatus)
const getPanelInfo = vi.mocked(serverApi.getPanelInfo)
const getConsoleErrorCount = vi.mocked(serverApi.getConsoleErrorCount)
const getComposedStatus = vi.mocked(serversApi.getComposedStatus)
const getResolvedActive = vi.mocked(serversApi.getResolvedActive)
const getPlayers = vi.mocked(playersApi.getPlayers)
const getActivityLogs = vi.mocked(playersApi.getActivityLogs)
const getBridgeStatus = vi.mocked(panelBridgeApi.getStatus)
const getZombieCount = vi.mocked(panelBridgeApi.getZombieCount)
const getWorldStats = vi.mocked(panelBridgeApi.getWorldStats)
const getBackupStatus = vi.mocked(backupApi.getStatus)
const getAppSettings = vi.mocked(configApi.getAppSettings)
const updateAppSettings = vi.mocked(configApi.updateAppSettings)
const createBackup = vi.mocked(backupApi.createBackup)
const getPerformanceHistory = vi.mocked(debugApi.getPerformanceHistory)
const getPanelUpdateStatus = vi.mocked(panelUpdateApi.getStatus)
const getModsStatus = vi.mocked(modsApi.getStatus)
const getSchedulerTasks = vi.mocked(schedulerApi.getTasks)
const getSchedulerStatus = vi.mocked(schedulerApi.getStatus)
const discoverMounts = vi.mocked(serversApi.discoverMounts)

function makeServer(overrides: Partial<ServerInstance> = {}): ServerInstance {
  return {
    id: 1, name: 'Ashenwood', serverName: 'Ashenwood', installPath: 'C:/servers/ashenwood',
    zomboidDataPath: null, serverConfigPath: null, rconHost: '127.0.0.1', rconPort: 27015,
    rconPassword: 'hunter2', serverPort: 16261, minMemory: 2048, maxMemory: 4096,
    useNoSteam: false, useDebug: false, isRemote: false, isActive: true, startCommand: '',
    adminPassword: '', createdAt: '2026-01-01T00:00:00.000Z', ...overrides,
  }
}

const status = (running: boolean) => ({
  running, startTime: null, uptime: 0, serverPath: 'C:/servers/ashenwood',
  serverPathConfigured: true, rcon: { host: '', port: 0, connected: running },
}) as Awaited<ReturnType<typeof serverApi.getStatus>>

function setUpCommon() {
  getComposedStatus.mockRejectedValue(new Error('no composed status in this fixture'))
  getPlayers.mockResolvedValue({ players: [] })
  getActivityLogs.mockResolvedValue({ logs: [] })
  getPanelInfo.mockResolvedValue({ localIp: '10.0.0.5', port: 8080, url: 'http://10.0.0.5:8080' })
  getConsoleErrorCount.mockResolvedValue({ exists: false, count: 0 })
  getAppSettings.mockResolvedValue({ settings: {} })
  getBackupStatus.mockResolvedValue({ lastBackup: null, backupCount: 1 })
  getModsStatus.mockResolvedValue({ updatesAvailable: 0, totalModsTracked: 0 })
  getSchedulerTasks.mockResolvedValue({ tasks: [] })
  getSchedulerStatus.mockResolvedValue({ nextRun: null })
  getPerformanceHistory.mockResolvedValue({ history: [] })
  getPanelUpdateStatus.mockResolvedValue({
    currentVersion: '1.0.0', updateAvailable: false, latestVersion: null, releaseUrl: null,
    releaseNotes: null, publishedAt: null, isChecking: false, isDownloading: false,
    downloadProgress: 0, lastCheck: null, lastError: null, stagedUpdate: null, lastApplyResult: null,
  })
  getBridgeStatus.mockResolvedValue({ configured: true, isRunning: true, modConnected: false, modStatus: null })
  getZombieCount.mockResolvedValue({ success: false })
  getWorldStats.mockResolvedValue({ success: false })
  discoverMounts.mockRejectedValue(new Error('not exercised by this fixture'))
}

function renderDashboard() {
  return render(
    <MemoryRouter>
      <TooltipProvider>
        <Dashboard />
        <Toaster />
      </TooltipProvider>
    </MemoryRouter>,
  )
}

async function openMoreActionsMenu() {
  // Radix's DropdownMenuTrigger opens on pointerdown, not click.
  const trigger = await screen.findByRole('button', { name: /more actions for/i })
  fireEvent.pointerDown(trigger, { button: 0, pointerId: 1 })
  fireEvent.click(trigger)
  return screen.findByRole('menu')
}

const other = makeServer({ id: 2, name: 'Birch', serverName: 'Birch' })

function setUp(running = false) {
  setUpCommon()
  getStatus.mockResolvedValue(status(running))
  getResolvedActive.mockResolvedValue({ server: makeServer() })
}

afterEach(async () => {
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
  socketHandlers.clear()
  await i18n.changeLanguage('en')
})

describe('Dashboard after a language change', () => {
  it('enables its controls again when an action ends', async () => {
    setUp()
    createBackup.mockResolvedValue({ success: true } as never)
    renderDashboard()
    await screen.findByText('Ashenwood')
    await act(async () => { await i18n.changeLanguage('de') })
    await act(async () => { await i18n.changeLanguage('en') })

    const button = (await screen.findAllByRole('button', { name: 'Create backup' }))[0]
    fireEvent.click(button)
    await waitFor(() => expect(createBackup).toHaveBeenCalled())
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Create backup' })[0]).toBeEnabled())
  })
})

describe('Dashboard when another server becomes active', () => {
  it('closes a Stop dialog that asked about the previous server', async () => {
    setUp(true)
    renderDashboard()
    fireEvent.click(await screen.findByRole('button', { name: /^stop$/i }))
    await screen.findByRole('alertdialog')
    await act(async () => { switchTo(other) })
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
  })

  it('reads the new server\'s maintenance data and drops a late answer for the old one', async () => {
    setUp()
    let answerOld: (value: unknown) => void = () => {}
    getModsStatus.mockReturnValueOnce(new Promise((resolve) => { answerOld = resolve }) as never)
    getModsStatus.mockResolvedValue({ updatesAvailable: 0, totalModsTracked: 7 })
    renderDashboard()
    await screen.findByText('Ashenwood')
    await waitFor(() => expect(getModsStatus).toHaveBeenCalledTimes(1))
    await act(async () => { switchTo(other) })
    expect(await screen.findByText('7 tracked')).toBeInTheDocument()
    await act(async () => { answerOld({ updatesAvailable: 0, totalModsTracked: 99 }) })
    expect(screen.queryByText('99 tracked')).not.toBeInTheDocument()
    expect(screen.getByText('7 tracked')).toBeInTheDocument()
  })
})

describe('Dashboard before the server list was read', () => {
  it('does not claim there is no server, and finds it on Retry', async () => {
    setUp()
    getResolvedActive.mockRejectedValueOnce(new Error('panel busy'))
    renderDashboard()
    expect(await screen.findByText('Server status unknown')).toBeInTheDocument()
    expect(screen.queryByText('No server configured')).not.toBeInTheDocument()
    expect(screen.queryByText('No active server')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('Ashenwood')).toBeInTheDocument()
  })
})

describe('Dashboard auto-start switch', () => {
  it('stays off limits until the saved list was read', async () => {
    setUp()
    getAppSettings.mockRejectedValue(new Error('panel busy'))
    renderDashboard()
    const toggle = await screen.findByRole('switch', { name: 'Auto-start on launch' })
    await waitFor(() => expect(getAppSettings).toHaveBeenCalled())
    expect(toggle).toBeDisabled()
    fireEvent.click(toggle)
    expect(updateAppSettings).not.toHaveBeenCalled()
  })

  it('adds this server to the list as saved now, not as it was when the page loaded', async () => {
    setUp()
    getAppSettings.mockResolvedValueOnce({ settings: { autoStartServer: true, autoStartServerIds: [] } } as never)
    getAppSettings.mockResolvedValue({ settings: { autoStartServer: true, autoStartServerIds: ['2'] } } as never)
    updateAppSettings.mockResolvedValue({ success: true } as never)
    renderDashboard()
    const toggle = await screen.findByRole('switch', { name: 'Auto-start on launch' })
    await waitFor(() => expect(toggle).toBeEnabled())
    fireEvent.click(toggle)
    await waitFor(() => expect(updateAppSettings).toHaveBeenCalledWith({ autoStartServer: true, autoStartServerIds: ['2', '1'] }))
  })
})

describe('Dashboard address copy', () => {
  it('says so when the clipboard refuses', async () => {
    setUp()
    renderDashboard()
    const button = await screen.findByRole('button', { name: 'Copy panel address: http://10.0.0.5:8080' })
    // No Clipboard API and no execCommand in jsdom: copyText() answers false.
    fireEvent.click(button)
    expect(await screen.findByText('Failed to copy')).toBeInTheDocument()
  })
})

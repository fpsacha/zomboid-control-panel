import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { TooltipProvider } from '@/components/ui/tooltip'
import { SocketContext } from '@/contexts/SocketContext'
import { ConfirmProvider } from '@/contexts/ConfirmContext'
import Servers from '../Servers'
import { serversApi, serversDetectApi, dockerApi, configApi, updateApi, serverApi } from '@/lib/api'
import en from '../../locales/en/servers.json'

// bug-hunt-2026-08-27 (Tier 3 gating sweep): Servers.tsx had zero client-side
// capability gating. Six distinct capabilities gate its privileged actions --
// docker.manage, servers.manage, server.control, server.wipe, server.install,
// servers.discover -- see the mapping sent to god (dwight-tier3-table) for
// the full route-by-route trace. This suite asserts the ACTION is
// unreachable (mocked API never called), not just that a control has the
// `disabled` attribute -- a click on a disabled control still fires here,
// same discipline as Angela's Console.tsx lesson.
//
// Two rulings from god get their own dedicated tests, not just blanket
// deny/allow coverage: (1) inline Start/Stop needs BOTH servers.manage AND
// server.control -- holding only one must still leave it unreachable,
// because the two calls fire in sequence and a role with only one gets a
// PARTIAL execution (activate succeeds, start/stop 403s), not a clean
// refusal. (2) the delete dialog's "also delete files" checkbox is gated on
// server.wipe INDEPENDENTLY of the base Delete button (servers.manage) --
// panel-record-only deletion is a legitimately lower bar and must stay
// reachable even without server.wipe.

let mockCan = (_capability: string) => true

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u1', username: 'someone', role: 'technician', capabilities: [] },
    authEnabled: true,
    isAuthenticated: true,
    isLoading: false,
    needsSetup: false,
    logout: vi.fn(),
    getToken: () => 'fake-token',
    can: (capability: string) => mockCan(capability),
  }),
}))

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return {
    ...actual,
    serversApi: {
      ...actual.serversApi,
      getAll: vi.fn(),
      getStatus: vi.fn(),
      getRconStatuses: vi.fn(),
      discoverMounts: vi.fn(),
      create: vi.fn(),
      activate: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      steamVerify: vi.fn(),
      steamUpdate: vi.fn(),
      getInstalledBranch: vi.fn(async () => ({ branch: 'public' })),
      start: vi.fn(),
    },
    serversDetectApi: {
      ...actual.serversDetectApi,
      detect: vi.fn(),
      autoScan: vi.fn(),
      deleteFiles: vi.fn(),
    },
    dockerApi: {
      ...actual.dockerApi,
      getStatus: vi.fn(),
      getStats: vi.fn(),
      runAction: vi.fn(),
    },
    configApi: {
      ...actual.configApi,
      getAppSettings: vi.fn(),
      updateAppSettings: vi.fn(),
    },
    updateApi: {
      ...actual.updateApi,
      getStatus: vi.fn(),
    },
    // The Steam dialog's own useEffect fires serverApi.detectSteamCmd()/
    // getBranches() as soon as it opens -- unmocked, these hit a real fetch
    // that fails in jsdom and retries 3x with backoff, eating enough wall
    // time to blow the suite's 60s test timeout on any test that opens the
    // dialog. Not asserted on directly, just needs to resolve fast.
    serverApi: {
      ...actual.serverApi,
      detectSteamCmd: vi.fn(),
      getBranches: vi.fn(),
      // bug-hunt-2026-09-08 (gate-not-destination sweep): only mocked here so
      // the granted-path test below can prove handleInlineStart's real
      // serverApi.start() call, not just that the button looks enabled --
      // every other test in this file only ever hits the DENIED branch,
      // where `if (!canInlineStartStop) return` exits before this is ever
      // reached, so mocking it changes nothing for them.
      start: vi.fn(),
    },
  }
})

const toastSpy = vi.hoisted(() => vi.fn())
vi.mock('@/components/ui/use-toast', () => ({
  useToast: () => ({ toast: toastSpy, dismiss: vi.fn(), toasts: [] }),
}))

const getAll = vi.mocked(serversApi.getAll)
const getStatus = vi.mocked(serversApi.getStatus)
const getRconStatuses = vi.mocked(serversApi.getRconStatuses)
const discoverMounts = vi.mocked(serversApi.discoverMounts)
const create = vi.mocked(serversApi.create)
const activate = vi.mocked(serversApi.activate)
const update = vi.mocked(serversApi.update)
const del = vi.mocked(serversApi.delete)
const steamVerify = vi.mocked(serversApi.steamVerify)
const steamUpdate = vi.mocked(serversApi.steamUpdate)
const startOther = vi.mocked(serversApi.start)
const detect = vi.mocked(serversDetectApi.detect)
const autoScan = vi.mocked(serversDetectApi.autoScan)
const deleteFiles = vi.mocked(serversDetectApi.deleteFiles)
const dockerGetStatus = vi.mocked(dockerApi.getStatus)
const dockerGetStats = vi.mocked(dockerApi.getStats)
const dockerRunAction = vi.mocked(dockerApi.runAction)
const getAppSettings = vi.mocked(configApi.getAppSettings)
const updateAppSettings = vi.mocked(configApi.updateAppSettings)
const updateGetStatus = vi.mocked(updateApi.getStatus)
const detectSteamCmd = vi.mocked(serverApi.detectSteamCmd)
const getBranches = vi.mocked(serverApi.getBranches)
const start = vi.mocked(serverApi.start)

// Non-docker, non-remote -- exercises servers.manage (activate/save/delete),
// server.control (inline start), servers.discover (scan/detect/auto-scan),
// server.install + server.wipe (Steam dialog + Clear Folder, opened via its
// card's dropdown menu).
const SERVER_A = {
  id: 1,
  // name and serverName deliberately differ (CardTitle shows name,
  // CardDescription shows serverName) -- identical values here would make
  // every text query match two elements and hang findBy/waitFor until its
  // timeout instead of failing fast (diagnosed via zzdiag.test.tsx).
  name: 'server-a',
  serverName: 'server-a-cfg',
  installPath: '/srv/a',
  zomboidDataPath: '/srv/a/data',
  serverConfigPath: '/srv/a/data/Server/server-a.ini',
  rconHost: '127.0.0.1',
  rconPort: 27015,
  rconPassword: '',
  serverPort: 16261,
  minMemory: 2,
  maxMemory: 4,
  useNoSteam: false,
  useDebug: false,
  isRemote: false,
  isActive: false,
  startCommand: '',
  adminPassword: '',
  createdAt: new Date(0).toISOString(),
} as never

// Docker-managed -- hasManagedContainer becomes true for this server, which
// suppresses its inline Start/Stop card buttons (Docker's own controls take
// over) so docker.manage can be isolated cleanly from server.control.
const SERVER_B = {
  ...(SERVER_A as object),
  id: 2,
  name: 'server-b',
  serverName: 'server-b-cfg',
  installPath: '/srv/b',
  zomboidDataPath: '/srv/b/data',
  dockerContainerName: 'docker-b',
} as never

function renderServers() {
  return render(
    <MemoryRouter>
      <SocketContext.Provider value={null}>
        <TooltipProvider>
          <ConfirmProvider>
            <Servers />
          </ConfirmProvider>
        </TooltipProvider>
      </SocketContext.Provider>
    </MemoryRouter>,
  )
}

async function setUpFixtures() {
  getAll.mockResolvedValue({ servers: [SERVER_A, SERVER_B] } as never)
  getStatus.mockResolvedValue({ servers: [] } as never)
  getRconStatuses.mockResolvedValue({ servers: [] } as never)
  discoverMounts.mockResolvedValue({ mounts: [] } as never)
  dockerGetStatus.mockResolvedValue({
    enabled: true,
    available: true,
    containers: [{ id: 'docker-b', name: 'docker-b', image: 'zomboid', state: 'exited', status: 'Exited' }],
  } as never)
  dockerGetStats.mockResolvedValue({ containers: {} } as never)
  // Pre-populate steamcmdPath so the Steam dialog's Start Verify/Update
  // button's OTHER disabled condition (!steamcmdPath.trim()) never masks
  // the capability gate under test.
  getAppSettings.mockResolvedValue({ settings: { steamcmdPath: '/opt/steamcmd' } } as never)
  updateGetStatus.mockResolvedValue({} as never)
  create.mockResolvedValue({ server: { id: 3 } } as never)
  activate.mockResolvedValue({} as never)
  update.mockResolvedValue({ warnings: [] } as never)
  del.mockResolvedValue({} as never)
  deleteFiles.mockResolvedValue({} as never)
  detectSteamCmd.mockResolvedValue({ found: false, path: null } as never)
  getBranches.mockResolvedValue({ branches: [] } as never)
  start.mockResolvedValue({} as never)
}

// Radix's DropdownMenuTrigger opens on pointerdown, not click (see
// Dashboard.capabilityGating.test.tsx's identical helper) -- a plain
// fireEvent.click never dispatches pointerdown, so the menu would never
// open.
async function openCardMenu(serverName: string) {
  const trigger = await screen.findByRole('button', { name: new RegExp(`options for ${serverName}`, 'i') })
  fireEvent.pointerDown(trigger, { button: 0, pointerId: 1 })
  fireEvent.click(trigger)
  return screen.findByRole('menu')
}

async function openSteamDialogForServerA() {
  const menu = await openCardMenu('server-a')
  fireEvent.click(within(menu).getByRole('menuitem', { name: en.card.updateServer }))
  await screen.findByRole('heading', { name: en.steamDialog.updateTitle })
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('Servers.tsx: capability gating', () => {
  it('shows managed lifecycle controls only when the backend supports them', async () => {
    mockCan = () => true
    await setUpFixtures()
    getAll.mockResolvedValue({
      servers: [SERVER_A, SERVER_B],
      lifecycleCapabilities: {
        supported: true,
        platform: 'linux',
        containerized: false,
        providers: ['direct', 'systemd', 'openrc'],
      },
    } as never)
    renderServers()
    await screen.findByText('server-a')

    const menu = await openCardMenu('server-a')
    fireEvent.click(within(menu).getByRole('menuitem', { name: en.card.edit }))
    await screen.findByRole('heading', { name: en.editDialog.title })

    expect(screen.getByText(en.editDialog.lifecycleProviderLabel)).toBeInTheDocument()
  })

  it('hides managed lifecycle controls on unsupported hosts', async () => {
    mockCan = () => true
    await setUpFixtures()
    renderServers()
    await screen.findByText('server-a')

    const menu = await openCardMenu('server-a')
    fireEvent.click(within(menu).getByRole('menuitem', { name: en.card.edit }))
    await screen.findByRole('heading', { name: en.editDialog.title })

    expect(screen.queryByText(en.editDialog.lifecycleProviderLabel)).not.toBeInTheDocument()
  })

  it('disables every gated trigger, and clicking any of them never calls the API, when the role holds none of the six capabilities', async () => {
    mockCan = () => false
    await setUpFixtures()
    renderServers()
    await screen.findByText('server-a')

    // servers.manage -- "Switch to this server" inline card button.
    const switchButtons = screen.getAllByRole('button', { name: en.card.switchToThisServer })
    switchButtons.forEach(b => expect(b).toBeDisabled())
    switchButtons.forEach(b => fireEvent.click(b))
    expect(activate).not.toHaveBeenCalled()

    // server.control composite (both false here too) -- inline Start.
    const startButtons = screen.getAllByRole('button', { name: en.card.start })
    expect(startButtons.length).toBeGreaterThan(0)
    startButtons.forEach(b => expect(b).toBeDisabled())
    startButtons.forEach(b => fireEvent.click(b))
    await waitFor(() => expect(activate).not.toHaveBeenCalled())

    // docker.manage -- Restart is unconditional on run-state, unlike
    // Start/Stop, so it isolates the capability check cleanly.
    const restartButton = await screen.findByRole('button', { name: /restart docker-b/i })
    expect(restartButton).toBeDisabled()
    fireEvent.click(restartButton)
    expect(dockerRunAction).not.toHaveBeenCalled()

    // servers.discover -- header scan-mounts button. Clear the mount that
    // fired automatically on mount before asserting on the click.
    await waitFor(() => expect(discoverMounts).toHaveBeenCalled())
    discoverMounts.mockClear()
    const scanButton = screen.getByRole('button', { name: en.pageHeader.scanAria })
    expect(scanButton).toBeDisabled()
    fireEvent.click(scanButton)
    expect(discoverMounts).not.toHaveBeenCalled()

    // Open Edit dialog for server-a -- servers.manage.
    const menu = await openCardMenu('server-a')
    fireEvent.click(within(menu).getByRole('menuitem', { name: en.card.edit }))
    await screen.findByRole('heading', { name: en.editDialog.title })
    const saveButton = screen.getByRole('button', { name: en.editDialog.saveChanges })
    expect(saveButton).toBeDisabled()
    fireEvent.click(saveButton)
    expect(update).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: en.editDialog.cancel }))

    // Open Delete dialog for server-a -- servers.manage on the base button,
    // server.wipe on the checkbox independently (ruling 2).
    const menu2 = await openCardMenu('server-a')
    fireEvent.click(within(menu2).getByRole('menuitem', { name: en.card.removeFromPanel }))
    await screen.findByRole('heading', { name: en.deleteDialog.title })
    const deleteFilesCheckbox = screen.getByRole('checkbox', { name: new RegExp(en.deleteDialog.alsoDeleteFilesLabel) })
    expect(deleteFilesCheckbox).toBeDisabled()
    const removeButton = screen.getByRole('button', { name: en.deleteDialog.removeFromPanel })
    expect(removeButton).toBeDisabled()
    fireEvent.click(removeButton)
    expect(del).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: en.deleteDialog.cancel }))

    // server.install -- Update Server and Verify Files are disabled in the
    // card menu itself, with the reason under each (UX restructure: say the
    // permission up front instead of only on the dialog's Start button), so
    // the Steam dialog never opens for a role that can't run it.
    const menu3 = await openCardMenu('server-a')
    for (const label of [en.card.updateServer, en.card.verifyFiles]) {
      const item = within(menu3).getByRole('menuitem', { name: new RegExp(label) })
      expect(item).toHaveAttribute('aria-disabled', 'true')
      expect(item).toHaveTextContent(en.steamDialog.noPermission)
      fireEvent.click(item)
    }
    expect(screen.queryByRole('heading', { name: en.steamDialog.updateTitle })).not.toBeInTheDocument()
    expect(steamUpdate).not.toHaveBeenCalled()
    expect(steamVerify).not.toHaveBeenCalled()
    fireEvent.keyDown(menu3, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())

    // The header's "Add server" choices say their permission up front too.
    const addTrigger = screen.getByRole('button', { name: en.addServer.menu })
    fireEvent.pointerDown(addTrigger, { button: 0, pointerId: 1 })
    fireEvent.click(addTrigger)
    const addMenu = await screen.findByRole('menu')
    const install = within(addMenu).getByRole('menuitem', { name: new RegExp(en.addServer.fresh.label) })
    expect(install).toHaveAttribute('aria-disabled', 'true')
    expect(install).toHaveTextContent(en.pageHeader.installNoPermission)
    for (const choice of ['existing', 'remote'] as const) {
      const item = within(addMenu).getByRole('menuitem', { name: new RegExp(en.addServer[choice].label) })
      expect(item).toHaveAttribute('aria-disabled', 'true')
      expect(item).toHaveTextContent(en.addDialog.noPermission)
    }
  })

  it('server.install without server.wipe: the Steam dialog opens, but Clear Folder stays out of reach', async () => {
    mockCan = (capability) => capability === 'server.install'
    await setUpFixtures()
    renderServers()
    await screen.findByText('server-a')

    await openSteamDialogForServerA()
    await waitFor(() => expect(screen.getByRole('button', { name: en.steamDialog.startUpdate })).not.toBeDisabled())

    // Fixed 2026-08-27 (stock-role hunt): this button used to stay fully
    // clickable regardless of permission -- only the confirm dialog's own
    // button checked server.wipe, so an unauthorized role could open the
    // dialog and just not complete it. Now the opener itself is gated too,
    // so the dialog never opens at all.
    const clearFolderButton = screen.getByRole('button', { name: en.steamDialog.clearFolderButton })
    expect(clearFolderButton).toBeDisabled()
    fireEvent.click(clearFolderButton)
    expect(screen.queryByRole('heading', { name: en.clearInstallDialog.title })).not.toBeInTheDocument()
    expect(deleteFiles).not.toHaveBeenCalled()
  })

  // SECURITY: a container action starts, stops or restarts the server mapped
  // to it, so the route takes server.control as well as docker.manage.
  it('disables the container actions for docker.manage without server.control', async () => {
    mockCan = (capability) => capability !== 'server.control'
    await setUpFixtures()
    renderServers()
    await screen.findByText('server-a')

    const restartButton = await screen.findByRole('button', { name: /restart docker-b/i })
    expect(restartButton).toBeDisabled()
    expect(screen.getByRole('button', { name: /^start docker-b/i })).toBeDisabled()
    fireEvent.click(restartButton)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(dockerRunAction).not.toHaveBeenCalled()
  })

  it('enables every gated trigger once the role holds the matching capability', async () => {
    mockCan = () => true
    await setUpFixtures()
    getStatus.mockResolvedValue({
      servers: [{ id: '1', name: 'server-a', running: false, pid: null, isActive: false, stateUnknown: false }],
    } as never)
    renderServers()
    await screen.findByText('server-a')

    screen.getAllByRole('button', { name: en.card.switchToThisServer }).forEach(b => expect(b).not.toBeDisabled())
    screen.getAllByRole('button', { name: en.card.start }).forEach(b => expect(b).not.toBeDisabled())

    const restartButton = await screen.findByRole('button', { name: /restart docker-b/i })
    expect(restartButton).not.toBeDisabled()
    fireEvent.click(restartButton)
    // Restart now confirms first (same tier as Stop -- it disconnects
    // connected players too), so the click above only opens the dialog.
    const restartConfirmDialog = await screen.findByRole('alertdialog')
    fireEvent.click(within(restartConfirmDialog).getByRole('button', { name: en.card.restartContainer }))
    await waitFor(() => expect(dockerRunAction).toHaveBeenCalledWith('docker-b', 'restart', 2))

    await waitFor(() => expect(discoverMounts).toHaveBeenCalled())
    discoverMounts.mockClear()
    const scanButton = screen.getByRole('button', { name: en.pageHeader.scanAria })
    expect(scanButton).not.toBeDisabled()
    fireEvent.click(scanButton)
    await waitFor(() => expect(discoverMounts).toHaveBeenCalledTimes(1))

    const menu = await openCardMenu('server-a')
    fireEvent.click(within(menu).getByRole('menuitem', { name: en.card.edit }))
    await screen.findByRole('heading', { name: en.editDialog.title })
    expect(screen.getByRole('button', { name: en.editDialog.saveChanges })).not.toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: en.editDialog.saveChanges }))
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1))

    const menu2 = await openCardMenu('server-a')
    fireEvent.click(within(menu2).getByRole('menuitem', { name: en.card.removeFromPanel }))
    await screen.findByRole('heading', { name: en.deleteDialog.title })
    expect(screen.getByRole('checkbox', { name: new RegExp(en.deleteDialog.alsoDeleteFilesLabel) })).not.toBeDisabled()
    expect(screen.getByRole('button', { name: en.deleteDialog.removeFromPanel })).not.toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: en.deleteDialog.cancel }))

    await openSteamDialogForServerA()
    // Clear Folder BEFORE Start Update: once a real steamUpdate resolves,
    // steamRunning stays true until a 'steam:complete' socket event that
    // never fires in this test, which correctly (and unrelatedly to
    // capability gating) disables Clear Folder afterward -- test that
    // control first, while nothing is running yet.
    fireEvent.click(screen.getByRole('button', { name: en.steamDialog.clearFolderButton }))
    await screen.findByRole('heading', { name: en.clearInstallDialog.title })
    expect(screen.getByRole('button', { name: en.clearInstallDialog.clearFolder })).not.toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: en.clearInstallDialog.clearFolder }))
    await waitFor(() => expect(deleteFiles).toHaveBeenCalledTimes(1))

    await waitFor(() => expect(screen.getByRole('button', { name: en.steamDialog.startUpdate })).not.toBeDisabled())
    fireEvent.click(screen.getByRole('button', { name: en.steamDialog.startUpdate }))
    await waitFor(() => expect(steamUpdate).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(deleteFiles).toHaveBeenCalledTimes(1))
  })

  // bug-hunt-2026-09-08 (gate-not-destination sweep): the "enables every
  // gated trigger" test above only asserted switchToThisServer/Start were
  // not.toBeDisabled() and never clicked either -- every OTHER control in
  // that same test clicks through to its real mock call, these two didn't.
  // A regression that broke handleActivateServer/handleInlineStart's actual
  // body (as opposed to the canServersManage/canInlineStartStop disabled
  // expressions) would have sat green.
  // bug-hunt-2026-09-08 (gate-not-destination sweep), SECOND bug this test
  // caught in itself: switchToThisServer and Start were originally proven
  // in ONE test, sequentially. handleActivateServer's success path fires an
  // UNAWAITED fetchServers() after serversApi.activate() resolves, which
  // re-renders the whole server list on its own schedule -- a window that
  // can land between querying Start's button and clicking it, swapping the
  // live DOM node out from under a reference grabbed just before. Passed
  // reliably alone and in small batches, then failed under full-suite gate
  // load (reported by Kevin/god, full local suite re-run afterward came
  // back 4339/4339 clean -- consistent with a timing race, not a
  // deterministic defect). Split into two independent tests, each doing
  // exactly one action against its own fresh render, removes the
  // interaction between the two actions' re-renders entirely rather than
  // trying to out-wait it.
  it('switchToThisServer reaches serversApi.activate with the right server id, when the role holds servers.manage', async () => {
    mockCan = () => true
    await setUpFixtures()
    renderServers()
    await screen.findByText('server-a')

    // Both server-a and server-b are inactive in this fixture, so both show
    // switchToThisServer -- click server-a's (index 0, matching getAll's
    // [SERVER_A, SERVER_B] order) and prove it targets id 1, not just "some"
    // server.
    const switchButtons = screen.getAllByRole('button', { name: en.card.switchToThisServer })
    fireEvent.click(switchButtons[0])
    await waitFor(() => expect(activate).toHaveBeenCalledWith(SERVER_A.id))
  })

  // server-a isn't the active server: it starts where it stands (POST
  // /servers/:id/start) instead of being switched to first, which moved the
  // rest of the panel off the server the operator was on.
  it('Start reaches the server\'s own start, when the role holds servers.manage and server.control', async () => {
    mockCan = () => true
    await setUpFixtures()
    // Without a real per-server status entry, Start renders its OTHER
    // disabled branch ("Unavailable" / statusUnavailable, stateUnknown) --
    // unrelated to capability, but it still leaves the button disabled and
    // would mask this test's own assertion. Same fixture shape as "enables
    // every gated trigger" above.
    getStatus.mockResolvedValue({
      servers: [{ id: '1', name: 'server-a', running: false, pid: null, isActive: false, stateUnknown: false }],
    } as never)
    renderServers()
    await screen.findByText('server-a')

    // server-b is docker-managed, which suppresses its inline Start button
    // (Docker's own controls take over) -- only server-a's should exist.
    const startButtons = screen.getAllByRole('button', { name: en.card.start })
    expect(startButtons).toHaveLength(1)
    expect(startButtons[0]).not.toBeDisabled()
    startOther.mockResolvedValue({ success: true } as never)
    fireEvent.click(startButtons[0])
    await waitFor(() => expect(startOther).toHaveBeenCalledWith(SERVER_A.id))
    expect(activate).not.toHaveBeenCalled()
    expect(start).not.toHaveBeenCalled()
  })

  it('ruling 1: inline Start/Stop stays unreachable holding only servers.manage, without server.control (partial-execution risk)', async () => {
    mockCan = (capability) => capability === 'servers.manage'
    await setUpFixtures()
    renderServers()
    await screen.findByText('server-a')

    const startButtons = screen.getAllByRole('button', { name: en.card.start })
    startButtons.forEach(b => expect(b).toBeDisabled())
    startButtons.forEach(b => fireEvent.click(b))
    await waitFor(() => expect(activate).not.toHaveBeenCalled())
  })

  it('ruling 1: inline Start/Stop stays unreachable holding only server.control, without servers.manage', async () => {
    mockCan = (capability) => capability === 'server.control'
    await setUpFixtures()
    renderServers()
    await screen.findByText('server-a')

    const startButtons = screen.getAllByRole('button', { name: en.card.start })
    startButtons.forEach(b => expect(b).toBeDisabled())
    startButtons.forEach(b => fireEvent.click(b))
    await waitFor(() => expect(activate).not.toHaveBeenCalled())
  })

  it('ruling 2: the delete-files checkbox is gated on server.wipe independently -- lacking it still allows the base panel-record delete', async () => {
    mockCan = (capability) => capability !== 'server.wipe'
    await setUpFixtures()
    renderServers()
    await screen.findByText('server-a')

    const menu = await openCardMenu('server-a')
    fireEvent.click(within(menu).getByRole('menuitem', { name: en.card.removeFromPanel }))
    await screen.findByRole('heading', { name: en.deleteDialog.title })

    // The checkbox itself is unreachable...
    const checkbox = screen.getByRole('checkbox', { name: new RegExp(en.deleteDialog.alsoDeleteFilesLabel) })
    expect(checkbox).toBeDisabled()

    // ...but the base Delete button is NOT blocked by the missing
    // server.wipe -- servers.manage alone is enough for the lower-bar,
    // panel-record-only deletion.
    const removeButton = screen.getByRole('button', { name: en.deleteDialog.removeFromPanel })
    expect(removeButton).not.toBeDisabled()
    fireEvent.click(removeButton)
    await waitFor(() => expect(del).toHaveBeenCalledTimes(1))
    // And the file-delete step was never attempted.
    expect(deleteFiles).not.toHaveBeenCalled()
  })
})

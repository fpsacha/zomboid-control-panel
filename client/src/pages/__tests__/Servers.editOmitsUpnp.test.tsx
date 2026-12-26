import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { TooltipProvider } from '@/components/ui/tooltip'
import { SocketContext } from '@/contexts/SocketContext'
import { ConfirmProvider } from '@/contexts/ConfirmContext'
import Servers from '../Servers'
import { serversApi, serversDetectApi, dockerApi, configApi, updateApi } from '@/lib/api'
import en from '../../locales/en/servers.json'

// The edit dialog has no UPnP control, but it used to send the whole record
// back, so every rename carried the record's (possibly stale) useUpnp and the
// server rewrote UPnP= in the ini and answered with a "Warning" toast.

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
    serversApi: {
      ...actual.serversApi,
      getAll: vi.fn(),
      getStatus: vi.fn(),
      getRconStatuses: vi.fn(),
      discoverMounts: vi.fn(),
      update: vi.fn(),
      activateLifecycleProvider: vi.fn(),
    },
    serversDetectApi: { ...actual.serversDetectApi, detect: vi.fn(), autoScan: vi.fn() },
    dockerApi: { ...actual.dockerApi, getStatus: vi.fn() },
    configApi: { ...actual.configApi, getAppSettings: vi.fn() },
    updateApi: { ...actual.updateApi, getStatus: vi.fn() },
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
const update = vi.mocked(serversApi.update)
const dockerGetStatus = vi.mocked(dockerApi.getStatus)
const getAppSettings = vi.mocked(configApi.getAppSettings)
const updateGetStatus = vi.mocked(updateApi.getStatus)

const SERVER = {
  id: 7,
  name: 'Survival',
  serverName: 'survival',
  installPath: '',
  zomboidDataPath: null,
  serverConfigPath: null,
  rconHost: '192.168.1.50',
  rconPort: 27015,
  rconPassword: '',
  serverPort: 16261,
  minMemory: 2,
  maxMemory: 4,
  useNoSteam: false,
  useDebug: false,
  useUpnp: true,
  isRemote: true,
  isActive: true,
  startCommand: '',
  adminPassword: '',
  createdAt: new Date(0).toISOString(),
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

async function openEditDialogFor(serverName: string) {
  const trigger = await screen.findByRole('button', { name: `Options for ${serverName}` })
  fireEvent.pointerDown(trigger, { button: 0, pointerId: 1 })
  fireEvent.click(trigger)
  const menu = await screen.findByRole('menu')
  fireEvent.click(within(menu).getByText(en.card.edit))
  await screen.findByRole('heading', { name: en.editDialog.title })
}

beforeEach(() => {
  getAll.mockReset().mockResolvedValue({ servers: [SERVER] } as never)
  getStatus.mockReset().mockResolvedValue({ servers: [] } as never)
  getRconStatuses.mockReset().mockResolvedValue({ servers: [] } as never)
  discoverMounts.mockReset().mockResolvedValue({ mounts: [] } as never)
  dockerGetStatus.mockReset().mockResolvedValue({ enabled: false, available: false, containers: [] } as never)
  getAppSettings.mockReset().mockResolvedValue({ settings: {} } as never)
  updateGetStatus.mockReset().mockResolvedValue({} as never)
  update.mockReset().mockResolvedValue({ server: SERVER, warnings: [] } as never)
  toastSpy.mockClear()
})

describe('Servers -- saving the edit dialog', () => {
  it('does not send useUpnp back (the dialog cannot change it)', async () => {
    renderServers()
    await openEditDialogFor('Survival')

    fireEvent.change(screen.getByDisplayValue('Survival'), { target: { value: 'Survival 2' } })
    fireEvent.click(screen.getByRole('button', { name: /Save Changes/ }))

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1))
    const [id, payload] = update.mock.calls[0] as unknown as [number, Record<string, unknown>]
    expect(id).toBe(7)
    expect(payload.name).toBe('Survival 2')
    expect('useUpnp' in payload).toBe(false)
  })

  it('activating a lifecycle provider keeps the other edits in the dialog', async () => {
    // jsdom has none; Radix's Select calls it when it opens.
    Element.prototype.scrollIntoView = vi.fn()
    const local = { ...(SERVER as object), isRemote: false, installPath: '/srv/pz', zomboidDataPath: '/srv/old' }
    getAll.mockResolvedValue({ servers: [local], lifecycleCapabilities: { supported: true } } as never)
    vi.mocked(serversApi.activateLifecycleProvider).mockResolvedValue({
      server: { ...local, lifecycleProvider: 'systemd' }, message: 'ok',
    } as never)
    renderServers()
    await openEditDialogFor('Survival')
    fireEvent.change(screen.getByDisplayValue('Survival'), { target: { value: 'Survival 2' } })
    const provider = screen.getAllByRole('combobox').find((el) => el.textContent === en.editDialog.lifecycleDirect)!
    fireEvent.keyDown(provider, { key: 'ArrowDown' })
    fireEvent.click(await screen.findByRole('option', { name: 'systemd' }))
    fireEvent.click(await screen.findByRole('button', { name: en.editDialog.lifecycleActivate }))
    const confirmation = await screen.findByRole('alertdialog')
    fireEvent.click(within(confirmation).getByRole('button', { name: en.editDialog.lifecycleActivate }))

    await waitFor(() => expect(toastSpy).toHaveBeenCalledWith(expect.objectContaining({ title: en.editDialog.lifecycleActivatedTitle })))
    expect(screen.getByDisplayValue('Survival 2')).toBeInTheDocument()
  })

  it('clears the old config folder when the data folder changes, and only then', async () => {
    const local = { ...(SERVER as object), isRemote: false, installPath: '/srv/pz', zomboidDataPath: '/srv/old', serverConfigPath: '/srv/old/Server' }
    getAll.mockResolvedValue({ servers: [local] } as never)
    renderServers()
    await openEditDialogFor('Survival')
    fireEvent.change(screen.getByDisplayValue('/srv/old'), { target: { value: '/srv/new' } })
    fireEvent.click(screen.getByRole('button', { name: /Save Changes/ }))
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1))
    expect(update.mock.calls[0][1]).toMatchObject({ zomboidDataPath: '/srv/new', serverConfigPath: '' })

    await waitFor(() => expect(screen.queryByRole('heading', { name: en.editDialog.title })).not.toBeInTheDocument())
    await openEditDialogFor('Survival')
    fireEvent.change(screen.getByDisplayValue('Survival'), { target: { value: 'Survival 2' } })
    fireEvent.click(screen.getByRole('button', { name: /Save Changes/ }))
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2))
    expect(update.mock.calls[1][1]).toMatchObject({ zomboidDataPath: '/srv/old', serverConfigPath: '/srv/old/Server' })
  })
})

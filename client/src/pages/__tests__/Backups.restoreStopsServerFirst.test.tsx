import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { TooltipProvider } from '@/components/ui/tooltip'
import { backupApi, serverApi, serversApi } from '@/lib/api'
import Backups from '../Backups'
import en from '../../locales/en/backups.json'

// The server refuses a restore while the game server runs. The dialog used to
// say "Stop the server first" in a bullet and still offer the restore, which
// then failed: the operator had to leave, stop it, and start over.

const auth = vi.hoisted(() => ({ can: (_capability: string) => true }))

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u1', username: 'someone', role: 'admin', capabilities: [] },
    authEnabled: true, isAuthenticated: true, isLoading: false, needsSetup: false,
    logout: vi.fn(), getToken: () => 'fake-token', can: auth.can,
  }),
}))

const backup = { name: 'world.zip', path: '/backups/world.zip', size: 1024, created: '2026-12-20T00:00:00.000Z' }

let running: boolean
const stop = vi.spyOn(serverApi, 'stop')
const restore = vi.spyOn(backupApi, 'restoreBackup')

beforeEach(() => {
  running = true
  auth.can = () => true
  const server = { id: 1, name: 'Server A', serverName: 'servera', isRemote: false } as never
  vi.spyOn(serversApi, 'getResolvedActive').mockResolvedValue({ server })
  vi.spyOn(serverApi, 'getStatus').mockImplementation(async () => ({ running }) as never)
  vi.spyOn(backupApi, 'listBackups').mockResolvedValue({ backups: [backup] } as never)
  vi.spyOn(backupApi, 'getHistory').mockResolvedValue({ records: [] } as never)
  vi.spyOn(backupApi, 'getStatus').mockResolvedValue({
    enabled: false, schedule: '0 */6 * * *', maxBackups: 10, includeDb: true, backupInProgress: false,
    lastBackup: null, backupCount: 1, savesPath: '/saves', backupsPath: '/backups', savesExists: true,
    lastScheduledBackupAttempt: null,
  } as never)
  stop.mockImplementation(async () => { running = false; return { success: true } as never })
  restore.mockResolvedValue({ success: true } as never)
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

async function openRestore() {
  render(<TooltipProvider><MemoryRouter><Backups /></MemoryRouter></TooltipProvider>)
  const [button] = await screen.findAllByRole('button', { name: /^restore/i })
  await waitFor(() => expect(button).not.toBeDisabled())
  fireEvent.click(button)
  return screen.findByRole('alertdialog')
}

describe('Backups.tsx: the restore dialog while the server runs', () => {
  it('holds the restore back, stops the server from the dialog, then allows the restore', async () => {
    const dialog = await openRestore()
    const confirm = within(dialog).getByRole('button', { name: en.restoreDialog.confirm })

    fireEvent.click(await within(dialog).findByRole('button', { name: en.restoreDialog.stopServer }))
    expect(confirm).toBeDisabled()
    expect(restore).not.toHaveBeenCalled()

    await waitFor(() => expect(confirm).not.toBeDisabled())
    expect(stop).toHaveBeenCalledTimes(1)
    expect(within(dialog).queryByText(en.restoreDialog.runningTitle)).not.toBeInTheDocument()
  })

  it('says why a stop failed and keeps the restore held back', async () => {
    stop.mockRejectedValue(new Error('no answer'))
    const dialog = await openRestore()
    fireEvent.click(await within(dialog).findByRole('button', { name: en.restoreDialog.stopServer }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/\S/)
    expect(within(dialog).getByRole('button', { name: en.restoreDialog.confirm })).toBeDisabled()
  })

  it('offers no stop to a role that may not control the server', async () => {
    auth.can = (capability) => capability !== 'server.control'
    const dialog = await openRestore()

    expect(await within(dialog).findByText(en.restoreDialog.runningTitle)).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: en.restoreDialog.stopServer })).not.toBeInTheDocument()
  })

  it('goes straight to the restore when the server is stopped', async () => {
    running = false
    const dialog = await openRestore()
    await waitFor(() => expect(within(dialog).getByRole('button', { name: en.restoreDialog.confirm })).not.toBeDisabled())
    expect(within(dialog).queryByText(en.restoreDialog.runningTitle)).not.toBeInTheDocument()
  })
})

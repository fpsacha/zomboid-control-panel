import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react'
import { AutoUpdateResultBanner } from '../AutoUpdateResultBanner'
import { updateApi, type AutoUpdateResult, type UpdateCheckerStatus } from '@/lib/api'
import en from '@/locales/en/dashboard.json'

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    updateApi: {
      getStatus: vi.fn(),
      dismissAutoUpdateResult: vi.fn(),
    },
  }
})

// A fake socket the test can fire server-pushed events on directly, matching
// how the real socket.io client hands the app plain on/off/emit -- same
// pattern as Dashboard.perfChartReconnect.test.tsx's socketHandlers.
const socketHandlers = vi.hoisted(() => new Map<string, Set<(payload?: unknown) => void>>())
vi.mock('@/contexts/SocketContext', () => ({
  useSocket: () => ({
    connected: true,
    on: (event: string, handler: (payload?: unknown) => void) => {
      if (!socketHandlers.has(event)) socketHandlers.set(event, new Set())
      socketHandlers.get(event)!.add(handler)
    },
    off: (event: string, handler: (payload?: unknown) => void) => {
      socketHandlers.get(event)?.delete(handler)
    },
  }),
}))
function fireSocketEvent(event: string, payload?: unknown) {
  socketHandlers.get(event)?.forEach((h) => h(payload))
}

// GH #302: on the Dashboard the server state is the live one (the recorded
// serverUp goes stale once the server is stopped or started afterwards),
// and SteamCMD's own error line is shown under the reason.
describe('AutoUpdateResultBanner: live state and SteamCMD detail (GH #302)', () => {
  const failed: AutoUpdateResult = {
    status: 'failed', at: '2026-11-09T14:29:19.000Z', dismissed: false,
    reason: 'STEAMCMD_EXIT_CODE', params: { code: 8, detail: 'Error! App 380870 state is 0x6 after update job.' },
    phase: 'updating', serverUp: true,
  }
  it('shows the live state over the recorded one', async () => {
    getStatus.mockResolvedValue(statusWith(failed))
    render(<AutoUpdateResultBanner serverRunning={false} />)
    expect(await screen.findByText(en.autoUpdateResult.serverDown)).toBeInTheDocument()
    expect(screen.queryByText(en.autoUpdateResult.serverUp)).not.toBeInTheDocument()
  })
  it('falls back to the recorded state without a live one', async () => {
    getStatus.mockResolvedValue(statusWith(failed))
    render(<AutoUpdateResultBanner />)
    expect(await screen.findByText(en.autoUpdateResult.serverUp)).toBeInTheDocument()
  })
  it('warns instead of a plain success when the update left the server down', async () => {
    getStatus.mockResolvedValue(statusWith({ status: 'success', at: failed.at, dismissed: false, serverUp: false }))
    const { rerender } = render(<AutoUpdateResultBanner serverRunning={false} />)
    expect(await screen.findByRole('alert')).toHaveTextContent(en.autoUpdateResult.serverDown)
    // Started since: the update itself did succeed.
    rerender(<AutoUpdateResultBanner serverRunning />)
    expect(screen.queryByText(en.autoUpdateResult.serverDown)).not.toBeInTheDocument()
    expect(screen.getByText(en.autoUpdateResult.successTitle)).toBeInTheDocument()
  })
  it('names the running server that shares the game folder', async () => {
    getStatus.mockResolvedValue(statusWith({
      ...failed, reason: 'INSTALL_FOLDER_SHARED_SERVER_RUNNING', params: { name: 'Bravo' }, phase: 'not-started', serverUp: null,
    }))
    render(<AutoUpdateResultBanner />)
    expect(await screen.findByText(/"Bravo" uses the same game folder/)).toBeInTheDocument()
  })
  it('shows the SteamCMD error line', async () => {
    getStatus.mockResolvedValue(statusWith(failed))
    render(<AutoUpdateResultBanner serverRunning={null} />)
    expect(await screen.findByText('Error! App 380870 state is 0x6 after update job.')).toBeInTheDocument()
  })
})

const getStatus = vi.mocked(updateApi.getStatus)
const dismissAutoUpdateResult = vi.mocked(updateApi.dismissAutoUpdateResult)

function statusWith(result: AutoUpdateResult | null): UpdateCheckerStatus {
  return {
    updateAvailable: null,
    gameVersion: null,
    lastCheck: null,
    intervalMinutes: 30,
    isChecking: false,
    lastAutoUpdateResult: result,
  }
}

beforeEach(() => {
  getStatus.mockReset()
  dismissAutoUpdateResult.mockReset()
  socketHandlers.clear()
})
afterEach(() => {
  vi.useRealTimers()
})

// 2026-08-26: this is the persisted-state half of the auto-update
// notification -- a live socket event alone only reaches whoever is
// watching at the exact moment it fires, which excludes the operator this
// feature exists for (enabled it and walked away). These pin that the
// banner is driven by a COLD fetch on mount, not the socket, and that
// dismissal is a real server round-trip (shared across admins/devices),
// not local component state.
describe('AutoUpdateResultBanner', () => {
  it('renders nothing when there is no recorded result -- no false alarm on a server that has never auto-updated', async () => {
    getStatus.mockResolvedValue(statusWith(null))
    const { container } = render(<AutoUpdateResultBanner />)
    await waitFor(() => expect(getStatus).toHaveBeenCalled())
    expect(container).toBeEmptyDOMElement()
  })

  it('renders nothing when the last result was already dismissed', async () => {
    getStatus.mockResolvedValue(statusWith({
      status: 'failed', at: '2026-08-26T00:00:00.000Z', dismissed: true,
      reason: 'STOP_TIMEOUT', phase: 'before-stop', serverUp: true,
    }))
    const { container } = render(<AutoUpdateResultBanner />)
    await waitFor(() => expect(getStatus).toHaveBeenCalled())
    expect(container).toBeEmptyDOMElement()
  })

  it('surfaces a failure as an alert, states the server is still up, and shows the translated reason -- not a raw message', async () => {
    getStatus.mockResolvedValue(statusWith({
      status: 'failed', at: '2026-08-26T04:00:00.000Z', dismissed: false,
      reason: 'RCON_NOT_CONNECTED', phase: 'before-stop', serverUp: true,
    }))
    render(<AutoUpdateResultBanner />)

    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.getByText(en.autoUpdateResult.failedTitle)).toBeInTheDocument()
    expect(screen.getByText(en.autoUpdateResult.serverUp)).toBeInTheDocument()
    expect(screen.getByText(en.autoUpdateResult.reasons.RCON_NOT_CONNECTED)).toBeInTheDocument()
  })

  it('states the server is down for a failure recorded after a successful stop', async () => {
    getStatus.mockResolvedValue(statusWith({
      status: 'failed', at: '2026-08-26T04:00:00.000Z', dismissed: false,
      reason: 'STEAMCMD_EXIT_CODE', phase: 'updating', serverUp: false, params: { code: 7 },
    }))
    render(<AutoUpdateResultBanner />)

    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.getByText(en.autoUpdateResult.serverDown)).toBeInTheDocument()
    expect(screen.getByText('SteamCMD exited with code 7.')).toBeInTheDocument()
  })

  it('says nothing was touched for a pre-flight failure (server state is null, not a guess)', async () => {
    getStatus.mockResolvedValue(statusWith({
      status: 'failed', at: '2026-08-26T04:00:00.000Z', dismissed: false,
      reason: 'NOT_CONFIGURED', phase: 'not-started', serverUp: null,
    }))
    render(<AutoUpdateResultBanner />)

    expect(await screen.findByText(en.autoUpdateResult.serverUnaffected)).toBeInTheDocument()
  })

  it('falls back to the generic UNKNOWN reason text if the reason key does not match a known one', async () => {
    getStatus.mockResolvedValue(statusWith({
      status: 'failed', at: '2026-08-26T04:00:00.000Z', dismissed: false,
      reason: 'SOMETHING_NEW_THE_CLIENT_HAS_NOT_SHIPPED_YET', phase: 'updating', serverUp: false,
    }))
    render(<AutoUpdateResultBanner />)

    expect(await screen.findByText(en.autoUpdateResult.reasons.UNKNOWN)).toBeInTheDocument()
  })

  it('surfaces success as a status (not alert), with the applied version interpolated', async () => {
    getStatus.mockResolvedValue(statusWith({
      status: 'success', at: '2026-08-26T04:00:00.000Z', dismissed: false, appliedVersion: '42.13.0',
    }))
    render(<AutoUpdateResultBanner />)

    expect(await screen.findByRole('status')).toBeInTheDocument()
    expect(screen.getByText(en.autoUpdateResult.successTitle)).toBeInTheDocument()
    expect(screen.getByText('The automatic server update completed successfully (now running 42.13.0).')).toBeInTheDocument()
  })

  it('dismissing calls the shared server-side endpoint, not just local state, and hides once it confirms', async () => {
    getStatus.mockResolvedValue(statusWith({
      status: 'failed', at: '2026-08-26T04:00:00.000Z', dismissed: false,
      reason: 'STOP_TIMEOUT', phase: 'before-stop', serverUp: true,
    }))
    dismissAutoUpdateResult.mockResolvedValue(statusWith({
      status: 'failed', at: '2026-08-26T04:00:00.000Z', dismissed: true,
      reason: 'STOP_TIMEOUT', phase: 'before-stop', serverUp: true,
    }))
    const { container } = render(<AutoUpdateResultBanner />)

    await screen.findByRole('alert')
    fireEvent.click(screen.getByRole('button', { name: en.autoUpdateResult.dismissAria }))

    await waitFor(() => expect(dismissAutoUpdateResult).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(container).toBeEmptyDOMElement())
  })

  it('shows a toast and keeps the banner visible if dismissing fails, rather than silently hiding or silently doing nothing', async () => {
    getStatus.mockResolvedValue(statusWith({
      status: 'failed', at: '2026-08-26T04:00:00.000Z', dismissed: false,
      reason: 'STOP_TIMEOUT', phase: 'before-stop', serverUp: true,
    }))
    dismissAutoUpdateResult.mockRejectedValue(new Error('network down'))
    render(<AutoUpdateResultBanner />)

    await screen.findByRole('alert')
    fireEvent.click(screen.getByRole('button', { name: en.autoUpdateResult.dismissAria }))

    await waitFor(() => expect(dismissAutoUpdateResult).toHaveBeenCalledTimes(1))
    // Still there -- a failed dismiss must not silently hide the notice.
    expect(screen.getByRole('alert')).toBeInTheDocument()
  })
})

// 2026-09-08: server:autoUpdateScheduled/server:autoUpdateComplete were
// emitted into zero listeners anywhere in the client -- the cold fetch
// above was the only thing driving this banner. Leaving the Dashboard open
// through a whole cycle gave no in-app signal at all. These pin the live
// half: both events actually change what renders, and a slow initial fetch
// can't undo what a live event already showed.
describe('AutoUpdateResultBanner live socket updates', () => {
  it('shows a scheduled notice the moment the server announces one, with the warning minutes interpolated', async () => {
    getStatus.mockResolvedValue(statusWith(null))
    render(<AutoUpdateResultBanner />)
    await waitFor(() => expect(getStatus).toHaveBeenCalledTimes(1))

    act(() => { fireSocketEvent('server:autoUpdateScheduled', { warningMinutes: 5 }) })

    expect(await screen.findByText(en.autoUpdateResult.scheduledTitle)).toBeInTheDocument()
    expect(screen.getByText('The server will restart in 5 minutes.')).toBeInTheDocument()
  })

  it('says the server is restarting now when the warning window is zero', async () => {
    getStatus.mockResolvedValue(statusWith(null))
    render(<AutoUpdateResultBanner />)
    await waitFor(() => expect(getStatus).toHaveBeenCalledTimes(1))

    act(() => { fireSocketEvent('server:autoUpdateScheduled', { warningMinutes: 0 }) })

    expect(await screen.findByText(en.autoUpdateResult.scheduledDescriptionNow)).toBeInTheDocument()
  })

  it('replaces the scheduled notice with the real outcome on completion, by refetching the persisted result rather than trusting the bare event', async () => {
    getStatus.mockResolvedValueOnce(statusWith(null))
    render(<AutoUpdateResultBanner />)
    await waitFor(() => expect(getStatus).toHaveBeenCalledTimes(1))

    act(() => { fireSocketEvent('server:autoUpdateScheduled', { warningMinutes: 2 }) })
    expect(await screen.findByText(en.autoUpdateResult.scheduledTitle)).toBeInTheDocument()

    getStatus.mockResolvedValueOnce(statusWith({
      status: 'success', at: '2026-09-08T00:00:00.000Z', dismissed: false, appliedVersion: '42.14.0',
    }))
    // The event itself only carries {success}, never the full record -- the
    // banner must go back to the server for reason/phase/serverUp/appliedVersion.
    act(() => { fireSocketEvent('server:autoUpdateComplete', { success: true }) })

    await waitFor(() => expect(getStatus).toHaveBeenCalledTimes(2))
    expect(await screen.findByRole('status')).toBeInTheDocument()
    expect(screen.queryByText(en.autoUpdateResult.scheduledTitle)).not.toBeInTheDocument()
    expect(screen.getByText('The automatic server update completed successfully (now running 42.14.0).')).toBeInTheDocument()
  })

  it('does not let a slow initial mount fetch overwrite the fresher result a live completion already fetched -- the mount-race this file was flagged for', async () => {
    let resolveMountFetch!: (value: UpdateCheckerStatus) => void
    let resolveLiveRefetch!: (value: UpdateCheckerStatus) => void
    getStatus.mockImplementationOnce(() => new Promise((resolve) => { resolveMountFetch = resolve }))
    getStatus.mockImplementationOnce(() => new Promise((resolve) => { resolveLiveRefetch = resolve }))

    render(<AutoUpdateResultBanner />)
    await waitFor(() => expect(getStatus).toHaveBeenCalledTimes(1))

    // The completion event arrives (and its own refetch is issued) before
    // the original mount fetch has resolved at all.
    act(() => { fireSocketEvent('server:autoUpdateComplete', { success: false, error: 'boom' }) })
    await waitFor(() => expect(getStatus).toHaveBeenCalledTimes(2))

    // The fresher (live-triggered) request resolves first with the real result.
    await act(async () => {
      resolveLiveRefetch(statusWith({
        status: 'failed', at: '2026-09-08T00:00:00.000Z', dismissed: false,
        reason: 'STOP_TIMEOUT', phase: 'before-stop', serverUp: true,
      }))
    })
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.getByText(en.autoUpdateResult.reasons.STOP_TIMEOUT)).toBeInTheDocument()

    // The stale mount fetch finally resolves, late, with what was persisted
    // before this cycle even started. Without generation-gating this would
    // stomp the banner back to "nothing to show".
    await act(async () => { resolveMountFetch(statusWith(null)) })

    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(screen.getByText(en.autoUpdateResult.reasons.STOP_TIMEOUT)).toBeInTheDocument()
  })

  it('stops listening on unmount', async () => {
    getStatus.mockResolvedValue(statusWith(null))
    const { unmount } = render(<AutoUpdateResultBanner />)
    await waitFor(() => expect(getStatus).toHaveBeenCalledTimes(1))

    expect(socketHandlers.get('server:autoUpdateScheduled')?.size).toBe(1)
    expect(socketHandlers.get('server:autoUpdateComplete')?.size).toBe(1)

    unmount()

    expect(socketHandlers.get('server:autoUpdateScheduled')?.size).toBe(0)
    expect(socketHandlers.get('server:autoUpdateComplete')?.size).toBe(0)
  })

  it('takes the scheduled notice away when the update is called off', async () => {
    getStatus.mockResolvedValue(statusWith(null))
    render(<AutoUpdateResultBanner />)
    await waitFor(() => expect(getStatus).toHaveBeenCalledTimes(1))
    act(() => { fireSocketEvent('server:autoUpdateScheduled', { warningMinutes: 5 }) })
    expect(await screen.findByText(en.autoUpdateResult.scheduledTitle)).toBeInTheDocument()

    act(() => { fireSocketEvent('server:autoUpdateCancelled', { serverId: 1, reason: 'disabled' }) })
    expect(screen.queryByText(en.autoUpdateResult.scheduledTitle)).not.toBeInTheDocument()
  })
})

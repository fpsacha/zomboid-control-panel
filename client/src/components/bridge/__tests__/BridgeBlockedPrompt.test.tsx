import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { TooltipProvider } from '@/components/ui/tooltip'
import { panelBridgeApi, serverApi } from '@/lib/api'
import en from '@/locales/en/bridgeDelivery.json'
import { BridgeBlockedPrompt } from '../BridgeBlockedPrompt'
import { makeLocalStatus, makePlan, makeWorkshopStatus } from './deliveryFixtures'

let mockCan: (capability: string) => boolean = () => true
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ can: (capability: string) => mockCan(capability) }) }))

const handlers = new Map<string, () => void>()
vi.mock('@/contexts/SocketContext', () => {
  const socket = {
    on: (event: string, handler: () => void) => { handlers.set(event, handler) },
    off: (event: string) => { handlers.delete(event) },
  }
  return { useSocket: () => socket }
})

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return {
    ...actual,
    panelBridgeApi: { ...actual.panelBridgeApi, getDelivery: vi.fn(), installModAuto: vi.fn(), planDelivery: vi.fn(), applyDelivery: vi.fn() },
    serverApi: { ...actual.serverApi, restart: vi.fn() },
  }
})
const getDelivery = vi.mocked(panelBridgeApi.getDelivery)

// The bridge is down: that is what the prompt is about.
const blocked = makeLocalStatus({ looseRefused: true, looseFix: 'workshop', live: null })
const needsRestart = makeLocalStatus({ looseRefused: true, looseFix: 'restart', live: null })
const needsInstall = makeLocalStatus({ looseRefused: true, looseFix: 'install', live: null })

function renderPrompt(playerCount: number | null = 0) {
  return render(
    <MemoryRouter>
      <TooltipProvider>
        <BridgeBlockedPrompt activeServerId="srv-1" iniFileName="servertest.ini" playerCount={playerCount} />
      </TooltipProvider>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  mockCan = () => true
  vi.mocked(panelBridgeApi.planDelivery).mockResolvedValue(makePlan())
})
afterEach(cleanup)

describe('BridgeBlockedPrompt', () => {
  it.each([3, null])('asks, then switches and restarts with a warning for players (count: %s)', async (playerCount) => {
    getDelivery.mockResolvedValue(blocked)
    vi.mocked(panelBridgeApi.applyDelivery).mockResolvedValue(makePlan({ applied: true }))
    renderPrompt(playerCount)

    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent(en.looseRefused.title)
    fireEvent.click(screen.getByRole('button', { name: en.action.switchToWorkshop }))
    const restart = await screen.findByRole('button', { name: en.dialog.applyRestartPlayers })
    await waitFor(() => expect(restart).toBeEnabled())
    getDelivery.mockResolvedValue(makeWorkshopStatus())
    fireEvent.click(restart)

    await waitFor(() => expect(serverApi.restart).toHaveBeenCalledWith(5))
    await waitFor(() => expect(screen.queryByTestId('bridge-blocked-strip')).toBeNull())
  })

  it.each([[0, 5], [3, 5], [null, 5]])('restarts with a warning when the server-only copy is in place (count: %s)', async (playerCount, minutes) => {
    getDelivery.mockResolvedValue(needsRestart)
    renderPrompt(playerCount)
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent(en.looseRefused.restartTitle)
    expect(dialog).toHaveTextContent(en.action.restartWarningNote)
    fireEvent.click(screen.getByText(en.action.restartNow, { selector: '[role="dialog"] button' }))
    await waitFor(() => expect(serverApi.restart).toHaveBeenCalledWith(minutes))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.queryByTestId('bridge-blocked-strip')).toBeNull()
    expect(panelBridgeApi.applyDelivery).not.toHaveBeenCalled()
  })

  it('installs a missing copy, then offers the restart', async () => {
    getDelivery.mockResolvedValue(needsInstall)
    vi.mocked(panelBridgeApi.installModAuto).mockImplementation(async () => {
      getDelivery.mockResolvedValue(needsRestart)
      return { success: true } as never
    })
    renderPrompt()
    expect(await screen.findByRole('dialog')).toHaveTextContent(en.looseRefused.installTitle)
    fireEvent.click(screen.getByText(en.action.installNow, { selector: '[role="dialog"] button' }))
    await waitFor(() => expect(screen.getByRole('dialog')).toHaveTextContent(en.looseRefused.restartTitle))
    expect(panelBridgeApi.installModAuto).toHaveBeenCalledWith('srv-1')
  })

  it('offers the restart to someone who turned the Workshop down, but not without the permission to restart', async () => {
    localStorage.setItem('zcp:bridgeBlockedPrompt:declined:srv-1', '1')
    getDelivery.mockResolvedValue(needsRestart)
    const view = renderPrompt()
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    view.unmount()

    mockCan = (capability) => capability !== 'server.control'
    getDelivery.mockClear()
    const second = renderPrompt()
    await waitFor(() => expect(getDelivery).toHaveBeenCalled())
    await Promise.resolve()
    expect(second.container).toBeEmptyDOMElement()
  })

  it('asks once, then leaves only the strip', async () => {
    getDelivery.mockResolvedValue(blocked)
    const first = renderPrompt()
    await screen.findByRole('dialog')
    fireEvent.click(screen.getByText(en.looseRefused.notNow, { selector: 'button' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    first.unmount()

    renderPrompt()
    expect(await screen.findByTestId('bridge-blocked-strip')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  // Every server start clears the console log the refusal is read from, so
  // the status reads "not blocked" for a while on each restart.
  it('stays quiet after "Not now" through a restart, until the server switched to the Workshop', async () => {
    getDelivery.mockResolvedValue(blocked)
    renderPrompt()
    await screen.findByRole('dialog')
    fireEvent.click(screen.getByText(en.looseRefused.notNow, { selector: 'button' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    const report = async (status: typeof blocked) => {
      getDelivery.mockClear().mockResolvedValue(status)
      await act(async () => { handlers.get('server:status')?.() })
      await waitFor(() => expect(getDelivery).toHaveBeenCalled())
    }
    await report(makeLocalStatus({ live: null }))
    await waitFor(() => expect(screen.queryByTestId('bridge-blocked-strip')).toBeNull())
    await report(blocked)
    expect(await screen.findByTestId('bridge-blocked-strip')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()

    await report(makeWorkshopStatus())
    await waitFor(() => expect(screen.queryByTestId('bridge-blocked-strip')).toBeNull())
    await report(blocked)
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
  })

  it('stays away when nothing is blocked, the switch is not possible, or the role cannot make it', async () => {
    const unavailable = { toWorkshop: { available: false, reason: 'noSteam' as const, warnings: [] }, toLocal: blocked.switchAvailability.toLocal }
    for (const status of [makeLocalStatus(), { ...blocked, switchAvailability: unavailable }]) {
      getDelivery.mockClear().mockResolvedValue(status)
      const view = renderPrompt()
      await waitFor(() => expect(getDelivery).toHaveBeenCalled())
      await Promise.resolve()
      expect(view.container).toBeEmptyDOMElement()
      view.unmount()
    }
    getDelivery.mockClear()
    mockCan = (capability) => capability !== 'bridge.setup'
    renderPrompt()
    expect(getDelivery).not.toHaveBeenCalled()
  })

  it('does not refetch on every heartbeat', async () => {
    getDelivery.mockResolvedValue(makeLocalStatus())
    renderPrompt()
    await waitFor(() => expect(handlers.has('server:status')).toBe(true))
    expect(handlers.has('panelBridge:modStatus')).toBe(false)
  })
})

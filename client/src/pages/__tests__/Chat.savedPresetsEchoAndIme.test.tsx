import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ConfirmProvider } from '@/contexts/ConfirmContext'
import { SocketContext } from '@/contexts/SocketContext'
import i18n from '@/i18n'
import Chat from '../Chat'
import { configApi, panelBridgeApi, playersApi } from '@/lib/api'

// GET /config/app-settings answers { settings: {...} }: the page read
// chatPresets one level too high, so saved presets never showed and adding one
// overwrote the stored list with the defaults. The echo and IME cases cover
// the same composer.

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ can: () => true }) }))

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return {
    ...actual,
    panelBridgeApi: { ...actual.panelBridgeApi, getChatInfo: vi.fn(), sendToServerChat: vi.fn() },
    playersApi: { ...actual.playersApi, getPlayers: vi.fn() },
    configApi: { ...actual.configApi, getAppSettings: vi.fn(), updateAppSettings: vi.fn() },
  }
})

const socketHandlers = new Map<string, Set<(...args: unknown[]) => void>>()
const fakeSocket = {
  connected: true,
  on: (event: string, handler: (...args: unknown[]) => void) => {
    if (!socketHandlers.has(event)) socketHandlers.set(event, new Set())
    socketHandlers.get(event)!.add(handler)
  },
  off: (event: string, handler: (...args: unknown[]) => void) => { socketHandlers.get(event)?.delete(handler) },
  emit: vi.fn(),
} as unknown as Parameters<typeof SocketContext.Provider>[0]['value']

function fire(event: string, payload?: unknown) {
  socketHandlers.get(event)?.forEach((handler) => handler(payload))
}

function renderChat() {
  vi.mocked(panelBridgeApi.getChatInfo).mockResolvedValue({ success: true, data: { chatServerAvailable: true } } as never)
  vi.mocked(panelBridgeApi.sendToServerChat).mockResolvedValue({ success: true } as never)
  vi.mocked(configApi.getAppSettings).mockResolvedValue({ settings: { chatPresets: ['Saved one'] } } as never)
  vi.mocked(configApi.updateAppSettings).mockResolvedValue({ success: true } as never)
  return render(
    <MemoryRouter>
      <TooltipProvider>
        <ConfirmProvider>
          <SocketContext.Provider value={fakeSocket}>
            <Chat />
          </SocketContext.Provider>
        </ConfirmProvider>
      </TooltipProvider>
    </MemoryRouter>,
  )
}

afterEach(async () => {
  cleanup()
  vi.clearAllMocks()
  socketHandlers.clear()
  await i18n.changeLanguage('en')
})

describe('Chat saved presets', () => {
  it('shows the saved list and adds to it instead of replacing it', async () => {
    vi.mocked(playersApi.getPlayers).mockResolvedValue({ players: [] } as never)
    renderChat()
    await screen.findByText('Saved one')
    fireEvent.click(screen.getByRole('button', { name: 'Edit quick broadcasts' }))
    fireEvent.change(screen.getByPlaceholderText('Add a new quick broadcast…'), { target: { value: 'Second' } })
    fireEvent.click(screen.getByLabelText('Add quick broadcast'))
    await waitFor(() => expect(configApi.updateAppSettings).toHaveBeenCalledWith({ chatPresets: ['Saved one', 'Second'] }))
  })
})

describe('Chat broadcast echo', () => {
  it('shows a broadcast once in a language where "Server" is translated', async () => {
    await i18n.changeLanguage('zh-CN')
    vi.mocked(playersApi.getPlayers).mockResolvedValue({ players: [] } as never)
    renderChat()
    const input = await screen.findByRole('textbox', { name: '聊天消息' })
    fireEvent.change(input, { target: { value: 'restart soon' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await screen.findByText('restart soon')
    act(() => fire('chat:message', { id: 'log-1', type: 'server', author: 'Server', message: 'restart soon', timestamp: new Date().toISOString() }))
    expect(screen.getAllByText('restart soon')).toHaveLength(1)
  })
})

describe('Chat composer', () => {
  it('does not send on the Enter that accepts an IME candidate', async () => {
    vi.mocked(playersApi.getPlayers).mockResolvedValue({ players: [] } as never)
    renderChat()
    const input = await screen.findByRole('textbox', { name: 'Chat message' })
    fireEvent.change(input, { target: { value: 'half typed' } })
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
    expect(panelBridgeApi.sendToServerChat).not.toHaveBeenCalled()
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(panelBridgeApi.sendToServerChat).toHaveBeenCalledTimes(1))
  })
})

describe('Chat players', () => {
  it('empties the list when the players can no longer be read', async () => {
    vi.mocked(playersApi.getPlayers).mockResolvedValueOnce({ players: [{ name: 'Alice' }] } as never)
    renderChat()
    await screen.findByRole('link', { name: 'Alice' })
    vi.mocked(playersApi.getPlayers).mockRejectedValue(new Error('server down'))
    fireEvent.click(screen.getByRole('button', { name: 'Refresh players' }))
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Alice' })).not.toBeInTheDocument())
  })
})

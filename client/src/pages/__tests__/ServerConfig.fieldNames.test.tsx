import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { serverApi, serverFilesApi, serversApi } from '@/lib/api'
import ServerConfig from '../ServerConfig'

// The setting's name sits beside its field, not in a <label>: a screen reader
// read 143 unnamed text boxes and switches.

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u1', username: 'someone', role: 'admin', capabilities: [] },
    authEnabled: true, isAuthenticated: true, isLoading: false, needsSetup: false,
    logout: vi.fn(), getToken: () => 'fake-token', can: () => true,
  }),
}))
vi.mock('@/contexts/SocketContext', () => {
  const socket = { on: () => {}, off: () => {} }
  return { useSocket: () => socket }
})

afterEach(cleanup)

describe('ServerConfig.tsx: every setting field has a name', () => {
  it('names the INI fields after their setting', async () => {
    vi.spyOn(serversApi, 'getResolvedActive').mockResolvedValue({ server: { id: 1, name: 'A', serverName: 'a', isRemote: false } as never })
    vi.spyOn(serversApi, 'getActive').mockResolvedValue({ server: { id: 1, isRemote: false } } as never)
    vi.spyOn(serverApi, 'getStatus').mockResolvedValue({ running: false } as never)
    vi.spyOn(serverFilesApi, 'getPaths').mockResolvedValue({ exists: { ini: true, sandbox: false, spawnpoints: false, spawnregions: false } } as never)
    vi.spyOn(serverFilesApi, 'getIni').mockResolvedValue({ settings: { PublicName: 'Mine', MaxPlayers: '16' }, path: '/a', serverName: 'a' } as never)

    render(<MemoryRouter initialEntries={['/server-config?tab=ini&search=Public']}><ServerConfig /></MemoryRouter>)

    await screen.findByDisplayValue('Mine')
    const fields = [...document.querySelectorAll<HTMLElement>('input, textarea, [role="switch"], [role="combobox"]')]
    expect(fields.length).toBeGreaterThan(2)
    for (const field of fields) expect(field).toHaveAccessibleName()

    fireEvent.click(screen.getByRole('button', { name: /^Raw$/ }))
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Server Settings' })).toBeInTheDocument())
  })
})

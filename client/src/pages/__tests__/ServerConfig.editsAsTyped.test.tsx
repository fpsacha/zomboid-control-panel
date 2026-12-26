import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ConfirmProvider } from '@/contexts/ConfirmContext'
import { makeLocalStatus } from '@/components/bridge/__tests__/deliveryFixtures'
import { panelBridgeApi, serverApi, serverFilesApi, serversApi } from '@/lib/api'
import ServerConfig from '../ServerConfig'
import en from '../../locales/en/serverconfig.json'

// What is typed or pasted into the form is what gets saved, and no button
// drops it or claims an edit it did not make.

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

const getIni = vi.spyOn(serverFilesApi, 'getIni')
const saveIni = vi.spyOn(serverFilesApi, 'saveIni')
const saveSandbox = vi.spyOn(serverFilesApi, 'saveSandbox')

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

async function renderPage(query: string, ini: Record<string, string>, sandbox?: Record<string, unknown>) {
  vi.spyOn(serversApi, 'getResolvedActive').mockResolvedValue({
    server: { id: 1, name: 'Server A', serverName: 'servera', isRemote: false } as never,
  })
  vi.spyOn(serversApi, 'getActive').mockResolvedValue({ server: { id: 1, isRemote: false } } as never)
  vi.spyOn(serverApi, 'getStatus').mockResolvedValue({ running: false } as never)
  vi.spyOn(serverFilesApi, 'getPaths').mockResolvedValue({
    exists: { ini: true, sandbox: !!sandbox, spawnpoints: false, spawnregions: false },
  } as never)
  vi.spyOn(serverFilesApi, 'getRaw').mockResolvedValue({ content: 'PVP=true', path: '/a', filename: 'servera.ini' } as never)
  vi.spyOn(serverFilesApi, 'getSandbox').mockResolvedValue({ sandbox, path: '/b', serverName: 'servera' } as never)
  vi.spyOn(serverFilesApi, 'saveAndReload').mockResolvedValue({ success: true } as never)
  vi.spyOn(panelBridgeApi, 'getDelivery').mockResolvedValue(makeLocalStatus())
  getIni.mockResolvedValue({ settings: ini, path: '/a', serverName: 'servera' } as never)
  saveIni.mockResolvedValue({ success: true } as never)
  saveSandbox.mockResolvedValue({ success: true } as never)
  render(
    <MemoryRouter initialEntries={[`/server-config?${query}`]}>
      <ConfirmProvider>
        <ServerConfig />
      </ConfirmProvider>
    </MemoryRouter>,
  )
  await waitFor(() => expect(getIni).toHaveBeenCalled())
}

async function clickSave(name: RegExp) {
  const [button] = await screen.findAllByRole('button', { name })
  await act(async () => { fireEvent.click(button) })
}

describe('ServerConfig: Additional Sandbox Settings', () => {
  const sandbox = { settings: {}, MyMod: { Rate: 2, Code: '007' } }

  async function openAdditional() {
    await renderPage('tab=sandbox', {}, sandbox)
    fireEvent.click(await screen.findByRole('button', { name: /Additional Settings/ }))
  }

  it('typing 1.5 one key at a time saves 1.5, not 15', async () => {
    await openAdditional()
    const field = await screen.findByLabelText('Rate')
    fireEvent.change(field, { target: { value: '1' } })
    fireEvent.change(field, { target: { value: '1.' } })
    expect(field).toHaveValue('1.')
    // What the browser sends next: the text on screen plus the new key.
    fireEvent.change(field, { target: { value: `${(field as HTMLInputElement).value}5` } })
    fireEvent.blur(field)
    expect(field).toHaveValue('1.5')

    await clickSave(/^save/i)
    await waitFor(() => expect(saveSandbox).toHaveBeenCalledTimes(1))
    expect(saveSandbox.mock.calls[0][0]).toEqual({ MyMod: { Rate: 1.5 } })
  })

  it('a value the file holds as text stays text', async () => {
    await openAdditional()
    fireEvent.change(await screen.findByLabelText('Code'), { target: { value: '008' } })
    await clickSave(/^save/i)
    await waitFor(() => expect(saveSandbox).toHaveBeenCalledTimes(1))
    expect(saveSandbox.mock.calls[0][0]).toEqual({ MyMod: { Code: '008' } })
  })
})

describe('ServerConfig: Server Settings text fields', () => {
  it('a mod list typed one per line is saved as a list', async () => {
    await renderPage('tab=ini&search=WorkshopItems', { WorkshopItems: '111' })
    fireEvent.change(await screen.findByDisplayValue('111'), { target: { value: '111\n222\n' } })
    await clickSave(/^save & reload$/i)
    await waitFor(() => expect(saveIni).toHaveBeenCalledWith({ WorkshopItems: '111;222' }))
  })

  it('does not cut a long value short', async () => {
    await renderPage('tab=ini&search=PublicName', { PublicName: 'Mine' })
    expect(await screen.findByDisplayValue('Mine')).not.toHaveAttribute('maxlength')
  })
})

describe('ServerConfig: Refresh with unsaved edits', () => {
  it('asks first, and keeps the edits when cancelled', async () => {
    await renderPage('tab=ini&search=PublicName', { PublicName: 'Mine' })
    fireEvent.change(await screen.findByDisplayValue('Mine'), { target: { value: 'Other' } })
    getIni.mockClear()

    fireEvent.click(screen.getByRole('button', { name: en.pageHeader.refresh }))
    expect(await screen.findByText(en.refreshConfirm.title)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByText(en.refreshConfirm.title)).not.toBeInTheDocument())
    expect(getIni).not.toHaveBeenCalled()
    expect(screen.getByDisplayValue('Other')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: en.pageHeader.refresh }))
    fireEvent.click(await screen.findByRole('button', { name: en.switchEditorConfirm.rawConfirm }))
    expect(await screen.findByDisplayValue('Mine')).toBeInTheDocument()
  })
})

describe('ServerConfig: alert buttons that edit the form', () => {
  it('are not offered while the raw editor is open', async () => {
    await renderPage('tab=ini&unresolved=GoneMod&unresolvedCause=GoneMod%7Cabsent', { DoLuaChecksum: 'true', Mods: 'GoneMod' })
    expect(await screen.findByRole('button', { name: en.iniTab.disableNow })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: en.unresolvedReview.removeAction })).toBeInTheDocument()

    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Raw' })) })
    await waitFor(() => expect(screen.queryByRole('button', { name: en.iniTab.disableNow })).not.toBeInTheDocument())
    expect(screen.queryByRole('button', { name: en.unresolvedReview.removeAction })).not.toBeInTheDocument()
    // The alert itself stays.
    expect(screen.getAllByText(en.iniTab.luaChecksumTitle).length).toBeGreaterThan(0)
  })
})

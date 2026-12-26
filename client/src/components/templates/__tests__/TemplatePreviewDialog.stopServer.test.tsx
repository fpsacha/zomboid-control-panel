import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { TemplatePreviewDialog } from '../TemplatePreviewDialog'
import { serverApi, serversApi, templatesApi, type SimTemplate } from '@/lib/api'

// "Stop the server before applying this template" came without a way to do
// it, and the state was read once: after stopping the server elsewhere, Apply
// stayed disabled until the dialog was opened again.

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ can: () => true }) }))

const template: SimTemplate = {
  schemaVersion: 1,
  meta: { id: 'tpl-1', name: 'Test Template', description: '', tags: [], pzBuild: '42' },
  sandboxVars: {}, serverIni: {}, iniExclusions: [], mods: [], map: { mapId: 'Muldraugh, KY' }, difficulty: {},
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('TemplatePreviewDialog while the server runs', () => {
  it('stops the server from the dialog, then allows Apply', async () => {
    let running = true
    vi.spyOn(serversApi, 'getResolvedActive').mockResolvedValue({ server: { id: 1, name: 'A', serverName: 'a', isRemote: false } as never })
    vi.spyOn(serverApi, 'getStatus').mockImplementation(async () => ({ running }) as never)
    const stop = vi.spyOn(serverApi, 'stop').mockImplementation(async () => { running = false; return { success: true } as never })
    vi.spyOn(templatesApi, 'preview').mockResolvedValue({
      success: true,
      diff: { serverIni: [{ key: 'X', from: '1', to: '2' }], sandboxVars: [], summary: { iniChanges: 1, sandboxChanges: 0, totalChanges: 1 } },
    } as never)

    render(<TemplatePreviewDialog template={template} canManage onClose={vi.fn()} onApplied={vi.fn()} />)

    const stopButton = await screen.findByRole('button', { name: 'Stop server' })
    expect(screen.getByText('Stop the server before applying this template.')).toBeInTheDocument()
    const apply = screen.getByRole('button', { name: 'Apply Template' })
    expect(apply).toBeDisabled()

    fireEvent.click(stopButton)
    await waitFor(() => expect(apply).not.toBeDisabled())
    expect(stop).toHaveBeenCalledTimes(1)
  })
})

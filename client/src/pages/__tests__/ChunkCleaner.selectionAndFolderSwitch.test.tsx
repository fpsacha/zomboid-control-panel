import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, createEvent, fireEvent, render, screen, waitFor } from '@testing-library/react'
import ChunkCleaner from '../ChunkCleaner'
import { chunksApi, serversApi, panelBridgeApi, mapApi } from '@/lib/api'

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u1', username: 'someone', role: 'technician', capabilities: [] },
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
    serversApi: { ...actual.serversApi, getResolvedActive: vi.fn() },
    chunksApi: { ...actual.chunksApi, getSaves: vi.fn(), getChunks: vi.fn(), getStats: vi.fn(), deleteChunks: vi.fn() },
    panelBridgeApi: { ...actual.panelBridgeApi, sendCommand: vi.fn() },
    mapApi: { ...actual.mapApi, resolve: vi.fn() },
  }
})

const WIDTH = 800
const HEIGHT = 600

// Gives the map a size, so the canvas is rendered and can take pointer events.
class SizedResizeObserver {
  constructor(private callback: ResizeObserverCallback) {}
  observe() {
    this.callback([{ contentRect: { width: WIDTH, height: HEIGHT } } as ResizeObserverEntry], this as unknown as ResizeObserver)
  }
  unobserve() {}
  disconnect() {}
}

const save = (name: string) => ({ name, modified: '2026-08-20T00:00:00.000Z', chunkCount: 1, size: 1024, sizeFormatted: '1.0 KB' })
const chunk = (x: number, y: number) => ({ file: `chunk_${x}_${y}.bin`, x, y, size: 1024, modified: '2026-08-20T00:00:00.000Z' })

function setUp({ chunks = [chunk(0, 0)], safehouses = [] as unknown[] } = {}) {
  vi.stubGlobal('ResizeObserver', SizedResizeObserver)
  vi.mocked(mapApi.resolve).mockRejectedValue(new Error('not needed for this test'))
  vi.mocked(serversApi.getResolvedActive).mockResolvedValue({ server: { id: 's1', serverName: 'Ashenwood', isActive: true } as never })
  vi.mocked(chunksApi.getSaves).mockResolvedValue({ saves: [save('Ashenwood')], debug: null })
  const xs = chunks.map((c) => c.x)
  const ys = chunks.map((c) => c.y)
  vi.mocked(chunksApi.getChunks).mockResolvedValue({
    chunks,
    bounds: { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) },
    isB42: false,
    resolvedServerId: 's1',
  })
  vi.mocked(chunksApi.getStats).mockResolvedValue({ saveName: 'Ashenwood', totalSize: 1024, totalSizeFormatted: '1.0 KB', folders: {} })
  vi.mocked(panelBridgeApi.sendCommand).mockImplementation((action: string) =>
    Promise.resolve({ success: true, data: action === 'getSafehouses' ? { safehouses } : { vehicles: [] } }) as never,
  )
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const findCanvas = async () => {
  const canvas = await waitFor(() => {
    const found = document.querySelector('canvas')
    expect(found).not.toBeNull()
    return found!
  })
  // The first fit-to-view runs a frame later and centres the chunks.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50))
  })
  return canvas
}
const deleteButton = () => screen.queryByRole('button', { name: /delete 1 chunk/i })

describe('ChunkCleaner.tsx: safehouse overlap', () => {
  it('warns for the second chunk of a safehouse that crosses a chunk border by its offset', async () => {
    // Tiles 8-11 lie in the 10-tile chunks 0 and 1; only chunk 1 is selected.
    setUp({ chunks: [chunk(1, 0)], safehouses: [{ id: 'sh', title: 'Home', owner: 'Alice', x: 8, y: 0, w: 4, h: 4 }] })
    render(<ChunkCleaner />)
    await waitFor(() => expect(panelBridgeApi.sendCommand).toHaveBeenCalledWith('getSafehouses'))
    fireEvent.click(await screen.findByRole('button', { name: /^all$/i }))
    fireEvent.click(await screen.findByRole('button', { name: /delete 1 chunk/i }))
    expect(await screen.findByText(/Alice/)).toBeInTheDocument()
  })
})

describe('ChunkCleaner.tsx: pointer selection', () => {
  it('handles a tap itself, so the browser sends no click that toggles the chunk back', async () => {
    setUp()
    render(<ChunkCleaner />)
    const canvas = await findCanvas()
    const at = { clientX: WIDTH / 2, clientY: HEIGHT / 2 }
    fireEvent.touchStart(canvas, { touches: [at] })
    const end = createEvent.touchEnd(canvas, { touches: [], changedTouches: [at] })
    fireEvent(canvas, end)
    expect(deleteButton()).toBeInTheDocument()
    expect(end.defaultPrevented).toBe(true)
    expect(canvas.style.touchAction).toBe('none')
  })

  it('keeps Shift meaning deselect when the drag leaves the map', async () => {
    setUp()
    render(<ChunkCleaner />)
    const canvas = await findCanvas()
    fireEvent.click(await screen.findByRole('button', { name: /^all$/i }))
    expect(deleteButton()).toBeInTheDocument()
    fireEvent.mouseDown(canvas, { button: 0, clientX: 1, clientY: 1, shiftKey: true })
    fireEvent.mouseMove(canvas, { clientX: WIDTH - 1, clientY: HEIGHT - 1, shiftKey: true })
    fireEvent.mouseLeave(canvas, { shiftKey: true })
    expect(deleteButton()).not.toBeInTheDocument()
  })
})

describe('ChunkCleaner.tsx: switching the data folder', () => {
  it('never scans a save of the old folder inside the new one', async () => {
    setUp()
    render(<ChunkCleaner />)
    await findCanvas()
    vi.mocked(chunksApi.getSaves).mockResolvedValue({ saves: [save('Elsewhere')], debug: null })
    const toggle = screen.getAllByRole('button').find((b) => /custom path/i.test(b.textContent ?? ''))
    if (toggle) fireEvent.click(toggle)
    fireEvent.change(await screen.findByPlaceholderText(/zomboid/i), { target: { value: 'D:\\other' } })
    fireEvent.click(screen.getByRole('button', { name: /^(apply|load|scan)/i }))
    await waitFor(() => expect(chunksApi.getChunks).toHaveBeenCalledWith('Elsewhere', 'D:\\other', expect.any(String)))
    expect(vi.mocked(chunksApi.getChunks).mock.calls.filter(([name, folder]) => name === 'Ashenwood' && folder)).toEqual([])
  })
})

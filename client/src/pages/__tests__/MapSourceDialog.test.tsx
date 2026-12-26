import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ApiError, mapApi, type MapSource } from '@/lib/api'
import { MapSourceDialog } from '../MapSourceDialog'

const toast = vi.fn()
vi.mock('@/components/ui/use-toast', () => ({ useToast: () => ({ toast, dismiss: vi.fn(), toasts: [] }) }))
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return { ...actual, mapApi: { ...actual.mapApi, saveSource: vi.fn(), sourceFolders: vi.fn() } }
})

const save = vi.mocked(mapApi.saveSource)
const vanilla: MapSource = { serverId: 7, kind: 'vanilla', vanillaWorld: false }
const show = () => {
  const props = { onOpenChange: vi.fn(), onSaved: vi.fn() }
  render(<MapSourceDialog open source={vanilla} {...props} />)
  return props
}
const button = () => screen.getByRole('button', { name: 'Save map' })
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

describe('MapSourceDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(mapApi.sourceFolders).mockResolvedValue({ path: '/data/custom-maps', folders: [] })
  })

  it('saves a map from a website for the server it was opened for, once it has a credit', async () => {
    save.mockResolvedValue({ ...vanilla, kind: 'url' })
    const props = show()
    fireEvent.click(screen.getByRole('radio', { name: 'pzmap2dzi map on a website' }))
    type('Address of the map', ' https://maps.example/usa/ ')
    expect(button()).toBeDisabled()
    type('Map made by', 'Someone')
    fireEvent.click(button())
    await waitFor(() => expect(props.onSaved).toHaveBeenCalled())
    expect(save).toHaveBeenCalledWith({ serverId: 7, kind: 'url', url: 'https://maps.example/usa/', credit: 'Someone' })
    expect(props.onOpenChange).toHaveBeenCalledWith(false)
  })

  it('stays open and says why the panel refused', async () => {
    save.mockRejectedValue(new ApiError('nope', { status: 400, code: 'MAP_SOURCE_PRIVATE_ADDRESS' }))
    const props = show()
    fireEvent.click(screen.getByRole('radio', { name: 'Squares only' }))
    fireEvent.click(button())
    expect(await screen.findByRole('alert')).toHaveTextContent('private or local network')
    expect(props.onSaved).not.toHaveBeenCalled()
    expect(props.onOpenChange).not.toHaveBeenCalled()
  })

  it('says where to put a map when the folder has none', async () => {
    show()
    fireEvent.click(screen.getByRole('radio', { name: "pzmap2dzi map on the panel's computer" }))
    expect(await screen.findByText(/\/data\/custom-maps/)).toBeInTheDocument()
    expect(screen.getByText('There is no map in that folder yet.')).toBeInTheDocument()
    expect(button()).toBeDisabled()
  })
})

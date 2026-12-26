import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import enShell from '@/locales/en/shell.json'
import { AppTextsGate } from '../AppTextsGate'

const texts = vi.hoisted(() => ({
  ready: false,
  inUse: [] as boolean[],
  load: vi.fn<() => Promise<void>>(),
}))

vi.mock('@/i18n', async () => ({
  ...(await vi.importActual<typeof import('@/i18n')>('@/i18n')),
  appTextsReady: () => texts.ready,
  loadAppTexts: () => texts.load(),
  setAppTextsInUse: (inUse: boolean) => { texts.inUse.push(inUse) },
}))

const show = () => render(<AppTextsGate loading={<p>booting</p>}><p>the panel</p></AppTextsGate>)

beforeEach(() => {
  texts.ready = false
  texts.inUse = []
  texts.load.mockReset()
})
afterEach(cleanup)

describe('AppTextsGate', () => {
  it('shows the panel at once when its texts are loaded', () => {
    texts.ready = true
    show()
    expect(screen.getByText('the panel')).toBeInTheDocument()
    expect(texts.load).not.toHaveBeenCalled()
  })

  it('shows the loading screen until they arrive', async () => {
    let arrive = () => {}
    texts.load.mockReturnValue(new Promise((resolve) => { arrive = resolve }))
    show()
    expect(screen.getByText('booting')).toBeInTheDocument()
    expect(screen.queryByText('the panel')).not.toBeInTheDocument()
    await act(async () => { texts.ready = true; arrive() })
    expect(screen.getByText('the panel')).toBeInTheDocument()
  })

  it('says so when they cannot be downloaded, and tries again on request', async () => {
    texts.load.mockRejectedValueOnce(new Error('offline'))
    show()
    expect(await screen.findByRole('alert')).toHaveTextContent(enShell.textsLoad.panelFailedTitle)
    expect(texts.load).toHaveBeenCalledTimes(1)
    texts.load.mockImplementation(async () => { texts.ready = true })
    fireEvent.click(screen.getByRole('button', { name: enShell.authSession.retry }))
    expect(await screen.findByText('the panel')).toBeInTheDocument()
  })

  it('has language switches wait for its texts only while it is on screen', () => {
    texts.ready = true
    show().unmount()
    expect(texts.inUse).toEqual([true, false])
  })
})

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { DockerUpdateProgress } from '../DockerUpdateProgress'
import type { DockerUpdateProgress as Progress } from '@/lib/api'

// An all-in-one update runs for minutes in the background, and one that was
// rolled back used to leave no trace in the panel at all.

const onOpenDashboard = vi.fn()
const show = (update: Progress) =>
  render(<DockerUpdateProgress update={update} appliedAt="today" onOpenDashboard={onOpenDashboard} />)

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('DockerUpdateProgress', () => {
  it.each(['downloading', 'pulling', 'building'] as const)('while %s: says that nothing is stopped yet', (phase) => {
    show({ state: 'running', version: '2.0.0', phase })
    expect(screen.getByRole('status')).toHaveTextContent('Updating to v2.0.0')
    expect(screen.getByText(/The panel and the game server keep running/)).toBeInTheDocument()
  })

  it('tells the stop and the swap apart', () => {
    const { rerender } = show({ state: 'running', version: '2.0.0', phase: 'stopping' })
    expect(screen.getByText(/stopping the game server/)).toBeInTheDocument()
    rerender(<DockerUpdateProgress update={{ state: 'running', version: '2.0.0', phase: 'swapping' }} appliedAt="" onOpenDashboard={onOpenDashboard} />)
    expect(screen.getByText(/Replacing the panel container/)).toBeInTheDocument()
  })

  it('a failed build: the reason, and no detour to the Dashboard', () => {
    show({ state: 'failed', version: '2.0.0', error: 'docker exited with 1: no space left' })
    expect(screen.getByRole('alert')).toHaveTextContent('The update to v2.0.0 was not applied')
    expect(screen.getByText(/no space left/)).toBeInTheDocument()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('a world that could not be saved: the translated refusal, and the Dashboard', () => {
    show({ state: 'failed', version: '2.0.0', error: 'raw', code: 'save_failed', params: { reason: 'timeout' } })
    expect(screen.getByText(/The world could not be saved \(timeout\)/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Open Dashboard' }))
    expect(onOpenDashboard).toHaveBeenCalledTimes(1)
  })

  it('says so when the game server was left stopped', () => {
    show({ state: 'failed', version: '2.0.0', error: 'x', serverStopped: true })
    expect(screen.getByText(/The game server was stopped for the update/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open Dashboard' })).toBeInTheDocument()
  })

  it('a finished update', () => {
    show({ state: 'success', version: '2.0.0' })
    expect(screen.getByText(/now running v2\.0\.0 \(applied today\)/)).toBeInTheDocument()
  })
})

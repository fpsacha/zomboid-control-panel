import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { ComponentType } from 'react'
import { TooltipProvider } from '@/components/ui/tooltip'
import Backups from '../Backups'
import Mods from '../Mods'
import Players from '../Players'
import Scheduler from '../Scheduler'
import backups from '../../locales/en/backups.json'
import mods from '../../locales/en/mods.json'
import players from '../../locales/en/players.json'
import scheduler from '../../locales/en/scheduler.json'

// When the panel can't be read, these pages showed the error and, right below
// it, the empty state of a list nobody had seen: "0 backups, last backup
// never", "No scheduled tasks", "Add Workshop mods to start managing them".

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u1', username: 'someone', role: 'admin', capabilities: [] },
    authEnabled: true, isAuthenticated: true, isLoading: false, needsSetup: false,
    logout: vi.fn(), getToken: () => 'fake-token', can: () => true,
  }),
}))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

async function renderWithDeadBackend(Page: ComponentType) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'boom' }), {
    status: 500, headers: { 'content-type': 'application/json' },
  })))
  vi.useFakeTimers({ shouldAdvanceTime: true })
  render(<MemoryRouter><TooltipProvider><Page /></TooltipProvider></MemoryRouter>)
  await act(async () => { await vi.advanceTimersByTimeAsync(20_000) })
}

describe('a list that failed to load is not called empty', () => {
  it.each([
    ['Backups', Backups as ComponentType, backups.alerts.loadErrorTitle, [backups.mainCard.emptyTitle, backups.statusCards.totalBackups]],
    ['Scheduler', Scheduler as ComponentType, scheduler.fetchError.title, [scheduler.scheduledTasks.emptyTitle, scheduler.statusTiles.activeTasks]],
    ['Mods', Mods as ComponentType, mods.fetchError.title, [mods.installedTab.emptyTitle, '0 on server', '0 in config']],
    ['Players', Players as ComponentType, players.errorBanner.title, [players.roster.onlineEmptyTitle]],
  ])('%s', async (_name, Page, errorTitle, emptyClaims) => {
    await renderWithDeadBackend(Page)
    expect((await screen.findAllByText(errorTitle)).length).toBeGreaterThan(0)
    for (const claim of emptyClaims) expect(screen.queryByText(claim)).not.toBeInTheDocument()
  })
})

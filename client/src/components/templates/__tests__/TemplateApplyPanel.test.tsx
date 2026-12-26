import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  TemplateApplyFooter, TemplateApplyOutcome, TemplateApplyScope, TemplateApplyWarning,
} from '../TemplateApplyPanel'

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ can: () => true }) }))

const scopeProps = {
  scopeIni: true,
  scopeSandbox: true,
  onScopeIniChange: vi.fn(),
  onScopeSandboxChange: vi.fn(),
  canManage: true,
  applied: false,
}

const footerProps = {
  scopeIni: true,
  scopeSandbox: true,
  applying: false,
  applied: false,
  canManage: true,
  canApply: true,
  onApply: vi.fn(),
  onClose: vi.fn(),
}

describe('TemplateApplyFooter', () => {
  it.each([true, null])('disables apply when running state is %s', (running) => {
    render(<TemplateApplyFooter {...footerProps} running={running} />)

    const applyButton = screen.getByRole('button', { name: 'Apply Template' })
    expect(applyButton).toBeDisabled()
    fireEvent.click(applyButton)
    expect(footerProps.onApply).not.toHaveBeenCalled()
  })

  it('enables apply only when the server is verified stopped', () => {
    render(<TemplateApplyFooter {...footerProps} running={false} />)

    expect(screen.getByRole('button', { name: 'Apply Template' })).toBeEnabled()
  })

  it('disables apply when neither scope is selected', () => {
    render(<TemplateApplyFooter {...footerProps} running={false} scopeIni={false} scopeSandbox={false} />)

    expect(screen.getByRole('button', { name: 'Apply Template' })).toBeDisabled()
  })

  it('goes away once the template has been applied', () => {
    const { container } = render(<TemplateApplyFooter {...footerProps} running={false} applied />)

    expect(container).toBeEmptyDOMElement()
  })
})

describe('TemplateApplyWarning', () => {
  it.each([
    [true, 'Server is running'],
    [null, 'Server state unavailable'],
  ] as const)('explains why Apply is disabled when running is %s', (running, title) => {
    render(<TemplateApplyWarning running={running} canManage applied={false} onStopped={vi.fn()} />)
    expect(screen.getByText(title)).toBeInTheDocument()
  })

  it('says nothing once the server is confirmed stopped, or after applying', () => {
    const { container } = render(
      <>
        <TemplateApplyWarning running={false} canManage applied={false} onStopped={vi.fn()} />
        <TemplateApplyWarning running applied canManage onStopped={vi.fn()} />
      </>,
    )
    expect(container).toBeEmptyDOMElement()
  })
})

describe('TemplateApplyScope', () => {
  it('offers both scopes', () => {
    render(<TemplateApplyScope {...scopeProps} />)
    expect(screen.getByRole('checkbox', { name: 'Apply sandbox changes' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Apply server.ini changes' })).toBeChecked()
  })
})

describe('TemplateApplyOutcome', () => {
  it('shows the failure of the last Apply', () => {
    render(<TemplateApplyOutcome applyError="Disk full" applyResult={null} canManage />)
    expect(screen.getByText('Apply Failed')).toBeInTheDocument()
    expect(screen.getByText('Disk full')).toBeInTheDocument()
  })

  it.each([
    [{ appliedKeys: ['PVP'], skippedKeys: [] }, 'Template partly applied', true],
    [null, 'Template not applied', false],
  ])('does not call it applied when the sandbox part was left out (ini: %j)', (ini, title, restartNote) => {
    render(
      <TemplateApplyOutcome
        applyError={null}
        applyResult={{ success: true, ini, sandbox: { skipped: true, reason: 'SandboxVars.lua not found' }, backups: [] }}
        canManage
      />,
    )
    expect(screen.queryByText('Template Applied')).not.toBeInTheDocument()
    expect(screen.getByText(title)).toBeInTheDocument()
    expect(screen.getByText('Sandbox settings were not applied: SandboxVars.lua not found')).toBeInTheDocument()
    expect(screen.queryByText(/next time the server restarts/) !== null).toBe(restartNote)
  })

  it('says applied when both parts went in', () => {
    render(
      <TemplateApplyOutcome
        applyError={null}
        applyResult={{ success: true, ini: { appliedKeys: ['PVP'], skippedKeys: [] }, sandbox: { applied: ['settings.Zombies'], skipped: [] }, backups: [] } as never}
        canManage
      />,
    )
    expect(screen.getByText('Template Applied')).toBeInTheDocument()
  })

  it('shows nothing before an Apply', () => {
    const { container } = render(<TemplateApplyOutcome applyError={null} applyResult={null} canManage />)
    expect(container).toBeEmptyDOMElement()
  })
})

describe('viewers', () => {
  it('get no mutation controls', () => {
    const { container } = render(
      <>
        <TemplateApplyWarning running canManage={false} applied={false} />
        <TemplateApplyScope {...scopeProps} canManage={false} />
        <TemplateApplyOutcome applyError="x" applyResult={null} canManage={false} />
        <TemplateApplyFooter {...footerProps} running={false} canManage={false} />
      </>,
    )

    expect(container).toBeEmptyDOMElement()
  })
})

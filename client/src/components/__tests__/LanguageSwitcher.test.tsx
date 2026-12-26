import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { LanguageSwitcher } from '../LanguageSwitcher'
import { Toaster } from '../ui/toaster'
import i18n, { LANGUAGE_STORAGE_KEY, setLanguage } from '@/i18n'

vi.mock('@/i18n', async () => {
  const actual = await vi.importActual<typeof import('@/i18n')>('@/i18n')
  return { ...actual, setLanguage: vi.fn(actual.setLanguage) }
})

beforeEach(() => {
  localStorage.clear()
  void i18n.changeLanguage('en')
})
afterEach(() => {
  localStorage.clear()
  void i18n.changeLanguage('en')
})

describe('LanguageSwitcher', () => {
  it("shows the active language's own native name on the trigger", () => {
    render(<LanguageSwitcher />)
    expect(screen.getByText('English')).toBeInTheDocument()
  })

  it('lists every registered language by its native name, including accented ones, when opened', () => {
    render(<LanguageSwitcher />)
    fireEvent.pointerDown(screen.getByRole('button'), { button: 0, ctrlKey: false })
    expect(screen.getByText('Français')).toBeInTheDocument()
  })

  it('offers the translated Haitian Creole (ht) entry', () => {
    render(<LanguageSwitcher />)
    fireEvent.pointerDown(screen.getByRole('button'), { button: 0, ctrlKey: false })
    expect(screen.getByText('Français')).toBeInTheDocument()
    expect(screen.getByText('Kreyòl ayisyen')).toBeInTheDocument()
  })

  it('offers Brazilian Portuguese (pt-BR) and switches to it', () => {
    render(<LanguageSwitcher />)
    fireEvent.pointerDown(screen.getByRole('button'), { button: 0, ctrlKey: false })
    fireEvent.click(screen.getByText('Português (Brasil)'))

    expect(i18n.language).toBe('pt-BR')
    expect(localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe('pt-BR')
  })

  it('picking a language actually switches i18n and persists the choice', () => {
    render(<LanguageSwitcher />)
    fireEvent.pointerDown(screen.getByRole('button'), { button: 0, ctrlKey: false })
    fireEvent.click(screen.getByText('Français'))

    expect(i18n.language).toBe('fr')
    expect(localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe('fr')
  })

  it('re-renders the trigger with the new native name after switching', async () => {
    render(<LanguageSwitcher />)
    fireEvent.pointerDown(screen.getByRole('button'), { button: 0, ctrlKey: false })
    fireEvent.click(screen.getByText('Français'))

    expect(await screen.findByText('Français', { selector: 'span' })).toBeInTheDocument()
  })

  it('says so when the language could not be downloaded, and stays as it was', async () => {
    vi.mocked(setLanguage).mockResolvedValueOnce(false)
    render(<><LanguageSwitcher /><Toaster /></>)
    fireEvent.pointerDown(screen.getByRole('button'), { button: 0, ctrlKey: false })
    fireEvent.click(screen.getByText('Français'))

    expect(await screen.findByText('Could not load Français')).toBeInTheDocument()
    expect(screen.getByText('English')).toBeInTheDocument()
    expect(document.querySelector('[aria-busy=true]')).toBeNull()
  })
})

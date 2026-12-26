import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TextTier } from '../bootNamespaces'

// The app's side of the downloads (../index.ts): one language at a time,
// English when a download fails, and a later retry. Every other test has all
// languages loaded from the start, so this one replaces the file source.

const { online, asked } = vi.hoisted(() => ({
  online: { value: true, broken: new Set<string>(), hold: null as Promise<void> | null },
  asked: [] as string[],
}))

vi.mock('./localeFiles.fromDisk', () => ({
  preloadedLocales: {},
  fetchLocaleBundle: async (code: string, tier: TextTier) => {
    asked.push(`${code}/${tier}`)
    if (online.hold) await online.hold
    if (!online.value || online.broken.has(`${code}/${tier}`)) throw new Error('offline')
    return tier === 'boot' ? { shell: { hello: `hello ${code}` } } : { mods: { title: `mods ${code}` } }
  },
}))

async function start(language: string) {
  localStorage.setItem('zcp-language', language)
  vi.resetModules()
  // A fresh i18next too: test-setup.ts already filled the shared one.
  const { default: shared } = await vi.importActual<typeof import('i18next')>('i18next')
  vi.doMock('i18next', () => ({ default: shared.createInstance() }))
  const i18nModule = await import('@/i18n')
  return { ...i18nModule, i18n: i18nModule.default }
}

beforeEach(() => {
  vi.useFakeTimers()
  asked.length = 0
  online.value = true
  online.broken.clear()
  online.hold = null
})

afterEach(() => {
  vi.useRealTimers()
  localStorage.clear()
})

describe('starting up', () => {
  it('downloads only the active language, and only its first part', async () => {
    const { loadBootTexts, i18n } = await start('fr')
    await loadBootTexts()
    expect(asked).toEqual(['fr/boot'])
    expect(i18n.t('shell:hello')).toBe('hello fr')
  })

  it('shows English, left to right, when the language cannot be downloaded, and switches once it can', async () => {
    const { loadBootTexts, i18n } = await start('ar')
    online.broken.add('ar/boot')
    await loadBootTexts()
    expect(i18n.language).toBe('en')
    expect(document.documentElement.dir).toBe('ltr')
    expect(i18n.t('shell:hello')).toBe('hello en')
    expect(localStorage.getItem('zcp-language')).toBe('ar')

    online.broken.clear()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(i18n.language).toBe('ar')
    expect(document.documentElement.dir).toBe('rtl')
    expect(i18n.t('shell:hello')).toBe('hello ar')
  })

  it('tries again as soon as the network is back, however long that took', async () => {
    const { loadBootTexts, i18n } = await start('fr')
    online.broken.add('fr/boot')
    await loadBootTexts()
    await vi.advanceTimersByTimeAsync(3_600_000)
    expect(i18n.language).toBe('en')
    online.broken.clear()
    window.dispatchEvent(new Event('online'))
    await vi.advanceTimersByTimeAsync(0)
    expect(i18n.language).toBe('fr')
  })

  it('reports the failure when not even English can be downloaded', async () => {
    const { loadBootTexts } = await start('fr')
    online.value = false
    await expect(loadBootTexts()).rejects.toThrow('offline')
  })
})

describe('the rest of the texts', () => {
  it('uses English for them only after their own download failed, then replaces it', async () => {
    const { loadBootTexts, loadAppTexts, appTextsReady, i18n } = await start('fr')
    await loadBootTexts()
    online.broken.add('fr/app')
    expect(appTextsReady('fr')).toBe(false)
    await loadAppTexts()
    expect(appTextsReady('fr')).toBe(true)
    expect(i18n.t('mods:title')).toBe('mods en')

    online.broken.clear()
    const rerender = vi.fn()
    i18n.on('languageChanged', rerender)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(i18n.t('mods:title')).toBe('mods fr')
    expect(rerender).toHaveBeenCalledWith('fr')
  })

  it('is not ready just because English happens to be loaded', async () => {
    const { loadBootTexts, loadAppTexts, setLanguage, appTextsReady } = await start('en')
    await loadBootTexts()
    await loadAppTexts()
    let release = () => {}
    online.hold = new Promise((resolve) => { release = resolve })
    const switching = setLanguage('fr')
    expect(appTextsReady('fr')).toBe(false)
    release()
    await switching
  })
})

describe('switching language', () => {
  it('keeps the old language until the new one is complete', async () => {
    const { loadBootTexts, loadAppTexts, setAppTextsInUse, setLanguage, i18n } = await start('en')
    await loadBootTexts()
    setAppTextsInUse(true)
    await loadAppTexts()
    let release = () => {}
    online.hold = new Promise((resolve) => { release = resolve })
    const switching = setLanguage('de')
    await vi.advanceTimersByTimeAsync(0)
    expect(i18n.language).toBe('en')
    release()
    expect(await switching).toBe(true)
    expect(i18n.language).toBe('de')
    expect([i18n.t('shell:hello'), i18n.t('mods:title')]).toEqual(['hello de', 'mods de'])
    expect(localStorage.getItem('zcp-language')).toBe('de')
  })

  it('changes nothing when the download fails, and works on the next try', async () => {
    const { loadBootTexts, setLanguage, i18n } = await start('en')
    await loadBootTexts()
    online.value = false
    expect(await setLanguage('uk')).toBe(false)
    expect(i18n.language).toBe('en')
    expect(localStorage.getItem('zcp-language')).toBe('en')
    online.value = true
    expect(await setLanguage('uk')).toBe(true)
    expect(i18n.language).toBe('uk')
  })

  it('ends on the last pick when two are made quickly', async () => {
    const { loadBootTexts, setLanguage, i18n } = await start('en')
    await loadBootTexts()
    let release = () => {}
    online.hold = new Promise((resolve) => { release = resolve })
    const first = setLanguage('es')
    online.hold = null
    expect(await setLanguage('fr')).toBe(true)
    release()
    expect(await first).toBe(true)
    expect(i18n.language).toBe('fr')
  })

  it('waits for both parts when someone signs in during the download', async () => {
    const { loadBootTexts, setAppTextsInUse, setLanguage, i18n } = await start('en')
    await loadBootTexts()
    let release = () => {}
    online.hold = new Promise((resolve) => { release = resolve })
    const switching = setLanguage('fr')
    setAppTextsInUse(true)
    release()
    await switching
    expect(i18n.t('mods:title')).toBe('mods fr')
  })
})

import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { detectInitialLanguage, LANGUAGES, LANGUAGE_STORAGE_KEY } from '@/i18n'
import { checkFirstLoad, type BuiltChunk } from '../../../vite/localeBundles'

const chunk = (fileName: string, over: Partial<BuiltChunk> = {}): BuiltChunk => ({
  fileName, isEntry: false, imports: [], bytes: 1000, moduleIds: [], ...over,
})

describe('the build check on the first load', () => {
  const entry = chunk('index.js', { isEntry: true, imports: ['shell.js'] })

  it('accepts chunks that only a page imports, whatever their size', () => {
    const chunks = [entry, chunk('shell.js'), chunk('charts.js', { bytes: 5e6, moduleIds: ['C:\\p\\node_modules\\recharts\\x.js'] })]
    expect(checkFirstLoad(chunks)).toEqual([])
  })

  it('refuses the chart library anywhere in the static imports', () => {
    const chunks = [entry, chunk('shell.js', { imports: ['charts.js'] }), chunk('charts.js', { moduleIds: ['/p/node_modules/d3-scale/x.js'] })]
    expect(checkFirstLoad(chunks).join()).toContain('charts.js brings the chart library')
  })

  it('refuses translations in any JavaScript', () => {
    const chunks = [entry, chunk('shell.js'), chunk('Mods.js', { moduleIds: ['C:\\p\\client\\src\\locales\\fr\\mods.json'] })]
    expect(checkFirstLoad(chunks).join()).toContain('Mods.js contains translations')
  })

  it('refuses a first load over the budget, and a check that found no entry', () => {
    expect(checkFirstLoad([entry, chunk('shell.js', { bytes: 700_000 })], 700).join()).toContain('701 KB')
    expect(checkFirstLoad([chunk('shell.js')]).join()).toContain('no entry chunk')
  })
})

// index.html starts the first texts' download before any JavaScript runs, by
// its own short copy of the language detection.
describe("index.html's early download", () => {
  const html = fs.readFileSync(path.resolve(process.env.ZCP_LOCALES_DIR!, '../../index.html'), 'utf8')
  const urls = Object.fromEntries(LANGUAGES.map(({ code }) => [code, `/${code}.json`]))
  const script = html.match(/<script>([\s\S]*?)<\/script>/)![1].replace('/*LOCALE_BOOT_FILES*/{}', JSON.stringify(urls))

  afterEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
    document.head.querySelectorAll('link[rel=preload]').forEach((link) => link.remove())
  })

  it.each([
    ['en-US', null], ['fr-FR', null], ['de', null], ['pt-PT', null], ['pt', null], ['zh', null], ['zh-HK', null],
    ['zh-Hant-TW', null], ['zh-Hans-CN', null], ['ar-EG', null], ['uk-UA', null], ['ht-HT', null], ['ja-JP', null],
    ['en-US', 'ar'], ['fr-FR', 'zh-TW'], ['de-DE', 'no-such-language'],
  ])('browser %s, saved %s: fetches the language the app will pick', (browser, saved) => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue(browser)
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue([browser])
    if (saved) localStorage.setItem(LANGUAGE_STORAGE_KEY, saved)
    new Function(script)()
    const link = document.head.querySelector('link[rel=preload]')
    expect(link?.getAttribute('href')).toBe(`/${detectInitialLanguage()}.json`)
  })
})

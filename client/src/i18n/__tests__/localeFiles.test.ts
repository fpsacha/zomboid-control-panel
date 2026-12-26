import path from 'node:path'
import { describe, expect, it } from 'vitest'
// Not './localeFiles': vite.config.ts's test alias rewrites only that exact
// specifier, so this import gets the module the app ships.
import { localeFileUrls, preloadedLocales as preloadedInTheApp } from '@/i18n/localeFiles'
import { TEXT_TIERS } from '@/i18n/bootNamespaces'
import { LANGUAGES } from '@/i18n/languages'
import { readLocaleBundle } from '../../../vite/localeBundles'
import { preloadedLocales as fromDisk } from './localeFiles.fromDisk'

// Every other test gets its texts from localeFiles.fromDisk.ts, so without
// this one a namespace lost by vite/localeBundles.ts would ship an app with
// missing translations while the whole suite stayed green.
describe('locale files', () => {
  const localesDir = path.resolve(process.env.ZCP_LOCALES_DIR!)

  it.each(Object.keys(fromDisk))('%s: the two downloads together hold exactly what the tests read', (code) => {
    const [boot, app] = TEXT_TIERS.map((tier) => readLocaleBundle(localesDir, code, tier))
    expect(Object.keys(boot).filter((namespace) => namespace in app)).toEqual([])
    expect({ ...boot, ...app }).toEqual(fromDisk[code])
  })

  it('gives the app an address for every part of every language, and nothing preloaded', () => {
    expect(Object.keys(localeFileUrls).sort()).toEqual(LANGUAGES.map((language) => language.code).sort())
    const urls = Object.values(localeFileUrls).flatMap((parts) => TEXT_TIERS.map((tier) => parts[tier]))
    expect(urls.every(Boolean)).toBe(true)
    expect(new Set(urls).size).toBe(LANGUAGES.length * TEXT_TIERS.length)
    expect(preloadedInTheApp).toEqual({})
  })
})

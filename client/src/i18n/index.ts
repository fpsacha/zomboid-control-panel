import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import { LANGUAGE_CODES, SOURCE_LANGUAGE, isRTL } from './languages'
import { TEXT_TIERS, type TextTier } from './bootNamespaces'
import { fetchLocaleBundle, preloadedLocales, type LocaleBundle } from './localeFiles'

export { LANGUAGES, OFFERED_LANGUAGES, SOURCE_LANGUAGE, LANGUAGE_CODES, isRTL, directionOf } from './languages'
export type { LanguageDef } from './languages'
export type SupportedLanguage = string

export const LANGUAGE_STORAGE_KEY = 'zcp-language'

function isSupportedLanguage(value: string | null | undefined): value is SupportedLanguage {
  return !!value && LANGUAGE_CODES.includes(value)
}

function mapBrowserLanguage(raw: string | null | undefined): SupportedLanguage | null {
  if (!raw) return null
  const tag = raw.trim().replace(/_/g, '-')
  const lower = tag.toLowerCase()
  if (isSupportedLanguage(tag)) return tag
  if (
    lower.startsWith('zh-hant') ||
    lower.startsWith('zh-tw') ||
    lower.startsWith('zh-hk') ||
    lower.startsWith('zh-mo')
  ) {
    return 'zh-TW'
  }
  if (
    lower.startsWith('zh-hans') ||
    lower.startsWith('zh-cn') ||
    lower.startsWith('zh-sg')
  ) {
    return 'zh-CN'
  }
  // Portuguese: pt-BR is the only Portuguese locale, so every Portuguese tag
  // resolves to it -- bare pt, pt-PT, the African variants (pt-AO, pt-MZ,
  // ...), and any casing of pt-br (the exact match above is case-sensitive).
  // This has to live here in the first pass, like zh-* above, rather than be
  // left to the bare-subtag fallback in detectInitialLanguage(): that
  // fallback only accepts a bare subtag that is itself a registered code,
  // and 'pt' is not one (the row is 'pt-BR'), so a browser reporting
  // ['pt-PT', 'pt', 'en-US', 'en'] would reach 'en' first and land on
  // English. A tag that merely starts with the letters "pt" (another
  // language's 3-letter code) is not Portuguese, hence the exact 'pt' /
  // 'pt-' match. Checked against the offered list so a pt-BR row flagged
  // hidden again is still honoured (see LanguageDef.hidden).
  if (lower === 'pt' || lower.startsWith('pt-')) {
    return isSupportedLanguage('pt-BR') ? 'pt-BR' : null
  }
  return null
}

// Bare primary subtag (fr-FR -> fr, zh-Hant-TW -> zh), lowercased.
function bareSubtag(raw: string): string {
  return raw.trim().replace(/_/g, '-').split('-')[0].toLowerCase()
}

export function detectInitialLanguage(): SupportedLanguage {
  try {
    const stored = localStorage.getItem(LANGUAGE_STORAGE_KEY)
    if (isSupportedLanguage(stored)) return stored
  } catch {
    // localStorage unavailable (privacy mode, disabled storage) — fall through
  }
  const candidates = [
    navigator.language,
    ...(Array.isArray(navigator.languages) ? navigator.languages : []),
  ]
  for (const raw of candidates) {
    const mapped = mapBrowserLanguage(raw)
    if (mapped) return mapped
  }
  // Second pass, bare-subtag fallback: mapBrowserLanguage() above only
  // exact-matches a full tag or special-cases zh-* and pt-*, so a browser reporting
  // a region-qualified tag with no exact/zh match (fr-FR, de-DE, es-ES,
  // ht-HT, or a real ar-PS/ar-EG/ar-SA once Arabic is registered -- see
  // rtl-and-new-languages) fell straight through to English. This restores
  // the pre-4666849b prefix-match behaviour, but as a FALLBACK layer run
  // only after every candidate has already had its shot at an exact/zh
  // match, so the newer, more specific behaviour still wins whenever it
  // applies -- fixes the fr-FR/de-DE/es-ES/ht-HT regression without
  // reverting the Chinese fix that was the actual point of that rewrite.
  for (const raw of candidates) {
    const bare = bareSubtag(raw)
    if (isSupportedLanguage(bare)) return bare
  }
  return SOURCE_LANGUAGE
}

// Keeps <html dir>/<html lang> in sync with the active language -- on
// first load AND on every runtime switch (the switcher is a live control,
// not a boot-time setting). Applied synchronously before i18next's own
// init resolves so the very first paint is already correct rather than
// flashing ltr and then flipping; the 'languageChanged' subscription below
// covers every change after that, including setLanguage()'s own
// i18n.changeLanguage() call. For all seven languages registered today
// this is a no-op every time (isRTL() is false for all of them) -- there is no
// RTL row in LANGUAGES yet.
function applyDocumentDirection(lang: string): void {
  document.documentElement.dir = isRTL(lang) ? 'rtl' : 'ltr'
  document.documentElement.lang = lang
}

const initialLanguage = detectInitialLanguage()
applyDocumentDirection(initialLanguage)

// Only the active language is downloaded, in two parts (bootNamespaces.ts).
// English is not fetched next to it: localeParity.test.ts fails on any key a
// language lacks, so there is nothing for it to fill in. It is the fallback
// for a language whose download failed.
i18n.use(initReactI18next).init({
  resources: { ...preloadedLocales }, // i18next adds to this object
  lng: initialLanguage,
  fallbackLng: SOURCE_LANGUAGE,
  defaultNS: 'shell',
  interpolation: { escapeValue: false }, // React already escapes interpolated values
  returnEmptyString: false,
})

i18n.on('languageChanged', applyDocumentDirection)

type TextsKey = `${string}/${TextTier}`
const loadedTexts = new Set<TextsKey>(
  Object.keys(preloadedLocales).flatMap((code) => TEXT_TIERS.map((tier): TextsKey => `${code}/${tier}`)),
)
const failedTexts = new Set<TextsKey>()
const pendingTexts = new Map<TextsKey, Promise<void>>()

function addTexts(code: string, bundle: LocaleBundle): void {
  for (const [namespace, texts] of Object.entries(bundle)) {
    i18n.addResourceBundle(code, namespace, texts, false, true, { silent: true, skipCopy: true })
  }
}

function loadTexts(code: string, tier: TextTier): Promise<void> {
  const key: TextsKey = `${code}/${tier}`
  if (loadedTexts.has(key)) return Promise.resolve()
  const pending = pendingTexts.get(key)
  if (pending) return pending
  const load = fetchLocaleBundle(code, tier)
    .then(
      (bundle) => {
        addTexts(code, bundle)
        loadedTexts.add(key)
        failedTexts.delete(key)
      },
      (error) => {
        failedTexts.add(key)
        throw error
      },
    )
    .finally(() => pendingTexts.delete(key))
  pendingTexts.set(key, load)
  return load
}

// Whether the signed-in part of the panel is on screen (AppTextsGate).
// While it is, a language switch waits for both parts, so no page flashes
// raw keys.
let appTextsInUse = false
export function setAppTextsInUse(inUse: boolean): void {
  appTextsInUse = inUse
}

const tiersInUse = (): readonly TextTier[] => (appTextsInUse ? TEXT_TIERS : ['boot'])
const isLoaded = (code: string, tiers: readonly TextTier[]) => tiers.every((tier) => loadedTexts.has(`${code}/${tier}`))

async function loadLanguage(code: string, tiersNeeded = tiersInUse): Promise<void> {
  // Checked again after the wait: signing in meanwhile needs the second part.
  while (!isLoaded(code, tiersNeeded())) {
    await Promise.all(tiersNeeded().map((tier) => loadTexts(code, tier)))
  }
}

/**
 * Loads what the first screen needs. A language that fails to download is
 * replaced by English, and tried again in the background. Rejects only when
 * English fails too.
 */
export async function loadBootTexts(): Promise<void> {
  const wanted = getCurrentLanguage()
  try {
    await loadTexts(wanted, 'boot')
  } catch (error) {
    if (wanted === SOURCE_LANGUAGE) throw error
    await loadTexts(SOURCE_LANGUAGE, 'boot')
    // Really switch, rather than lean on fallbackLng: Arabic's right-to-left
    // layout would otherwise stay around English texts.
    await i18n.changeLanguage(SOURCE_LANGUAGE)
    recoverLanguage(wanted, tiersInUse)
  }
}

/** Loads the rest of the current language, with the same English fallback. */
export async function loadAppTexts(): Promise<void> {
  const wanted = getCurrentLanguage()
  try {
    await loadTexts(wanted, 'app')
  } catch (error) {
    if (wanted === SOURCE_LANGUAGE) throw error
    await loadTexts(SOURCE_LANGUAGE, 'app')
    recoverLanguage(wanted, () => TEXT_TIERS)
  }
}

export function appTextsReady(language: string): boolean {
  return (
    loadedTexts.has(`${language}/app`) ||
    // Only once its own download failed: English must not flash up first.
    (failedTexts.has(`${language}/app`) && loadedTexts.has(`${SOURCE_LANGUAGE}/app`))
  )
}

const RECOVERY_DELAYS_MS = [5_000, 15_000, 45_000]
let stopRecovery: (() => void) | null = null

// Tries a failed language again a few times, and whenever the network comes
// back, then switches to it. A pick in the language menu ends it.
function recoverLanguage(code: string, tiersNeeded: () => readonly TextTier[]): void {
  stopRecovery?.()
  let stopped = false
  let failures = 0
  let timer: number | undefined
  const stop = () => {
    stopped = true
    window.clearTimeout(timer)
    window.removeEventListener('online', attempt)
    if (stopRecovery === stop) stopRecovery = null
  }
  const schedule = () => {
    window.clearTimeout(timer)
    if (failures < RECOVERY_DELAYS_MS.length) timer = window.setTimeout(attempt, RECOVERY_DELAYS_MS[failures])
  }
  async function attempt() {
    try {
      await loadLanguage(code, tiersNeeded)
    } catch {
      failures += 1
      if (!stopped) schedule()
      return
    }
    if (stopped) return
    stop()
    // Also when it is already the active language: this re-renders the texts
    // that English stood in for.
    await i18n.changeLanguage(code)
  }
  stopRecovery = stop
  window.addEventListener('online', attempt)
  schedule()
}

let latestPick = 0

/**
 * Switches language once its texts are here, and remembers the choice.
 * Resolves false if they could not be downloaded: nothing changed then, and
 * calling again retries.
 */
export async function setLanguage(lang: SupportedLanguage): Promise<boolean> {
  const pick = ++latestPick
  // No await when everything is loaded, so the switch is immediate.
  if (!isLoaded(lang, tiersInUse())) {
    try {
      await loadLanguage(lang)
    } catch {
      return pick !== latestPick
    }
    if (pick !== latestPick) return true
  }
  stopRecovery?.()
  void i18n.changeLanguage(lang)
  try {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, lang)
  } catch {
    // ignore — language just won't persist across reloads
  }
  if (!appTextsInUse) void loadAppTexts().catch(() => {}) // AppTextsGate retries
  return true
}

export function getCurrentLanguage(): SupportedLanguage {
  return isSupportedLanguage(i18n.language) ? i18n.language : SOURCE_LANGUAGE
}

export default i18n

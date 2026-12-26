import localeFileUrls from 'virtual:locale-files'
import type { TextTier } from './bootNamespaces'

// Downloads one part of one language. The files and their addresses come from
// client/vite/localeBundles.ts. Tests get __tests__/localeFiles.fromDisk.ts
// instead (vite.config.ts's test alias), with every language already loaded.

// i18next's own Resource type is this loose, so `any` matches its contract.
export type LocaleBundle = Record<string, any>

/** Languages available without a download: none in the app, all in tests. */
export const preloadedLocales: Record<string, LocaleBundle> = {}

export { localeFileUrls }

const RETRY_DELAY_MS = 400

async function download(url: string, init?: RequestInit): Promise<LocaleBundle> {
  const response = await fetch(url, init)
  if (!response.ok) throw new Error(`${url} answered ${response.status}`)
  // After a panel update an old file name gets index.html with a 200, which
  // fails here like any other broken download.
  return (await response.json()) as LocaleBundle
}

export async function fetchLocaleBundle(code: string, tier: TextTier): Promise<LocaleBundle> {
  const url = localeFileUrls[code]?.[tier]
  if (!url) throw new Error(`No ${tier} texts for language ${code}`)
  try {
    return await download(url)
  } catch {
    // One quick retry covers a dropped connection. It skips the browser's
    // cache, in case that is where the broken copy came from.
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS))
    return download(url, { cache: 'reload' })
  }
}

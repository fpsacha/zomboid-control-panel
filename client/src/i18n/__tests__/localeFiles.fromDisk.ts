import fs from 'node:fs'
import path from 'node:path'
import type { LocaleBundle } from '../localeFiles'

// What ../localeFiles.ts gives the app, read from disk instead; the client's
// vite.config.ts aliases it in for tests only. test-setup.ts loads i18n into
// every test file, so all languages are there from the start: a test can
// switch language and read the result at once, and nothing goes through Vite
// (that cost about 2 seconds of setup per file; this is tens of
// milliseconds). localeFiles.test.ts checks it against what the app ships.
//
// The folder comes from vite.config.ts's test.env (import.meta.url isn't a
// file URL under jsdom).
const localesDir = process.env.ZCP_LOCALES_DIR
if (!localesDir) {
  throw new Error('ZCP_LOCALES_DIR is not set; it comes from test.env in client/vite.config.ts')
}

export const preloadedLocales: Record<string, LocaleBundle> = {}
for (const entry of fs.readdirSync(localesDir, { withFileTypes: true })) {
  if (!entry.isDirectory() || entry.name === '__tests__') continue
  const folder = path.join(localesDir, entry.name)
  const bundle: LocaleBundle = (preloadedLocales[entry.name] = {})
  for (const file of fs.readdirSync(folder)) {
    if (file.endsWith('.json')) bundle[file.slice(0, -5)] = JSON.parse(fs.readFileSync(path.join(folder, file), 'utf8'))
  }
}

export async function fetchLocaleBundle(code: string): Promise<LocaleBundle> {
  throw new Error(`Tests have every language loaded, yet something asked to download ${code}`)
}

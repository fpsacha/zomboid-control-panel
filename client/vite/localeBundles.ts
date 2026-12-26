import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import type { Plugin } from 'vite'
import { BOOT_NAMESPACES, TEXT_TIERS, type TextTier } from '../src/i18n/bootNamespaces.ts'

// Packs client/src/locales/<code>/*.json into two files per language, which
// the app downloads one language at a time (src/i18n/localeFiles.ts). Before
// 2026-12 all ten languages were compiled into the entry's JavaScript:
// 8.6 MB (2.4 MB gzipped) that every visitor waited for.
//
// The files are plain JSON assets, not JS chunks: a failed download can be
// retried (a browser may remember a failed import() until the page reloads).
// Languages and namespaces are discovered on disk, as everywhere else.

const VIRTUAL_ID = 'virtual:locale-files'
const DEV_PREFIX = '@locale/'
/** Filled in index.html's inline script; see preloadUrls(). */
const PRELOAD_PLACEHOLDER = '/*LOCALE_BOOT_FILES*/{}'

export type LocaleBundle = Record<string, Record<string, unknown>>

export function listLocales(localesDir: string): string[] {
  return fs
    .readdirSync(localesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== '__tests__')
    .map((entry) => entry.name)
    .sort()
}

export function readLocaleBundle(localesDir: string, code: string, tier: TextTier): LocaleBundle {
  const boot = new Set<string>(BOOT_NAMESPACES)
  const bundle: LocaleBundle = {}
  for (const file of fs.readdirSync(path.join(localesDir, code)).sort()) {
    if (!file.endsWith('.json')) continue
    const namespace = file.slice(0, -'.json'.length)
    if (boot.has(namespace) !== (tier === 'boot')) continue
    bundle[namespace] = JSON.parse(fs.readFileSync(path.join(localesDir, code, file), 'utf8'))
  }
  return bundle
}

export function localeBundles(localesDir: string): Plugin {
  let base = '/'
  let isBuild = false
  let files: { code: string; tier: TextTier; fileName: string; source: string }[] = []

  const urlsOf = (urlFor: (code: string, tier: TextTier) => string) =>
    Object.fromEntries(
      listLocales(localesDir).map((code) => [
        code,
        Object.fromEntries(TEXT_TIERS.map((tier) => [tier, urlFor(code, tier)])),
      ]),
    )

  const allUrls = () =>
    isBuild
      ? urlsOf((code, tier) => base + files.find((f) => f.code === code && f.tier === tier)!.fileName)
      : urlsOf((code, tier) => `${base}${DEV_PREFIX}${code}.${tier}.json`)

  return {
    name: 'panel-locale-files',
    configResolved(config) {
      base = config.base
      isBuild = config.command === 'build'
    },
    buildStart() {
      if (!isBuild) return
      files = listLocales(localesDir).flatMap((code) =>
        TEXT_TIERS.map((tier) => {
          const source = JSON.stringify(readLocaleBundle(localesDir, code, tier))
          const hash = createHash('sha256').update(source).digest('hex').slice(0, 10)
          return { code, tier, source, fileName: `assets/locale-${code}-${tier}-${hash}.json` }
        }),
      )
      for (const { fileName, source } of files) this.emitFile({ type: 'asset', fileName, source })
    },
    resolveId(id) {
      return id === VIRTUAL_ID ? `\0${VIRTUAL_ID}` : undefined
    },
    load(id) {
      return id === `\0${VIRTUAL_ID}` ? `export default ${JSON.stringify(allUrls())}` : undefined
    },
    // The inline script starts the first download while the JavaScript is
    // still loading. The server's CSP hashes the built index.html, so what is
    // filled in here is covered (server/utils/cspScriptHash.js).
    transformIndexHtml(html) {
      if (!html.includes(PRELOAD_PLACEHOLDER)) {
        throw new Error(`index.html no longer contains ${PRELOAD_PLACEHOLDER}`)
      }
      const bootUrls = Object.fromEntries(Object.entries(allUrls()).map(([code, urls]) => [code, urls.boot]))
      return html.replace(PRELOAD_PLACEHOLDER, JSON.stringify(bootUrls))
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const match = req.url?.split('?')[0].match(/\/@locale\/([\w-]+)\.(boot|app)\.json$/)
        if (!match || !listLocales(localesDir).includes(match[1])) return next()
        res.setHeader('Content-Type', 'application/json')
        res.setHeader('Cache-Control', 'no-store')
        res.end(JSON.stringify(readLocaleBundle(localesDir, match[1], match[2] as TextTier)))
      })
      // Editing a translation reloads the page, as it did when Vite's module
      // graph held these files.
      server.watcher.on('change', (file) => {
        if (file.endsWith('.json') && !path.relative(localesDir, file).startsWith('..')) {
          server.ws.send({ type: 'full-reload' })
        }
      })
    },
  }
}

/** The entry's JavaScript with everything it imports statically. */
const ENTRY_BUDGET_KB = 750

/**
 * Fails the build when the first load grows back: translations or the chart
 * library in the JavaScript every visitor downloads, or that JavaScript
 * passing the budget. If a budget failure is a deliberate addition that every
 * page needs, raise ENTRY_BUDGET_KB; otherwise load the new code with
 * import() where it is used.
 */
export function firstLoadBudget(): Plugin {
  return {
    name: 'panel-first-load-budget',
    apply: 'build',
    generateBundle(_options, bundle) {
      const problems = checkFirstLoad(
        Object.values(bundle).flatMap((item) =>
          item.type === 'chunk'
            ? [{
                fileName: item.fileName,
                isEntry: item.isEntry,
                imports: item.imports,
                bytes: Buffer.byteLength(item.code),
                moduleIds: Object.keys(item.modules),
              }]
            : [],
        ),
      )
      if (problems.length) this.error(`The panel's first load got heavier:\n- ${problems.join('\n- ')}`)
    },
  }
}

export interface BuiltChunk {
  fileName: string
  isEntry: boolean
  imports: string[]
  bytes: number
  moduleIds: string[]
}

export function checkFirstLoad(chunks: BuiltChunk[], budgetKb = ENTRY_BUDGET_KB): string[] {
  const byName = new Map(chunks.map((chunk) => [chunk.fileName, chunk]))
  const initial = new Set(chunks.filter((chunk) => chunk.isEntry))
  for (const chunk of initial) {
    for (const name of chunk.imports) {
      const imported = byName.get(name)
      if (imported) initial.add(imported)
    }
  }
  const problems: string[] = []
  if (!initial.size) problems.push('no entry chunk found, so nothing was checked')
  // Not only in the first load: no JavaScript should carry translations.
  for (const chunk of chunks) {
    const locale = chunk.moduleIds.find((id) => /[\\/]src[\\/]locales[\\/].*\.json/.test(id))
    if (locale) problems.push(`${chunk.fileName} contains translations (${locale}); load them through src/i18n`)
  }
  for (const chunk of initial) {
    const pageOnly = chunk.moduleIds.find((id) => /[\\/]node_modules[\\/](recharts|d3-[^\\/]+)[\\/]/.test(id))
    if (pageOnly) problems.push(`${chunk.fileName} brings the chart library to every page (${pageOnly})`)
  }
  const kb = Math.round([...initial].reduce((sum, chunk) => sum + chunk.bytes, 0) / 1000)
  if (kb > budgetKb) problems.push(`${kb} KB of JavaScript before anything shows, over the ${budgetKb} KB budget`)
  return problems
}

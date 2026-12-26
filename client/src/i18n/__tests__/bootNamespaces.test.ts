import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { BOOT_NAMESPACES } from '@/i18n/bootNamespaces'

// The first download holds only BOOT_NAMESPACES, so any other namespace used
// before <AppTextsGate> lets the panel in would show raw keys. No other test
// can notice: they all have every language loaded. This one reads the source,
// following imports from the entry and the two pages that show without it.

const SRC = path.resolve(process.env.ZCP_LOCALES_DIR!, '..')
const NAMESPACES = new Set(
  fs.readdirSync(path.join(SRC, 'locales/en')).map((file) => file.replace(/\.json$/, '')),
)

// Rendered only inside AppTextsGate, though App.tsx imports them statically.
const BEHIND_THE_GATE = [
  'components/Layout.tsx',
  'components/PageSkeleton.tsx',
  // Page titles and menu labels ('console:pageHeader.title'), read by the two
  // above and by the routes inside the gate.
  'lib/navigation.ts',
]
const OUTSIDE_ENTRIES = ['main.tsx', 'pages/Login.tsx', 'pages/Setup.tsx']

function resolveImport(from: string, specifier: string): string | null {
  const target = specifier.startsWith('@/')
    ? path.join(SRC, specifier.slice(2))
    : specifier.startsWith('.')
      ? path.resolve(path.dirname(from), specifier)
      : null
  if (!target) return null
  const candidates = [target, `${target}.ts`, `${target}.tsx`, path.join(target, 'index.ts'), path.join(target, 'index.tsx')]
  return candidates.find((file) => /\.tsx?$/.test(file) && fs.existsSync(file)) ?? null
}

const relative = (file: string) => path.relative(SRC, file).split(path.sep).join('/')
const readCode = (file: string) =>
  fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

function filesOutsideTheGate(): string[] {
  const queue = OUTSIDE_ENTRIES.map((entry) => path.join(SRC, entry))
  const seen = new Set<string>()
  while (queue.length) {
    const file = queue.pop()!
    if (seen.has(file) || BEHIND_THE_GATE.includes(relative(file))) continue
    seen.add(file)
    // Static imports only: what is imported on demand is a page (listed above
    // when it shows outside the gate), the socket or the demo fixtures.
    for (const match of readCode(file).matchAll(/^(?:import|export)\s+(type\s)?(?:[^'";]*?\sfrom\s+)?['"]([^'"]+)['"]/gm)) {
      const target = match[1] ? null : resolveImport(file, match[2])
      if (target) queue.push(target)
    }
  }
  return [...seen]
}

function namespacesUsed(files: string[]): Map<string, string> {
  const used = new Map<string, string>()
  for (const file of files) {
    const code = readCode(file)
    for (const pattern of [
      /(?:useTranslation|withTranslation)\(\s*\[?\s*['"](\w+)['"]/g, // useTranslation('login')
      /\bns:\s*\[?\s*['"](\w+)['"]/g, // i18n.t(key, { ns: 'errors' })
      /\bns=['"](\w+)['"]/g, // <Trans ns="login">
      /['"`](\w+):[\w$]/g, // t('shell:nav.dashboard')
      /resolveRegisteredTranslation\(\s*['"](\w+)['"]/g,
    ]) {
      for (const [, name] of code.matchAll(pattern)) {
        if (NAMESPACES.has(name) && !used.has(name)) {
          used.set(name, relative(file))
        }
      }
    }
  }
  return used
}

describe('texts needed before signing in', () => {
  const files = filesOutsideTheGate()
  const used = namespacesUsed(files)

  it('follows the imports', () => {
    const seen = files.map(relative)
    expect(seen).toEqual(expect.arrayContaining(['App.tsx', 'pages/Login.tsx', 'lib/errorMessage.ts', 'components/ErrorBoundary.tsx']))
    expect(files.length).toBeGreaterThan(30)
  })

  it('are all in BOOT_NAMESPACES', () => {
    const missing = [...used].filter(([name]) => !(BOOT_NAMESPACES as readonly string[]).includes(name))
    expect(missing.map(([name, file]) => `${name} (used by ${file})`)).toEqual([])
  })

  it('and BOOT_NAMESPACES holds nothing else', () => {
    expect(BOOT_NAMESPACES.filter((name) => !used.has(name))).toEqual([])
  })
})

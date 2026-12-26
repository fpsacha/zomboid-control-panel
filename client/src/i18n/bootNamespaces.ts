// Each language is downloaded in two parts, so the sign-in page does not wait
// for the whole panel's texts:
// - 'boot': what can show before signing in (and the crash screens). Loaded
//   before the first render.
// - 'app': every other namespace. Everything behind the sign-in renders inside
//   <AppTextsGate>, which waits for it.
//
// A namespace belongs here only if something outside that gate uses it.
// __tests__/bootNamespaces.test.ts follows the imports and fails when one is
// missing (its raw keys would show) or no longer needed.
//
// No imports: vite/localeBundles.ts reads this file at build time.
export const BOOT_NAMESPACES = [
  'backupWarning',
  'errorBoundary',
  'errors',
  'featureErrorBoundary',
  'helpTip',
  'login',
  'roles',
  'setup',
  'shell',
] as const

export const TEXT_TIERS = ['boot', 'app'] as const
export type TextTier = (typeof TEXT_TIERS)[number]

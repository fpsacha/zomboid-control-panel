import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import { readFileSync } from 'fs'
import { execFileSync } from 'child_process'
import { firstLoadBudget, localeBundles } from './vite/localeBundles.ts'

/// <reference types="vitest" />

const rootPkg = JSON.parse(readFileSync(path.resolve(__dirname, '../package.json'), 'utf-8'))

function resolveBuildSha() {
  const configured = process.env.PANEL_BUILD_SHA?.trim()
  if (configured) return configured
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: path.resolve(__dirname, '..'),
      encoding: 'utf8',
    }).trim()
  } catch {
    return 'unknown'
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const basePath = env.VITE_BASE_PATH || '/'
  const buildSha = resolveBuildSha()
  const parsedApiContractVersion = Number(process.env.PANEL_API_CONTRACT_VERSION)
  const apiContractVersion = Number.isInteger(parsedApiContractVersion) && parsedApiContractVersion > 0
    ? parsedApiContractVersion
    : 1

  return {
    base: basePath,
    define: {
      __PANEL_VERSION__: JSON.stringify(rootPkg.version),
      __PANEL_BUILD_SHA__: JSON.stringify(buildSha),
      __PANEL_API_CONTRACT_VERSION__: JSON.stringify(apiContractVersion),
    },
    plugins: [
      react(),
      localeBundles(path.resolve(__dirname, './src/locales')),
      firstLoadBudget(),
      {
        name: 'panel-build-info',
        generateBundle() {
          this.emitFile({
            type: 'asset',
            fileName: 'build-info.json',
            source: JSON.stringify({
              panelVersion: rootPkg.version,
              buildSha,
              apiContractVersion,
            }, null, 2),
          })
        },
      },
    ],
    build: {
      rolldownOptions: {
        output: {
          minify: mode === 'production' ? { compress: { dropConsole: true, dropDebugger: true } } : undefined,
          // Order matters: a group also takes what its modules import, so
          // React has to be claimed before the libraries built on it. It
          // used to land in 'charts', which put recharts on every page.
          // firstLoadBudget() fails the build if that happens again.
          codeSplitting: {
            groups: [
              // React, the translator and class helpers: on every page.
              { name: 'vendor', test: /node_modules[\\/](react|react-dom|scheduler|use-sync-external-store|i18next|react-i18next|html-parse-stringify|clsx|tailwind-merge|class-variance-authority)[\\/]/, priority: 60 },
              { name: 'router', test: /node_modules[\\/]react-router/, priority: 50 },
              // Real-time socket: loaded on connect
              { name: 'socket', test: /node_modules[\\/](socket\.io|engine\.io)/, priority: 50 },
              // Charts: only for Dashboard and Debug, once they draw one
              { name: 'charts', test: /node_modules[\\/](recharts|d3-|victory-)/, priority: 40 },
              // Radix primitives, split by whether the first load needs them
              { name: 'radix-vendor', test: /node_modules[\\/]@radix-ui[\\/]/, tags: ['$initial'], priority: 30 },
              // The sign-in form's, though its page is a chunk of its own
              { name: 'radix-forms', test: /node_modules[\\/]@radix-ui[\\/]react-checkbox[\\/]/, priority: 30 },
              { name: 'radix-pages', test: /node_modules[\\/]@radix-ui[\\/]/, priority: 20 },
              // The panel's own code that every page needs, as one file
              // instead of about 20 small ones: browsers fetch six at a time
              { name: 'shell', test: /[\\/]client[\\/]src[\\/](?!main\.tsx)/, tags: ['$initial'], priority: 5 },
              { name: 'icons', test: /node_modules[\\/]lucide-react[\\/]/, priority: 10 },
            ],
          },
        },
      },
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
    server: {
      port: 5173,
      proxy: {
        '/api': {
          target: 'http://localhost:3001',
          changeOrigin: true,
        },
        '/socket.io': {
          target: 'http://localhost:3001',
          changeOrigin: true,
          ws: true,
        },
      },
    },
    test: {
      environment: 'jsdom',
      globals: true,
      setupFiles: './src/test-setup.ts',
      // Tests get every language from disk, already loaded, instead of
      // downloading one: see src/i18n/__tests__/localeFiles.fromDisk.ts. Only
      // src/i18n/index.ts imports './localeFiles'; localeFiles.test.ts next to
      // that file imports '@/i18n/localeFiles' to check the real one.
      alias: [
        {
          find: /^\.\/localeFiles$/,
          replacement: path.resolve(__dirname, './src/i18n/__tests__/localeFiles.fromDisk.ts'),
        },
      ],
      env: {
        ZCP_LOCALES_DIR: path.resolve(__dirname, './src/locales'),
      },
      // Stock vitest per-test timeout is 5000ms. This floor commonly runs several concurrent
      // Claude agents plus normal dev tooling, and a cold-clone client-suite run has been
      // observed failing a single test under that contention while passing comfortably once
      // warm. 60000ms matches the same evidence-based value adopted in the root vitest.config.js
      // for the equivalent server-suite contention artifacts (see that file's comment for the
      // reproduction). Not a defect mask -- a test failing for a reason other than contention
      // still fails at 60000ms, it just isn't falsely blamed on the clock.
      testTimeout: 60000,
    },
  }
})

import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter, HashRouter } from 'react-router-dom'
import App from './App'
import './index.css'
import { loadBootTexts } from './i18n'
import { isDemoMode } from './lib/demoMode'
import { showStartupError } from './lib/startupError'
import { BuildCompatibilityGate } from './components/BuildCompatibilityGate'

async function prepareDemo() {
  const { installDemoFetchShim } = await import('./lib/demo')
  installDemoFetchShim()
  if (!window.location.hash) {
    window.location.hash = '#/'
  }
}

async function start() {
  const root = document.getElementById('root')!
  const Router = isDemoMode() ? HashRouter : BrowserRouter
  try {
    await Promise.all([loadBootTexts(), isDemoMode() && prepareDemo()])
  } catch {
    showStartupError(root)
    return
  }
  ReactDOM.createRoot(root).render(
    <React.StrictMode>
      <Router>
        <BuildCompatibilityGate>
          <App />
        </BuildCompatibilityGate>
      </Router>
    </React.StrictMode>,
  )
}

void start()

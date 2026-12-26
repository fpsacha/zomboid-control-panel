import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { appTextsReady, loadAppTexts, setAppTextsInUse } from '@/i18n'

/**
 * Holds the signed-in panel back until its texts have been downloaded (see
 * i18n/bootNamespaces.ts), so no page can show raw keys. Everything outside
 * it may only use BOOT_NAMESPACES.
 */
export function AppTextsGate({ loading, children }: { loading: ReactNode; children: ReactNode }) {
  const { t, i18n } = useTranslation('shell')
  const language = i18n.language
  const [state, setState] = useState<'waiting' | 'loaded' | 'failed'>('waiting')
  const ready = appTextsReady(language)

  useEffect(() => {
    setAppTextsInUse(true)
    return () => setAppTextsInUse(false)
  }, [])

  useEffect(() => {
    if (ready || state === 'failed') return
    let current = true
    loadAppTexts().then(
      () => { if (current) setState('loaded') },
      () => { if (current) setState('failed') },
    )
    return () => { current = false }
  }, [ready, state, language])

  if (ready) return <>{children}</>
  if (state !== 'failed') return <>{loading}</>
  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4 py-10">
      <div role="alert" className="w-full max-w-md rounded-xl border border-border/70 bg-card/70 p-6">
        <h1 className="text-lg font-semibold tracking-tight">{t('textsLoad.panelFailedTitle')}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{t('textsLoad.failedDescription')}</p>
        <div className="mt-5 flex flex-wrap gap-2">
          <Button type="button" onClick={() => setState('waiting')}>{t('authSession.retry')}</Button>
          <Button type="button" variant="outline" onClick={() => window.location.reload()}>{t('errorBoundary:refreshPage')}</Button>
        </div>
      </div>
    </main>
  )
}

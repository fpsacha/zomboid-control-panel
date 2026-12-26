import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, Loader2, Square } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/contexts/AuthContext'
import { serverApi, serversApi } from '@/lib/api'
import { getUserErrorMessage } from '@/lib/errorMessage'
import { resolveServerRunning } from '@/lib/serverStatus'

const POLL_MS = 4000

/**
 * Whether the active server runs, read when `active` turns true and re-read
 * every few seconds while it stays true. null = not read yet, or can't tell.
 */
// eslint-disable-next-line react-refresh/only-export-components -- the callout below is only ever shown for what this hook answers
export function useActiveServerRunning(active: boolean): { running: boolean | null; recheck: () => Promise<void> } {
  const [running, setRunning] = useState<boolean | null>(null)
  // Only the newest read counts: one sent before a stop must not say
  // "running" after a later read said "stopped".
  const seq = useRef(0)

  const recheck = useCallback(async () => {
    const mine = ++seq.current
    const { server } = await serversApi.getResolvedActive().catch(() => ({ server: null }))
    const verdict = await resolveServerRunning(server, serverApi.getStatus, serversApi.getComposedStatus)
    if (mine === seq.current) setRunning(verdict)
  }, [])

  useEffect(() => {
    if (!active) return
    void recheck()
    const timer = setInterval(() => void recheck(), POLL_MS)
    return () => {
      clearInterval(timer)
      seq.current++
      setRunning(null)
    }
  }, [active, recheck])

  return { running, recheck }
}

/**
 * "Server is running" with a Stop button, for the dialogs whose action the
 * panel refuses while the server runs (restoring a backup, applying a
 * template): the operator stops it right there instead of being refused and
 * starting over from the Dashboard. `description` says why, for that dialog.
 */
export function StopServerFirst({ description, onStopped }: { description?: string; onStopped: () => Promise<void> | void }) {
  const { t } = useTranslation('backups')
  const { can } = useAuth()
  const [stopping, setStopping] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const stop = async () => {
    setStopping(true)
    setError(null)
    try {
      await serverApi.stop()
      await onStopped()
    } catch (err) {
      setError(getUserErrorMessage(err, t('dashboard:toasts.errorTitle')))
    } finally {
      setStopping(false)
    }
  }

  return (
    <Alert variant="warning">
      <AlertTriangle className="h-4 w-4" />
      <AlertTitle>{t('restoreDialog.runningTitle')}</AlertTitle>
      <AlertDescription className="space-y-3">
        <p>{description ?? t('restoreDialog.runningDescription')}</p>
        {can('server.control') && (
          <Button variant="outline" size="sm" onClick={() => void stop()} disabled={stopping}>
            {stopping ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Square aria-hidden="true" />}
            {t('restoreDialog.stopServer')}
          </Button>
        )}
        {error && <p role="alert" className="text-destructive">{error}</p>}
      </AlertDescription>
    </Alert>
  )
}

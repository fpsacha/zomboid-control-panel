import { useTranslation } from 'react-i18next'
import { AlertTriangle, Loader2 } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { ApiError, type DockerUpdateProgress as Progress } from '@/lib/api'
import { getUserErrorMessage } from '@/lib/errorMessage'
import { classifyPanelUpdateFailure } from '@/lib/panelUpdateFailure'

/** Where the all-in-one container's update is, or how it ended. */
export function DockerUpdateProgress({
  update,
  appliedAt,
  onOpenDashboard,
}: {
  update: Progress
  appliedAt: string
  onOpenDashboard: () => void
}) {
  const { t } = useTranslation('settings')
  const { state, version, phase } = update

  if (state === 'success') {
    return (
      <Alert variant="success">
        <AlertTitle>{t('updates.updateAppliedTitle')}</AlertTitle>
        <AlertDescription>
          {t('updates.updateAppliedDesc', { version, appliedAt: t('updates.appliedAtSuffix', { time: appliedAt }) })}
        </AlertDescription>
      </Alert>
    )
  }

  if (state === 'running') {
    const step = phase === 'stopping' ? 'dockerProgressStopping' : phase === 'swapping' ? 'dockerProgressSwapping' : 'dockerProgressPreparing'
    return (
      <Alert role="status">
        <Loader2 className="h-4 w-4 animate-spin" />
        <AlertTitle>{t('updates.dockerProgressTitle', { version })}</AlertTitle>
        <AlertDescription>{t(`updates.${step}`)}</AlertDescription>
      </Alert>
    )
  }

  // The same error the update button's own refusals arrive as, so both read
  // the same and lead to the same next step.
  const error = new ApiError(update.error ?? '', { code: update.code, data: { code: update.code, params: update.params } })
  const needsDashboard = update.serverStopped || classifyPanelUpdateFailure(error) === 'serverNotStopped'
  return (
    <Alert variant="destructive">
      <AlertTriangle className="h-4 w-4" />
      <AlertTitle>{t('updates.dockerFailedTitle', { version })}</AlertTitle>
      <AlertDescription className="flex flex-col gap-2">
        <span className="whitespace-pre-wrap break-words">{getUserErrorMessage(error, t('toasts.downloadFailed.fallback'))}</span>
        {update.serverStopped && <span>{t('updates.dockerServerNotRestarted')}</span>}
        {needsDashboard && (
          <Button variant="outline" size="sm" className="self-start" onClick={onOpenDashboard}>
            {t('toasts.updateNotApplied.openDashboard')}
          </Button>
        )}
      </AlertDescription>
    </Alert>
  )
}

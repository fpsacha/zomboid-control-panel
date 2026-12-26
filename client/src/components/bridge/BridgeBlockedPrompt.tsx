import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useAuth } from '@/contexts/AuthContext'
import { useBridgeDelivery } from '@/hooks/useBridgeDelivery'
import { BridgeDeliverySwitchDialog } from './BridgeDeliverySwitchDialog'

const declinedKey = (serverId: string) => `zcp:bridgeBlockedPrompt:declined:${serverId}`

function readDeclined(serverId: string): boolean {
  try { return localStorage.getItem(declinedKey(serverId)) === '1' } catch { return false }
}

interface BridgeBlockedPromptProps {
  activeServerId: string | number | null
  iniFileName: string | null
  // The panel's own count, not the bridge's: the bridge is down here. null
  // (not known yet) counts as players online, so a restart warns them.
  playerCount: number | null
}

/**
 * Project Zomboid 42.23+ refuses the panel-installed bridge its files, so it
 * stays offline until the server moves to Workshop delivery. Asks once per
 * server on whatever page is open; after "Not now" a strip keeps the offer.
 * Only where the switch can be made: Settings explains the other cases.
 */
export function BridgeBlockedPrompt({ activeServerId, iniFileName, playerCount }: BridgeBlockedPromptProps) {
  const { t } = useTranslation('bridgeDelivery')
  const { can } = useAuth()
  const { status, refetch } = useBridgeDelivery({
    activeServerId,
    enabled: can('bridge.setup') && activeServerId != null,
    followHeartbeat: false,
  })
  const [view, setView] = useState<'none' | 'ask' | 'switch'>('none')
  const [hidden, setHidden] = useState(false)

  const serverId = status?.serverId ?? null
  const blocked = Boolean(status?.looseRefused && status.switchAvailability.toWorkshop.available)

  // Only the switch fixes it. "Not blocked" alone doesn't mean fixed: every
  // server start clears the console log the refusal is read from.
  const switched = status?.method === 'workshop'

  useEffect(() => {
    if (serverId !== null && switched) {
      // Ask again should this server ever be blocked once more.
      try { localStorage.removeItem(declinedKey(serverId)) } catch { /* nothing stored */ }
    }
  }, [serverId, switched])

  useEffect(() => {
    setHidden(false)
    setView(serverId !== null && blocked && !readDeclined(serverId) ? 'ask' : 'none')
  }, [serverId, blocked])

  if (!status || !blocked) return null

  const decline = () => {
    try { localStorage.setItem(declinedKey(status.serverId), '1') } catch { /* asks again next time */ }
    setView('none')
  }

  return (
    <>
      {!hidden && (
        <div
          role="status"
          data-testid="bridge-blocked-strip"
          className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md border border-warning/35 bg-warning/[0.04] px-3 py-2"
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warning" aria-hidden="true" />
          <span className="min-w-0 flex-1 text-xs font-medium text-warning">{t('looseRefused.title')}</span>
          <Button type="button" size="sm" variant="outline" onClick={() => setView('switch')}>
            {t('action.switchToWorkshop')}
          </Button>
          <button
            type="button"
            onClick={() => setHidden(true)}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground"
            aria-label={t('looseRefused.notNow')}
            title={t('looseRefused.notNow')}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      <Dialog open={view === 'ask'} onOpenChange={(open) => { if (!open) decline() }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="leading-snug">{t('looseRefused.title')}</DialogTitle>
            <DialogDescription>{t('looseRefused.body')}</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <p className="text-sm text-muted-foreground">{t('looseRefused.note')}</p>
          </DialogBody>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="ghost" onClick={decline}>{t('looseRefused.notNow')}</Button>
            <Button type="button" onClick={() => setView('switch')}>{t('action.switchToWorkshop')}</Button>
          </div>
        </DialogContent>
      </Dialog>

      <BridgeDeliverySwitchDialog
        open={view === 'switch'}
        onOpenChange={(open) => { if (!open) decline() }}
        status={status}
        to="workshop"
        playerCount={playerCount ?? 1}
        iniFileName={iniFileName}
        onChanged={refetch}
      />
    </>
  )
}

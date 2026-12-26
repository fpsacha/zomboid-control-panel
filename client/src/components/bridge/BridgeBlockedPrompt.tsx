import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, Loader2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useToast } from '@/components/ui/use-toast'
import { useAuth } from '@/contexts/AuthContext'
import { useBridgeDelivery } from '@/hooks/useBridgeDelivery'
import { panelBridgeApi, serverApi } from '@/lib/api'
import { DELIVERY_ACTION_KEYS, getLooseRefusedView, getRestartWarning } from '@/lib/bridgeDeliveryView'
import type { DeliveryStatus } from '@/lib/bridgeDeliveryTypes'
import { getResultErrorMessage, getUserErrorMessage } from '@/lib/errorMessage'
import { BridgeDeliverySwitchDialog } from './BridgeDeliverySwitchDialog'

type LooseFix = NonNullable<DeliveryStatus['looseFix']>

// Per offer: "Not now" to the Workshop switch doesn't hide a later restart.
const declinedKey = (serverId: string, fix: LooseFix) =>
  `zcp:bridgeBlockedPrompt:declined:${serverId}${fix === 'workshop' ? '' : `:${fix}`}`

function readDeclined(serverId: string, fix: LooseFix): boolean {
  try { return localStorage.getItem(declinedKey(serverId, fix)) === '1' } catch { return false }
}

interface BridgeBlockedPromptProps {
  activeServerId: string | number | null
  iniFileName: string | null
  // The panel's own count, not the bridge's: the bridge is down here. null
  // (not known yet) counts as players online, so a restart warns them.
  playerCount: number | null
}

/**
 * Project Zomboid 42.23+ refused the panel-installed bridge its files. The
 * panel's server-only mod copy fixes that at the next restart; where it can't
 * be used, the way out is Workshop delivery. Asks once per server and offer on
 * whatever page is open; after "Not now" a strip keeps the offer. Only where
 * this role and server can take it: Settings explains the other cases.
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
  const [pending, setPending] = useState(false)
  const { toast } = useToast()

  const serverId = status?.serverId ?? null
  const canRestart = can('server.control')
  const fix = status?.looseRefused ? (status.looseFix ?? 'workshop') : null
  const possible = fix === 'workshop' ? status?.switchAvailability.toWorkshop.available : fix !== 'restart' || canRestart
  const offer = possible ? fix : null

  // Only the switch fixes it. "Not blocked" alone doesn't mean fixed: every
  // server start clears the console log the refusal is read from.
  const switched = status?.method === 'workshop'

  useEffect(() => {
    if (serverId !== null && switched) {
      // Ask again should this server ever be blocked once more.
      try {
        for (const kind of ['workshop', 'restart', 'install'] as const) localStorage.removeItem(declinedKey(serverId, kind))
      } catch { /* nothing stored */ }
    }
  }, [serverId, switched])

  useEffect(() => {
    setHidden(false)
    setView(serverId !== null && offer && !readDeclined(serverId, offer) ? 'ask' : 'none')
  }, [serverId, offer])

  if (!status || !offer) return null

  const decline = () => {
    try { localStorage.setItem(declinedKey(status.serverId, offer), '1') } catch { /* asks again next time */ }
    setView('none')
  }

  const refused = getLooseRefusedView(status)
  // The same rule as Settings: with the bridge down, players always get the
  // warning first.
  const restartMinutes = getRestartWarning(status, playerCount).minutes

  const accept = async () => {
    setPending(true)
    try {
      if (offer === 'restart') {
        await serverApi.restart(restartMinutes)
        toast({ title: t('toast.restartStarted'), variant: 'success' })
        // Still "refused" until the countdown is over; nothing left to ask.
        setView('none')
        setHidden(true)
        return
      }
      const result = await panelBridgeApi.installModAuto(status.serverId)
      if (result.success === false) throw new Error(getResultErrorMessage(result, t('toast.installFailed')))
      const next = await refetch()
      if (next?.looseFix === 'install') throw new Error(t('looseRefused.installFailed'))
      toast({ title: t('toast.installed'), variant: 'success' })
    } catch (error) {
      const title = t(offer === 'restart' ? 'toast.actionFailed' : 'toast.installFailed')
      toast({ title, description: getUserErrorMessage(error, title), variant: 'destructive' })
    } finally {
      setPending(false)
    }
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
          <span className="min-w-0 flex-1 text-xs font-medium text-warning">{t(refused.titleKey)}</span>
          <Button type="button" size="sm" variant="outline" onClick={() => setView(offer === 'workshop' ? 'switch' : 'ask')}>
            {t(DELIVERY_ACTION_KEYS[refused.action])}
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
            <DialogTitle className="leading-snug">{t(refused.titleKey)}</DialogTitle>
            <DialogDescription>{t(refused.bodyKey)}</DialogDescription>
          </DialogHeader>
          {offer === 'workshop' && (
            <DialogBody>
              <p className="text-sm text-muted-foreground">{t('looseRefused.note')}</p>
            </DialogBody>
          )}
          {offer === 'restart' && restartMinutes > 0 && (
            <DialogBody>
              <p className="text-sm text-muted-foreground">{t('action.restartWarningNote')}</p>
            </DialogBody>
          )}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="ghost" onClick={decline}>{t('looseRefused.notNow')}</Button>
            <Button type="button" disabled={pending} onClick={() => (offer === 'workshop' ? setView('switch') : void accept())}>
              {pending && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
              {t(DELIVERY_ACTION_KEYS[refused.action])}
            </Button>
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

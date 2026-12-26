import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useToast } from '@/components/ui/use-toast'
import { OptionGrid } from '@/components/scheduler/OptionGrid'
import { mapApi, type MapSource, type MapSourceChoice, type MapSourceKind } from '@/lib/api'
import { getUserErrorMessage } from '@/lib/errorMessage'

const KINDS: MapSourceKind[] = ['vanilla', 'url', 'folder', 'tiles', 'grid']
const NUMBERS = ['maxZoom', 'squareZoom', 'tileSize', 'worldWidth', 'worldHeight'] as const
type NumberField = (typeof NUMBERS)[number]

type Form = { kind: MapSourceKind; url: string; tilesUrl: string; folder: string; credit: string } & Record<NumberField, string>

function formOf(source: MapSource | null): Form {
  const number = (value: number | undefined, fallback = '') => (value === undefined ? fallback : String(value))
  return {
    kind: source?.kind ?? 'vanilla',
    url: source?.kind === 'url' ? (source.url ?? '') : '',
    tilesUrl: source?.kind === 'tiles' ? (source.url ?? '') : '',
    folder: source?.folder ?? '',
    credit: source?.credit ?? '',
    maxZoom: number(source?.maxZoom),
    squareZoom: number(source?.squareZoom),
    tileSize: number(source?.tileSize, '256'),
    worldWidth: number(source?.worldWidth),
    worldHeight: number(source?.worldHeight),
  }
}

interface MapSourceDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  source: MapSource | null
  onSaved: () => void
}

/** Which map World Map and Map Cleanup show for the active server (admin only). */
export function MapSourceDialog({ open, onOpenChange, source, onSaved }: MapSourceDialogProps) {
  const { t } = useTranslation('worldMap')
  const { toast } = useToast()
  const [form, setForm] = useState<Form>(() => formOf(source))
  const [custom, setCustom] = useState<{ path: string; folders: string[] } | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setForm(formOf(source))
    setError(null)
    let current = true
    mapApi.sourceFolders().then(
      (answer) => { if (current) setCustom(answer) },
      () => { if (current) setCustom(null) },
    )
    return () => { current = false }
    // Only on opening: a refresh behind the dialog must not undo what was typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const set = (changes: Partial<Form>) => {
    setForm((prev) => ({ ...prev, ...changes }))
    setError(null)
  }

  const { kind } = form
  const fromWeb = kind === 'url' || kind === 'tiles'
  const complete =
    kind === 'vanilla' || kind === 'grid' ||
    (kind === 'folder' && !!form.folder) ||
    (kind === 'url' && !!form.url.trim() && !!form.credit.trim()) ||
    (kind === 'tiles' && !!form.tilesUrl.trim() && !!form.credit.trim() && NUMBERS.every((name) => form[name].trim() !== ''))

  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (!complete || saving) return
    const choice: MapSourceChoice = { serverId: source?.serverId ?? null, kind }
    if (kind === 'folder') choice.folder = form.folder
    if (fromWeb) choice.url = (kind === 'url' ? form.url : form.tilesUrl).trim()
    if (fromWeb || kind === 'folder') choice.credit = form.credit.trim()
    if (kind === 'tiles') for (const name of NUMBERS) choice[name] = Number(form[name])
    setSaving(true)
    setError(null)
    try {
      await mapApi.saveSource(choice)
      toast({ title: t('source.saved') })
      onOpenChange(false)
      onSaved()
    } catch (err) {
      setError(getUserErrorMessage(err, t('source.saveFailed')))
    } finally {
      setSaving(false)
    }
  }

  const field = (id: string, label: string, control: ReactNode, help?: string) => (
    <div className="space-y-1.5">
      <Label htmlFor={`map-source-${id}`}>{label}</Label>
      {control}
      {help && <p id={`map-source-${id}-help`} className="text-xs text-muted-foreground">{help}</p>}
    </div>
  )

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!saving) onOpenChange(next) }}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('source.choose')}</DialogTitle>
          <DialogDescription>{t('source.description')}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <form id="map-source-form" onSubmit={save} className="space-y-4">
            <OptionGrid<MapSourceKind>
              value={kind}
              onValueChange={(next) => set({ kind: next })}
              items={KINDS.map((value) => ({ value, label: t(`source.kind.${value}`) }))}
              ariaLabel={t('source.choose')}
              ariaDescribedBy="map-source-kind-help"
              className="grid-cols-1"
            />
            <p id="map-source-kind-help" className="text-sm text-muted-foreground">
              {t(`source.help.${kind}`, { path: custom?.path ?? 'custom-maps' })}
            </p>

            {kind === 'url' && field('url', t('source.url'), (
              <Input
                id="map-source-url" type="url" dir="ltr" required maxLength={500} placeholder="https://"
                value={form.url} onChange={(e) => set({ url: e.target.value })}
              />
            ))}

            {kind === 'folder' && (custom && custom.folders.length === 0
              ? <p className="text-sm text-warning">{t('source.noFolders')}</p>
              : field('folder', t('source.folder'), (
                <Select value={form.folder} onValueChange={(folder) => set({ folder })}>
                  <SelectTrigger id="map-source-folder"><SelectValue placeholder={t('source.folderPlaceholder')} /></SelectTrigger>
                  <SelectContent>
                    {(custom?.folders ?? []).map((name) => <SelectItem key={name} value={name}>{name}</SelectItem>)}
                  </SelectContent>
                </Select>
              )))}

            {kind === 'tiles' && (
              <>
                {field('tilesUrl', t('source.tilesUrl'), (
                  <Input
                    id="map-source-tilesUrl" dir="ltr" required maxLength={500} placeholder="https://.../{z}/{x}/{y}.png"
                    value={form.tilesUrl} onChange={(e) => set({ tilesUrl: e.target.value })}
                  />
                ))}
                <div className="grid gap-4 sm:grid-cols-2">
                  {NUMBERS.map((name) => (
                    <div key={name}>
                      {field(name, t(`source.${name}`), (
                        <Input
                          id={`map-source-${name}`} type="number" inputMode="numeric" min={0} required
                          aria-describedby={name === 'squareZoom' ? 'map-source-squareZoom-help' : undefined}
                          value={form[name]} onChange={(e) => set({ [name]: e.target.value })}
                        />
                      ), name === 'squareZoom' ? t('source.squareZoomHelp') : undefined)}
                    </div>
                  ))}
                </div>
              </>
            )}

            {(fromWeb || kind === 'folder') && field('credit', t('source.creditLabel'), (
              <Input
                id="map-source-credit" required={fromWeb} maxLength={200} aria-describedby="map-source-credit-help"
                value={form.credit} onChange={(e) => set({ credit: e.target.value })}
              />
            ), t(fromWeb ? 'source.creditHelpWeb' : 'source.creditHelpFolder'))}

            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          </form>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={saving} onClick={() => onOpenChange(false)}>{t('source.cancel')}</Button>
          <Button type="submit" form="map-source-form" disabled={!complete || saving}>
            {saving ? t('source.checking') : t('source.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

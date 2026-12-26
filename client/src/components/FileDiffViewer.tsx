import { useState, useCallback, useRef, useEffect, memo } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, FileCode, ImageIcon, FileQuestion, Loader2, RotateCcw } from 'lucide-react'
import { ApiError, apiFetch } from '@/lib/api'
import { getUserErrorMessage } from '@/lib/errorMessage'

type TFn = (key: string, opts?: Record<string, unknown>) => string

interface DiffLine {
  type: 'context' | 'add' | 'remove'
  text: string
  lineA?: number
  lineB?: number
}

interface DiffHunk {
  startA: number
  startB: number
  countA: number
  countB: number
  lines: DiffLine[]
}

interface TextDiff {
  type: 'text'
  ext: string
  modA: { size: number; lineCount: number }
  modB: { size: number; lineCount: number }
  hunks: DiffHunk[]
  totalAdded: number
  totalRemoved: number
}

interface ImageDiff {
  type: 'image'
  ext: string
  modA: { size: number; base64: string | null }
  modB: { size: number; base64: string | null }
}

interface BinaryDiff {
  type: 'binary' | 'text-too-large'
  ext: string
  modA: { size: number; hash: string | null }
  modB: { size: number; hash: string | null }
}

type DiffResult = TextDiff | ImageDiff | BinaryDiff

const MAX_VISIBLE_HUNKS = 3

interface FileDiffViewerProps {
  file: string
  modAId: string
  modBId: string
  modAName: string
  modBName: string
  severity: 'high' | 'medium' | 'low' | 'info'
  categoryLabel?: string
  /** Why this is a conflict, already translated (the scan's reason). */
  reason?: string | null
  /** A short tag next to the file ("Intended" for a declared patch's override). */
  badge?: string | null
  /**
   * False when there is no single file to compare: each mod has its own file
   * (definitions or Lua names clashing across files, fileA / fileB) or the
   * clash is declared in mod.info. The row then opens to what is known
   * instead of asking the server for a diff it cannot make.
   */
  comparable?: boolean
  fileA?: string
  fileB?: string
  /** Mod name that wins this file given the current load order. */
  winnerName?: string | null
  /** Loser-side label to show alongside ("X loses"). Optional, derived from
   *  whichever of modA/modB is not the winner. */
  loserName?: string | null
  overlap?: {
    kind: 'lua-symbols' | 'lua-shadow' | 'script-defs' | 'clothing-items' | 'translation-keys'
    items: string[]
    total: number
  } | null
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function overlapKindLabel(kind: 'lua-symbols' | 'lua-shadow' | 'script-defs' | 'clothing-items' | 'translation-keys', t: TFn): string {
  return t(`overlapKindLabel.${kind}`)
}

function overlapKindShortLabel(kind: 'lua-symbols' | 'lua-shadow' | 'script-defs' | 'clothing-items' | 'translation-keys', t: TFn): string {
  return t(`overlapKindShort.${kind}`)
}

export const FileDiffViewer = memo(function FileDiffViewer({ file, modAId, modBId, modAName, modBName, severity, categoryLabel, reason, badge, comparable = true, fileA, fileB, winnerName, loserName, overlap }: FileDiffViewerProps) {
  const { t } = useTranslation('fileDiffViewer')
  const [expanded, setExpanded] = useState(false)
  const [loading, setLoading] = useState(false)
  const [diff, setDiff] = useState<DiffResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  // Cancel in-flight request on unmount
  useEffect(() => () => { abortRef.current?.abort() }, [])

  const fetchDiff = useCallback(async () => {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller

    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams({ file, modA: modAId, modB: modBId })
      // No automatic retries: this row has its own Retry button.
      const res = await apiFetch(`/mods/conflicts/diff?${params}`, { signal: controller.signal, retries: 0, timeout: 60000 })
      if (controller.signal.aborted) return
      if (!res.ok) {
        // Keeps status and code, so getUserErrorMessage() below can translate
        // the route's own codes (MODS_CONFLICTS_DIFF_*).
        const body = await res.json().catch(() => ({} as { error?: string; code?: string }))
        throw new ApiError(body.error || `HTTP ${res.status}`, { status: res.status, code: body.code })
      }
      const data = await res.json()
      setDiff(data)
    } catch (e) {
      if (controller.signal.aborted) return
      setError(getUserErrorMessage(e, t('failedToLoadDiff')))
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }, [file, modAId, modBId, t])

  const handleClick = useCallback(() => {
    if (diff || !comparable) {
      setExpanded(prev => !prev)
    } else {
      setExpanded(true)
      fetchDiff()
    }
  }, [diff, comparable, fetchDiff])

  return (
    <div className="group">
      {/* File row — clickable to expand diff */}
      <button
        type="button"
        onClick={handleClick}
        aria-expanded={expanded}
        className={`flex items-center gap-2 text-xs py-1.5 px-2 rounded transition-colors duration-100 w-full text-start ${
          expanded ? 'bg-muted/60' : 'hover:bg-muted/40'
        }`}
      >
        <div aria-hidden="true" className={`w-1.5 h-1.5 rounded-full shrink-0 ${
          severity === 'high' ? 'bg-destructive' : severity === 'medium' ? 'bg-warning' : severity === 'info' ? 'bg-muted-foreground/50' : 'bg-primary/50'
        }`} />
        <code className="font-mono text-[11px] flex-1 min-w-0 truncate text-foreground/80">
          {file}
        </code>
        {badge && (
          <span className="text-[10px] px-1.5 py-0.5 rounded shrink-0 border border-success/30 bg-success/10 text-foreground">
            {badge}
          </span>
        )}
        {overlap && overlap.total > 0 && (
          <span
            className={`text-[10px] px-1.5 py-0.5 rounded shrink-0 font-medium ${
              overlap.kind === 'lua-symbols' || overlap.kind === 'script-defs' || overlap.kind === 'clothing-items'
                ? 'bg-destructive/15 text-destructive'
                : 'bg-warning/15 text-warning'
            }`}
            title={t('overlapTooltip', {
              count: overlap.total,
              label: overlapKindLabel(overlap.kind, t),
              items: overlap.items.slice(0, 25).join('\n') + (overlap.items.length > 25 ? t('moreItemsSuffix', { count: overlap.items.length - 25 }) : ''),
            })}
          >
            {t('overlapClash', { count: overlap.total, kind: overlapKindShortLabel(overlap.kind, t) })}
          </span>
        )}
        {overlap && overlap.kind === 'lua-shadow' && (
          <span className="text-[10px] px-1.5 py-0.5 rounded shrink-0 bg-muted/60 text-muted-foreground" title={t('shadowedTooltip')}>
            {t('shadowedBadge')}
          </span>
        )}
        {winnerName && loserName && (
          <span className="text-[10px] shrink-0 text-muted-foreground/80 max-w-[180px] truncate" title={t('winnerTooltip', { winner: winnerName, loser: loserName })}>
            <span className="text-success/80">{winnerName}</span>
            <span className="text-muted-foreground/50"> &gt; </span>
            <span className="text-muted-foreground/60 line-through">{loserName}</span>
          </span>
        )}
        {categoryLabel && (
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-muted/60 text-muted-foreground shrink-0" title={t('fileTypeTooltip', { category: categoryLabel })}>
            {categoryLabel}
          </span>
        )}
        {loading ? (
          <Loader2 aria-hidden="true" className="w-3 h-3 animate-spin text-muted-foreground shrink-0" />
        ) : (
          <ChevronDown aria-hidden="true" className={`w-3 h-3 text-muted-foreground/40 shrink-0 transition-transform duration-150 ${
            expanded ? 'rotate-180' : ''
          } ${diff || !comparable ? 'opacity-100' : 'opacity-40'}`} />
        )}
      </button>

      {/* Expanded diff panel */}
      {expanded && (
        <div className="diff-panel-enter ms-5 me-2 mt-1.5 mb-2.5 rounded-md border border-border/50 overflow-hidden bg-background/50">
          {reason && (
            <p className="px-3 py-2 border-b border-border/30 text-[11px] leading-relaxed text-muted-foreground">{reason}</p>
          )}
          {!comparable && (fileA || fileB) && (
            <dl className="px-3 py-2 border-b border-border/30 space-y-0.5 text-[11px]">
              {[[modAName, fileA], [modBName, fileB]].map(([name, path], i) => path ? (
                <div key={i} className="flex min-w-0 gap-2">
                  <dt className="max-w-[40%] shrink-0 truncate text-muted-foreground" title={name}>{name}</dt>
                  <dd className="min-w-0 truncate font-mono text-foreground/80" title={path}>{path}</dd>
                </div>
              ) : null)}
            </dl>
          )}
          {overlap && overlap.total > 0 && overlap.kind !== 'lua-shadow' && overlap.items.length > 0 && (
            <div className="px-3 py-2 border-b border-border/30 bg-muted/20">
              <div className="text-[10px] uppercase tracking-wide text-muted-foreground/70 mb-1">
                {t('overlappingHeader', { label: overlapKindLabel(overlap.kind, t), count: overlap.total })}
              </div>
              <div className="flex flex-wrap gap-1">
                {overlap.items.slice(0, 30).map(item => (
                  <code
                    key={item}
                    className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-warning/10 text-warning ring-1 ring-warning/30"
                  >
                    {item}
                  </code>
                ))}
                {overlap.items.length > 30 && (
                  <span className="text-[10px] text-muted-foreground/60 self-center">
                    {t('moreItems', { count: overlap.items.length - 30 })}
                  </span>
                )}
              </div>
              {overlap.kind === 'translation-keys' && (
                <div className="text-[10px] text-muted-foreground/60 mt-1.5 leading-relaxed">
                  {t('translationKeysNote')}
                </div>
              )}
            </div>
          )}
          {overlap && overlap.kind === 'lua-shadow' && (
            // The compact row only shows the one-word "shadowed" badge; its full
            // explanation lives in that badge's hover title, which a touch user
            // tapping this row open can never see. Same text, shown as real
            // content here instead of relying on hover.
            <div className="px-3 py-2 border-b border-border/30 bg-muted/20 text-[10px] text-muted-foreground/70 leading-relaxed">
              {t('shadowedTooltip')}
            </div>
          )}
          {loading && (
            <div aria-busy="true" className="flex items-center justify-center py-6 text-muted-foreground text-xs">
              <Loader2 aria-hidden="true" className="w-3.5 h-3.5 animate-spin me-2" /> {t('comparingFiles')}
            </div>
          )}
          {error && (
            <div className="p-3 text-xs text-destructive flex items-center gap-2">
              <span className="flex-1 min-w-0 break-words" dir="auto">{error}</span>
              <button onClick={(e) => { e.stopPropagation(); fetchDiff() }} className="shrink-0 text-muted-foreground hover:text-foreground transition-colors focus-visible:ring-1 focus-visible:ring-ring rounded-sm outline-none" title={t('retry')} aria-label={t('retryFileComparisonAria')}>
                <RotateCcw className="w-3 h-3" />
              </button>
            </div>
          )}
          {diff && diff.type === 'text' && <TextDiffView diff={diff} modAName={modAName} modBName={modBName} />}
          {diff && diff.type === 'image' && <ImageDiffView diff={diff} modAName={modAName} modBName={modBName} file={file} />}
          {diff && (diff.type === 'binary' || diff.type === 'text-too-large') && (
            <BinaryDiffView diff={diff} modAName={modAName} modBName={modBName} />
          )}
        </div>
      )}
    </div>
  )
})

// ─── Text diff view ──────────────────────────────────────────────────────────
function TextDiffView({ diff, modAName, modBName }: { diff: TextDiff; modAName: string; modBName: string }) {
  const { t } = useTranslation('fileDiffViewer')
  const [showFull, setShowFull] = useState(false)
  const maxHunks = showFull ? diff.hunks.length : Math.min(diff.hunks.length, MAX_VISIBLE_HUNKS)
  const truncated = diff.hunks.length > MAX_VISIBLE_HUNKS && !showFull

  return (
    <div>
      {/* Header */}
      <div className="flex items-center gap-3 px-3 py-1.5 bg-muted/30 border-b border-border/30 text-[11px] text-muted-foreground">
        <FileCode aria-hidden="true" className="w-3 h-3 shrink-0" />
        <span className="truncate max-w-[80px] sm:max-w-[120px]" title={modAName}>{modAName}</span>
        <span className="text-muted-foreground/70">{t('linesCount', { count: diff.modA.lineCount })}</span>
        <span className="text-muted-foreground/70">→</span>
        <span className="truncate max-w-[80px] sm:max-w-[120px]" title={modBName}>{modBName}</span>
        <span className="text-muted-foreground/70">{t('linesCount', { count: diff.modB.lineCount })}</span>
        <span className="ms-auto shrink-0 tabular-nums">
          <span className="text-success">+{diff.totalAdded}</span>
          {' '}
          <span className="text-destructive">-{diff.totalRemoved}</span>
        </span>
      </div>

      {/* Hunks */}
      <div className="diff-code overflow-x-auto text-[11px] font-mono leading-[1.6] max-h-[250px] sm:max-h-[400px] overflow-y-auto">
        {diff.hunks.slice(0, maxHunks).map((hunk, hIdx) => (
          <div key={hIdx}>
            {hIdx > 0 && (
              <div className="px-3 py-0.5 text-[11px] text-muted-foreground/50 select-none border-t border-dashed border-border/20">
                ···
              </div>
            )}
            {hunk.lines.map((line, lIdx) => (
              <div
                key={`${hIdx}-${lIdx}`}
                className={`diff-line flex ${
                  line.type === 'add'
                    ? 'bg-success/10 diff-line-add'
                    : line.type === 'remove'
                    ? 'bg-destructive/10 diff-line-remove'
                    : ''
                }`}
              >
                <span className="diff-gutter w-8 sm:w-[52px] shrink-0 text-end pe-2 text-muted-foreground/40 select-none border-e border-border/20">
                  {line.type === 'remove' && line.lineA != null ? line.lineA : ''}
                  {line.type === 'context' && line.lineA != null ? line.lineA : ''}
                </span>
                <span className="diff-gutter w-8 sm:w-[52px] shrink-0 text-end pe-2 text-muted-foreground/40 select-none border-e border-border/20">
                  {line.type === 'add' && line.lineB != null ? line.lineB : ''}
                  {line.type === 'context' && line.lineB != null ? line.lineB : ''}
                </span>
                <span className={`w-4 shrink-0 text-center select-none ${
                  line.type === 'add' ? 'text-success/60' : line.type === 'remove' ? 'text-destructive/60' : 'text-transparent'
                }`}>
                  {line.type === 'add' ? '+' : line.type === 'remove' ? '-' : ' '}
                </span>
                <span className="flex-1 min-w-0 whitespace-pre pe-3 text-foreground/80">
                  {line.text}
                </span>
              </div>
            ))}
          </div>
        ))}

        {truncated && (
          <button
            onClick={() => setShowFull(true)}
            aria-expanded={showFull}
            className="w-full text-center py-1.5 text-[11px] text-muted-foreground hover:text-foreground transition-colors border-t border-border/20 focus-visible:ring-1 focus-visible:ring-ring outline-none"
          >
            {t('showMoreSections', { count: diff.hunks.length - MAX_VISIBLE_HUNKS })}
          </button>
        )}
      </div>
    </div>
  )
}

// ─── Image diff view ─────────────────────────────────────────────────────────
function ImageDiffView({ diff, modAName, modBName, file }: { diff: ImageDiff; modAName: string; modBName: string; file: string }) {
  const { t } = useTranslation('fileDiffViewer')
  return (
    <div className="p-3">
      <div className="flex items-center gap-2 text-[11px] text-muted-foreground mb-2">
        <ImageIcon aria-hidden="true" className="w-3 h-3" />
        {t('imageComparison')}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <p className="text-[11px] text-muted-foreground truncate">{modAName} ({formatSize(diff.modA.size)})</p>
          {diff.modA.base64 ? (
            <img
              src={`data:image/${diff.ext.replace('.', '')};base64,${diff.modA.base64}`}
              alt={`${modAName} version of ${file}`}
              loading="lazy"
              className="max-h-32 rounded border border-border/30 bg-[repeating-conic-gradient(rgba(128,128,128,0.1)_0%_25%,transparent_0%_50%)] bg-[length:12px_12px]"
              onError={(e) => { (e.target as HTMLImageElement).style.display = 'none' }}
            />
          ) : (
            <div className="h-20 rounded border border-border/30 flex items-center justify-center text-[11px] text-muted-foreground">
              {t('tooLargeToPreview')}
            </div>
          )}
        </div>
        <div className="space-y-1">
          <p className="text-[11px] text-muted-foreground truncate">{modBName} ({formatSize(diff.modB.size)})</p>
          {diff.modB.base64 ? (
            <img
              src={`data:image/${diff.ext.replace('.', '')};base64,${diff.modB.base64}`}
              alt={`${modBName} version of ${file}`}
              loading="lazy"
              className="max-h-32 rounded border border-border/30 bg-[repeating-conic-gradient(rgba(128,128,128,0.1)_0%_25%,transparent_0%_50%)] bg-[length:12px_12px]"
              onError={(e) => { (e.target as HTMLImageElement).style.display = 'none' }}
            />
          ) : (
            <div className="h-20 rounded border border-border/30 flex items-center justify-center text-[11px] text-muted-foreground">
              {t('tooLargeToPreview')}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

// ─── Binary diff view ────────────────────────────────────────────────────────
function BinaryDiffView({ diff, modAName, modBName }: { diff: BinaryDiff; modAName: string; modBName: string }) {
  const { t } = useTranslation('fileDiffViewer')
  return (
    <div className="p-3 text-xs text-muted-foreground">
      <div className="flex items-center gap-2 mb-2">
        <FileQuestion aria-hidden="true" className="w-3 h-3" />
        {diff.type === 'text-too-large' ? t('fileTooLargeInline') : t('binaryFileInline')}
      </div>
      <div className="grid grid-cols-2 gap-3 text-[11px] leading-relaxed">
        <div>
          <p className="font-medium text-foreground/80">{modAName}</p>
          <p>{formatSize(diff.modA.size)}{diff.modA.hash && ` · ${diff.modA.hash.slice(0, 8)}…`}</p>
        </div>
        <div>
          <p className="font-medium text-foreground/80">{modBName}</p>
          <p>{formatSize(diff.modB.size)}{diff.modB.hash && ` · ${diff.modB.hash.slice(0, 8)}…`}</p>
        </div>
      </div>
    </div>
  )
}

import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { KeyRound, ShieldAlert, Loader2, Copy, Check, AlertCircle, SlidersHorizontal } from 'lucide-react'
import { PageHeader } from '@/components/PageHeader'
import { EmptyState } from '@/components/EmptyState'
import { SaveBar } from '@/components/SaveBar'
import { Button } from '@/components/ui/button'
import { SectionCard } from '@/components/ui/section-card'
import { StatusPill } from '@/components/ui/status-pill'
import { Skeleton } from '@/components/ui/skeleton'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { HelpTip } from '@/components/HelpTip'
import { Switch } from '@/components/ui/switch'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useToast } from '@/components/ui/use-toast'
import { copyText } from '@/lib/utils'
import {
  oidcSettingsApi,
  ApiError,
  type OidcSettingsFields,
  type OidcSettingsWithEnv,
  type OidcSettingsUpdate,
  type OidcDiscoveredMetadata,
} from '@/lib/api'
import { getUserErrorMessage } from '@/lib/errorMessage'
import { MASKED_SECRET, editMaskedSecret } from '@/lib/maskedSecret'

// Prefills the issuer URL SHAPE and recommended scope for a known provider
// -- not a locked-in choice. The operator still has to substitute their own
// values (tenant ID, realm name, app slug, ...) for anything in angle
// brackets, and can freely edit the result same as the free-form path.
// issuerTemplate/scope are technical values (like fields.issuerUrlPlaceholder
// below), not translated content -- only the picker's own labels are.
interface ProviderPreset {
  id: string
  issuerTemplate: string
  scope: string
}
const PROVIDER_PRESETS: ProviderPreset[] = [
  { id: 'google', issuerTemplate: 'https://accounts.google.com', scope: 'openid email profile' },
  {
    id: 'authentik',
    issuerTemplate: 'https://<authentik-domain>/application/o/<app-slug>/',
    scope: 'openid email profile',
  },
  {
    id: 'keycloak',
    issuerTemplate: 'https://<keycloak-domain>/realms/<realm-name>',
    scope: 'openid email profile',
  },
  {
    id: 'azuread',
    issuerTemplate: 'https://login.microsoftonline.com/<tenant-id>/v2.0',
    scope: 'openid email profile',
  },
  { id: 'okta', issuerTemplate: 'https://<okta-domain>/oauth2/default', scope: 'openid email profile' },
  { id: 'auth0', issuerTemplate: 'https://<your-domain>.auth0.com/', scope: 'openid email profile' },
]
const CUSTOM_PRESET_ID = 'custom'

// Matches server/utils/sanitize.js's isMaskedSecret() -- prefilling the
// field with exactly this sentinel when a secret is already stored, and
// submitting it back unchanged, is how the server knows "leave it alone"
// (GET never returns the real value, not even masked, so there is nothing
// else to prefill with).
const MASKED_SECRET_SENTINEL = MASKED_SECRET

const FIELD_KEYS = (['issuerUrl', 'clientId', 'redirectUri', 'scope', 'providerName'] as const) satisfies readonly (keyof OidcSettingsFields)[]
type FieldKey = (typeof FIELD_KEYS)[number]

// Compile-time guard for buildUpdatePayload below: FIELD_KEYS plus
// allowInsecureHttp (handled separately there -- it's a boolean, not part of
// the string-keyed `form` object) must cover every key OidcSettingsFields
// has. bughunt-2026-08-31: this list can silently fall out of sync with the
// type it's meant to mirror -- same shape as the mapConfigsEqual bug fixed
// earlier tonight, just not yet armed since the two currently match. If a
// field is ever added to OidcSettingsFields (client/src/lib/api.ts) without
// also adding it here, this line fails to compile instead of letting
// buildUpdatePayload silently drop the new field from every save. The
// `satisfies` clause above catches the opposite mistake -- a FIELD_KEYS
// entry that isn't a real OidcSettingsFields key at all (typo, or a key
// that no longer exists).
type UncoveredOidcSettingsField = Exclude<keyof OidcSettingsFields, FieldKey | 'allowInsecureHttp'>
const _assertFieldKeysCoversOidcSettingsFields: UncoveredOidcSettingsField extends never
  ? true
  : { MISSING_FROM_FIELD_KEYS: UncoveredOidcSettingsField } = true
void _assertFieldKeysCoversOidcSettingsFields

// `embedded`: rendered inside a Settings tab panel instead of as its own
// route -- see the matching note on Users.tsx.
// `onDirtyChange`: tells the embedding page whether the form holds unsaved
// edits; Settings then keeps this tab mounted (hidden, `active` false) while
// another tab is open, so switching tabs doesn't throw the edits away.
// `active`: false while hidden that way -- no save bar, so no Ctrl+S that
// would save edits the operator can't see (Settings guards leaving instead).
export default function OidcSettings({
  embedded = false,
  active = true,
  onDirtyChange,
}: {
  embedded?: boolean
  active?: boolean
  onDirtyChange?: (dirty: boolean) => void
}) {
  const { t } = useTranslation('oidcSettings')
  const { toast } = useToast()

  const [settings, setSettings] = useState<OidcSettingsWithEnv | null>(null)
  const [loading, setLoading] = useState(true)
  const [permissionDenied, setPermissionDenied] = useState(false)
  const [loadError, setLoadError] = useState<{ cause: unknown } | null>(null)

  const [form, setForm] = useState<Record<FieldKey, string>>({
    issuerUrl: '',
    clientId: '',
    redirectUri: '',
    scope: '',
    providerName: '',
  })
  const [clientSecret, setClientSecret] = useState('')
  const [allowInsecureHttp, setAllowInsecureHttp] = useState(false)

  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [selectedPreset, setSelectedPreset] = useState<string>(CUSTOM_PRESET_ID)
  const [discoveryResult, setDiscoveryResult] = useState<OidcDiscoveredMetadata | null>(null)

  const applySettings = (data: OidcSettingsWithEnv) => {
    setSettings(data)
    setForm({
      issuerUrl: data.issuerUrl,
      clientId: data.clientId,
      redirectUri: data.redirectUri,
      scope: data.scope,
      providerName: data.providerName,
    })
    setClientSecret(data.clientSecretConfigured ? MASKED_SECRET_SENTINEL : '')
    setAllowInsecureHttp(data.allowInsecureHttp)
  }

  const fetchSettings = useCallback(async () => {
    setLoading(true)
    setPermissionDenied(false)
    setLoadError(null)
    try {
      const data = await oidcSettingsApi.get()
      applySettings(data)
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) {
        setPermissionDenied(true)
      } else {
        setLoadError({ cause: error })
      }
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchSettings()
  }, [fetchSettings])

  // Only the fields that actually changed from what GET returned -- PUT is a
  // partial update, same convention as PUT /api/servers/:id.
  function buildUpdatePayload(): OidcSettingsUpdate {
    if (!settings) return {}
    const updates: OidcSettingsUpdate = {}
    for (const key of FIELD_KEYS) {
      if (form[key] !== settings[key]) updates[key] = form[key]
    }
    if (allowInsecureHttp !== settings.allowInsecureHttp) {
      updates.allowInsecureHttp = allowInsecureHttp
    }
    // An untouched secret field (the sentinel, or empty when none is saved)
    // is left out: the server reads any sent secret as an admin-only change.
    if (clientSecret !== (settings.clientSecretConfigured ? MASKED_SECRET_SENTINEL : '')) {
      updates.clientSecret = clientSecret
    }
    return updates
  }

  async function handleSave() {
    setSaving(true)
    setFormError(null)
    setDiscoveryResult(null)
    try {
      const updates = buildUpdatePayload()
      const result = await oidcSettingsApi.update(updates)
      await fetchSettings()
      toast({
        title: t('toasts.settingsSavedTitle'),
        description: t('toasts.settingsSavedDescription'),
        variant: 'success',
      })
      void result
    } catch (error) {
      setFormError(getUserErrorMessage(error, t('toasts.unknownError')))
    } finally {
      setSaving(false)
    }
  }

  async function handleTestConnection() {
    setTesting(true)
    setFormError(null)
    setDiscoveryResult(null)
    try {
      const updates = buildUpdatePayload()
      // apiPost's shared handleResponse() throws on an HTTP 200 body with
      // `success: false` (this codebase's other way of saying "this
      // failed" -- see lib/api.ts) rather than resolving with it, so a
      // discovery/credential-check failure always lands in the catch below,
      // never in a `result.success === false` branch here. A resolved
      // result here means the provider actually accepted these credentials
      // (not just that discovery worked) -- see testOidcDiscovery's own
      // comment in server/services/oidc.js for the invalid_grant-is-success
      // reasoning.
      const result = await oidcSettingsApi.testConnection(updates)
      setDiscoveryResult(result.metadata)
      toast({
        title: t('toasts.testSuccessTitle'),
        description: t('toasts.testSuccessDescription'),
        variant: 'success',
      })
    } catch (error) {
      // `undetermined` (network failure, an HTML error page, an OAuth error
      // code we don't recognise) is NOT the same claim as "these
      // credentials are wrong" -- it gets its own title/tone rather than
      // collapsing into the same destructive-red "Connection failed" toast
      // a confirmed rejection gets.
      const isUndetermined = error instanceof ApiError && error.code === 'OIDC_TEST_UNDETERMINED'
      toast({
        title: isUndetermined ? t('toasts.testUndeterminedTitle') : t('toasts.testFailedTitle'),
        description: getUserErrorMessage(error, t('toasts.unknownError')),
        variant: isUndetermined ? 'default' : 'destructive',
      })
    } finally {
      setTesting(false)
    }
  }

  // Prefills the issuer URL/scope shape for a known provider -- the
  // operator still edits in their own tenant/realm/domain. Skips a field
  // that's env-pinned (disabled in the UI below) so this can't silently
  // write to something the operator has no way to actually change.
  function handlePresetChange(id: string) {
    setSelectedPreset(id)
    setDiscoveryResult(null)
    const preset = PROVIDER_PRESETS.find((p) => p.id === id)
    if (!preset) return
    setForm((prev) => ({
      ...prev,
      issuerUrl: envOverrides?.issuerUrl ? prev.issuerUrl : preset.issuerTemplate,
      scope: envOverrides?.scope ? prev.scope : preset.scope,
    }))
  }

  async function handleUseRedirectUri() {
    if (!settings) return
    setForm((prev) => ({ ...prev, redirectUri: settings.suggestedRedirectUri }))
    const ok = await copyText(settings.suggestedRedirectUri)
    if (ok) {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  const envOverrides = settings?.envOverrides
  // Which provider vouches for sign-ins is admin-only (server/routes/oidc.js);
  // panel.settings alone keeps the display name and scope.
  const providerLocked = settings?.providerFieldsEditable === false
  // What Save would send: the fields that differ from what was loaded. The
  // save bar shows while there is any, and the leave-page guard with it.
  const changedFieldCount = settings ? Object.keys(buildUpdatePayload()).length : 0
  const dirty = changedFieldCount > 0

  useEffect(() => {
    onDirtyChange?.(dirty)
  }, [dirty, onDirtyChange])
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange])

  return (
    <div className={embedded ? 'space-y-6' : 'space-y-6 page-transition'}>
      {!embedded && (
        <PageHeader title={t('pageHeader.title')} description={t('pageHeader.description')} />
      )}

      {loading ? (
        <div role="status" aria-busy="true" aria-label={t('loading')} className="space-y-5 rounded-xl border border-border/60 bg-card p-5">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="space-y-2">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-10 w-full" />
            </div>
          ))}
        </div>
      ) : permissionDenied ? (
        <EmptyState
          type="accessDenied"
          icon={<ShieldAlert className="h-14 w-14 text-muted-foreground/40" />}
          title={t('permissionDenied.title')}
          description={t('permissionDenied.description')}
        />
      ) : loadError ? (
        <EmptyState
          type="noData"
          title={t('loadError.title')}
          description={getUserErrorMessage(loadError.cause, t('toasts.unknownError'))}
          action={{ label: t('loadError.retry'), onClick: fetchSettings }}
        />
      ) : settings ? (
        <>
          <SectionCard
            icon={KeyRound}
            title={t('sections.provider')}
            description={
              <>
                <span className="block">{t('sections.providerDescription')}</span>
                {!settings.configured && <span className="block">{t('status.notConfiguredHint')}</span>}
                {providerLocked && <span className="block">{t('providerAdminOnlyNote')}</span>}
              </>
            }
            status={
              settings.configured ? (
                <StatusPill size="sm" tone="ok" label={t('status.configured')} />
              ) : (
                <StatusPill size="sm" tone="idle" label={t('status.notConfigured')} />
              )
            }
            actions={
              <Button variant="outline" size="sm" onClick={handleTestConnection} disabled={saving || testing}>
                {testing && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                {testing ? t('actions.testing') : t('actions.testConnection')}
              </Button>
            }
          >
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="oidc-provider-preset">{t('providerPresets.label')}</Label>
                  <Select value={selectedPreset} onValueChange={handlePresetChange} disabled={providerLocked}>
                    <SelectTrigger id="oidc-provider-preset">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={CUSTOM_PRESET_ID}>{t('providerPresets.custom')}</SelectItem>
                      {PROVIDER_PRESETS.map((preset) => (
                        <SelectItem key={preset.id} value={preset.id}>
                          {t(`providerPresets.${preset.id}.label`)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">{t('providerPresets.help')}</p>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="oidc-provider-name">{t('fields.providerName')}</Label>
                  <Input
                    id="oidc-provider-name"
                    value={form.providerName}
                    onChange={(e) => setForm((prev) => ({ ...prev, providerName: e.target.value }))}
                    placeholder={t('fields.providerNamePlaceholder')}
                    disabled={envOverrides?.providerName}
                  />
                  <p className="text-xs text-muted-foreground">
                    {/* "SSO" is the sign-in button's own fallback (Login.tsx) when no name is set. */}
                    {envOverrides?.providerName
                      ? t('envPinnedNote')
                      : t('fields.providerNameHelp', { name: form.providerName.trim() || 'SSO' })}
                  </p>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="oidc-issuer-url">{t('fields.issuerUrl')}</Label>
                <Input
                  id="oidc-issuer-url"
                  value={form.issuerUrl}
                  onChange={(e) => {
                    setForm((prev) => ({ ...prev, issuerUrl: e.target.value }))
                    setDiscoveryResult(null)
                  }}
                  placeholder={t('fields.issuerUrlPlaceholder')}
                  disabled={envOverrides?.issuerUrl || providerLocked}
                />
                <p className="text-xs text-muted-foreground">
                  {envOverrides?.issuerUrl ? t('envPinnedNote') : t('fields.issuerUrlHelp')}
                </p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="oidc-redirect-uri">{t('fields.redirectUri')}</Label>
                <Input
                  id="oidc-redirect-uri"
                  value={form.redirectUri}
                  onChange={(e) => {
                    setForm((prev) => ({ ...prev, redirectUri: e.target.value }))
                    setDiscoveryResult(null)
                  }}
                  disabled={envOverrides?.redirectUri || providerLocked}
                />
                {envOverrides?.redirectUri ? (
                  <p className="text-xs text-muted-foreground">{t('envPinnedNote')}</p>
                ) : providerLocked ? null : (
                  <>
                    <div className="flex flex-wrap items-center gap-2 rounded-md border border-primary/30 bg-primary/[0.04] px-2.5 py-2 text-xs">
                      <span className="text-muted-foreground">{t('fields.redirectUriHelp')}</span>
                      <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-foreground/85">
                        {settings.suggestedRedirectUri}
                      </code>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="ms-auto h-7 gap-1.5 px-2 text-xs"
                        onClick={handleUseRedirectUri}
                      >
                        {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                        {t('fields.useAndCopy')}
                      </Button>
                    </div>
                    <p className="text-xs text-muted-foreground">{t('fields.redirectUriConfirmNote')}</p>
                  </>
                )}
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <Label htmlFor="oidc-client-id">{t('fields.clientId')}</Label>
                    <HelpTip label={t('fields.clientId')}>{t('fields.clientIdHelp')}</HelpTip>
                  </div>
                  <Input
                    id="oidc-client-id"
                    value={form.clientId}
                    onChange={(e) => {
                      setForm((prev) => ({ ...prev, clientId: e.target.value }))
                      setDiscoveryResult(null)
                    }}
                    disabled={envOverrides?.clientId || providerLocked}
                  />
                  {envOverrides?.clientId && (
                    <p className="text-xs text-muted-foreground">{t('envPinnedNote')}</p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="oidc-client-secret">{t('fields.clientSecret')}</Label>
                  <Input
                    id="oidc-client-secret"
                    type="password"
                    value={clientSecret}
                    onChange={(e) => {
                      setClientSecret(editMaskedSecret(clientSecret, e.target.value))
                      setDiscoveryResult(null)
                    }}
                    placeholder={
                      settings.clientSecretConfigured
                        ? t('fields.clientSecretPlaceholderConfigured')
                        : t('fields.clientSecretPlaceholderEmpty')
                    }
                    disabled={envOverrides?.clientSecret || providerLocked}
                  />
                  {envOverrides?.clientSecret ? (
                    <p className="text-xs text-muted-foreground">{t('envPinnedNote')}</p>
                  ) : settings.clientSecretConfigured ? (
                    <p className="text-xs text-muted-foreground">{t('fields.clientSecretConfiguredHelp')}</p>
                  ) : null}
                </div>
              </div>
          </SectionCard>

          <SectionCard
            icon={SlidersHorizontal}
            title={t('sections.advanced')}
            description={t('sections.advancedDescription')}
          >
              <div className="space-y-1.5">
                <Label htmlFor="oidc-scope">{t('fields.scope')}</Label>
                <Input
                  id="oidc-scope"
                  value={form.scope}
                  onChange={(e) => {
                    setForm((prev) => ({ ...prev, scope: e.target.value }))
                    setDiscoveryResult(null)
                  }}
                  disabled={envOverrides?.scope}
                />
                <p className="text-xs text-muted-foreground">
                  {envOverrides?.scope ? t('envPinnedNote') : t('fields.scopeHelp')}
                </p>
              </div>

              <div className="flex items-start justify-between gap-4 rounded-md border border-border/60 p-3">
                <div className="space-y-0.5">
                  <Label htmlFor="oidc-allow-insecure-http">{t('fields.allowInsecureHttp')}</Label>
                  <p className="text-xs text-muted-foreground">{t('fields.allowInsecureHttpHelp')}</p>
                  {envOverrides?.allowInsecureHttp && (
                    <p className="text-xs text-muted-foreground">{t('envPinnedNote')}</p>
                  )}
                </div>
                <Switch
                  id="oidc-allow-insecure-http"
                  checked={allowInsecureHttp}
                  onCheckedChange={setAllowInsecureHttp}
                  disabled={envOverrides?.allowInsecureHttp || providerLocked}
                />
              </div>
          </SectionCard>

          {formError && (
            <p role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-sm text-foreground">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
              <span className="min-w-0 [overflow-wrap:anywhere]">{formError}</span>
            </p>
          )}

            {discoveryResult && (
              <div className="space-y-2.5 rounded-xl border border-primary/25 bg-primary/5 p-4 text-sm">
                <p className="font-medium text-foreground">{t('discoveryResult.title')}</p>
                <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
                  <div className="min-w-0 space-y-0.5">
                    <dt className="text-xs text-muted-foreground">{t('discoveryResult.issuer')}</dt>
                    <dd className="break-all font-mono text-xs">{discoveryResult.issuer}</dd>
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <dt className="text-xs text-muted-foreground">{t('discoveryResult.authorizationEndpoint')}</dt>
                    <dd className="break-all font-mono text-xs">
                      {discoveryResult.authorizationEndpoint || t('discoveryResult.notAvailable')}
                    </dd>
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <dt className="text-xs text-muted-foreground">{t('discoveryResult.tokenEndpoint')}</dt>
                    <dd className="break-all font-mono text-xs">
                      {discoveryResult.tokenEndpoint || t('discoveryResult.notAvailable')}
                    </dd>
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <dt className="text-xs text-muted-foreground">{t('discoveryResult.userinfoEndpoint')}</dt>
                    <dd className="break-all font-mono text-xs">
                      {discoveryResult.userinfoEndpoint || t('discoveryResult.notAvailable')}
                    </dd>
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <dt className="text-xs text-muted-foreground">{t('discoveryResult.jwksUri')}</dt>
                    <dd className="break-all font-mono text-xs">{discoveryResult.jwksUri || t('discoveryResult.notAvailable')}</dd>
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <dt className="text-xs text-muted-foreground">{t('discoveryResult.scopesSupported')}</dt>
                    <dd className="break-all font-mono text-xs">
                      {discoveryResult.scopesSupported.length > 0
                        ? discoveryResult.scopesSupported.join(', ')
                        : t('discoveryResult.scopesNone')}
                    </dd>
                  </div>
                </dl>
              </div>
            )}
        </>
      ) : null}

      {/* One save for the sign-in settings: it shows while any field differs
          from what was loaded, saves on Ctrl+S and asks before the page is
          left with the edits unsaved. */}
      {settings && active && (
        <SaveBar
          dirty={dirty}
          saving={saving}
          onSave={handleSave}
          onDiscard={() => {
            applySettings(settings)
            setSelectedPreset(CUSTOM_PRESET_ID)
            setDiscoveryResult(null)
            setFormError(null)
          }}
          changeCount={changedFieldCount}
          disabledReason={testing ? t('actions.testing') : undefined}
          saveLabel={t('actions.save')}
        />
      )}
    </div>
  )
}

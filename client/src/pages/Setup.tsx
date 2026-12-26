import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../contexts/AuthContext'
import { ApiError } from '../lib/api'
import { getUserErrorMessage } from '../lib/errorMessage'
import { PASSWORD_MIN_LENGTH, exceedsPasswordMaxBytes, meetsPasswordMinLength } from '../lib/passwordPolicy'
import { toast } from '../components/ui/use-toast'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { Label } from '../components/ui/label'
import { Checkbox } from '../components/ui/checkbox'
import { AuthScreenLayout } from '../components/AuthScreenLayout'
import { HelpTip } from '../components/HelpTip'
import { DisabledReason } from '../components/DisabledReason'
import { AlertTriangle, ArrowRight, CheckCircle, Eye, EyeOff, KeyRound, Loader2, ShieldAlert, XCircle } from 'lucide-react'

type StrengthKey = 'tooShort' | 'weak' | 'fair' | 'good' | 'strong'

type PasswordStrength = {
  score: 0 | 1 | 2 | 3 | 4
  key: StrengthKey | null
  tone: 'empty' | 'weak' | 'fair' | 'good' | 'strong'
}

function scorePassword(pw: string): PasswordStrength {
  if (!pw) return { score: 0, key: null, tone: 'empty' }
  let score = 0
  if (pw.length >= PASSWORD_MIN_LENGTH) score++
  if (pw.length >= 12) score++
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score++
  if (/\d/.test(pw) && /[^A-Za-z0-9]/.test(pw)) score++
  if (pw.length >= 16) score = Math.min(4, score + 1)
  const map: Record<number, PasswordStrength> = {
    0: { score: 1, key: 'tooShort', tone: 'weak' },
    1: { score: 1, key: 'weak', tone: 'weak' },
    2: { score: 2, key: 'fair', tone: 'fair' },
    3: { score: 3, key: 'good', tone: 'good' },
    4: { score: 4, key: 'strong', tone: 'strong' },
  }
  return map[Math.min(4, score) as 0 | 1 | 2 | 3 | 4]
}

export default function Setup() {
  const { t } = useTranslation('setup')
  const { setup, retryAuthCheck } = useAuth()
  const [username, setUsername] = useState('admin')
  const [setupToken, setSetupToken] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [panelPort, setPanelPort] = useState('3001')
  const [showPassword, setShowPassword] = useState(false)
  const [rememberMe, setRememberMe] = useState(true)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [capsLockOn, setCapsLockOn] = useState(false)
  const errorId = error ? 'setup-error' : undefined
  const usernameHintId = 'setup-username-hint'
  const passwordHintId = 'setup-password-hint'
  const confirmHintId = 'setup-confirm-hint'

  const passwordsMatch = password === confirmPassword
  const passwordLongEnough = meetsPasswordMinLength(password)
  const usernameValid = /^[a-zA-Z0-9_-]{3,32}$/.test(username)
  const panelPortNumber = Number(panelPort)
  const panelPortValid = Number.isInteger(panelPortNumber) && panelPortNumber >= 1024 && panelPortNumber <= 65535
  const strength = useMemo(() => scorePassword(password), [password])
  // What the disabled submit is waiting for: the first check below that
  // fails, in handleSubmit's order and wording.
  const submitBlockedReason = !setupToken.trim()
    ? t('errors.setupTokenRequired')
    : !usernameValid
      ? t('errors.invalidUsername')
      : !passwordLongEnough
        ? t('errors.passwordTooShort')
        : !passwordsMatch
          ? t('errors.passwordsDontMatch')
          : !panelPortValid
            ? t('errors.invalidPort')
            : null

  const detectCaps = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // getModifierState is supported across all evergreen browsers; guard for safety.
    if (typeof e.getModifierState === 'function') {
      setCapsLockOn(e.getModifierState('CapsLock'))
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')

    if (!setupToken.trim()) {
      setError(t('errors.setupTokenRequired'))
      return
    }
    if (!usernameValid) {
      setError(t('errors.invalidUsername'))
      return
    }
    if (!passwordLongEnough) {
      setError(t('errors.passwordTooShort'))
      return
    }
    if (exceedsPasswordMaxBytes(password)) {
      setError(t('PASSWORD_TOO_LONG_BYTES', { ns: 'errors' }))
      return
    }
    if (!passwordsMatch) {
      setError(t('errors.passwordsDontMatch'))
      return
    }
    if (!panelPortValid) {
      setError(t('errors.invalidPort'))
      return
    }

    setLoading(true)
    try {
      await setup(username, password, rememberMe, panelPort, setupToken.trim())
    } catch (err) {
      // An account exists already (finished in another tab or browser, or the
      // panel was set up while this form was open). Nothing is left to do
      // here, and this screen is only shown while the panel believes setup is
      // pending, so re-check: the app then moves on to the sign-in screen.
      // Saying "use login instead" next to a form with no way to log in was a
      // dead end.
      if (err instanceof ApiError && err.code === 'SETUP_ALREADY_COMPLETED') {
        toast({ description: getUserErrorMessage(err, t('errors.setupFailed')) })
        retryAuthCheck()
        return
      }
      const message = err instanceof Error ? err.message : ''
      setError(
        message === 'SETUP_TOKEN_REQUIRED'
          ? t('errors.invalidSetupToken')
          : getUserErrorMessage(err, t('errors.setupFailed')),
      )
    } finally {
      setLoading(false)
    }
  }

  return (
    <AuthScreenLayout
      badge={t('badge')}
      title={t('cardTitle')}
      description={`${t('description')} ${t('cardDescription')}`}
      footer={
        <span className="inline-flex items-start gap-1.5 text-start">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" aria-hidden="true" />
          <span>{t('footer')}</span>
        </span>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div
            id="setup-error"
            role="alert"
            aria-live="assertive"
            className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-sm text-foreground"
          >
            <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <div className="space-y-2 rounded-lg border border-primary/25 bg-primary/5 p-3">
          <Label htmlFor="setupToken" className="flex items-center gap-1.5">
            <ShieldAlert className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            {t('setupToken.label')}
          </Label>
          <Input
            id="setupToken"
            type="text"
            value={setupToken}
            onChange={(e) => setSetupToken(e.target.value)}
            placeholder={t('setupToken.placeholder')}
            autoComplete="off"
            disabled={loading}
            aria-describedby="setup-token-hint"
            required
          />
          <p id="setup-token-hint" className="text-xs leading-5 text-muted-foreground">
            {t('setupToken.help')}
          </p>
        </div>

        <div className="space-y-2">
          <Label htmlFor="username">{t('username.label')}</Label>
          <Input
            id="username"
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder={t('username.placeholder')}
            autoComplete="username"
            autoFocus
            maxLength={32}
            disabled={loading}
            aria-describedby={[usernameHintId, errorId].filter(Boolean).join(' ')}
            aria-invalid={Boolean(error && !usernameValid)}
            required
          />
          <div id={usernameHintId} className="flex items-center gap-1.5 text-xs leading-5">
            {username.length === 0 ? (
              <span className="text-muted-foreground">
                {t('username.hintEmpty')}
              </span>
            ) : usernameValid ? (
              <>
                <CheckCircle className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                <span className="text-primary">{t('username.hintValid')}</span>
              </>
            ) : (
              <>
                <div className="h-3.5 w-3.5 rounded-full border border-destructive" aria-hidden="true" />
                <span className="text-destructive">{t('username.hintInvalid')}</span>
              </>
            )}
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor="panelPort">{t('panelPort.label')}</Label>
          <Input
            id="panelPort"
            type="number"
            value={panelPort}
            onChange={(e) => setPanelPort(e.target.value)}
            min="1024"
            max="65535"
            inputMode="numeric"
            disabled={loading}
            aria-invalid={Boolean(error && !panelPortValid)}
            required
          />
          <p className="text-xs leading-5 text-muted-foreground">
            {t('panelPort.help')}
          </p>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label htmlFor="password">{t('password.label')}</Label>
            {capsLockOn && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-warning" role="status">
                <KeyRound className="h-3 w-3" aria-hidden="true" />
                {t('password.capsLockOn')}
              </span>
            )}
          </div>
          <div className="relative">
            <Input
              id="password"
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={detectCaps}
              onKeyUp={detectCaps}
              onBlur={() => setCapsLockOn(false)}
              placeholder="••••••••"
              autoComplete="new-password"
              className="pe-10"
              disabled={loading}
              aria-describedby={[passwordHintId, errorId].filter(Boolean).join(' ')}
              aria-invalid={Boolean(error && !passwordLongEnough)}
              required
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              className="absolute end-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              title={showPassword ? t('password.hidePassword') : t('password.showPassword')}
              aria-label={showPassword ? t('password.hidePassword') : t('password.showPassword')}
              aria-pressed={showPassword}
            >
              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>

          {/* Strength meter — 4 segments */}
          <div id={passwordHintId} className="space-y-1.5">
            <div className="flex items-center gap-1" aria-hidden="true">
              {[1, 2, 3, 4].map((i) => {
                const filled = strength.score >= i
                const tone = strength.tone
                const cls = !filled
                  ? 'bg-muted/40'
                  : tone === 'weak'
                    ? 'bg-destructive/70'
                    : tone === 'fair'
                      ? 'bg-warning/70'
                      : tone === 'good'
                        ? 'bg-primary/70'
                        : 'bg-success/80'
                return (
                  <span
                    key={i}
                    className={`h-1 flex-1 rounded-full transition-colors duration-200 ${cls}`}
                  />
                )
              })}
            </div>
            <div className="flex items-center justify-between text-xs leading-5">
              <span className="flex items-center gap-1.5">
                {passwordLongEnough ? (
                  <CheckCircle className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                ) : (
                  <div className="h-3.5 w-3.5 rounded-full border border-muted-foreground/30" aria-hidden="true" />
                )}
                <span className={passwordLongEnough ? 'text-primary' : 'text-muted-foreground'}>
                  {t('password.hint')}
                </span>
              </span>
              {strength.key && (
                <span
                  className={
                    strength.tone === 'weak'
                      ? 'text-destructive'
                      : strength.tone === 'fair'
                        ? 'text-warning'
                        : strength.tone === 'good'
                          ? 'text-primary'
                          : 'text-success'
                  }
                  aria-live="polite"
                >
                  {t(`password.strength.${strength.key}`)}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor="confirmPassword">{t('confirmPassword.label')}</Label>
          <Input
            id="confirmPassword"
            type={showPassword ? 'text' : 'password'}
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            onKeyDown={detectCaps}
            onKeyUp={detectCaps}
            onBlur={() => setCapsLockOn(false)}
            placeholder="••••••••"
            autoComplete="new-password"
            disabled={loading}
            aria-describedby={[confirmHintId, errorId].filter(Boolean).join(' ')}
            aria-invalid={Boolean(confirmPassword && !passwordsMatch)}
            required
          />
          {confirmPassword && (
            <div id={confirmHintId} className="flex items-center gap-1.5 text-xs leading-5">
              {passwordsMatch ? (
                <CheckCircle className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
              ) : (
                <div className="h-3.5 w-3.5 rounded-full border border-destructive" aria-hidden="true" />
              )}
              <span className={passwordsMatch ? 'text-primary' : 'text-destructive'}>
                {passwordsMatch ? t('confirmPassword.match') : t('confirmPassword.noMatch')}
              </span>
            </div>
          )}
          {!confirmPassword && (
            <p id={confirmHintId} className="text-xs leading-5 text-muted-foreground">
              {t('confirmPassword.hint')}
            </p>
          )}
        </div>

        <div className="flex items-center space-x-2 rounded-lg border border-border/60 bg-muted/15 px-3 py-2.5">
          <Checkbox
            id="rememberMe"
            checked={rememberMe}
            onCheckedChange={(checked) => setRememberMe(checked === true)}
          />
          <Label htmlFor="rememberMe" className="flex cursor-pointer items-center gap-1.5 text-sm font-normal text-foreground/90">
            {t('rememberMe')}
          </Label>
          <HelpTip label={t('rememberMe')}>{t('rememberMeHelp')}</HelpTip>
        </div>

        <DisabledReason reason={loading ? null : submitBlockedReason} className="w-full">
          <Button
            type="submit"
            className="w-full onboarding-cta"
            disabled={loading || !setupToken.trim() || !usernameValid || !passwordLongEnough || !passwordsMatch || !panelPortValid}
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                {t('submitting')}
              </>
            ) : (
              <>
                {t('submit')}
                <ArrowRight className="ms-1 h-4 w-4 rtl:-scale-x-100" aria-hidden="true" />
              </>
            )}
          </Button>
        </DisabledReason>

        {/* What the operator does once the account exists: a plain list, not
            a progress stepper (this screen is the only step it can show). */}
        <section aria-labelledby="setup-next-heading" className="rounded-lg border border-border/60 bg-muted/40 p-4">
          <h3 id="setup-next-heading" className="text-sm font-medium text-foreground">
            {t('afterThisStep.nextHeading')}
          </h3>
          <ol className="mt-2 list-decimal space-y-2 ps-5 text-sm marker:text-muted-foreground">
            <li>
              <p className="font-medium text-foreground">{t('afterThisStep.step1Title')}</p>
              <p className="text-xs leading-5 text-muted-foreground">{t('afterThisStep.step1Desc')}</p>
            </li>
            <li>
              <p className="font-medium text-foreground">{t('afterThisStep.step2Title')}</p>
              <p className="text-xs leading-5 text-muted-foreground">{t('afterThisStep.step2Desc')}</p>
            </li>
            <li>
              <p className="font-medium text-foreground">{t('afterThisStep.step3Title')}</p>
              <p className="text-xs leading-5 text-muted-foreground">{t('afterThisStep.step3Desc')}</p>
            </li>
          </ol>
        </section>
      </form>
    </AuthScreenLayout>
  )
}

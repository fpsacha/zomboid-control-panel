import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router-dom'
import { Users as UsersIcon, UserPlus, ShieldAlert, Loader2, ArrowRight, Trash2, Link2, Unlink, LogOut, AlertTriangle } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { isDemoMode } from '@/lib/demoMode'
import { useAuth } from '@/contexts/AuthContext'
import { useConfirm } from '@/contexts/ConfirmContext'
import { PageHeader } from '@/components/PageHeader'
import { PageSkeleton } from '@/components/PageSkeleton'
import { EmptyState } from '@/components/EmptyState'
import { Button } from '@/components/ui/button'
import { SectionCard } from '@/components/ui/section-card'
import { RowActions, type RowActionItem } from '@/components/ui/row-actions'
import { Skeleton } from '@/components/ui/skeleton'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { HelpTip } from '@/components/HelpTip'
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useToast } from '@/components/ui/use-toast'
import {
  usersApi,
  permissionsApi,
  ApiError,
  type ManagedUserAccount,
  type RoleInfo,
} from '@/lib/api'
import { getUserErrorMessage } from '@/lib/errorMessage'
import { exceedsPasswordMaxBytes, meetsPasswordMinLength } from '@/lib/passwordPolicy'
import { useDateFormat } from '@/lib/dateFormat'

// Mirrors server/services/permissions.js's RECOVERY_CAPABILITIES, checked in
// the same order -- lets the client fill in the {{action}} placeholder in
// errors:ROLE_LOCKOUT_LAST_MANAGER when deleting a user would remove the
// last holder of one of these two capabilities.
function recoveryActionKeyForRole(role: RoleInfo | undefined): 'lockout.actionManageRoles' | 'lockout.actionManageUsers' | null {
  if (!role) return null
  if (role.capabilities.includes('roles.manage')) return 'lockout.actionManageRoles'
  if (role.capabilities.includes('users.manage')) return 'lockout.actionManageUsers'
  return null
}

// The address of the account's most recently linked SSO identity, for the
// "linked" toast: it shows the admin whose identity was actually linked.
function newestIdentityEmail(user: ManagedUserAccount | undefined): string | null {
  const identities = [...(user?.externalIdentities ?? [])]
  identities.sort((a, b) => (a.linkedAt ?? '').localeCompare(b.linkedAt ?? ''))
  return identities.pop()?.email ?? null
}

// `embedded`: rendered inside a Settings tab panel instead of as its own
// route. The tab trigger already carries the page's name/icon, so the full
// PageHeader would be a second, redundant header stacked on top of
// Settings' own -- the Add User button lives on the accounts card either way.
export default function Users({ embedded = false }: { embedded?: boolean }) {
  const { t } = useTranslation(['users', 'errors'])
  const { formatDateTime } = useDateFormat()
  const { toast } = useToast()
  const { user: currentUser, authEnabled, can } = useAuth()
  const confirm = useConfirm()
  const canLinkSso = currentUser?.role === 'admin'
  // Settings hides its Roles & Permissions tab without roles.manage, and
  // ?tab=roles then opens General: no link to it for such a role.
  const canManageRoles = can('roles.manage')

  const [users, setUsers] = useState<ManagedUserAccount[] | null>(null)
  const [roles, setRoles] = useState<RoleInfo[]>([])
  const [loading, setLoading] = useState(true)
  const [permissionDenied, setPermissionDenied] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [createOpen, setCreateOpen] = useState(false)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [roleId, setRoleId] = useState('')
  const [formBusy, setFormBusy] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  const [deletingIds, setDeletingIds] = useState<Set<string>>(new Set())
  const [linkingUserId, setLinkingUserId] = useState<string | null>(null)
  const [unlinkingUserId, setUnlinkingUserId] = useState<string | null>(null)
  const [signingOutUserId, setSigningOutUserId] = useState<string | null>(null)
  // Set from ?oidcSuccess=linked&linkedUser=<id>; toasted once the list has
  // loaded, so the toast can name the address that was linked.
  const [linkedUserId, setLinkedUserId] = useState<string | null>(null)

  // Focus-restore-after-delete pattern (Pam found the shape; see the block
  // comment above the effect below for the full writeup) -- REPLICATE THIS
  // SHAPE, don't just copy these three lines, for every other useConfirm()
  // delete site: refs to each row's own trigger, a "where should focus go
  // next" ref set BEFORE the row is removed (its neighbors are only knowable
  // from the list as it exists right now), and a stable fallback for when
  // the list empties out.
  // Each row's actions container; focus goes to the "…" trigger inside it.
  const rowActionsRefs = useRef<Map<string, HTMLElement>>(new Map())
  const focusRowActions = (id: string) =>
    rowActionsRefs.current.get(id)?.querySelector<HTMLButtonElement>('button')?.focus()
  const pendingFocusTargetRef = useRef<string | 'fallback' | null>(null)
  const addUserButtonRef = useRef<HTMLButtonElement>(null)
  const [failedDeleteFocusId, setFailedDeleteFocusId] = useState<string | null>(null)

  // Radix's AlertDialog (useConfirm()) is SUPPOSED to restore focus to
  // whatever triggered it when it closes -- the row's own delete button.
  // On the success path that doesn't matter either way, because this
  // component then deletes the row a moment later (the API call + the
  // setUsers() filter below), unmounting the very button focus would have
  // been returned to -- React doesn't move focus when an element unmounts,
  // so the browser drops it to document.body regardless of what Radix did,
  // and a keyboard user is stranded with no visible indication of where
  // they are on the page.
  //
  // Fix shape: handleDelete computes the right POST-removal focus target
  // while the row (and its neighbors) still exist -- the next row if there
  // is one, else the previous row, else the fallback -- and stores it here.
  // This effect fires after `users` actually changes (i.e. after the row
  // has unmounted and its neighbor, if any, has (re-)mounted with a stable
  // ref), and moves focus there exactly once. Keyed on `users` rather than
  // called synchronously in handleDelete because the DOM for the neighbor
  // row isn't guaranteed to reflect the removal until after this render
  // commits -- focusing too early would target a node that's about to move.
  //
  // Deliberately does nothing when pendingFocusTargetRef is null: a normal
  // list refresh (fetchAll on mount, or any other users-state update) must
  // never yank focus around -- only a delete that this component itself
  // initiated sets the pending target, and it's cleared immediately after
  // use (or on a failed delete, where the row survives -- see the catch
  // branch in handleDelete, which focuses the surviving button directly
  // instead of relying on Radix).
  useEffect(() => {
    const target = pendingFocusTargetRef.current
    if (target === null) return
    pendingFocusTargetRef.current = null
    if (target === 'fallback') {
      addUserButtonRef.current?.focus()
      return
    }
    focusRowActions(target)
  }, [users])

  // Failed-delete counterpart to the effect above -- can't reuse it because
  // `users` never changes when the delete fails (the row survives), so that
  // effect's dependency never fires. Deliberately ALSO deferred to a
  // useEffect rather than called synchronously in the catch branch: tried
  // that first and it didn't stick -- Radix's AlertDialog content is still
  // present (and its focus trap still active) at the exact moment the catch
  // branch runs, mid-close, so a synchronous .focus() call there gets
  // overridden back to document.body. Firing after the next render commit
  // (same reason the effect above is used instead of an inline call) gives
  // the dialog's own close/teardown a chance to finish first.
  useEffect(() => {
    if (failedDeleteFocusId === null) return
    focusRowActions(failedDeleteFocusId)
    setFailedDeleteFocusId(null)
  }, [failedDeleteFocusId])

  const fetchAll = useCallback(async () => {
    setLoading(true)
    setPermissionDenied(false)
    setLoadError(null)
    try {
      const [{ users: list }, { roles: roleList }] = await Promise.all([
        usersApi.list(),
        permissionsApi.getRoles(),
      ])
      // A reply without the list (the demo build's catch-all answer had
      // neither) reads as an empty one, not undefined for roles.map() below.
      setUsers(Array.isArray(list) ? list : [])
      setRoles(Array.isArray(roleList) ? roleList : [])
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) {
        setPermissionDenied(true)
      } else {
        setLoadError(getUserErrorMessage(error, t('toasts.unknownError')))
      }
    } finally {
      setLoading(false)
    }
  }, [t])

  useEffect(() => {
    fetchAll()
  }, [fetchAll])

  // Where the SSO link callback lands (server/routes/oidc.js redirects to
  // /settings?tab=users&oidcSuccess=...). Read once, then dropped through the
  // router: history.replaceState left them in the router's own location, so
  // Settings' next tab switch (which keeps the other parameters) wrote them
  // back and reopening Users toasted the link again.
  const [searchParams, setSearchParams] = useSearchParams()
  const oidcSuccess = searchParams.get('oidcSuccess')
  const oidcError = searchParams.get('oidcError')
  const oidcLinkedUser = searchParams.get('linkedUser')
  // One toast per result, also when StrictMode runs the effect twice.
  const handledOidcResultRef = useRef<string | null>(null)
  useEffect(() => {
    const success = oidcSuccess
    const error = oidcError
    if (!success && !error) return
    const resultKey = `${success}|${error}|${oidcLinkedUser}`
    if (handledOidcResultRef.current === resultKey) return
    handledOidcResultRef.current = resultKey

    if (success === 'linked') {
      setLinkedUserId(oidcLinkedUser ?? '')
    } else if (error === 'link_expired') {
      toast({
        title: t('toasts.actionFailedTitle'),
        description: t('toasts.ssoLinkExpired'),
        variant: 'destructive',
      })
    } else if (error === 'link_failed') {
      toast({
        title: t('toasts.actionFailedTitle'),
        description: t('toasts.ssoLinkFailed'),
        variant: 'destructive',
      })
    }

    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous)
        next.delete('oidcSuccess')
        next.delete('oidcError')
        next.delete('linkedUser')
        return next
      },
      { replace: true },
    )
  }, [oidcSuccess, oidcError, oidcLinkedUser, setSearchParams, t, toast])

  useEffect(() => {
    if (linkedUserId === null || loading) return
    const user = users?.find((u) => u.id === linkedUserId)
    const email = newestIdentityEmail(user)
    toast({
      title: t('toasts.ssoLinkedTitle'),
      description:
        user && email
          ? t('toasts.ssoLinkedDescriptionWithEmail', { email, username: user.username })
          : t('toasts.ssoLinkedDescription'),
      variant: 'success',
    })
    setLinkedUserId(null)
  }, [linkedUserId, loading, users, t, toast])

  function openCreateDialog() {
    setUsername('')
    setPassword('')
    setConfirmPassword('')
    setRoleId(roles[0]?.id ?? '')
    setFormError(null)
    setCreateOpen(true)
  }

  function getRoleForUser(user: ManagedUserAccount): RoleInfo | undefined {
    return roles.find((r) => (user.roleId ? r.id === user.roleId : r.name === user.role))
  }

  async function handleDelete(user: ManagedUserAccount) {
    const ok = await confirm({
      title: t('deleteDialog.title', { username: user.username }),
      description: t('deleteDialog.description'),
      confirmLabel: t('deleteDialog.confirm'),
      cancelLabel: t('deleteDialog.cancel'),
      destructive: true,
    })
    if (!ok) return

    // Compute the post-removal focus target NOW, from the list as it exists
    // before this user is gone -- its neighbors are only knowable while it's
    // still in `users`. See the focus-restore effect above for why this is
    // a ref set here and consumed there, not just `.focus()`'d inline.
    const currentList = users || []
    const index = currentList.findIndex((u) => u.id === user.id)
    const neighborId = currentList[index + 1]?.id ?? currentList[index - 1]?.id
    pendingFocusTargetRef.current = neighborId ?? 'fallback'

    setDeletingIds((prev) => new Set(prev).add(user.id))
    try {
      await usersApi.remove(user.id)
      setUsers((prev) => (prev ? prev.filter((u) => u.id !== user.id) : prev))
      toast({
        title: t('toasts.userDeletedTitle'),
        description: t('toasts.userDeletedDescription', { username: user.username }),
        variant: 'success',
      })
    } catch (error) {
      // The row survived -- its own button is still there. Radix's
      // onCloseAutoFocus does NOT reliably land focus back on it (confirmed
      // 2026-08-31 against a real Chromium via scripts/ui-shot-tour.mjs's
      // bootstrap: focus lands on document.body after this exact flow, a
      // real keyboard-accessibility defect, not a jsdom artifact) -- so
      // focus it explicitly rather than trust Radix's restore. Deferred to
      // the failedDeleteFocusId effect above, not called inline here -- see
      // that effect's comment for why an inline call loses the race against
      // Radix's still-active focus trap.
      pendingFocusTargetRef.current = null
      setFailedDeleteFocusId(user.id)
      if (error instanceof ApiError && error.code === 'ROLE_LOCKOUT_LAST_MANAGER') {
        const actionKey = recoveryActionKeyForRole(getRoleForUser(user))
        const action = actionKey ? t(actionKey) : ''
        toast({
          title: t('toasts.actionFailedTitle'),
          description: t('errors:ROLE_LOCKOUT_LAST_MANAGER', { action }),
          variant: 'destructive',
        })
      } else if (error instanceof ApiError && error.code === 'USER_SELF_DELETE_REFUSED') {
        toast({
          title: t('toasts.actionFailedTitle'),
          description: t('errors:USER_SELF_DELETE_REFUSED'),
          variant: 'destructive',
        })
      } else {
        toast({
          title: t('toasts.actionFailedTitle'),
          description: getUserErrorMessage(error, t('toasts.unknownError')),
          variant: 'destructive',
        })
      }
    } finally {
      setDeletingIds((prev) => {
        const next = new Set(prev)
        next.delete(user.id)
        return next
      })
    }
  }

  async function handleLinkSso(user: ManagedUserAccount) {
    setLinkingUserId(user.id)
    try {
      const { authorizationUrl } = await usersApi.startExternalIdentityLink(user.id)
      window.location.assign(authorizationUrl)
    } catch (error) {
      toast({
        title: t('toasts.actionFailedTitle'),
        description: getUserErrorMessage(error, t('toasts.unknownError')),
        variant: 'destructive',
      })
      setLinkingUserId(null)
    }
  }

  // Ends every session of another account (a lost device, a shared
  // password) without changing its password or role. The server refuses an
  // account whose role holds more than the caller's.
  async function handleSignOutUser(user: ManagedUserAccount) {
    const ok = await confirm({
      title: t('signOutDialog.title', { username: user.username }),
      description: t('signOutDialog.description'),
      confirmLabel: t('signOutDialog.confirm'),
      cancelLabel: t('signOutDialog.cancel'),
    })
    if (!ok) return

    setSigningOutUserId(user.id)
    try {
      await usersApi.revokeSessions(user.id)
      toast({
        title: t('toasts.signedOutTitle'),
        description: t('toasts.signedOutDescription', { username: user.username }),
        variant: 'success',
      })
    } catch (error) {
      toast({
        title: t('toasts.actionFailedTitle'),
        description: getUserErrorMessage(error, t('toasts.unknownError')),
        variant: 'destructive',
      })
    } finally {
      setSigningOutUserId(null)
    }
  }

  async function handleUnlinkSso(user: ManagedUserAccount) {
    const ok = await confirm({
      title: t('unlinkDialog.title', { username: user.username }),
      description: t('unlinkDialog.description'),
      confirmLabel: t('unlinkDialog.confirm'),
      cancelLabel: t('unlinkDialog.cancel'),
      destructive: true,
    })
    if (!ok) return

    setUnlinkingUserId(user.id)
    try {
      await usersApi.unlinkExternalIdentities(user.id)
      setUsers((prev) =>
        prev ? prev.map((u) => (u.id === user.id ? { ...u, externalIdentities: [] } : u)) : prev,
      )
      toast({
        title: t('toasts.ssoUnlinkedTitle'),
        description: t('toasts.ssoUnlinkedDescription', { username: user.username }),
        variant: 'success',
      })
    } catch (error) {
      toast({
        title: t('toasts.actionFailedTitle'),
        description: getUserErrorMessage(error, t('toasts.unknownError')),
        variant: 'destructive',
      })
    } finally {
      setUnlinkingUserId(null)
    }
  }

  async function handleCreate() {
    if (!username.trim()) {
      setFormError(t('createDialog.usernameRequired'))
      return
    }
    if (!password) {
      setFormError(t('createDialog.passwordRequired'))
      return
    }
    if (!meetsPasswordMinLength(password)) {
      setFormError(t('errors:PASSWORD_TOO_SHORT'))
      return
    }
    if (exceedsPasswordMaxBytes(password)) {
      setFormError(t('errors:PASSWORD_TOO_LONG_BYTES'))
      return
    }
    if (password !== confirmPassword) {
      setFormError(t('createDialog.passwordsDontMatch'))
      return
    }
    const targetRole = roles.find((r) => r.id === roleId)
    if (!targetRole) {
      setFormError(t('createDialog.roleRequired'))
      return
    }

    setFormBusy(true)
    setFormError(null)
    try {
      const { user } = await usersApi.create({
        username: username.trim(),
        password,
        roleId: targetRole.id,
      })

      setCreateOpen(false)
      fetchAll()
      toast({
        title: t('toasts.userCreatedTitle'),
        description: t('toasts.userCreatedDescription', {
          username: user.username,
          role: targetRole.name,
        }),
        variant: 'success',
      })
    } catch (error) {
      setFormError(getUserErrorMessage(error, t('toasts.unknownError')))
    } finally {
      setFormBusy(false)
    }
  }

  if (loading) {
    // Inside Settings the page header is already there ("Settings › Users"):
    // a compact list skeleton, not a second page skeleton with its own title.
    return embedded ? (
      <div role="status" aria-busy="true" aria-label={t('loading')} className="rounded-xl border border-border/60 bg-card">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="flex items-center gap-4 border-b border-border/40 p-4 last:border-0">
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-36" />
              <Skeleton className="h-3 w-24" />
            </div>
            <Skeleton className="h-8 w-8" />
          </div>
        ))}
      </div>
    ) : (
      <PageSkeleton variant="list" title={t('pageHeader.title')} description={t('pageHeader.description')} />
    )
  }

  const addUserButton = (
    <Button ref={addUserButtonRef} size="sm" onClick={openCreateDialog}>
      <UserPlus className="h-4 w-4" aria-hidden="true" />
      {t('toolbar.addUser')}
    </Button>
  )

  return (
    <div className={embedded ? 'space-y-4' : 'space-y-6 page-transition'}>
      {!embedded && (
        <PageHeader title={t('pageHeader.title')} description={t('pageHeader.description')} />
      )}

      {/* Account and role changes wait for panel logins (server/middleware/
          requireLoginsOn.js): made while they are off, they would outlive it. The
          public demo runs with logins off and mocks every write: no note there. */}
      {!authEnabled && !isDemoMode() && !permissionDenied && (
        <Alert variant="warning">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription>{t('errors:ACCOUNT_CHANGES_NEED_LOGINS')}</AlertDescription>
        </Alert>
      )}

      {permissionDenied ? (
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
          description={loadError}
          action={{ label: t('loadError.retry'), onClick: fetchAll }}
        />
      ) : (
        <SectionCard
          flush
          icon={UsersIcon}
          title={t('table.title')}
          status={<Badge variant="outline" className="tabular-nums">{(users || []).length}</Badge>}
          actions={addUserButton}
          footer={
            canManageRoles ? (
              <Link
                to="/settings?tab=roles"
                className="me-auto inline-flex items-center gap-1.5 text-sm text-primary hover:underline"
              >
                {t('manageRolesLink')}
                <ArrowRight className="h-3.5 w-3.5 rtl:-scale-x-100" aria-hidden="true" />
              </Link>
            ) : undefined
          }
        >
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border/60 bg-muted/40 text-start">
                  <th className="label-micro px-4 py-2.5 text-start">{t('table.account')}</th>
                  <th className="label-micro px-4 py-2.5 text-start">{t('table.role')}</th>
                  {/* The dates step aside on a phone so each row's "…" stays on screen. */}
                  <th className="label-micro hidden px-4 py-2.5 text-start md:table-cell">{t('table.created')}</th>
                  <th className="label-micro hidden px-4 py-2.5 text-start md:table-cell">{t('table.lastSignIn')}</th>
                  <th className="relative px-4 py-2.5 text-end">
                    <span className="sr-only">{t('table.actions')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {(users || []).map((user) => {
                  const isSelf = user.id === currentUser?.id
                  const deleting = deletingIds.has(user.id)
                  const identities = user.externalIdentities ?? []
                  const busy =
                    deleting || linkingUserId === user.id || unlinkingUserId === user.id || signingOutUserId === user.id
                  const linkBusy = linkingUserId !== null || unlinkingUserId !== null || deleting
                  const items: RowActionItem[] = []
                  if (canLinkSso) {
                    items.push({
                      label: t('table.linkSsoTooltip', { username: user.username }),
                      icon: Link2,
                      onSelect: () => handleLinkSso(user),
                      disabled: linkBusy,
                    })
                    if (identities.length > 0) {
                      items.push({
                        label: t('table.unlinkSsoTooltip', { username: user.username }),
                        icon: Unlink,
                        onSelect: () => handleUnlinkSso(user),
                        disabled: linkBusy,
                      })
                    }
                  }
                  if (!isSelf) {
                    items.push({
                      label: t('table.signOutTooltip', { username: user.username }),
                      icon: LogOut,
                      onSelect: () => handleSignOutUser(user),
                      disabled: signingOutUserId !== null || deleting,
                    })
                    items.push({
                      label: t('table.removeTooltip', { username: user.username }),
                      icon: Trash2,
                      onSelect: () => handleDelete(user),
                      destructive: true,
                      disabled: deleting,
                    })
                  }
                  return (
                    <tr key={user.id} className="border-b border-border/30 last:border-0">
                      <td className="px-4 py-2.5 font-medium">
                        {user.username}
                        {identities.map((identity, index) => (
                          <div
                            key={`${identity.issuer}-${identity.subject}-${index}`}
                            className="text-xs font-normal text-muted-foreground [overflow-wrap:anywhere]"
                            title={identity.issuer}
                          >
                            {t('table.ssoIdentity', { identity: identity.email || identity.subject })}
                          </div>
                        ))}
                      </td>
                      <td className="px-4 py-2.5">
                        <Badge variant="outline">{user.role}</Badge>
                      </td>
                      <td className="hidden px-4 py-2.5 text-muted-foreground md:table-cell">
                        {formatDateTime(user.createdAt, { seconds: true })}
                      </td>
                      <td className="hidden px-4 py-2.5 text-muted-foreground md:table-cell">
                        {user.lastLogin ? formatDateTime(user.lastLogin, { seconds: true }) : t('table.never')}
                      </td>
                      <td className="px-4 py-2.5 text-end">
                        {/* One "…" per row; its trigger is where focus lands
                            after a delete (see the focus-restore effects). */}
                        <div
                          className="flex justify-end"
                          ref={(el) => {
                            if (el) rowActionsRefs.current.set(user.id, el)
                            else rowActionsRefs.current.delete(user.id)
                          }}
                        >
                          <RowActions
                            ariaLabel={t('table.rowActions', { username: user.username })}
                            primary={
                              busy ? <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-hidden="true" /> : undefined
                            }
                            items={items}
                          />
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}

      <Dialog open={createOpen} onOpenChange={(open) => !open && setCreateOpen(false)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('createDialog.title')}</DialogTitle>
            <DialogDescription>{t('createDialog.description')}</DialogDescription>
          </DialogHeader>
          {/* DialogBody (2026-09 dialog sweep): on a landscape phone the
              form scrolled as a whole and Create account started below the
              fold; a failed create's error sits right above the buttons. */}
          <DialogBody className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="new-user-username">{t('createDialog.usernameLabel')}</Label>
              <Input
                id="new-user-username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={t('createDialog.usernamePlaceholder')}
                autoComplete="off"
              />
              <p className="text-xs text-muted-foreground">{t('createDialog.usernameHint')}</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-user-password">{t('createDialog.passwordLabel')}</Label>
              <Input
                id="new-user-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
              />
              <p className="text-xs text-muted-foreground">{t('createDialog.passwordHint')}</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-user-confirm-password">{t('createDialog.confirmPasswordLabel')}</Label>
              <Input
                id="new-user-confirm-password"
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                autoComplete="new-password"
              />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5">
                <Label>{t('createDialog.roleLabel')}</Label>
                <HelpTip label={t('createDialog.roleLabel')}>{t('createDialog.roleTip')}</HelpTip>
              </div>
              <Select value={roleId} onValueChange={setRoleId}>
                <SelectTrigger className="h-9">
                  <SelectValue placeholder={t('createDialog.rolePlaceholder')} />
                </SelectTrigger>
                <SelectContent>
                  {roles.map((role) => (
                    <SelectItem key={role.id} value={role.id}>
                      {role.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </DialogBody>
          {formError && <p className="text-sm text-destructive [overflow-wrap:anywhere]">{formError}</p>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)} disabled={formBusy}>
              {t('createDialog.cancel')}
            </Button>
            <Button onClick={handleCreate} disabled={formBusy}>
              {formBusy ? t('createDialog.creating') : t('createDialog.create')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

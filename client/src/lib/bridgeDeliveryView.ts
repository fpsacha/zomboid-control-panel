import {
  BRIDGE_MOD_ID,
  DELIVERY_METHODS,
  DELIVERY_STATES,
  type BridgeManaged,
  type ChecksumBlocker,
  type DeliveryBlockReason,
  type DeliveryMethod,
  type DeliveryPlanResponse,
  type DeliveryState,
  type DeliveryStatus,
  type DeliveryStep,
  type DeliveryWarning,
} from './bridgeDeliveryTypes'
import { parsePzBoolean } from './pzIniRead'

// Maps the server-computed PanelBridge delivery status (GET
// /panel-bridge/delivery) to copy keys and actions. Nothing here re-derives
// a state, an availability or a checksum rule: the server owns all of them
// (server/services/bridgeDelivery.js getDeliveryStatus), and a second
// client-side copy of that logic would drift from it the first time either
// side changed. Every key below lives in the `bridgeDelivery` namespace.

export type DeliveryAction =
  | 'switchToWorkshop'
  | 'switchToLocal'
  | 'switchToLocalAndStart'
  | 'restartNow'
  | 'startServer'
  | 'installNow'
  | 'updateNow'

// `ok` and `neutral` both render as the neutral callout (DESIGN.md has only
// warning and neutral callouts); `ok` additionally gets the success icon.
export type DeliveryTone = 'ok' | 'neutral' | 'warning'

export interface DeliveryStateView {
  tone: DeliveryTone
  titleKey: string
  bodyKey: string
  causesKey: string | null
  // The spec's primary actions for the state (§4.5), before lifecycle and
  // option-card de-duplication -- see resolveStateActions().
  actions: readonly DeliveryAction[]
}

export const DELIVERY_STATE_VIEWS: Readonly<Record<DeliveryState, DeliveryStateView>> = {
  'local-ok': { tone: 'ok', titleKey: 'state.local-ok.title', bodyKey: 'state.local-ok.body', causesKey: null, actions: [] },
  'local-update-pending': {
    tone: 'neutral',
    titleKey: 'state.local-update-pending.title',
    bodyKey: 'state.local-update-pending.body',
    causesKey: null,
    actions: ['updateNow'],
  },
  'local-not-installed': {
    tone: 'warning',
    titleKey: 'state.local-not-installed.title',
    bodyKey: 'state.local-not-installed.body',
    causesKey: null,
    actions: ['installNow'],
  },
  'local-unverified': {
    tone: 'neutral',
    titleKey: 'state.local-unverified.title',
    bodyKey: 'state.local-unverified.body',
    causesKey: null,
    actions: [],
  },
  'local-workshop-loaded': {
    tone: 'warning',
    titleKey: 'state.local-workshop-loaded.title',
    bodyKey: 'state.local-workshop-loaded.body',
    causesKey: null,
    actions: ['switchToWorkshop', 'switchToLocal'],
  },
  // A loose copy newer than the bundled one: the panel never downgrades it,
  // so there is nothing to update from here (no "Update now").
  'local-newer': {
    tone: 'neutral',
    titleKey: 'state.local-newer.title',
    bodyKey: 'state.local-newer.body',
    causesKey: null,
    actions: [],
  },
  'workshop-restart-needed': {
    tone: 'neutral',
    titleKey: 'state.workshop-restart-needed.title',
    bodyKey: 'state.workshop-restart-needed.body',
    causesKey: null,
    actions: ['restartNow', 'startServer'],
  },
  'workshop-waiting': {
    tone: 'neutral',
    titleKey: 'state.workshop-waiting.title',
    bodyKey: 'state.workshop-waiting.body',
    causesKey: null,
    actions: [],
  },
  'workshop-confirmed': {
    tone: 'ok',
    titleKey: 'state.workshop-confirmed.title',
    bodyKey: 'state.workshop-confirmed.body',
    causesKey: null,
    actions: [],
  },
  'workshop-not-loaded': {
    tone: 'warning',
    titleKey: 'state.workshop-not-loaded.title',
    bodyKey: 'state.workshop-not-loaded.body',
    causesKey: 'state.causes.notLoaded',
    actions: ['restartNow', 'switchToLocal'],
  },
  'workshop-stopped': {
    tone: 'neutral',
    titleKey: 'state.workshop-stopped.title',
    bodyKey: 'state.workshop-stopped.body',
    causesKey: null,
    actions: ['startServer'],
  },
  'workshop-start-failed': {
    tone: 'warning',
    titleKey: 'state.workshop-start-failed.title',
    bodyKey: 'state.workshop-start-failed.body',
    causesKey: 'state.causes.startFailed',
    actions: ['switchToLocalAndStart'],
  },
  'workshop-id-unknown': {
    tone: 'warning',
    titleKey: 'state.workshop-id-unknown.title',
    bodyKey: 'state.workshop-id-unknown.body',
    causesKey: null,
    actions: ['switchToLocal'],
  },
}

// workshop-start-failed has two causes, told apart by the server
// (lastStartFailure.kind). An item that didn't download is PanelBridge's own
// problem, and switching back to panel-installed is the way out. "Failed to
// connect to Steam servers" is not: 42.20's GameServer.main runs that check
// for every dedicated server in Steam mode, before any Workshop item and
// whether or not WorkshopItems= lists one (bytecode offsets 1664-1962), so a
// panel-installed server stops the same way and the switch would fix
// nothing. Starting again once Steam is reachable is the action; the switch
// stays on the panel-installed card for an operator who wants it anyway.
const STEAM_UNREACHABLE_VIEW: DeliveryStateView = {
  tone: 'warning',
  titleKey: 'state.workshop-start-failed.title',
  bodyKey: 'state.workshop-start-failed.bodySteamUnreachable',
  causesKey: 'state.causes.steamUnreachable',
  actions: ['startServer'],
}

// The view the block renders for this status: the state's own, or the
// variant above.
export function resolveStateView(status: DeliveryStatus): DeliveryStateView {
  if (status.state === 'workshop-start-failed' && status.lastStartFailure?.kind === 'steamUnreachable') {
    return STEAM_UNREACHABLE_VIEW
  }
  return DELIVERY_STATE_VIEWS[status.state]
}

export const DELIVERY_ACTION_KEYS: Readonly<Record<DeliveryAction, string>> = {
  switchToWorkshop: 'action.switchToWorkshop',
  switchToLocal: 'action.switchToLocal',
  switchToLocalAndStart: 'action.switchToLocalAndStart',
  restartNow: 'action.restartNow',
  startServer: 'action.startServer',
  installNow: 'action.installNow',
  updateNow: 'action.updateNow',
}

export function switchActionFor(target: DeliveryMethod): DeliveryAction {
  return target === 'workshop' ? 'switchToWorkshop' : 'switchToLocal'
}

// The state's action row, as rendered. Two filters, both presentation-only:
//  - Start/restart need a server the panel starts and a known lifecycle:
//    restart only while the server is known to run, start only while it is
//    known to be stopped (`null`, a process scan that failed, shows
//    neither). A remote profile gets neither at all: its serverRunning is
//    still a boolean (RCON, the bridge), but /server/start and
//    /server/restart refuse it, so the buttons could only fail -- it is
//    started from wherever it is hosted (leavesLifecycleToHost says when).
//  - A switch to the non-current method is already the primary button on
//    that method's option card right below, so it isn't repeated here. The
//    one that survives is local-workshop-loaded's "Switch to panel-installed"
//    (the current method's card has no switch button), and only while the
//    server says that switch is available -- `sameMethod` there means the
//    server has no cleanup to offer, and a button that can only fail would
//    be worse than none.
// A switch back to panel-installed that still needs its restart adds
// "Restart now" to whatever the Local state offers (see
// needsRestartAfterLocalSwitch).
function stateActionsBeforeFilter(status: DeliveryStatus): readonly DeliveryAction[] {
  const view = resolveStateView(status)
  return needsRestartAfterLocalSwitch(status) && !view.actions.includes('restartNow')
    ? [...view.actions, 'restartNow']
    : view.actions
}

export function resolveStateActions(status: DeliveryStatus): DeliveryAction[] {
  return stateActionsBeforeFilter(status).filter((action) => {
    switch (action) {
      case 'restartNow':
        return status.remote !== true && status.serverRunning === true
      case 'startServer':
        return status.remote !== true && status.serverRunning === false
      case 'switchToWorkshop':
      case 'switchToLocal': {
        const target: DeliveryMethod = action === 'switchToWorkshop' ? 'workshop' : 'local'
        if (target !== status.method) return false
        const availability = target === 'workshop' ? status.switchAvailability.toWorkshop : status.switchAvailability.toLocal
        return availability.available
      }
      case 'switchToLocalAndStart':
        return status.switchAvailability.toLocal.available
      default:
        return true
    }
  })
}

// A remote server in a state whose next step is a start or restart the
// panel would offer on a server it runs itself: the block says where that
// happens instead of leaving the operator to look for the missing button.
export function leavesLifecycleToHost(status: DeliveryStatus): boolean {
  if (status.remote !== true) return false
  const actions = stateActionsBeforeFilter(status)
  return (
    (actions.includes('restartNow') && status.serverRunning === true) ||
    (actions.includes('startServer') && status.serverRunning === false)
  )
}

// Title/body keys for the state callout. Only local-ok has two readings
// (§4.5, §6.9): with automatic access it means the loose file on disk
// matches the bundled one; with guided access the panel can't see that
// file at all, and local-ok only means a live heartbeat exists -- which may
// well be an old upload (the staleness alert above the block says so). So
// guided gets copy that claims no more than "it's running".
//
// The bodies that print v{{version}} have a version-less twin for when the
// signal they read has none (no bundled version embedded, an old heartbeat
// without one): "Installed by the panel." reads right, "v—" doesn't.
const VERSIONLESS_BODY_KEYS: Readonly<Record<string, string>> = {
  'state.local-ok.body': 'state.local-ok.bodyNoVersion',
  'state.local-ok.bodyGuided': 'state.local-ok.bodyGuidedNoVersion',
  'state.local-newer.body': 'state.local-newer.bodyNoVersion',
  'state.workshop-confirmed.body': 'state.workshop-confirmed.bodyNoVersion',
}

export interface DeliveryStateCopy {
  titleKey: string
  bodyKey: string
  params: { version?: string }
}

export function resolveStateCopy(status: DeliveryStatus): DeliveryStateCopy {
  const view = resolveStateView(status)
  const guided = status.state === 'local-ok' && status.access === 'guided'
  const titleKey = guided ? 'state.local-ok.titleGuided' : view.titleKey
  const bodyKey = guided ? 'state.local-ok.bodyGuided' : view.bodyKey
  const versionless = VERSIONLESS_BODY_KEYS[bodyKey]
  if (!versionless) return { titleKey, bodyKey, params: {} }
  const version = getStateVersion(status)
  return version ? { titleKey, bodyKey, params: { version } } : { titleKey, bodyKey: versionless, params: {} }
}

// {{version}} for the local-ok / workshop-confirmed copy, taken from the
// signal the state itself was decided on:
//  - automatic local-ok: the file on disk, which is the bundled version by
//    definition of that state. The heartbeat is NOT that file -- a game
//    server that kept running across a panel update still reports the copy
//    it loaded at start (see getRunningVersionNote);
//  - guided local-ok and workshop-confirmed: the live heartbeat;
//  - local-newer: the bundled version the copy on disk is newer than.
// null when that signal carries no version (see resolveStateCopy).
export function getStateVersion(status: DeliveryStatus): string | null {
  if (status.state === 'local-ok' && status.access === 'automatic') return status.bundledVersion || null
  if (status.state === 'local-newer') return status.bundledVersion || null
  return status.live?.version || null
}

// An extra line under a state's body, for the one state whose remedy the
// panel can't always run itself. local-workshop-loaded means the ini still
// lists the Workshop item while the server is set to panel-installed; §4.5
// has "Switch to panel-installed" remove those entries, but while the
// server reports that switch as `sameMethod` there is no button for it
// (resolveStateActions), so the operator gets the manual edit instead.
export function getStateHintKey(status: DeliveryStatus): string | null {
  if (status.state === 'local-workshop-loaded' && !status.switchAvailability.toLocal.available) {
    return 'state.local-workshop-loaded.manualHint'
  }
  return null
}

// A switch back to panel-installed the game hasn't restarted since ("Switch,
// restart later", or a restart still to come): until it restarts, the
// running game keeps the PanelBridge it loaded at start -- the Workshop copy
// -- and the DoLuaChecksum value it read then. The server already answers
// with the Local state (it judges the game folder, and doesn't read the
// pre-switch heartbeat as the current run's), so the block adds a note and
// the restart that finishes the switch. Not while a stopped server is known
// (its next start loads the new copy anyway), and not on
// local-workshop-loaded, where the settings file itself still asks for the
// Workshop copy and a restart alone would change nothing.
export function needsRestartAfterLocalSwitch(status: DeliveryStatus): boolean {
  return (
    status.method === 'local' &&
    status.switch?.to === 'local' &&
    status.restartedSinceSwitch === false &&
    status.serverRunning !== false &&
    status.state !== 'local-workshop-loaded'
  )
}

// Automatic local-ok while the running server reports a different loose
// copy than the one now on disk: the panel refreshed the file (boot
// reconcile, "Update now") and the game only picks it up at its next start.
// Two server-reported values shown side by side, not a state -- the state
// is right, the operator only needs to know a restart is what loads it.
// `loose` only: a copy under Zomboid/mods wins over the loose file (§2.2),
// so for that one a restart would load nothing new.
export function getRunningVersionNote(status: DeliveryStatus): { running: string; version: string } | null {
  if (status.state !== 'local-ok' || status.access !== 'automatic') return null
  const live = status.live
  if (!live?.alive || live.delivery !== 'loose' || !live.version || !status.bundledVersion) return null
  if (live.version === status.bundledVersion) return null
  return { running: live.version, version: status.bundledVersion }
}

// The server judges noSteam, customLauncher and steamFlagMissing over every
// profile that shares the game folder (the whole group switches, and the
// Workshop entries go into each one's ini), so when there are siblings the
// copy can't say it is "this server" -- `shared` picks the wording that
// names them.
const SHARED_WARNING_KEYS: Partial<Record<DeliveryWarning, string>> = {
  customLauncher: 'warn.customLauncherShared',
  steamFlagMissing: 'warn.steamFlagMissingShared',
}

export function getBlockReasonKey(reason: DeliveryBlockReason, shared = false): string {
  if (reason === 'noSteam' && shared) return 'unavailable.noSteamShared'
  return `unavailable.${reason}`
}

export function getWarningKey(warning: DeliveryWarning, shared = false): string {
  return (shared && SHARED_WARNING_KEYS[warning]) || `warn.${warning}`
}

// How the block words Steam's public listing of the PanelBridge item
// (steamReportsUnavailable). The public details API answers "not found" for
// an item Steam still reviews while dedicated servers download it fine, so
// on its own it is only a note; "won't start" is said only next to a start
// that failed on the item itself. Nothing when the server runs without Steam
// (steamModeOff says what matters then), and never on a Local or confirmed
// server -- the server doesn't set it there either.
export type SteamListingNotice = 'unavailable' | 'hidden'

export function getSteamListingNotice(status: DeliveryStatus): SteamListingNotice | null {
  if (!status.steamReportsUnavailable || status.method !== 'workshop' || status.state === 'workshop-confirmed') return null
  if (status.state === 'workshop-start-failed' && status.lastStartFailure?.kind === 'itemDownload') return 'unavailable'
  return status.steamModeOff ? null : 'hidden'
}

export function getChecksumBlockerKey(blocker: ChecksumBlocker): string {
  return `checksumOffer.blockers.${blocker}`
}

// Intl.ListFormat is ES2021; the client's TypeScript lib stops at ES2020,
// so the two members used here are typed locally.
type ListFormatConstructor = {
  new (locale: string, options: { style: 'long'; type: 'conjunction' }): { format(items: readonly string[]): string }
  supportedLocalesOf(locales: string[]): string[]
}

// A list inside a translated sentence, joined the way the UI language joins
// one ("A, B, and C", "A、B和C", "A وB"). A language the runtime has no list
// data for (ht, in current ICU builds) gets a plain comma list instead of
// the default locale's -- which would drop an English "and" into a Creole
// sentence.
export function formatList(items: readonly string[], language: string): string {
  const ListFormat = (Intl as unknown as { ListFormat?: ListFormatConstructor }).ListFormat
  try {
    if (ListFormat && ListFormat.supportedLocalesOf([language]).length > 0) {
      return new ListFormat(language, { style: 'long', type: 'conjunction' }).format(items)
    }
  } catch {
    // An unparseable language tag: fall through to the plain list.
  }
  return items.join(', ')
}

// A path inside a translated sentence. The server sends absolute paths
// (bridgeDisk joins each file onto the game folder); the block names them
// relative to that folder, as Diagnostics does (routes/debug.js
// path.relative) -- the folder is the one the block is about, and the
// shorter token wraps better at phone width. Windows paths compare
// case-insensitively; a path outside the folder is kept as sent.
//
// Then it is wrapped in a left-to-right isolate (U+2066 ... U+2069): the
// feature's rule that paths and ini values read left to right even in an
// RTL sentence (BridgeGuidedSteps renders them in <code dir="ltr">). Bare,
// in Arabic, the leading "/" of "/pz-server/..." resolves to the
// surrounding right-to-left run and shows at the wrong end.
export function formatPathInSentence(file: string, installDir: string | null | undefined): string {
  let shown = file
  const base = (installDir ?? '').replace(/[\\/]+$/, '')
  if (base) {
    const windows = /^[A-Za-z]:|^[\\/]{2}/.test(base)
    const normalize = (value: string) => {
      const slashes = value.replace(/\\/g, '/')
      return windows ? slashes.toLowerCase() : slashes
    }
    if (normalize(file).startsWith(`${normalize(base)}/`)) shown = file.slice(base.length + 1)
  }
  return `\u2066${shown}\u2069`
}

// Params every block reason / warning template can ask for. Supplying the
// whole set to each key is harmless (i18next ignores unused params) and
// keeps callers from needing a per-key switch.
export function getAvailabilityParams(
  status: DeliveryStatus,
  language: string,
  sharedWith: DeliveryStatus['sharedWith'] = status.sharedWith,
): Record<string, string> {
  return {
    // The heartbeat's gameVersion is Core.getVersion(), "<version> <git
    // revision>" (e.g. "42.20.4 b0bbce05d5"); operators know the version.
    version: status.live?.gameVersion?.trim().split(/\s+/)[0] || '—',
    servers: formatList(sharedWith.map((s) => s.name), language),
  }
}

// How much warning a restart the operator asks for from this block gives
// (the state callout's "Restart now", the checksum dialog's restart). The
// player count comes from the bridge heartbeat, so it is only known while
// the bridge is alive -- and the states that offer a restart
// (workshop-restart-needed, workshop-not-loaded) are exactly the ones where
// it often isn't. Unknown is not "empty": players may well be on a server
// whose bridge didn't load, so they get the same 5-minute warning as a
// server known to have players, never an instant kick.
//
// The switch dialog keeps §4.6's literal rule instead (warning only when
// the heartbeat reports players); its button says which one it will do.
export const RESTART_WARNING_MINUTES = 5

export interface RestartWarning {
  minutes: number
  players: 'some' | 'none' | 'unknown'
}

// What to say and offer when Project Zomboid 42.23+ refused the bridge its
// files. A panel older than the `looseFix` field only knew the switch.
export function getLooseRefusedView(status: DeliveryStatus): { titleKey: string; bodyKey: string; action: DeliveryAction } {
  switch (status.looseFix) {
    case 'restart':
      return { titleKey: 'looseRefused.restartTitle', bodyKey: 'looseRefused.restartBody', action: 'restartNow' }
    case 'install':
      return { titleKey: 'looseRefused.installTitle', bodyKey: 'looseRefused.installBody', action: 'installNow' }
    default:
      return { titleKey: 'looseRefused.title', bodyKey: 'looseRefused.body', action: 'switchToWorkshop' }
  }
}

export function getRestartWarning(status: DeliveryStatus, playerCount: number | null): RestartWarning {
  if (status.live?.alive === true && playerCount != null) {
    return playerCount > 0 ? { minutes: RESTART_WARNING_MINUTES, players: 'some' } : { minutes: 0, players: 'none' }
  }
  return { minutes: RESTART_WARNING_MINUTES, players: 'unknown' }
}

export interface DeliveryStepView {
  key: string
  params: Record<string, string>
  // Rendered next to the step, outside the translated sentence, so a
  // profile name can never be parsed as markup by <Trans>.
  serverName: string | null
}

export function describeDeliveryStep(step: DeliveryStep): DeliveryStepView {
  switch (step.kind) {
    case 'iniAdd':
    case 'iniRemove':
      return {
        key: `step.${step.kind}`,
        params: { value: step.value, iniKey: step.key, file: step.file },
        serverName: step.serverName,
      }
    case 'iniSet':
      return { key: 'step.iniSet', params: { file: step.file }, serverName: step.serverName }
    case 'archiveFile':
      return {
        key: step.recognized ? 'step.archiveFile' : 'step.archiveFileUnrecognized',
        params: { file: step.file },
        serverName: null,
      }
    case 'installFile':
      return step.version
        ? { key: 'step.installFile', params: { file: step.file, version: step.version }, serverName: null }
        : { key: 'step.installFileNoVersion', params: { file: step.file }, serverName: null }
    case 'removeCopy':
      return { key: 'step.removeCopy', params: { file: step.file }, serverName: null }
    case 'recordMethod':
      return {
        key: step.method === 'workshop' ? 'step.recordMethodWorkshop' : 'step.recordMethodLocal',
        params: {},
        serverName: null,
      }
  }
}

// §5.4 `manual.removeFiles` for a switch to the Workshop. Only used to
// re-show the guided steps on a guided server that is already on the
// Workshop (the switch preview itself always uses the server's `manual`).
export const GUIDED_BRIDGE_FILES = [
  'media/lua/server/PanelBridge.lua',
  'media/lua/client/PanelBridgeClient.lua',
] as const

export type GuidedManual = NonNullable<DeliveryPlanResponse['manual']>

// The ini values a guided (remote/hosted) Workshop server must carry, for
// the standing reminder shown until the heartbeat confirms. The values are
// the contract's mod id and the server-computed effectiveWorkshopId; the
// client decides nothing here.
export function getGuidedWorkshopManual(status: DeliveryStatus): GuidedManual {
  return {
    modsEntry: BRIDGE_MOD_ID,
    workshopItemsEntry: status.effectiveWorkshopId,
    removeFiles: [...GUIDED_BRIDGE_FILES],
    setChecksumFalse: false,
  }
}

// Server Config › INI callout for DoLuaChecksum (§4.12). The three inputs
// are distinct on purpose:
//  - undefined: GET /panel-bridge/delivery hasn't answered yet. No callout
//    at all -- falling back to Local here would flash the destructive
//    "players can't connect" alert on a confirmed Workshop server that has
//    the check on legitimately.
//  - null: the call failed. Falls back to the local behaviour, which is the
//    safe one (it only ever warns).
//  - a status: the server's method, state and checksum blockers.
export type LuaChecksumCallout = 'localBlocked' | 'workshopNote' | 'workshopUnconfirmed'

export interface LuaChecksumDelivery {
  method: DeliveryMethod
  state: DeliveryState
  turnOnBlockers: readonly ChecksumBlocker[]
}

// Whether the game reads the editor's DoLuaChecksum value as on, the way the
// server does (server/utils/bridgeIni.js getEffectiveChecksum, after 42.20's
// BooleanConfigOption): "false"/"0" (any case) turn it off; "true"/"1" turn
// it on, and anything else is ignored and leaves the game's default, which
// is on. The editor holds the value as the game reads it, untrimmed (GET
// /server-files/ini rawSettings), so "DoLuaChecksum= false" is on here as in
// the game, and the INI tab's switch reads it with the same parsePzBoolean.
// `undefined` (the key isn't in the editor) claims nothing here, so no
// callout appears for a file that hasn't loaded.
function editorChecksumOn(editorValue: string | undefined): boolean {
  if (editorValue === undefined) return false
  return parsePzBoolean(editorValue) ?? true
}

export function resolveLuaChecksumCallout(
  delivery: LuaChecksumDelivery | null | undefined,
  editorValue: string | undefined,
): LuaChecksumCallout | null {
  if (delivery === undefined) return null
  const on = editorChecksumOn(editorValue)
  const method = delivery?.method ?? 'local'
  if (method === 'local') return on ? 'localBlocked' : null
  if (delivery?.state === 'workshop-confirmed') {
    if (on) return null
    // "You can turn this on" only while the server has no reason against it
    // (I5: leftover loose files would get every player refused). alreadyOn
    // is the saved file's value, not the editor's, so it isn't a reason
    // against the note.
    const blocked = delivery.turnOnBlockers.some((blocker) => blocker !== 'alreadyOn')
    return blocked ? null : 'workshopNote'
  }
  return on ? 'workshopUnconfirmed' : null
}

// Server Config › INI, opened on DoLuaChecksum: where the operator of a
// guided server (whose files the panel can't write) changes the check.
export const SERVER_CONFIG_CHECKSUM_LINK = '/server-config?tab=ini&search=DoLuaChecksum'

// Mods page: whether an "Active on server" row is the bridge's own entry,
// which the server keeps in Mods=/WorkshopItems= while on the Workshop
// (GET /api/mods/current-config `bridgeManaged`, §4.11).
export function isBridgeManagedMod(
  bridgeManaged: BridgeManaged | null | undefined,
  workshopId: string | null | undefined,
  modIds: readonly string[],
): boolean {
  if (!bridgeManaged) return false
  if (workshopId && workshopId === bridgeManaged.workshopId) return true
  return modIds.includes(bridgeManaged.modId)
}

// Shape checks for the two /panel-bridge/delivery answers, before anything
// renders them. A 200 isn't proof of a DeliveryStatus: the public demo
// build's fetch shim (lib/demo.ts) answers every GET it has no route for
// with { success: true, demo: true }, and so would any proxy or catch-all
// in front of a panel that predates the route. Rendered as-is, that throws
// inside Settings' error boundary and replaces the whole page; rejected
// here, it becomes the block's own "couldn't load" with Try again. The
// checks cover what the UI dereferences, not every field -- a contract
// value the UI only prints can't crash it.
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isAvailability(value: unknown): boolean {
  return isRecord(value) && typeof value.available === 'boolean' && Array.isArray(value.warnings)
}

export function isDeliveryStatus(value: unknown): value is DeliveryStatus {
  if (!isRecord(value)) return false
  const { switchAvailability, checksum, release, live, disk } = value
  return (
    typeof value.serverId === 'string' &&
    typeof value.serverName === 'string' &&
    (DELIVERY_METHODS as readonly unknown[]).includes(value.method) &&
    (DELIVERY_STATES as readonly unknown[]).includes(value.state) &&
    (value.access === 'automatic' || value.access === 'guided') &&
    Array.isArray(value.sharedWith) &&
    isRecord(release) &&
    isRecord(switchAvailability) &&
    isAvailability(switchAvailability.toWorkshop) &&
    isAvailability(switchAvailability.toLocal) &&
    isRecord(checksum) &&
    Array.isArray(checksum.turnOnBlockers) &&
    (live == null || isRecord(live)) &&
    (disk == null || (isRecord(disk) && Array.isArray(disk.looseFiles)))
  )
}

// Every step kind describeDeliveryStep() knows; a Record so a kind added to
// the contract fails to compile here until it has copy.
const DELIVERY_STEP_KINDS: Readonly<Record<DeliveryStep['kind'], true>> = {
  iniAdd: true,
  iniRemove: true,
  iniSet: true,
  archiveFile: true,
  installFile: true,
  removeCopy: true,
  recordMethod: true,
}

export function isDeliveryPlanResponse(value: unknown): value is DeliveryPlanResponse {
  if (!isRecord(value)) return false
  const { blocked, steps, manual } = value
  return (
    typeof value.serverId === 'string' &&
    (DELIVERY_METHODS as readonly unknown[]).includes(value.from) &&
    (DELIVERY_METHODS as readonly unknown[]).includes(value.to) &&
    (value.access === 'automatic' || value.access === 'guided') &&
    (blocked === null || (isRecord(blocked) && typeof blocked.reason === 'string')) &&
    Array.isArray(steps) &&
    steps.every(
      (step) =>
        isRecord(step) &&
        typeof step.kind === 'string' &&
        Object.prototype.hasOwnProperty.call(DELIVERY_STEP_KINDS, step.kind),
    ) &&
    Array.isArray(value.warnings) &&
    Array.isArray(value.sharedWith) &&
    (manual == null || (isRecord(manual) && Array.isArray(manual.removeFiles)))
  )
}

// Thrown (by useBridgeDelivery, the dialogs) for an answer that failed the
// checks above, so the UI can say "unexpected response" rather than show
// this English message. Still an Error: reportClientError logs it as one.
export class DeliveryResponseError extends Error {
  constructor(route: string) {
    super(`Unexpected response from ${route}`)
    this.name = 'DeliveryResponseError'
  }
}

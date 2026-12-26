import { useState, useEffect, useContext, useRef, useMemo, useCallback, type ReactNode } from "react";
import { Trans, useTranslation } from "react-i18next";
import {
  Download,
  CheckCircle,
  Loader2,
  Terminal,
  ChevronRight,
  ChevronLeft,
  ExternalLink,
  Eye,
  EyeOff,
  Cpu,
  FolderOpen,
  Shield,
  Settings2,
  Plus,
  HardDrive,
  Play,
  Sparkles,
  RefreshCw,
  Copy,
  Check,
  Info,
  AlertTriangle,
} from "lucide-react";
import { configApi, serverApi, serversApi, debugApi, type ServerSetupPlan } from "@/lib/api";
import {
  effectiveDataFolder,
  findDataFolderConflicts,
  findPortConflicts,
  hostIgnoresCase,
  isGamePortPublished,
  isLeftoverFolder,
  isServerSetupPlan,
  joinHostPath,
  serversRootOf,
  uniqueServerName,
} from "@/lib/serverPortPlan";
import { platformTranslationKey, useRuntimeInfo } from "@/hooks/useRuntimeInfo";
import { HelpTip } from "@/components/HelpTip";
import { NumberInput } from "@/components/NumberInput";
import { DisabledReason } from "@/components/DisabledReason";
import { getInstallProgressMessage } from "@/lib/installProgressMessage";
import { useAuth } from "@/contexts/AuthContext";
import { useNavigate, useSearchParams } from "react-router-dom";
import { PageHeader } from "@/components/PageHeader";
import { PageAlerts, type PageAlert } from "@/components/PageAlerts";
import { AddServerChoices } from "@/components/AddServerChoices";
import { SectionCard } from "@/components/ui/section-card";
import { Stepper, type StepperStep } from "@/components/ui/stepper";
import { useUnsavedChangesGuard } from "@/contexts/UnsavedChangesContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useToast } from "@/components/ui/use-toast";
import { SocketContext } from "@/contexts/SocketContext";
import { Slider } from "@/components/ui/slider";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import { reportClientError } from "@/lib/client-errors";
import { getUserErrorMessage, rawErrorMessageIntentional } from "@/lib/errorMessage";
import { cn, copyText } from "@/lib/utils";
import { formatElapsed } from "@/lib/durationText";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { FolderBrowser } from "@/components/FolderBrowser";

interface InstallLog {
  type: "info" | "success" | "error" | "warning" | "command" | "stdout" | "stderr";
  message: string;
  timestamp: Date;
}

type SetupMode = "select" | "full" | "quick";

// The wizard's place lives in the URL (?mode=fresh|existing&step=n), so a
// reload keeps it, the Servers page and the Dashboard can link straight
// into a mode, and the browser's Back button walks back through the steps.
// "fresh" / "existing" are the shared Add-a-server words (AddServerChoices);
// "full" / "quick" stay the wizard's own names for the two flows.
const MODE_PARAM: Record<Exclude<SetupMode, "select">, string> = { full: "fresh", quick: "existing" };

function setupModeFromParam(value: string | null): SetupMode {
  if (value === MODE_PARAM.full) return "full";
  if (value === MODE_PARAM.quick) return "quick";
  return "select";
}

function setupStepFromParam(value: string | null, totalSteps: number): number {
  const step = Number(value);
  return Number.isInteger(step) && step >= 1 && step <= totalSteps ? step : 1;
}

// Generate a random password
// Game port 65535 is excluded because configure-network derives UDPPort as
// gamePort + 1; RCON ports may still use the full 1024-65535 range.
export function isValidInstallPort(port: number): boolean {
  return Number.isInteger(port) && port >= 1024 && port <= 65535;
}

export function isValidGamePort(port: number): boolean {
  return Number.isInteger(port) && port >= 1024 && port <= 65534;
}

// A port field can now genuinely be NaN mid-edit (see NumberInput) -- a
// summary/review screen must never render the literal text "NaN"; show the
// same "—" placeholder this app already uses elsewhere for an unset value.
function formatPort(port: number): string {
  return Number.isFinite(port) ? String(port) : "—";
}

// Same rationale as formatPort -- minMemory/maxMemory can now genuinely be
// NaN mid-edit too (NumberInput), and the summary screen must never render it.
function formatMemory(gb: number): string {
  return Number.isFinite(gb) ? String(gb) : "—";
}

// POST /install returns as soon as SteamCMD is *launched*, then the real
// outcome (success or failure) arrives minutes later over install:log /
// install:complete -- and this component is the ONLY listener for either
// event anywhere in the client (2026-08-26 install-failure hunt, finding
// #7). If the tab is closed or the page reloads before that arrives, the
// wizard forgets an install was ever attempted while SteamCMD keeps running
// server-side regardless. This marker is the client's only memory of that:
// written right after a real install request is accepted, cleared the
// instant a real outcome (either one) is heard.
export const INSTALL_INFLIGHT_KEY = "zcp-install-inflight";
// A real SteamCMD download finishes in minutes to a couple of hours even on
// a slow link; past this the marker is almost certainly stale (a crashed
// panel, an abandoned attempt) rather than something still genuinely running.
const INSTALL_INFLIGHT_STALE_MS = 6 * 60 * 60 * 1000;

export interface InstallInFlightMarker {
  installPath: string;
  serverName: string;
  startedAt: number;
  /** The install's own data folder; null (or absent, from an older panel) for the default one. */
  zomboidDataPath?: string | null;
}

export function readInstallInFlightMarker(): InstallInFlightMarker | null {
  try {
    const raw = localStorage.getItem(INSTALL_INFLIGHT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed.installPath === "string" &&
      typeof parsed.serverName === "string" &&
      typeof parsed.startedAt === "number"
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function writeInstallInFlightMarker(marker: InstallInFlightMarker): void {
  try {
    localStorage.setItem(INSTALL_INFLIGHT_KEY, JSON.stringify(marker));
  } catch {
    // Best-effort (private browsing / storage quota) -- the wizard still
    // works, it just can't warn about this specific install after a reload.
  }
}

export function clearInstallInFlightMarker(): void {
  try {
    localStorage.removeItem(INSTALL_INFLIGHT_KEY);
  } catch {
    // ignore
  }
}

// Letters and digits only: the password is written into the server's .ini
// (and the start scripts), where = ; quotes and whitespace are not safe, and
// the panel's own ini handling drops them.
const PASSWORD_CHARS =
  "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

// A uniformly random index below `max` from the browser's CSPRNG. Values at or
// above the largest multiple of `max` that fits in 32 bits are redrawn, so no
// character is more likely than another.
function secureRandomIndex(max: number): number {
  const limit = Math.floor(0x100000000 / max) * max;
  const draw = new Uint32Array(1);
  do {
    crypto.getRandomValues(draw);
  } while (draw[0] >= limit);
  return draw[0] % max;
}

// The RCON password the wizard proposes. It is the key to remote control of
// the server, so it comes from crypto.getRandomValues, not Math.random.
export function generatePassword(length = 12): string {
  let result = "";
  for (let i = 0; i < length; i++) {
    result += PASSWORD_CHARS.charAt(secureRandomIndex(PASSWORD_CHARS.length));
  }
  return result;
}

// Memory the panel saved for a server, in GB (a value above 128 is a legacy
// one in MB, the same reading as server/utils/memory.js), as a wizard slider
// value. `minGb`/`maxGb` are the slider's own bounds.
export function savedMemoryToSliderGb(
  saved: unknown,
  fallback: number,
  minGb: number,
  maxGb: number,
): number {
  const value = typeof saved === "string" ? Number(saved.trim()) : Number(saved);
  if (!Number.isFinite(value) || value <= 0) return fallback;
  const gb = value > 128 ? Math.round(value / 1024) : Math.round(value);
  return Math.min(maxGb, Math.max(minGb, gb || fallback));
}

// Why registering the server failed. When the panel already lists this server
// (same name, same data folder: SERVER_ALREADY_EXISTS) it says so, instead of the
// generic text that claims the server will not appear in My Servers.
function registerFailedDescription(error: unknown, fallback: string): string {
  const code = (error as { code?: unknown } | null)?.code;
  return code === "SERVER_ALREADY_EXISTS" ? getUserErrorMessage(error, fallback) : fallback;
}

// Format bytes to human readable size
function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
}

const LINUX_SERVICE_INSTALL_PATH = "/opt/zomboid-panel/data/pzserver";

// rawMessage is used ONLY to pattern-match the server's literal English
// string and, when matched, to embed the exact unwritable path back into the
// guidance text -- the same "raw text for internal logic, not display"
// legitimate use errorMessage.ts's own getRecoveryUrl() has (see
// eslint-rules/no-raw-error-message.js). displayMessage is what actually
// reaches the user everywhere else: previously this function returned
// rawMessage unchanged for every installation error OTHER than the
// not-writable one, showing fully raw/untranslated text and discarding any
// registered error code's translation (2026-08-27 lint-rule blind-spot
// sweep finding -- the raw ternary that used to compute rawMessage was
// invisible to no-raw-error-message.js because it fed this function, not a
// toast()/set*() call, directly).
export function installationErrorGuidance(
  rawMessage: string,
  displayMessage: string,
  t: (key: string, opts?: Record<string, unknown>) => string,
  platform: string | null,
  serviceManager?: string | null,
) {
  if (!rawMessage.startsWith("Installation path is not writable:")) {
    return displayMessage;
  }
  // Inside a container there is no zomboid-panel.service to edit, and the
  // suggested systemd path isn't on a volume: the container message on its
  // own (PUID/PGID for a bind mount) is the whole fix.
  if (serviceManager === "container") {
    return displayMessage;
  }
  // The suffix tells the user to edit zomboid-panel.service and restart it
  // via systemd -- meaningless (and unfollowable) advice on Windows/macOS,
  // where this app is also a first-class supported platform, not an edge
  // case. Server always returns the identical message regardless of host
  // OS (server/routes/server.js formatWritablePathError), so the client is
  // the only place that knows to gate this. Unknown platform (still
  // loading, or the fetch failed) falls back to the plain message rather
  // than guessing.
  if (platform !== "linux") {
    return displayMessage;
  }

  return t("toasts.installationErrorGuidance", {
    message: rawMessage,
    path: LINUX_SERVICE_INSTALL_PATH,
  });
}

export default function ServerSetup() {
  const runtimeInfo = useRuntimeInfo();
  const { t } = useTranslation("serverSetup");
  const { t: tShell } = useTranslation("shell");
  const { t: tServers } = useTranslation("servers");
  const [searchParams, setSearchParams] = useSearchParams();
  const setupMode = setupModeFromParam(searchParams.get("mode"));
  const currentStep = setupStepFromParam(searchParams.get("step"), setupMode === "quick" ? 3 : 4);
  // Each move is its own history entry (not replace): Back in the browser
  // returns to the previous step, then to the choice of mode.
  const goTo = useCallback(
    (mode: SetupMode, step = 1) => {
      setSearchParams((previous) => {
        const next = new URLSearchParams(previous);
        if (mode === "select") {
          next.delete("mode");
          next.delete("step");
        } else {
          next.set("mode", MODE_PARAM[mode]);
          next.set("step", String(step));
        }
        return next;
      });
    },
    [setSearchParams],
  );
  const setCurrentStep = (step: number) => goTo(setupMode, step);

  // Step 1: Prerequisites
  const [steamCmdPath, setSteamCmdPath] = useState("");
  const [hasSteamCmd, setHasSteamCmd] = useState(false);

  // Step 2: Server Config
  const [installPath, setInstallPath] = useState("");
  const [serverName, setServerName] = useState("myserver");
  const [branch, setBranch] = useState("public");
  const [availableBranches, setAvailableBranches] = useState<
    Array<{ name: string; description: string; buildId?: string | null }>
  >([
    { name: "public", description: "Current stable release. Recommended for most servers." },
    { name: "unstable", description: "Build 42 testing branch, including multiplayer. Back up saves and expect mod incompatibilities." },
    { name: "iwbums", description: "Experimental testing branch. Back up saves before switching." },
    { name: "legacy41", description: "Legacy Build 41 branch for older worlds and mods." },
  ]);
  const [loadingBranches, setLoadingBranches] = useState(false);
  const [useCustomDataPath, setUseCustomDataPath] = useState(false);
  const [zomboidDataPath, setZomboidDataPath] = useState("");
  const [rconPassword, setRconPassword] = useState("");
  const [rconPort, setRconPort] = useState(27015);
  const [showRconPassword, setShowRconPassword] = useState(false);
  const [copiedPassword, setCopiedPassword] = useState(false);

  // Step 3: Performance
  const [minMemory, setMinMemory] = useState(4);
  const [maxMemory, setMaxMemory] = useState(8);
  const [serverPort, setServerPort] = useState(16261);
  const [useUpnp, setUseUpnp] = useState(true);
  const [adminPassword, setAdminPassword] = useState("");
  // Something was typed or picked in a step (see the leave guard below).
  const [formTouched, setFormTouched] = useState(false);
  const [showAdminPassword, setShowAdminPassword] = useState(false);
  const missingAdminPassword = adminPassword.trim().length === 0;
  const [useNoSteam, setUseNoSteam] = useState(false);
  const [useDebug, setUseDebug] = useState(false);
  const [systemRam, setSystemRam] = useState<{
    totalGB: number;
    freeGB: number;
    recommendedMin: number;
    recommendedMax: number;
  } | null>(null);
  const [detectingRam, setDetectingRam] = useState(false);
  // Drives installationErrorGuidance's Linux-only remediation suffix --
  // null until resolved, so we never show wrong-platform advice on a guess.
  const serverPlatform = runtimeInfo?.platform ?? null;
  const inContainer = runtimeInfo?.serviceManager === "container";

  // Other servers on this host (GET /server/setup-plan). With any, this
  // wizard is creating ANOTHER server: it starts on free ports, a free name
  // and its own folders instead of the active server's (on the
  // extra-servers volume in the all-in-one image, beside the active
  // server's install folder elsewhere).
  const [setupPlan, setSetupPlan] = useState<ServerSetupPlan | null>(null);
  const isAdditionalServer = (setupPlan?.usedPorts.length ?? 0) > 0;
  const extraServersRoot = setupPlan?.allInOne?.serversRoot ?? null;
  const publishedGamePorts = setupPlan?.allInOne?.publishedGamePorts ?? null;
  const serversRootInfo = useMemo(() => serversRootOf(setupPlan), [setupPlan]);
  const serversRoot = serversRootInfo?.path ?? null;
  const hostSeparator = serversRootInfo?.separator ?? "/";
  const pathsIgnoreCase = hostIgnoresCase(setupPlan);
  // An earlier install resumed from the banner: its folders being there
  // already is expected.
  const [resumedInstall, setResumedInstall] = useState(false);
  // The active server's install folder, which Quick Setup reuses.
  const settingsInstallPathRef = useRef("");
  // The folder values this wizard filled in itself; a field the operator
  // changed stops following the server name. `undefined` until the first
  // fill, `locked` once an earlier install is resumed, whose folder must
  // stay as it was.
  const autoPathsRef = useRef<{
    install: string | null;
    data: string | null | undefined;
    locked: boolean;
  }>({
    install: null,
    data: undefined,
    locked: false,
  });

  // Installation state
  const [installing, setInstalling] = useState(false);
  // bug-hunt-2026-09-06: the request that kicks off an install only confirms
  // SteamCMD was launched (see the comment at its call site below) -- the
  // real outcome arrives later, ONLY via install:complete. If that event
  // never lands, `installing` (and the Install button it disables) would
  // stay stuck forever with zero indication anything went wrong, the same
  // "nobody's listening" shape as tonight's server uploadStream crash.
  // installStalled flips true after INSTALL_STALL_MS of no install:log
  // activity and re-enables the button without fabricating a result --
  // matching the same fix applied to Servers.tsx's steam dialog.
  // installViaSteamCmd scopes the watchdog to ONLY the socket-dependent
  // flow (handleInstall) -- handleQuickSetup also sets `installing` but is
  // fully HTTP-await-driven start to finish, so applying the same stall
  // detection there would risk a false "stalled" mid-legitimate-request and
  // let a second click race the still-in-flight create()/activate() calls.
  const [installStalled, setInstallStalled] = useState(false);
  const [installViaSteamCmd, setInstallViaSteamCmd] = useState(false);
  const installLastActivityRef = useRef<number>(0);
  // install-events-cross-install-contamination, 2026-09-18: POST /install's
  // concurrency guard is scoped per installPath, so two operators (or one
  // operator running two setup wizards in two tabs) CAN legitimately run two
  // installs at once -- install:log/install:complete now carry the exact
  // installPath string this wizard sent (see server/routes/server.js's
  // installEventScope), mirroring Servers.tsx's steamOperationInstallPathRef
  // fix for the identical steam:*/steam-update contamination. Set to the
  // exact installPath this client just sent right before firing POST
  // /install (before the await, so a fast broadcast racing the awaited
  // response is never filtered out as unrecognized) and compared as an exact
  // string against what the server echoes back.
  const installOperationPathRef = useRef<string | null>(null);
  const [logs, setLogs] = useState<InstallLog[]>([]);
  const [installComplete, setInstallComplete] = useState(false);
  // A leftover marker from a PREVIOUS page load (see readInstallInFlightMarker
  // above) -- not this session's own install, which uses `installing` above.
  const [resumeMarker, setResumeMarker] = useState<InstallInFlightMarker | null>(null);
  // Set once the operator continues that install: settings that load after
  // the click are the active server's and must not replace its values.
  const resumedRef = useRef(false);
  // The server this wizard just created, for "Start Server Now".
  const createdServerIdRef = useRef<string | number | null>(null);
  const [installProgress, setInstallProgress] = useState<{
    percent: number;
    downloaded: string;
    total: string;
    status: string;
  } | null>(null);

  // SteamCMD auto-download state
  const [downloadingSteamCmd, setDownloadingSteamCmd] = useState(false);
  // Same stuck-forever risk as installStalled above, for the separate
  // steamcmd:status/steamcmd:log channel handleAutoDownloadSteamCmd depends on.
  const [downloadStalled, setDownloadStalled] = useState(false);
  const downloadLastActivityRef = useRef<number>(0);
  const [steamCmdStatus, setSteamCmdStatus] = useState<string>("");

  const { toast } = useToast();
  const { can } = useAuth();
  const socket = useContext(SocketContext);
  // Join the server-install room (security audit M1: install:*, steamcmd:*
  // and steam:* were broadcast to every signed-in socket). Re-emitted on
  // every reconnect — room membership is per-connection state.
  useEffect(() => {
    if (!socket) return;
    const subscribeInstall = () => socket.emit("subscribe:install");
    if (socket.connected) subscribeInstall();
    socket.on("connect", subscribeInstall);
    return () => {
      socket.off("connect", subscribeInstall);
    };
  }, [socket]);
  const logsEndRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();

  // POST /server/steamcmd/download, /server/install, /server/quick-setup all
  // require server.install (server.js:3643/2062/2679); PUT /config/app-settings
  // requires panel.settings at the route (config.js:256) -- a DIFFERENT
  // capability from its server.install-gated neighbors, which is exactly why
  // TECHNICIAN (holds server.install/server.control/servers.manage but not
  // panel.settings, server/services/permissions.js:299-320) hits a silent
  // 403 saving the SteamCMD path manually today; POST /server/start requires
  // server.control (server.js:1045). Open/true when capabilities are
  // unknown/null, same convention as every other capability check in the app.
  const canInstall = can("server.install");
  const canSaveSteamCmdPath = can("panel.settings");
  const canControlServer = can("server.control");
  const navigateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [startingServer, setStartingServer] = useState(false);

  // Refs for socket handler closure — avoids re-registering socket listeners when form state changes
  const formStateRef = useRef({
    serverName,
    installPath,
    zomboidDataPath,
    useCustomDataPath,
    rconPort,
    rconPassword,
    adminPassword,
    serverPort,
    minMemory,
    maxMemory,
    useNoSteam,
    useDebug,
    useUpnp,
  });
  useEffect(() => {
    formStateRef.current = {
      serverName,
      installPath,
      zomboidDataPath,
      useCustomDataPath,
      rconPort,
      rconPassword,
      adminPassword,
      serverPort,
      minMemory,
      maxMemory,
      useNoSteam,
      useDebug,
      useUpnp,
    };
  }, [
    serverName,
    installPath,
    zomboidDataPath,
    useCustomDataPath,
    rconPort,
    rconPassword,
    adminPassword,
    serverPort,
    minMemory,
    maxMemory,
    useNoSteam,
    useDebug,
    useUpnp,
  ]);

  // windows-steamcmd-selfheal client wiring, 2026-09-10: same reasoning as
  // formStateRef above -- the socket-handler effect below (handleSteamCmdStatus/
  // handleSteamCmdLog) has a [socket, toast, t] dependency array, not
  // [installViaSteamCmd], so a direct read of installViaSteamCmd inside those
  // closures would always see whichever value was current when that effect
  // last (re)ran, not the value at the moment a socket event actually
  // arrives. Mirrors formStateRef's fix for the identical class of problem.
  const installViaSteamCmdRef = useRef(installViaSteamCmd);
  useEffect(() => {
    installViaSteamCmdRef.current = installViaSteamCmd;
  }, [installViaSteamCmd]);

  // Clean up navigate timer on unmount
  useEffect(
    () => () => {
      if (navigateTimerRef.current) clearTimeout(navigateTimerRef.current);
    },
    [],
  );

  // Total steps based on mode
  const totalSteps = setupMode === "quick" ? 3 : 4;

  // Validation for each step
  const stepValidation = useMemo(() => {
    if (setupMode === "quick") {
      return {
        1: installPath.length > 0,
        2: serverName.length > 0 && rconPassword.length >= 6 && adminPassword.trim().length > 0,
        3: true,
      };
    }
    return {
      1: steamCmdPath.length > 0 && hasSteamCmd,
      2: installPath.length > 0 && serverName.length > 0,
      3: rconPassword.length >= 6 && adminPassword.trim().length > 0,
      4: true,
    };
  }, [
    setupMode,
    steamCmdPath,
    hasSteamCmd,
    installPath,
    serverName,
    rconPassword,
    adminPassword,
  ]);

  const canProceed = stepValidation[currentStep as keyof typeof stepValidation];

  // Generate random password on mount if empty
  useEffect(() => {
    if (!rconPassword) {
      setRconPassword(generatePassword(12));
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- intentional mount-only: only generate once if blank

  // Auto-detect RAM on mount
  useEffect(() => {
    handleAutoDetectRam();
  }, []);

  // Was an install left running by a PREVIOUS page load? (closed tab,
  // refresh, crash -- see readInstallInFlightMarker above.) Surfaced as a
  // banner on the mode-select screen rather than silently discarded.
  useEffect(() => {
    const marker = readInstallInFlightMarker();
    if (!marker) return;
    if (Date.now() - marker.startedAt > INSTALL_INFLIGHT_STALE_MS) {
      clearInstallInFlightMarker();
      return;
    }
    setResumeMarker(marker);
  }, []);

  // Load saved settings
  useEffect(() => {
    const loadSettings = async () => {
      try {
        const data = await configApi.getAppSettings();
        const settings = data.settings || {};
        if (settings.steamcmdPath) {
          setSteamCmdPath(settings.steamcmdPath);
          setHasSteamCmd(true);
        }
        if (settings.serverPath) {
          if (!resumedRef.current) setInstallPath(settings.serverPath);
          settingsInstallPathRef.current = settings.serverPath;
        }
        if (settings.serverName && !resumedRef.current) setServerName(settings.serverName);
        if (settings.zomboidDataPath && !resumedRef.current) {
          setZomboidDataPath(settings.zomboidDataPath);
          setUseCustomDataPath(true);
        }
        // Saved memory is already in GB (the panel stores GB; dividing by
        // 1024 here used to turn every real value into 0 and reset the
        // sliders to 4/8). Kept inside the sliders' own ranges.
        if (settings.minMemory) {
          const savedMin = savedMemoryToSliderGb(settings.minMemory, 4, 2, 64);
          setMinMemory(savedMin);
          if (settings.maxMemory) {
            setMaxMemory(
              Math.max(savedMin, savedMemoryToSliderGb(settings.maxMemory, 8, 2, 128)),
            );
          }
        } else if (settings.maxMemory) {
          setMaxMemory(savedMemoryToSliderGb(settings.maxMemory, 8, 2, 128));
        }
        if (settings.serverPort) setServerPort(settings.serverPort);
      } catch (error) {
        reportClientError("Failed to load settings.", error);
      }

      // After the settings above, so another server's free ports and name
      // replace the active server's ones prefilled there, never the reverse.
      // Anything but a plan (the demo build answers every unknown GET with
      // {success, demo}) leaves the wizard setting up a first server.
      try {
        const plan: unknown = await serverApi.getSetupPlan();
        if (!isServerSetupPlan(plan)) return;
        setSetupPlan(plan);
        if (plan.usedPorts.length > 0) {
          if (plan.suggestedPorts.gamePort) setServerPort(plan.suggestedPorts.gamePort);
          if (plan.suggestedPorts.rconPort) setRconPort(plan.suggestedPorts.rconPort);
          const root = serversRootOf(plan);
          setServerName((name) => uniqueServerName(name, plan.usedPorts, root));
        }
      } catch (error) {
        reportClientError("Failed to load the setup plan.", error);
      }
    };
    loadSettings();
  }, []);

  // Another server: a full install goes in its own folder, <root>/<name>
  // (the data folder lands beside it), and Quick Setup reuses the active
  // server's game files but gets its own data folder, <root>/<name>_Data, so
  // the two servers don't write the same console log. The root is the
  // extra-servers volume in the all-in-one image and the active install's
  // parent folder elsewhere. Without a root nothing is proposed, but the
  // active server's data folder, which the settings prefilled above, is
  // still dropped: the data folder warning then says if the default lands
  // on another server's. Follows the server name until the operator edits
  // the field.
  useEffect(() => {
    const auto = autoPathsRef.current;
    if (auto.locked || !setupPlan || !isAdditionalServer || !serverName) return;
    if (setupMode !== "full" && setupMode !== "quick") return;
    // All-in-one image without the extra-servers volume: renderFolderPlanNotice()
    // explains why a full install has nowhere safe to go yet.
    if (setupPlan.allInOne && !extraServersRoot) return;

    const wantedInstall =
      setupMode === "quick"
        ? settingsInstallPathRef.current
        : serversRoot
          ? joinHostPath(serversRoot, serverName, hostSeparator)
          : "";
    if (wantedInstall && (auto.install === null || installPath === auto.install)) {
      auto.install = wantedInstall;
      if (installPath !== wantedInstall) setInstallPath(wantedInstall);
    }

    // null = no custom data folder (the server puts it beside the install).
    // Kept apart from "", so switching the custom folder on before typing
    // one counts as the operator's choice. A full install names the folder
    // beside it too when PZ_SAVE_PATH would apply to it (set without
    // PZ_SERVER_PATH, it applies to every install), which would otherwise
    // put this server in the shared folder.
    const environmentApplies =
      setupMode === "full" &&
      wantedInstall !== "" &&
      effectiveDataFolder(wantedInstall, null, setupPlan.environmentDataPath, pathsIgnoreCase) !==
        effectiveDataFolder(wantedInstall, null, null);
    const wantedData =
      serversRoot && (setupMode === "quick" || environmentApplies)
        ? joinHostPath(serversRoot, `${serverName}_Data`, hostSeparator)
        : null;
    const currentData = useCustomDataPath ? zomboidDataPath : null;
    if (auto.data === undefined || currentData === auto.data) {
      auto.data = wantedData;
      if (currentData !== wantedData) {
        setUseCustomDataPath(wantedData !== null);
        setZomboidDataPath(wantedData ?? "");
      }
    }
  }, [
    setupPlan,
    isAdditionalServer,
    extraServersRoot,
    serversRoot,
    hostSeparator,
    pathsIgnoreCase,
    serverName,
    setupMode,
    installPath,
    zomboidDataPath,
    useCustomDataPath,
  ]);

  const portConflicts = useMemo(
    () =>
      setupPlan
        ? findPortConflicts({ serverPort, rconPort, serverName, installPath }, setupPlan.usedPorts, pathsIgnoreCase)
        : [],
    [setupPlan, serverPort, rconPort, serverName, installPath, pathsIgnoreCase],
  );
  const gamePortPublished = isGamePortPublished(serverPort, publishedGamePorts);

  // The data folder this server will get, the other profiles already using
  // it, and whether it is a leftover already in the root (never for a
  // resumed install, whose own folder it is).
  const dataFolder = effectiveDataFolder(
    installPath,
    useCustomDataPath ? zomboidDataPath : null,
    setupPlan?.environmentDataPath,
    pathsIgnoreCase,
  );
  const dataFolderConflicts = useMemo(
    () =>
      setupPlan
        ? findDataFolderConflicts(
            { dataPath: dataFolder, serverName, installPath },
            setupPlan.usedPorts,
            pathsIgnoreCase,
          )
        : [],
    [setupPlan, dataFolder, serverName, installPath, pathsIgnoreCase],
  );
  const dataFolderIsLeftover =
    isAdditionalServer &&
    !resumedInstall &&
    isLeftoverFolder(dataFolder, serversRootInfo, setupPlan?.usedPorts ?? []);

  // The bundled systemd service's install folder, offered for a full
  // install outside a container. Not for another server given folders of
  // its own: that path is the active server's install folder, and the
  // folder plan notice already says where this server's go.
  const offerLinuxServicePath = !inContainer && !(isAdditionalServer && serversRoot);

  // Fetch available Steam branches
  useEffect(() => {
    const fetchBranches = async () => {
      setLoadingBranches(true);
      try {
        const data = await serverApi.getBranches(steamCmdPath);
        if (data.branches && Array.isArray(data.branches)) {
          setAvailableBranches(data.branches);
          if (!data.branches.find((b: { name: string }) => b.name === branch)) {
            setBranch("public");
          }
        }
      } catch (error) {
        reportClientError("Failed to fetch branches.", error);
      } finally {
        setLoadingBranches(false);
      }
    };

    if (hasSteamCmd && steamCmdPath) {
      fetchBranches();
    }
  }, [hasSteamCmd, steamCmdPath]); // eslint-disable-line react-hooks/exhaustive-deps -- branch intentionally excluded; setBranch('public') inside is a deliberate fallback, not a dep

  // Auto-scroll logs
  useEffect(() => {
    logsEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [logs]);

  // Socket.IO events for installation
  useEffect(() => {
    if (!socket) return;

    const handleInstallLog = (data: {
      type: "stdout" | "stderr";
      text: string;
      progressCode?: string;
      params?: Record<string, string | number>;
      installPath?: string;
    }) => {
      // Cross-install contamination guard: a DIFFERENT install's log line
      // must never land in this wizard's log panel. See
      // installOperationPathRef's own comment above.
      if (data.installPath !== installOperationPathRef.current) return;
      installLastActivityRef.current = Date.now();
      setInstallStalled(false);
      const text = data.text.trim();
      const displayText = getInstallProgressMessage(data, text);
      setLogs((prev) => [
        ...prev,
        { type: data.type, message: displayText, timestamp: new Date() },
      ]);

      // Parse SteamCMD progress: "Update state (0x61) downloading, progress: 50.00 (1234567890 / 2469135780)"
      const progressMatch = text.match(
        /progress:\s*([\d.]+)\s*\(([\d,]+)\s*\/\s*([\d,]+)\)/,
      );
      if (progressMatch) {
        const percent = parseFloat(progressMatch[1]);
        const downloaded = formatBytes(
          parseInt(progressMatch[2].replace(/,/g, "")),
        );
        const total = formatBytes(parseInt(progressMatch[3].replace(/,/g, "")));
        setInstallProgress({
          percent,
          downloaded,
          total,
          status: t("common.progressDownloading"),
        });
      }
      // Parse validation: "Validating files... 50%"
      const validateMatch = text.match(/[Vv]alidat\w*[^\d]*(\d+)%/);
      if (validateMatch) {
        setInstallProgress({
          percent: parseInt(validateMatch[1]),
          downloaded: "",
          total: "",
          status: t("common.progressValidating"),
        });
      }
      // Parse update state
      if (text.includes("Update state") && text.includes("verifying")) {
        setInstallProgress((prev) =>
          prev ? { ...prev, status: t("common.progressVerifying") } : null,
        );
      }
      if (text.includes("Success!") || text.includes("fully installed")) {
        setInstallProgress({
          percent: 100,
          downloaded: "",
          total: "",
          status: t("common.progressComplete"),
        });
      }
    };

    const handleInstallComplete = async (data: {
      success: boolean;
      message: string;
      installPath?: string;
      serverName?: string;
      zomboidDataPath?: string;
      serverConfigPath?: string;
      branch?: string;
      rconHost?: string;
      rconPort?: number;
      rconPassword?: string;
      serverPort?: number;
      minMemory?: number;
      maxMemory?: number;
      progressCode?: string;
      params?: Record<string, string | number>;
      warnings?: Array<{ progressCode?: string; message: string; params?: Record<string, string | number> }>;
    }) => {
      // Cross-install contamination guard: a DIFFERENT install's outcome
      // must never resolve THIS wizard's install (registering/activating the
      // wrong server, or reporting a still-running install as failed). See
      // installOperationPathRef's own comment above.
      if (data.installPath !== installOperationPathRef.current) return;
      installOperationPathRef.current = null;
      // The socket connection (and this handler) is the ONLY place that ever
      // learns the true outcome -- clear the in-flight marker on both success
      // and failure, not just success, so a reload after this point has
      // nothing stale left to warn about.
      clearInstallInFlightMarker();
      const displayMessage = getInstallProgressMessage(data, data.message);
      try {
        if (data.success) {
          setLogs((prev) => [
            ...prev,
            { type: "success", message: displayMessage, timestamp: new Date() },
            // The game files installed -- that's success:true and stays true --
            // but a self-healing step (RCON .ini pre-create, startup script)
            // may still have failed underneath it (#6, 2026-08-26 install-
            // failure hunt). Surfaced here rather than silently dropped: the
            // operator sees exactly what didn't get written and that it's
            // retried automatically, instead of either a false "everything is
            // ready" or a false "the install failed".
            ...(data.warnings ?? []).map((w) => ({
              type: 'warning' as const,
              message: getInstallProgressMessage({ progressCode: w.progressCode, params: w.params }, w.message),
              timestamp: new Date(),
            })),
          ]);

          const s = formStateRef.current;
          let createResult: Awaited<ReturnType<typeof serversApi.create>>;
          try {
            // Use data from server response which has computed paths
            createResult = await serversApi.create({
              name: data.serverName || s.serverName,
              serverName: data.serverName || s.serverName,
              installPath: data.installPath || s.installPath,
              zomboidDataPath: data.zomboidDataPath || null,
              serverConfigPath: data.serverConfigPath || null,
              branch: data.branch,
              // The host the server saved (RCON_HOST in a two-container
              // Docker setup); 127.0.0.1 only from an older panel.
              rconHost: data.rconHost || "127.0.0.1",
              rconPort: data.rconPort || s.rconPort,
              rconPassword: data.rconPassword || s.rconPassword,
              adminPassword: s.adminPassword,
              serverPort: data.serverPort || s.serverPort,
              minMemory: (data.minMemory || s.minMemory) * 1024,
              maxMemory: (data.maxMemory || s.maxMemory) * 1024,
              useNoSteam: s.useNoSteam,
              useDebug: s.useDebug,
              useUpnp: s.useUpnp,
            });
            setLogs((prev) => [
              ...prev,
              {
                type: "success",
                message: t("toasts.serverRegisteredLog"),
                timestamp: new Date(),
              },
            ]);
          } catch (error) {
            reportClientError("Failed to create server entry.", error);
            setLogs((prev) => [
              ...prev,
              {
                type: "error",
                message: t("toasts.registerFailedLog"),
                timestamp: new Date(),
              },
            ]);
            toast({
              title: t("toasts.registerFailedTitle"),
              description: registerFailedDescription(error, t("toasts.registerFailedDesc")),
              variant: "destructive",
            });
            return;
          }

          // Activate the newly created server so "Start Server Now" starts this
          // one. This is a SEPARATE try/catch from the create() above: the
          // server entry above already exists at this point, so a failure here
          // must never be reported as "failed to create server entry" (#2 in
          // the 2026-08-26 install-failure hunt) -- that told a user the whole
          // registration failed when only the auto-activate step had. Also
          // deliberately skip setInstallComplete(true)/the success toast on
          // this path: "Start Server Now" below assumes the server it just
          // installed is the active one, and offering that shortcut here would
          // aim it at whatever was active before (or nothing).
          if (createResult.server?.id) {
            try {
              createdServerIdRef.current = createResult.server.id;
              await serversApi.activate(createResult.server.id);
              setLogs((prev) => [
                ...prev,
                {
                  type: "success",
                  message: t("toasts.activeServerSwitchedLog"),
                  timestamp: new Date(),
                },
              ]);
            } catch (error) {
              reportClientError("Failed to activate newly created server.", error);
              setLogs((prev) => [
                ...prev,
                {
                  type: "error",
                  message: t("toasts.activateFailedLog"),
                  timestamp: new Date(),
                },
              ]);
              toast({
                title: t("toasts.activateFailedTitle"),
                description: t("toasts.activateFailedDesc"),
                variant: "destructive",
              });
              return;
            }
          }

          setInstallComplete(true);
          toast({
            title: t("toasts.serverInstalledTitle"),
            description: t("toasts.serverInstalledDesc"),
          });
        } else {
          setInstallComplete(false);
          setLogs((prev) => [
            ...prev,
            { type: "error", message: displayMessage, timestamp: new Date() },
          ]);
          toast({
            title: t("toasts.installationFailedTitle"),
            description: displayMessage,
            variant: "destructive",
          });
        }
      } finally {
        // Only clear once the full outcome (including the create()/activate()
        // awaits above on the success path) has settled -- clearing this
        // eagerly re-enabled the Install button while server registration was
        // still in flight, letting a second click wipe the in-flight logs and
        // fire a second real SteamCMD install underneath the first.
        setInstalling(false);
        setInstallStalled(false);
        setInstallViaSteamCmd(false);
      }
    };

    socket.on("install:log", handleInstallLog);
    socket.on("install:complete", handleInstallComplete);

    const handleSteamCmdStatus = (data: {
      status: string;
      message: string;
      path?: string;
      progressCode?: string;
      params?: Record<string, string | number>;
    }) => {
      downloadLastActivityRef.current = Date.now();
      setDownloadStalled(false);
      const displayMessage = getInstallProgressMessage(data, data.message);
      setSteamCmdStatus(displayMessage);
      // windows-steamcmd-selfheal client wiring, 2026-09-10: steamCmdStatus
      // (set above) only ever RENDERS inside Step 1's own "no SteamCMD yet"
      // panel (the manual-download button's label) -- once the operator has
      // hasSteamCmd===true and reaches Step 2, that panel is unmounted, so
      // these same events updating steamCmdStatus were invisible on screen.
      // Self-heal triggered from handleInstall (Step 2, POST /install) emits
      // these exact events while installViaSteamCmd is true -- gated on that
      // ref (not unconditional) so Step 1's own manual-download flow, which
      // already has its own dedicated status display, isn't handed a second,
      // redundant log surface it was never showing before.
      if (installViaSteamCmdRef.current) {
        addLog(
          data.status === "complete"
            ? "success"
            : data.status === "error"
              ? "error"
              : "info",
          displayMessage,
        );
      }
      if (data.status === "complete" && data.path) {
        setSteamCmdPath(data.path);
        setHasSteamCmd(true);
        setDownloadingSteamCmd(false);
        toast({
          title: t("toasts.steamCmdReadyTitle"),
          description: t("toasts.steamCmdReadyDesc"),
        });
      } else if (data.status === "error") {
        setDownloadingSteamCmd(false);
        toast({
          title: t("toasts.steamCmdFailedTitle"),
          description: displayMessage,
          variant: "destructive",
        });
      }
    };

    const handleSteamCmdLog = (data: {
      type: string;
      text: string;
      progressCode?: string;
      params?: Record<string, string | number>;
    }) => {
      downloadLastActivityRef.current = Date.now();
      setDownloadStalled(false);
      setSteamCmdStatus(getInstallProgressMessage(data, data.text.trim()));
      // Same reasoning as handleSteamCmdStatus above -- raw SteamCMD
      // stdout/stderr lines from the self-heal step were equally invisible
      // during a Step-2-triggered install. Reuses handleInstallLog's own
      // type mapping (data.type is "stdout"/"stderr", passed straight
      // through, not re-labeled "info") for consistency with how the same
      // raw-line shape already renders elsewhere on this page.
      if (installViaSteamCmdRef.current) {
        addLog(
          data.type === "stderr" ? "stderr" : "stdout",
          getInstallProgressMessage(data, data.text.trim()),
        );
      }
    };

    socket.on("steamcmd:status", handleSteamCmdStatus);
    socket.on("steamcmd:log", handleSteamCmdLog);

    return () => {
      socket.off("install:log", handleInstallLog);
      socket.off("install:complete", handleInstallComplete);
      socket.off("steamcmd:status", handleSteamCmdStatus);
      socket.off("steamcmd:log", handleSteamCmdLog);
    };
  }, [socket, toast, t]);

  // Watchdogs for the install:complete/steamcmd:status-never-arrives case
  // above -- see installStalled's own comment. Deliberately does NOT
  // re-enable the Install button (unlike Servers.tsx's steam dialog, which
  // had no other escape at all): a second click here would launch a second
  // real SteamCMD install racing whatever the first one is still doing.
  // Reload is already a safe, built recovery path (see resumeMarker/the
  // in-flight marker above), so the fix is just to stop being silent about
  // it -- surface a warning in the live log and point the user at that path.
  useEffect(() => {
    if (!installViaSteamCmd) return;
    const INSTALL_STALL_MS = 3 * 60 * 1000;
    const interval = setInterval(() => {
      if (Date.now() - installLastActivityRef.current >= INSTALL_STALL_MS) {
        setInstallStalled(true);
      }
    }, 15000);
    return () => clearInterval(interval);
  }, [installViaSteamCmd]);

  useEffect(() => {
    if (!installStalled) return;
    addLog("warning", t("full.step4.installStalledLog"));
  }, [installStalled, t]);

  useEffect(() => {
    if (!downloadingSteamCmd) return;
    const DOWNLOAD_STALL_MS = 3 * 60 * 1000;
    const interval = setInterval(() => {
      if (Date.now() - downloadLastActivityRef.current >= DOWNLOAD_STALL_MS) {
        setDownloadStalled(true);
      }
    }, 15000);
    return () => clearInterval(interval);
  }, [downloadingSteamCmd]);

  // Same "don't stay silent" fix as installStalled, surfaced directly on
  // the download button's own status text rather than a separate banner.
  useEffect(() => {
    if (!downloadStalled) return;
    setSteamCmdStatus(t("full.step1.downloadStalledStatus"));
  }, [downloadStalled, t]);

  const addLog = (type: InstallLog["type"], message: string) => {
    setLogs((prev) => [...prev, { type, message, timestamp: new Date() }]);
  };

  const handleAutoDownloadSteamCmd = async () => {
    if (!canInstall) return;
    setDownloadingSteamCmd(true);
    setDownloadStalled(false);
    downloadLastActivityRef.current = Date.now();
    setSteamCmdStatus(t("toasts.startingDownloadLog"));
    try {
      await serverApi.downloadSteamCmd(steamCmdPath);
    } catch (error) {
      setDownloadingSteamCmd(false);
      setDownloadStalled(false);
      toast({
        title: t("toasts.downloadFailedTitle"),
        description: getUserErrorMessage(error, t("toasts.downloadFailedFallback")),
        variant: "destructive",
      });
    }
  };

  const [browseOpen, setBrowseOpen] = useState(false);
  const [browseSetter, setBrowseSetter] = useState<{
    fn: (path: string) => void;
    title: string;
    initial?: string;
  } | null>(null);

  // bug-hunt-2026-09-18 (round 19, client-vs-server permission gate sweep):
  // whatever dialog this opens ultimately drives POST /list-directory and
  // POST /browse-folder (server/routes/server.js), both gated on
  // server.install -- the SAME capability every other mutating action on
  // this page already guards with `if (!canInstall) return` before this
  // fix. All 6 call sites below had no client-side check of any kind, so a
  // user lacking server.install could open the folder browser and only
  // find out via a 403 mid-navigation, on a control that looked identical
  // to every properly-gated one beside it.
  const handleBrowseFolder = (
    setter: (path: string) => void,
    description: string,
    currentPath?: string,
  ) => {
    if (!canInstall) return;
    setBrowseSetter({ fn: setter, title: description, initial: currentPath });
    setBrowseOpen(true);
  };

  const handleAutoDetectRam = async () => {
    setDetectingRam(true);
    try {
      const data = await debugApi.getRam();
      setSystemRam({
        totalGB: data.totalGB,
        freeGB: data.freeGB,
        recommendedMin: data.recommendedMin,
        recommendedMax: data.recommendedMax,
      });
      setMinMemory(data.recommendedMin);
      setMaxMemory(data.recommendedMax);
    } catch {
      // Silent fail - defaults are fine
    } finally {
      setDetectingRam(false);
    }
  };

  const copyTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleCopyPassword = async () => {
    if (!await copyText(rconPassword)) {
      setCopiedPassword(false);
      toast({ title: t("debug:common.copyFailed"), variant: "destructive" });
      return;
    }
    setCopiedPassword(true);
    toast({
      title: t("toasts.passwordCopiedTitle"),
      description: t("toasts.passwordCopiedDesc"),
    });
    if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current);
    copyTimeoutRef.current = setTimeout(() => setCopiedPassword(false), 2000);
  };

  useEffect(
    () => () => {
      if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current);
    },
    [],
  );

  const handleRegeneratePassword = () => {
    setRconPassword(generatePassword(12));
    toast({
      title: t("toasts.passwordGeneratedTitle"),
      description: t("toasts.passwordGeneratedDesc"),
    });
  };

  const handleInstall = async () => {
    if (!canInstall) return;
    if (!adminPassword) {
      toast({
        title: t("toasts.adminPasswordRequiredTitle"),
        description: t("toasts.adminPasswordRequiredInstallDesc"),
        variant: "destructive",
      });
      return;
    }
    if (!isValidGamePort(serverPort) || !isValidInstallPort(rconPort)) {
      toast({
        title: t("toasts.invalidPortTitle"),
        description: t("toasts.invalidPortDesc"),
        variant: "destructive",
      });
      return;
    }
    setInstalling(true);
    setInstallStalled(false);
    setInstallViaSteamCmd(true);
    installLastActivityRef.current = Date.now();
    setLogs([]);
    setInstallProgress(null);
    addLog("info", t("toasts.startingInstallLog"));
    // Set before the request fires (not after it resolves) so a fast
    // install:log/install:complete broadcast racing the awaited response
    // below is never filtered out as "unrecognized" -- see the ref's own
    // comment.
    installOperationPathRef.current = installPath;

    try {
      await serverApi.install({
        steamcmdPath: steamCmdPath,
        installPath,
        serverName,
        branch,
        zomboidDataPath: useCustomDataPath ? zomboidDataPath : null,
        minMemory,
        maxMemory,
        adminPassword: adminPassword || null,
        serverPort,
        useUpnp,
        useNoSteam,
        useDebug,
        rconPassword,
        rconPort,
      });
      // The request above only confirms SteamCMD was launched -- the real
      // outcome arrives later over the socket (see handleInstallComplete).
      // Remember that an install is in flight so a reload before then can
      // still tell the user something was attempted, instead of forgetting.
      writeInstallInFlightMarker({
        installPath,
        serverName,
        startedAt: Date.now(),
        zomboidDataPath: useCustomDataPath ? zomboidDataPath : null,
      });
    } catch (error) {
      installOperationPathRef.current = null;
      const rawMessage = rawErrorMessageIntentional(error, t("common.unknownError"));
      const displayMessage = getUserErrorMessage(error, t("common.unknownError"));
      const msg = installationErrorGuidance(
        rawMessage,
        displayMessage,
        t,
        serverPlatform,
        runtimeInfo?.serviceManager,
      );
      addLog("error", msg);
      setInstalling(false);
      setInstallStalled(false);
      setInstallViaSteamCmd(false);
      toast({
        title: t("toasts.installationFailedTitle"),
        description: msg,
        variant: "destructive",
      });
    }
  };

  const handleQuickSetup = async () => {
    if (!canInstall) return;
    if (!adminPassword) {
      toast({
        title: t("toasts.adminPasswordRequiredTitle"),
        description: t("toasts.adminPasswordRequiredCreateDesc"),
        variant: "destructive",
      });
      return;
    }
    if (!isValidGamePort(serverPort) || !isValidInstallPort(rconPort)) {
      toast({
        title: t("toasts.invalidPortTitle"),
        description: t("toasts.invalidPortDesc"),
        variant: "destructive",
      });
      return;
    }
    setInstalling(true);
    setInstallComplete(false);
    setLogs([]);
    addLog("info", t("toasts.creatingConfigLog"));

    try {
      const data = await serverApi.quickSetup({
        installPath,
        serverName,
        zomboidDataPath: useCustomDataPath ? zomboidDataPath : null,
        minMemory,
        maxMemory,
        adminPassword: adminPassword || null,
        serverPort,
        useUpnp,
        useNoSteam,
        useDebug,
        rconPassword,
        rconPort,
      });

      if (data) {
        addLog("success", t("toasts.configCreatedLog"));
        // Same shape as #6 in handleInstallComplete above: the server files
        // already existed (Quick Setup only registers a config for files
        // that are verified present) and stay fine even if a self-healing
        // step underneath failed -- surfaced, not silently dropped.
        for (const w of (data.warnings ?? []) as Array<{ progressCode?: string; message: string; params?: Record<string, string | number> }>) {
          addLog("warning", getInstallProgressMessage({ progressCode: w.progressCode, params: w.params }, w.message));
        }

        let createResult: Awaited<ReturnType<typeof serversApi.create>>;
        try {
          // Use data from server response which has computed paths
          createResult = await serversApi.create({
            name: data.serverName || serverName,
            serverName: data.serverName || serverName,
            installPath: data.installPath || installPath,
            zomboidDataPath: data.zomboidDataPath || null,
            serverConfigPath: data.serverConfigPath || null,
            // See handleInstallComplete: the host the server resolved.
            rconHost: data.rconHost || "127.0.0.1",
            rconPort: data.rconPort || rconPort,
            rconPassword: data.rconPassword || rconPassword,
            adminPassword,
            serverPort: data.serverPort || serverPort,
            minMemory: (data.minMemory || minMemory) * 1024,
            maxMemory: (data.maxMemory || maxMemory) * 1024,
            useNoSteam: useNoSteam,
            useDebug: useDebug,
            useUpnp: useUpnp,
          });
          addLog("success", t("toasts.serverRegisteredLog"));
        } catch (error) {
          reportClientError("Failed to create server entry.", error);
          addLog("error", t("toasts.registerFailedLog"));
          toast({
            title: t("toasts.registerFailedTitle"),
            description: registerFailedDescription(error, t("toasts.registerFailedDesc")),
            variant: "destructive",
          });
          return;
        }

        // Separate try/catch from create() above -- same reasoning as #2 in
        // handleInstallComplete: the server entry already exists at this
        // point, so an activate() failure must never be reported as
        // "failed to create server entry". "Start Server Now" is only
        // offered once activation genuinely succeeds, since it assumes the
        // just-configured server is the active one.
        if (createResult.server?.id) {
          try {
            createdServerIdRef.current = createResult.server.id;
            await serversApi.activate(createResult.server.id);
            addLog("success", t("toasts.activeServerSwitchedLog"));
          } catch (error) {
            reportClientError("Failed to activate newly created server.", error);
            addLog("error", t("toasts.activateFailedLog"));
            toast({
              title: t("toasts.activateFailedTitle"),
              description: t("toasts.activateFailedDesc"),
              variant: "destructive",
            });
            return;
          }
        }

        setInstallComplete(true);
        toast({
          title: t("toasts.serverAddedTitle"),
          description: t("toasts.serverAddedDesc"),
        });
      } else {
        addLog("error", data.error);
        toast({
          title: t("toasts.setupFailedTitle"),
          description: data.error,
          variant: "destructive",
        });
      }
    } catch (error) {
      const msg = getUserErrorMessage(error, t("toasts.unexpectedSetupError"));
      addLog("error", msg);
      toast({
        title: t("toasts.setupFailedTitle"),
        description: msg,
        variant: "destructive",
      });
    } finally {
      setInstalling(false);
    }
  };

  const handleSaveSteamCmdPath = async () => {
    if (!canSaveSteamCmdPath) return;
    try {
      await configApi.updateAppSettings({ steamcmdPath: steamCmdPath });
      setHasSteamCmd(true);
      toast({
        title: t("toasts.pathSavedTitle"),
        description: t("toasts.pathSavedDesc"),
      });
    } catch {
      toast({
        title: t("toasts.saveFailedTitle"),
        description: t("toasts.saveFailedDesc"),
        variant: "destructive",
      });
    }
  };

  // Shared by both post-install "Start Server Now" buttons (full-wizard and
  // quick-setup completion screens) -- was duplicated inline at each render
  // site before this gate; extracted so the server.control guard lives in
  // one place instead of needing to be copied into two identical blocks.
  const handleStartServerNow = async () => {
    if (!canControlServer) return;
    setStartingServer(true);
    try {
      // serverApi.start() starts whichever server is active, and that can have
      // changed since the install finished.
      const createdId = createdServerIdRef.current;
      const active = createdId === null ? null : (await serversApi.getActive()).server;
      if (createdId === null || String(active?.id) === String(createdId)) {
        await serverApi.start();
      } else {
        await serversApi.start(createdId);
      }
      toast({
        title: t("toasts.serverStartingTitle"),
        description: t("toasts.serverStartingDesc"),
      });
      navigateTimerRef.current = setTimeout(() => navigate("/"), 2000);
    } catch (error) {
      toast({
        title: t("toasts.startFailedTitle"),
        description: getUserErrorMessage(error, t("common.unknownError")),
        variant: "destructive",
      });
    } finally {
      setStartingServer(false);
    }
  };

  // Warnings under a port field: another server configured for the same
  // port, or (all-in-one image) a game port Docker doesn't publish.
  const PORT_CONFLICT_KEYS = {
    game: "multiServer.conflictGame",
    udp: "multiServer.conflictUdp",
    rcon: "multiServer.conflictRcon",
  } as const;
  const renderPortWarnings = (field: "game" | "rcon") => {
    const lines = portConflicts
      .filter((conflict) => (field === "rcon") === (conflict.kind === "rcon"))
      .map((conflict) =>
        t(PORT_CONFLICT_KEYS[conflict.kind], { port: conflict.port, name: conflict.serverName }),
      );
    if (field === "game" && gamePortPublished === false && publishedGamePorts) {
      lines.push(
        t("multiServer.outsidePublished", {
          game: serverPort,
          udp: serverPort + 1,
          start: publishedGamePorts.start,
          end: publishedGamePorts.end,
        }),
      );
    }
    if (lines.length === 0) return null;
    return (
      <div className="space-y-1" role="status">
        {lines.map((line) => (
          <p key={line} className="text-xs text-warning flex items-start gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden="true" />
            <span>{line}</span>
          </p>
        ))}
      </div>
    );
  };

  // The neutral callout (DESIGN.md): instructions and plans, not warnings.
  const NEUTRAL_CALLOUT = "rounded-lg border border-border/60 bg-muted/40 p-4 text-sm space-y-2";
  // A related group of fields inside the step's card (DESIGN.md "grouped
  // block"): never a card inside the card.
  const GROUPED_BLOCK = "rounded-xl border border-border/70 bg-background/40 p-4 space-y-4";

  // Another server on this host: the ports each one already uses and, in
  // the all-in-one image, the game ports Docker publishes.
  const renderPortPlanNotice = () => {
    if (!setupPlan || !isAdditionalServer) return null;
    return (
      <div className={NEUTRAL_CALLOUT}>
        <p className="font-medium flex items-center gap-2">
          <Info className="w-4 h-4 text-primary" aria-hidden="true" />
          {t("multiServer.portsTitle")}
        </p>
        <p className="text-muted-foreground">{t("multiServer.portsBody")}</p>
        <ul className="space-y-1 text-muted-foreground text-xs">
          {setupPlan.usedPorts.map((entry) => (
            <li key={entry.id} className="break-words">
              {t("multiServer.usedPortsItem", {
                name: entry.name || entry.serverName,
                game: formatPort(entry.gamePort ?? NaN),
                udp: formatPort(entry.udpPort ?? NaN),
                rcon: formatPort(entry.rconPort ?? NaN),
              })}
            </li>
          ))}
        </ul>
        {publishedGamePorts && (
          <p className="text-muted-foreground">
            {t("multiServer.publishedRange", {
              start: publishedGamePorts.start,
              end: publishedGamePorts.end,
            })}
          </p>
        )}
      </div>
    );
  };

  // Another server: where its files and data go (see the auto-fill effect
  // above), or, in the all-in-one image, why a full install can't go
  // anywhere safe yet. Nothing when no root was found to propose folders in.
  const renderFolderPlanNotice = () => {
    if (!isAdditionalServer || !setupPlan) return null;
    if (setupPlan.allInOne && !extraServersRoot) {
      if (setupMode !== "full") return null;
      return (
        <div className="rounded-lg border border-warning/40 bg-warning/10 p-4 text-sm">
          <p className="text-warning flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
            <span>{t("multiServer.noVolume")}</span>
          </p>
        </div>
      );
    }
    if (!serversRoot) return null;
    const keys = setupPlan.allInOne
      ? ({
          title: "multiServer.folderTitle",
          full: "multiServer.folderBodyFull",
          quick: "multiServer.folderBodyQuick",
        } as const)
      : ({
          title: "multiServer.hostFolderTitle",
          full: "multiServer.hostFolderBodyFull",
          quick: "multiServer.hostFolderBodyQuick",
        } as const);
    return (
      <div className={NEUTRAL_CALLOUT}>
        <p className="font-medium flex items-center gap-2">
          <Info className="w-4 h-4 text-primary" aria-hidden="true" />
          {t(keys.title)}
        </p>
        <p className="text-muted-foreground">
          <Trans
            i18nKey={setupMode === "full" ? keys.full : keys.quick}
            t={t}
            values={{ path: installPath.trim(), dataPath: dataFolder }}
            components={{ 1: <code className="font-mono bg-muted px-1 rounded break-all" /> }}
          />
        </p>
      </div>
    );
  };

  // Another profile already uses the data folder this server would get, or
  // it is a leftover already in the root, whose settings and world the new
  // server would take over. Warnings, not refusals, like the port warnings:
  // servers that never run together may share one on purpose, and a
  // leftover may be kept on purpose.
  const renderDataFolderWarnings = () => {
    if (dataFolderConflicts.length === 0 && !dataFolderIsLeftover) return null;
    return (
      <div className="space-y-1" role="status">
        {dataFolderConflicts.map((conflict) => (
          <p key={conflict.serverId} className="text-xs text-warning flex items-start gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden="true" />
            <span>
              <Trans
                i18nKey="multiServer.dataFolderShared"
                t={t}
                values={{ name: conflict.serverName, path: conflict.path }}
                components={{ 1: <code className="font-mono bg-muted px-1 rounded break-all" /> }}
              />
            </span>
          </p>
        ))}
        {dataFolderIsLeftover && (
          <p className="text-xs text-warning flex items-start gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden="true" />
            <span>
              <Trans
                i18nKey="multiServer.dataFolderExists"
                t={t}
                values={{ path: dataFolder }}
                components={{ 1: <code className="font-mono bg-muted px-1 rounded break-all" /> }}
              />
            </span>
          </p>
        )}
      </div>
    );
  };

  // One row of the review summary: the label, then the value (mono for
  // paths, names, ports and sizes: data). min-w-0 lets a long path truncate
  // instead of widening the card.
  const renderSummaryRow = (label: string, value: ReactNode, opts: { mono?: boolean; title?: string } = {}) => (
    <div key={label} className="flex min-w-0 justify-between gap-3 py-2.5">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className={cn("min-w-0 flex-1 truncate text-end", opts.mono && "font-mono")} title={opts.title}>
        {value}
      </dd>
    </div>
  );

  // Summary row: the data folder the server will get, which the earlier
  // steps show only in a notice or a collapsed section, with the shared
  // folder warning as a last check before Install or Create. Only once the
  // setup plan has said whether PZ_SAVE_PATH applies.
  const renderDataFolderSummaryRow = () => {
    if (!setupPlan || !dataFolder) return null;
    return (
      <div className="min-w-0 py-2.5 space-y-2">
        <div className="flex justify-between gap-3">
          <dt className="text-muted-foreground shrink-0">{t("common.summaryDataFolder")}</dt>
          <dd className="font-mono text-end min-w-0 flex-1 truncate" title={dataFolder}>
            {dataFolder}
          </dd>
        </div>
        {renderDataFolderWarnings()}
      </div>
    );
  };

  // Resume-banner actions -- see resumeMarker/readInstallInFlightMarker above.
  const handleResumeContinue = () => {
    if (!resumeMarker) return;
    autoPathsRef.current.locked = true;
    setResumedInstall(true);
    setInstallPath(resumeMarker.installPath);
    setServerName(resumeMarker.serverName);
    // Not the active server's data folder, which the settings prefilled.
    resumedRef.current = true;
    setZomboidDataPath(resumeMarker.zomboidDataPath || "");
    setUseCustomDataPath(!!resumeMarker.zomboidDataPath);
    goTo("full", 2); // Server Config -- where installPath/serverName live
    setResumeMarker(null);
  };

  const handleResumeDismiss = () => {
    clearInstallInFlightMarker();
    setResumeMarker(null);
  };

  // A subsection heading inside a step: icon + title (+ Required), with its
  // one-line description right under it (DESIGN.md "in-card subsection").
  const renderBlockHeading = (
    Icon: typeof Shield,
    title: string,
    opts: { required?: boolean; description?: string; end?: ReactNode } = {},
  ) => (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="flex items-center gap-2 text-sm font-medium text-foreground">
          <Icon className="w-4 h-4 text-primary" aria-hidden="true" />
          {title}
        </h3>
        {opts.required && <Badge variant="outline">{t("common.requiredBadge")}</Badge>}
        {opts.end && <div className="ms-auto">{opts.end}</div>}
      </div>
      {opts.description && <p className="text-xs text-muted-foreground">{opts.description}</p>}
    </div>
  );

  // The folder field's browse button. It already has a Tooltip for its
  // normal purpose, so DisabledReason's own tooltip (which nests a second,
  // independent Radix Tooltip/TooltipTrigger asChild around its child)
  // cannot also wrap it without breaking ref forwarding on the shared
  // trigger: the Tooltip's own text swaps to the no-permission explanation
  // instead (bug-hunt-2026-09-18, round 19).
  const renderBrowseWithTooltip = (
    onClick: () => void,
    ariaLabel: string,
    disabled: boolean,
  ) => (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="outline" size="icon" onClick={onClick} disabled={disabled} aria-label={ariaLabel}>
            <FolderOpen className="w-4 h-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          {!canInstall ? t("common.noPermissionInstall") : t("common.browseFolder")}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );

  // RCON password and port: the panel's line into the server.
  const renderRconBlock = (opts: { title: string; description?: string; portHint: string; passwordMaxLength?: number }) => (
    <div className={GROUPED_BLOCK}>
      {renderBlockHeading(Shield, opts.title, { required: true, description: opts.description })}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <div className="flex items-center gap-1.5">
            <Label>{t("common.rconPasswordLabel")}</Label>
            <HelpTip label={t("common.rconPasswordLabel")}>{t("common.rconPasswordHelp")}</HelpTip>
          </div>
          <div className="flex gap-1">
            <div className="relative flex-1">
              <Input
                type={showRconPassword ? "text" : "password"}
                value={rconPassword}
                onChange={(e) => setRconPassword(e.target.value)}
                className="pe-10 font-mono"
                maxLength={opts.passwordMaxLength}
                aria-label={t("common.rconPasswordLabel")}
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="absolute end-1 top-1 h-9 w-9 p-0"
                onClick={() => setShowRconPassword(!showRconPassword)}
                aria-label={
                  showRconPassword
                    ? t("common.hideRconPassword")
                    : t("common.showRconPassword")
                }
              >
                {showRconPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </Button>
            </div>
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="outline"
                    size="icon"
                    onClick={handleCopyPassword}
                    aria-label={t("common.copyPasswordAria")}
                  >
                    {copiedPassword ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{t("common.copyPasswordTooltip")}</TooltipContent>
              </Tooltip>
            </TooltipProvider>
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="outline"
                    size="icon"
                    onClick={handleRegeneratePassword}
                    aria-label={t("common.regeneratePasswordAria")}
                  >
                    <RefreshCw className="w-4 h-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{t("common.regeneratePasswordTooltip")}</TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>
          {rconPassword.length > 0 && rconPassword.length < 6 && (
            <p className="text-xs text-destructive">{t("common.rconPasswordMinChars")}</p>
          )}
        </div>

        <div className="space-y-2">
          <div className="flex items-center gap-1.5">
            <Label>{t("common.rconPortLabel")}</Label>
            <HelpTip label={t("common.rconPortLabel")}>{t("common.rconPortHelp")}</HelpTip>
          </div>
          <NumberInput
            min={1024}
            max={65535}
            value={rconPort}
            onChange={setRconPort}
            className="font-mono"
            aria-label={t("common.rconPortLabel")}
          />
          <p className="text-xs text-muted-foreground">{opts.portHint}</p>
          {renderPortWarnings("rcon")}
        </div>
      </div>
    </div>
  );

  // The in-game admin password: required, never stored by the wizard.
  const renderAdminBlock = () => (
    <div className={GROUPED_BLOCK}>
      {renderBlockHeading(Shield, t("common.adminPasswordLabel"), {
        required: true,
        description: t("common.adminPasswordHelp"),
      })}
      <div className="relative max-w-sm">
        <Input
          type={showAdminPassword ? "text" : "password"}
          value={adminPassword}
          onChange={(e) => setAdminPassword(e.target.value)}
          placeholder={t("common.adminPasswordPlaceholder")}
          aria-label={t("common.adminPasswordLabel")}
          className="pe-10"
          maxLength={128}
        />
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="absolute end-1 top-1 h-9 w-9 p-0"
          onClick={() => setShowAdminPassword(!showAdminPassword)}
          aria-label={
            showAdminPassword
              ? t("common.hideAdminPassword")
              : t("common.showAdminPassword")
          }
        >
          {showAdminPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </Button>
      </div>
    </div>
  );

  // Java heap: the two sliders, prefilled from the host's RAM.
  const renderMemoryBlock = (ramBadgeKey: "full.step3.ramDetectedBadge" | "quick.step2.ramDetectedBadge") => (
    <div className={GROUPED_BLOCK}>
      {renderBlockHeading(Cpu, t("common.memoryTitle"), {
        end: detectingRam ? (
          <Badge variant="outline" className="motion-safe:animate-pulse">
            {t("common.detectingRam")}
          </Badge>
        ) : (
          systemRam && <Badge variant="outline">{t(ramBadgeKey, { total: systemRam.totalGB })}</Badge>
        ),
      })}
      <div className="grid gap-6 sm:grid-cols-2">
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-1.5">
              <Label>{t("common.minRamLabel")}</Label>
              <HelpTip label={t("common.minRamLabel")}>{t("common.ramHelp")}</HelpTip>
            </div>
            <NumberInput
              min={1}
              max={64}
              value={minMemory}
              className="h-8 w-20 bg-background text-end font-mono"
              clamp={n => Math.min(64, Math.max(1, n))}
              onChange={value => {
                setMinMemory(value)
                if (value > maxMemory) setMaxMemory(value)
              }}
              aria-label={t("common.minRamAria")}
            />
          </div>
          <Slider
            value={[Math.min(Number.isFinite(minMemory) ? minMemory : 1, 64)]}
            onValueChange={([val]) => {
              setMinMemory(val);
              if (val > maxMemory) setMaxMemory(val);
            }}
            min={2}
            max={64}
            step={1}
            aria-label={t("common.minRamSliderAria", { value: minMemory })}
          />
        </div>

        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <Label>{t("common.maxRamLabel")}</Label>
            <NumberInput
              min={1}
              max={128}
              value={maxMemory}
              className="h-8 w-20 bg-background text-end font-mono"
              clamp={n => Math.min(128, Math.max(1, n))}
              onChange={setMaxMemory}
              // On leaving the field, not per key: the "1" of a typed 16 would
              // pull the minimum down to 1 for good.
              onBlur={() => { if (maxMemory < minMemory) setMinMemory(maxMemory) }}
              aria-label={t("common.maxRamAria")}
            />
          </div>
          <Slider
            value={[Math.min(Number.isFinite(maxMemory) ? maxMemory : 1, 128)]}
            onValueChange={([val]) => {
              setMaxMemory(val);
              if (val < minMemory) setMinMemory(val);
            }}
            min={2}
            max={128}
            step={1}
            aria-label={t("common.maxRamSliderAria", { value: maxMemory })}
          />
        </div>
      </div>
    </div>
  );

  // Game port, with its conflict and Docker warnings.
  const renderGamePortField = () => (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="space-y-2">
        <div className="flex items-center gap-1.5">
          <Label>{t("common.gamePortLabel")}</Label>
          <HelpTip label={t("common.gamePortLabel")}>{t("common.gamePortHelp")}</HelpTip>
        </div>
        <NumberInput
          min={1024}
          max={65534}
          value={serverPort}
          onChange={setServerPort}
          className="font-mono"
          aria-label={t("common.gamePortLabel")}
        />
        <p className="text-xs text-muted-foreground">{t("common.gamePortDefaultHint")}</p>
        {renderPortWarnings("game")}
      </div>
    </div>
  );

  // UPnP, -nosteam and -debug: one toggle row each (DESIGN.md).
  const renderLaunchToggles = () => (
    <div className="grid gap-2">
      {(
        [
          ["common.upnpLabel", "common.upnpDesc", "common.upnpAria", useUpnp, setUseUpnp],
          ["common.noSteamLabel", "common.noSteamDesc", "common.noSteamAria", useNoSteam, setUseNoSteam],
          ["common.debugLabel", "common.debugDesc", "common.debugAria", useDebug, setUseDebug],
        ] as const
      ).map(([labelKey, descKey, ariaKey, checked, onChange]) => (
        <div key={labelKey} className="flex items-center justify-between gap-3 rounded-lg border border-border/60 bg-muted/25 p-3">
          <div className="min-w-0">
            <p className="text-sm font-medium">{t(labelKey)}</p>
            <p className="text-xs text-muted-foreground">{t(descKey)}</p>
          </div>
          <Switch checked={checked} onCheckedChange={onChange} aria-label={t(ariaKey)} />
        </div>
      ))}
    </div>
  );

  // Advanced options -- open for another server on this host, whose game
  // port (and, in Quick Setup, data folder) has to differ from the others'.
  const renderAdvanced = (children: ReactNode) => (
    <Accordion
      type="single"
      collapsible
      defaultValue={isAdditionalServer ? "advanced" : undefined}
      className="rounded-xl border border-border/70 bg-background/40"
    >
      <AccordionItem value="advanced" className="border-0">
        <AccordionTrigger className="px-4 hover:no-underline">
          <span className="flex items-center gap-2 text-sm">
            <Settings2 className="w-4 h-4" aria-hidden="true" />
            {t("common.advancedOptions")}
          </span>
        </AccordionTrigger>
        <AccordionContent className="px-4 pb-4 space-y-4">{children}</AccordionContent>
      </AccordionItem>
    </Accordion>
  );

  // The live log of an install or a Quick Setup.
  const renderLog = (titleKey: "full.step4.logTitle" | "quick.step3.logTitle", heightClass: string) =>
    logs.length > 0 && (
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <Terminal className="w-4 h-4" aria-hidden="true" />
          <span className="text-sm font-medium">{t(titleKey)}</span>
        </div>
        <ScrollArea className={cn(heightClass, "bg-background rounded-lg border border-border/60 p-3")}>
          <div className="font-mono text-xs space-y-0.5">
            {logs.map((log, i) => (
              <div
                key={i}
                className={cn(
                  log.type === "error" || log.type === "stderr"
                    ? "text-destructive"
                    : log.type === "warning"
                      ? "text-warning"
                      : log.type === "success"
                        ? "text-success"
                        : log.type === "command"
                          ? "text-primary"
                          : "text-foreground/80",
                )}
              >
                {log.message}
              </div>
            ))}
            {installing && <div className="text-muted-foreground motion-safe:animate-pulse">...</div>}
            <div ref={logsEndRef} />
          </div>
        </ScrollArea>
      </div>
    );

  // After a successful install or Quick Setup: start it, or go look.
  const renderCompletion = (titleKey: "full.step4.completeTitle" | "quick.step3.completeTitle", firstStartNotice: boolean) =>
    installComplete && (
      <div className="space-y-3 border-t border-border/60 pt-4">
        <p className="flex items-center gap-2 text-sm font-medium text-foreground">
          <CheckCircle className="w-5 h-5 text-success" aria-hidden="true" />
          {t(titleKey)}
        </p>

        {firstStartNotice && (
          <div className="rounded-lg border border-warning/40 bg-warning/10 p-4 text-sm">
            <p className="font-medium flex items-center gap-2 text-warning">
              <Info className="w-4 h-4" aria-hidden="true" />
              {t("full.step4.firstStartTitle")}
            </p>
            <p className="text-muted-foreground mt-1">{t("full.step4.firstStartDesc")}</p>
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          <DisabledReason reason={!canControlServer ? t("common.noPermissionControl") : null}>
            <Button
              variant="command"
              onClick={handleStartServerNow}
              disabled={startingServer || !canControlServer}
            >
              {startingServer ? (
                <>
                  <Loader2 className="w-4 h-4 me-2 animate-spin" /> {t("common.startingButton")}
                </>
              ) : (
                <>
                  <Play className="w-4 h-4 me-2" /> {t("common.startServerButton")}
                </>
              )}
            </Button>
          </DisabledReason>
          <Button variant="outline" onClick={() => navigate("/")}>
            {t("common.openDashboardButton")}
          </Button>
        </div>
      </div>
    );

  // Full Install Step 1: SteamCMD
  const renderFullStep1 = () =>
    !hasSteamCmd ? (
      <div className="space-y-4">
        {/* One-click setup */}
        <div className={GROUPED_BLOCK}>
          {renderBlockHeading(Sparkles, t("full.step1.oneClickTitle"), {
            description: t("full.step1.oneClickDesc"),
          })}
          <div className="flex gap-2 items-center">
            <Input
              value={steamCmdPath}
              onChange={(e) => setSteamCmdPath(e.target.value)}
              placeholder={t("full.step1.pathPlaceholder")}
              aria-label={t("full.step1.pathPlaceholder")}
              className="font-mono flex-1"
              disabled={downloadingSteamCmd}
              maxLength={260}
            />
            {renderBrowseWithTooltip(
              () => handleBrowseFolder(setSteamCmdPath, t("common.selectSteamCmdFolderTitle"), steamCmdPath),
              t("common.browseFolderAriaSteamCmd"),
              downloadingSteamCmd || !canInstall,
            )}
          </div>

          <DisabledReason reason={!canInstall ? t("common.noPermissionInstall") : null} className="w-full">
            <Button
              onClick={handleAutoDownloadSteamCmd}
              disabled={downloadingSteamCmd || !canInstall}
              className="w-full"
            >
              {downloadingSteamCmd ? (
                <>
                  <Loader2 className="w-4 h-4 me-2 animate-spin" />
                  {steamCmdStatus || t("full.step1.installingButton")}
                </>
              ) : (
                <>
                  <Download className="w-4 h-4 me-2" />
                  {t("full.step1.installButton")}
                </>
              )}
            </Button>
          </DisabledReason>
        </div>

        {/* Manual setup */}
        <Accordion type="single" collapsible className="rounded-xl border border-border/70 bg-background/40">
          <AccordionItem value="manual" className="border-0">
            <AccordionTrigger className="px-4 hover:no-underline">
              <span className="flex items-center gap-2 text-sm">
                <Settings2 className="w-4 h-4" aria-hidden="true" />
                {t("full.step1.manualTrigger")}
              </span>
            </AccordionTrigger>
            <AccordionContent className="px-4 pb-4">
              <div className="space-y-4">
                <div className={NEUTRAL_CALLOUT}>
                  <p className="font-medium text-foreground">{t("full.step1.manualTitle")}</p>
                  <ol className="list-decimal list-inside space-y-1 text-muted-foreground">
                    <li>{t("full.step1.manualStep1")}</li>
                    <li>
                      <Trans i18nKey={platformTranslationKey("full.step1.manualStep2", runtimeInfo?.family)} t={t} components={{ 1: <code className="font-mono bg-muted px-1 rounded" /> }} />
                    </li>
                    <li>
                      <Trans i18nKey="full.step1.manualStep3" t={t} components={{ 1: <code className="font-mono bg-muted px-1 rounded" /> }} />
                    </li>
                  </ol>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      window.open(
                        "https://developer.valvesoftware.com/wiki/SteamCMD#Downloading_SteamCMD",
                        "_blank",
                      )
                    }
                  >
                    <Download className="w-4 h-4 me-2" />
                    {t("full.step1.downloadButton")}
                    <ExternalLink className="w-3 h-3 ms-2" />
                  </Button>
                </div>

                <div className="flex gap-2">
                  <Input
                    value={steamCmdPath}
                    onChange={(e) => setSteamCmdPath(e.target.value)}
                    placeholder={t("full.step1.manualPathPlaceholder")}
                    aria-label={t("full.step1.manualPathPlaceholder")}
                    className="font-mono flex-1"
                    maxLength={260}
                  />
                  <DisabledReason reason={!canInstall ? t("common.noPermissionInstall") : null}>
                    <Button
                      variant="outline"
                      size="icon"
                      onClick={() =>
                        handleBrowseFolder(
                          setSteamCmdPath,
                          t("common.selectSteamCmdFolderTitle"),
                          steamCmdPath,
                        )
                      }
                      disabled={!canInstall}
                      aria-label={t("common.browseFolderAriaSteamCmd")}
                    >
                      <FolderOpen className="w-4 h-4" />
                    </Button>
                  </DisabledReason>
                  <DisabledReason reason={!canSaveSteamCmdPath ? t("common.noPermissionSettings") : null}>
                    <Button onClick={handleSaveSteamCmdPath} disabled={!canSaveSteamCmdPath}>
                      {t("full.step1.savePathButton")}
                    </Button>
                  </DisabledReason>
                </div>
              </div>
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      </div>
    ) : (
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border/70 bg-background/40 p-4">
        <CheckCircle className="w-5 h-5 shrink-0 text-success" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{t("full.step1.readyTitle")}</p>
          <p className="truncate text-xs text-muted-foreground font-mono" title={steamCmdPath}>
            {steamCmdPath}
          </p>
        </div>
        <Button variant="ghost" size="sm" onClick={() => setHasSteamCmd(false)}>
          {t("full.step1.changePathButton")}
        </Button>
      </div>
    );

  // Full Install Step 2: Server Location & Name
  const renderFullStep2 = () => (
    <div className="space-y-5">
      {/* Installation Path */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <Label>{t("full.step2.installFolderLabel")}</Label>
          {/* The systemd service path means nothing inside a container,
              where it isn't on a volume either. */}
          {offerLinuxServicePath && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-auto px-0 text-xs"
              onClick={() => setInstallPath(LINUX_SERVICE_INSTALL_PATH)}
            >
              {t("full.step2.useLinuxPath")}
            </Button>
          )}
        </div>
        <div className="flex gap-2">
          <Input
            value={installPath}
            onChange={(e) => setInstallPath(e.target.value)}
            placeholder={t(platformTranslationKey("full.step2.installFolderPlaceholder", runtimeInfo?.family))}
            aria-label={t("full.step2.installFolderLabel")}
            className="font-mono flex-1"
            maxLength={260}
          />
          {renderBrowseWithTooltip(
            () => handleBrowseFolder(setInstallPath, t("common.selectServerFolderTitle"), installPath),
            t("common.browseFolderAriaInstall"),
            !canInstall,
          )}
        </div>
        <p className="text-xs text-muted-foreground">{t("full.step2.installFolderHelp")}</p>
      </div>

      {renderFolderPlanNotice()}
      {/* A custom data folder gets its warning under its own field below. */}
      {!useCustomDataPath && renderDataFolderWarnings()}

      {offerLinuxServicePath && (
        <div className={NEUTRAL_CALLOUT}>
          <p className="font-medium flex items-center gap-2">
            <Info className="w-4 h-4 text-primary" aria-hidden="true" />
            {t("full.step2.linuxNoteTitle")}
          </p>
          <p className="text-muted-foreground">
            <Trans
              i18nKey="full.step2.linuxNoteBody1"
              t={t}
              values={{ path: LINUX_SERVICE_INSTALL_PATH }}
              components={{ 1: <code className="font-mono bg-muted px-1 rounded" /> }}
            />
          </p>
          <p className="text-muted-foreground">
            {/* The folder the server will really use: a custom one or
                PZ_SAVE_PATH isn't beside the install folder. */}
            <Trans
              i18nKey={
                dataFolder && dataFolder !== effectiveDataFolder(installPath, null, null)
                  ? "full.step2.linuxNoteBody2Elsewhere"
                  : "full.step2.linuxNoteBody2"
              }
              t={t}
              values={{ path: dataFolder || t("full.step2.dataFolderPlaceholder") }}
              components={{ 1: <code className="font-mono bg-muted px-1 rounded break-all" /> }}
            />
          </p>
        </div>
      )}

      {/* Server Name */}
      <div className="space-y-2">
        <Label>{t("common.serverNameLabel")}</Label>
        <Input
          value={serverName}
          onChange={(e) =>
            setServerName(e.target.value.replace(/[^a-zA-Z0-9_]/g, ""))
          }
          placeholder={t("common.serverNamePlaceholder")}
          aria-label={t("common.serverNameLabel")}
          className="font-mono"
          maxLength={64}
        />
        <p className="text-xs text-muted-foreground">{t("full.step2.serverNameHelp")}</p>
      </div>

      {/* Branch Selection */}
      <div className="space-y-2">
        <div className="flex items-center gap-1.5">
          <Label>{t("full.step2.gameVersionLabel")}</Label>
          <HelpTip label={t("full.step2.gameVersionLabel")}>{t("full.step2.gameVersionHelp")}</HelpTip>
        </div>
        <Select
          value={branch}
          onValueChange={setBranch}
          disabled={loadingBranches}
        >
          <SelectTrigger aria-label={t("full.step2.gameVersionLabel")}>
            <SelectValue
              placeholder={
                loadingBranches
                  ? t("full.step2.loadingVersions")
                  : t("full.step2.selectVersion")
              }
            />
          </SelectTrigger>
          <SelectContent>
            {availableBranches.map((b) => (
              <SelectItem key={b.name} value={b.name}>
                <div className="flex flex-col">
                  <span>
                    {b.name === "public"
                      ? t("full.step2.buildStable")
                      : t(`steamDialog.branchDescriptions.${b.name}`, {
                          ns: "servers",
                          defaultValue: b.description || b.name,
                        })}
                  </span>
                  {b.buildId && (
                    <span className="text-xs text-muted-foreground">
                      {t("full.step2.buildLabel", { buildId: b.buildId })}
                    </span>
                  )}
                </div>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Custom Data Path - Collapsed by default */}
      <Accordion type="single" collapsible className="rounded-xl border border-border/70 bg-background/40">
        <AccordionItem value="datapath" className="border-0">
          <AccordionTrigger className="px-4 hover:no-underline">
            <span className="flex items-center gap-2 text-sm">
              <FolderOpen className="w-4 h-4" aria-hidden="true" />
              <span>{t("full.step2.customDataLocation")}</span>
              {useCustomDataPath && zomboidDataPath && (
                <Badge variant="secondary" className="ms-2">
                  {t("full.step2.setBadge")}
                </Badge>
              )}
            </span>
          </AccordionTrigger>
          <AccordionContent className="px-4 pb-4">
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">{t("full.step2.customDataHelp")}</p>
              <div className="flex items-center gap-3">
                <Switch
                  id="setup-full-custom-data"
                  checked={useCustomDataPath}
                  onCheckedChange={setUseCustomDataPath}
                />
                <Label htmlFor="setup-full-custom-data">{t("common.useCustomLocation")}</Label>
              </div>
              {useCustomDataPath && (
                <>
                  <div className="flex gap-2">
                    <Input
                      value={zomboidDataPath}
                      onChange={(e) => setZomboidDataPath(e.target.value)}
                      placeholder={t(platformTranslationKey("common.customDataPathPlaceholder", runtimeInfo?.family))}
                      aria-label={t("common.useCustomLocation")}
                      className="font-mono flex-1"
                      maxLength={260}
                    />
                    <DisabledReason reason={!canInstall ? t("common.noPermissionInstall") : null}>
                      <Button
                        variant="outline"
                        size="icon"
                        onClick={() =>
                          handleBrowseFolder(
                            setZomboidDataPath,
                            t("common.selectConfigFolderTitle"),
                            zomboidDataPath,
                          )
                        }
                        disabled={!canInstall}
                        aria-label={t("common.browseFolderAriaConfig")}
                      >
                        <FolderOpen className="w-4 h-4" />
                      </Button>
                    </DisabledReason>
                  </div>
                  <p className="text-xs text-muted-foreground">{t("common.customConfigLocationHelp")}</p>
                  {renderDataFolderWarnings()}
                </>
              )}
            </div>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </div>
  );

  // Full Install Step 3: RCON & Performance
  const renderFullStep3 = () => (
    <div className="space-y-4">
      {renderPortPlanNotice()}
      {renderRconBlock({
        title: t("full.step3.rconTitle"),
        description: t("full.step3.rconDesc"),
        portHint: t("common.rconPortDefaultHint"),
      })}
      {renderAdminBlock()}
      {renderMemoryBlock("full.step3.ramDetectedBadge")}
      {renderAdvanced(
        <>
          {renderGamePortField()}
          {renderLaunchToggles()}
        </>,
      )}
    </div>
  );

  // Full Install Step 4: Review & Install. The Install button itself is in
  // the wizard's footer, with Back.
  const renderFullStep4 = () => (
    <div className="space-y-4">
      <dl className="divide-y divide-border/60 rounded-xl border border-border/70 bg-background/40 px-4 text-sm">
        {renderSummaryRow(t("full.step4.summaryInstallPath"), installPath, { mono: true, title: installPath })}
        {renderDataFolderSummaryRow()}
        {renderSummaryRow(t("common.summaryServerName"), serverName, { mono: true })}
        {renderSummaryRow(t("full.step4.summaryGameVersion"), branch === "public" ? t("full.step2.buildStable") : branch)}
        {renderSummaryRow(t("common.summaryMemory"), `${formatMemory(minMemory)}GB - ${formatMemory(maxMemory)}GB`, { mono: true })}
        {renderSummaryRow(t("common.summaryGamePort"), formatPort(serverPort), { mono: true })}
        {renderSummaryRow(t("common.summaryRconPort"), formatPort(rconPort), { mono: true })}
      </dl>

      {/* Ports to open */}
      <div className={NEUTRAL_CALLOUT}>
        <p className="font-medium flex items-center gap-2">
          <Info className="w-4 h-4 text-primary" aria-hidden="true" />
          {t("full.step4.portInfoTitle")}
        </p>
        <p className="text-muted-foreground">{t("full.step4.portInfoIntro")}</p>
        <ul className="list-disc space-y-1 ps-5 text-muted-foreground">
          <li>
            <code className="font-mono bg-muted px-1 rounded">{formatPort(serverPort)}</code> {t("full.step4.portInfoGame")}
          </li>
          <li>
            <code className="font-mono bg-muted px-1 rounded">{formatPort(serverPort + 1)}</code>{" "}
            {t("full.step4.portInfoDirect")}
          </li>
        </ul>
      </div>

      {/* Installation Progress Bar */}
      {installing && installProgress && (
        <div className="space-y-2">
          <div className="flex items-center justify-between text-sm">
            <span className="text-muted-foreground">{installProgress.status}</span>
            <span className="font-mono tabular-nums">
              {installProgress.percent.toFixed(0)}%
              {installProgress.downloaded && installProgress.total && (
                <span className="text-muted-foreground ms-2">
                  ({installProgress.downloaded} / {installProgress.total})
                </span>
              )}
            </span>
          </div>
          <Progress value={installProgress.percent} className="h-2" />
        </div>
      )}

      {renderLog("full.step4.logTitle", "h-[200px]")}
      {renderCompletion("full.step4.completeTitle", true)}
    </div>
  );

  // Quick Setup Step 1: Select Files
  const renderQuickStep1 = () => (
    <div className="space-y-5">
      <div className={cn(NEUTRAL_CALLOUT, "flex items-start gap-3 space-y-0")}>
        <HardDrive className="w-4 h-4 mt-0.5 shrink-0 text-primary" aria-hidden="true" />
        <div className="space-y-1">
          <p className="font-medium">{t("quick.step1.usingExistingTitle")}</p>
          <p className="text-muted-foreground">
            <Trans
              i18nKey={platformTranslationKey("quick.step1.usingExistingDesc", runtimeInfo?.family)}
              t={t}
              components={{
                1: <code className="font-mono bg-muted px-1 rounded" />,
                2: <code className="font-mono bg-muted px-1 rounded" />,
                3: <code className="font-mono bg-muted px-1 rounded" />,
              }}
            />
          </p>
        </div>
      </div>

      <div className="space-y-2">
        <Label>{t("quick.step1.locationLabel")}</Label>
        <div className="flex gap-2">
          <Input
            value={installPath}
            onChange={(e) => setInstallPath(e.target.value)}
            placeholder={t("quick.step1.locationPlaceholder")}
            aria-label={t("quick.step1.locationLabel")}
            className="font-mono flex-1"
            maxLength={260}
          />
          {renderBrowseWithTooltip(
            () => handleBrowseFolder(setInstallPath, t("common.selectPzServerFolderTitle"), installPath),
            t("common.browseFolderAriaServerFiles"),
            !canInstall,
          )}
        </div>
        <p className="text-xs text-muted-foreground">{t("quick.step1.locationHelp")}</p>
      </div>
    </div>
  );

  // Quick Setup Step 2: Configure
  const renderQuickStep2 = () => (
    <div className="space-y-4">
      {renderPortPlanNotice()}
      {renderFolderPlanNotice()}
      {/* A custom data folder gets its warning under its own field in
          Advanced options. */}
      {!useCustomDataPath && renderDataFolderWarnings()}

      {/* Server Name */}
      <div className="space-y-2">
        <Label>{t("common.serverNameLabel")}</Label>
        <Input
          value={serverName}
          onChange={(e) =>
            setServerName(e.target.value.replace(/[^a-zA-Z0-9_]/g, ""))
          }
          placeholder={t("common.serverNamePlaceholder")}
          aria-label={t("common.serverNameLabel")}
          className="font-mono"
          maxLength={64}
        />
        <p className="text-xs text-muted-foreground">{t("quick.step2.serverNameHelp")}</p>
      </div>

      {renderRconBlock({
        title: t("quick.step2.rconTitle"),
        portHint: t("quick.step2.rconPortDefaultHint"),
        passwordMaxLength: 128,
      })}
      {renderAdminBlock()}
      {renderMemoryBlock("quick.step2.ramDetectedBadge")}
      {renderAdvanced(
        <>
          <div className="flex items-center gap-3">
            <Switch
              id="setup-quick-custom-data"
              checked={useCustomDataPath}
              onCheckedChange={setUseCustomDataPath}
            />
            <Label htmlFor="setup-quick-custom-data">{t("common.customConfigLocation")}</Label>
          </div>
          <p className="text-sm text-muted-foreground">{t("full.step2.customDataHelp")}</p>
          {useCustomDataPath && (
            <>
              <div className="flex gap-2">
                <Input
                  value={zomboidDataPath}
                  onChange={(e) => setZomboidDataPath(e.target.value)}
                  placeholder={t(platformTranslationKey("common.customDataPathPlaceholder", runtimeInfo?.family))}
                  aria-label={t("common.customConfigLocation")}
                  className="font-mono flex-1"
                  maxLength={260}
                />
                <DisabledReason reason={!canInstall ? t("common.noPermissionInstall") : null}>
                  <Button
                    variant="outline"
                    size="icon"
                    onClick={() =>
                      handleBrowseFolder(
                        setZomboidDataPath,
                        t("common.selectConfigFolderTitle"),
                        zomboidDataPath,
                      )
                    }
                    disabled={!canInstall}
                    aria-label={t("common.browseFolderAriaConfig")}
                  >
                    <FolderOpen className="w-4 h-4" />
                  </Button>
                </DisabledReason>
              </div>
              <p className="text-xs text-muted-foreground">{t("common.customConfigLocationHelp")}</p>
              {renderDataFolderWarnings()}
            </>
          )}
          {renderGamePortField()}
          {renderLaunchToggles()}
        </>,
      )}
    </div>
  );

  // Quick Setup Step 3: Review & Create. Create is in the wizard's footer.
  const renderQuickStep3 = () => (
    <div className="space-y-4">
      <dl className="divide-y divide-border/60 rounded-xl border border-border/70 bg-background/40 px-4 text-sm">
        {renderSummaryRow(t("quick.step3.summaryServerFiles"), installPath, { mono: true, title: installPath })}
        {renderDataFolderSummaryRow()}
        {renderSummaryRow(t("common.summaryServerName"), serverName, { mono: true })}
        {renderSummaryRow(t("common.summaryMemory"), `${formatMemory(minMemory)}GB - ${formatMemory(maxMemory)}GB`, { mono: true })}
        {renderSummaryRow(t("common.summaryGamePort"), formatPort(serverPort), { mono: true })}
        {renderSummaryRow(t("common.summaryRconPort"), formatPort(rconPort), { mono: true })}
      </dl>

      {renderLog("quick.step3.logTitle", "h-[150px]")}
      {renderCompletion("quick.step3.completeTitle", false)}
    </div>
  );

  // The steps of each flow: the Stepper's short label, the step card's
  // title and the header's one-sentence description.
  const stepDefs =
    setupMode === "quick"
      ? [
          { id: 1, label: t("stepIndicator.quick.location"), title: t("quick.step1.title"), description: t("quick.step1.description"), render: renderQuickStep1 },
          { id: 2, label: t("stepIndicator.quick.configure"), title: t("quick.step2.title"), description: t("quick.step2.description"), render: renderQuickStep2 },
          { id: 3, label: t("stepIndicator.quick.create"), title: t("quick.step3.title"), description: t("quick.step3.description"), render: renderQuickStep3 },
        ]
      : [
          { id: 1, label: t("stepIndicator.full.steamcmd"), title: t("full.step1.title"), description: t("full.step1.description"), render: renderFullStep1 },
          { id: 2, label: t("stepIndicator.full.server"), title: t("full.step2.title"), description: t("full.step2.description"), render: renderFullStep2 },
          { id: 3, label: t("stepIndicator.full.settings"), title: t("full.step3.title"), description: t("full.step3.description"), render: renderFullStep3 },
          { id: 4, label: t("stepIndicator.full.install"), title: t("full.step4.title"), description: t("full.step4.description"), render: renderFullStep4 },
        ];
  const currentStepDef = stepDefs[currentStep - 1] ?? stepDefs[0];

  const isLastStep = currentStep === totalSteps;

  // Why a step can't be left yet (its own fields), also shown as the reason
  // a later step is locked in the Stepper.
  const stepRequirementMessage = (step: number) => {
    if (setupMode === "quick") {
      if (step === 1)
        return t("requirement.quickStep1");
      if (step === 2) {
        if (!serverName.trim() && rconPassword.length < 6)
          return t("requirement.quickStep2Both");
        if (!serverName.trim()) return t("requirement.quickStep2Name");
        if (rconPassword.length < 6)
          return t("requirement.quickStep2Rcon");
        if (!adminPassword.trim()) return t("requirement.quickStep2Admin");
      }
      return "";
    }

    if (step === 1) {
      if (!steamCmdPath.trim())
        return t("requirement.fullStep1Path");
      if (!hasSteamCmd) return t("requirement.fullStep1Confirm");
    }
    if (step === 2) {
      if (!installPath.trim() && !serverName.trim())
        return t("requirement.fullStep2Both");
      if (!installPath.trim()) return t("requirement.fullStep2Path");
      if (!serverName.trim()) return t("requirement.fullStep2Name");
    }
    if (step === 3) {
      if (rconPassword.length < 6) return t("requirement.fullStep3Rcon");
      if (!adminPassword.trim()) return t("requirement.fullStep3Admin");
    }
    return "";
  };

  // Done and current steps can always be reopened; a later one once its own
  // fields are valid (as before the Stepper). Not while an install runs.
  const stepperSteps: StepperStep[] = stepDefs.map((step) => {
    const valid = stepValidation[step.id as keyof typeof stepValidation];
    const status =
      step.id < currentStep ? "done" : step.id === currentStep ? "current" : valid ? "upcoming" : "locked";
    return {
      id: String(step.id),
      label: step.label,
      status,
      lockedReason: status === "locked" ? stepRequirementMessage(step.id) || undefined : undefined,
    };
  });

  // Leaving the wizard part-way loses what was typed (the admin password is
  // never stored): ask first, once something was typed (a change event in a
  // step; the detected defaults are filled in again next time), also from
  // the choice screen. Not during an install (the in-flight marker above
  // brings it back) and not once it succeeded.
  useUnsavedChangesGuard(
    !installing && !installComplete && (formTouched || adminPassword.trim() !== ""),
  );

  const installReason = !canInstall ? t("common.noPermissionInstall") : null;

  const header = (
    <PageHeader
      breadcrumb={[{ label: tShell("nav.items.myServers"), to: "/servers" }]}
      title={tShell("nav.items.serverSetup")}
      description={setupMode === "select" ? t("modeSelect.description") : currentStepDef.description}
      meta={
        setupMode === "select" ? undefined : (
          <span className="text-foreground">
            {tServers(setupMode === "full" ? "addServer.fresh.label" : "addServer.existing.label")}
          </span>
        )
      }
    />
  );

  const folderBrowser = (
    <FolderBrowser
      open={browseOpen}
      onOpenChange={setBrowseOpen}
      onSelect={(path) => browseSetter?.fn(path)}
      initialPath={browseSetter?.initial}
      title={browseSetter?.title}
    />
  );

  // An install a previous page load left running. The step stays in the URL,
  // so a reload mid-install lands back on the wizard: the banner shows there
  // too, not only on the choice of mode.
  const resumeAlerts: PageAlert[] =
    resumeMarker && !installing
      ? [
          {
            id: "resume-install",
            tone: "warning",
            title: t("resumeBanner.title"),
            description: t("resumeBanner.description", {
              installPath: resumeMarker.installPath,
              elapsed: formatElapsed((Date.now() - resumeMarker.startedAt) / 1000),
            }),
            action: { label: t("resumeBanner.continueButton"), onClick: handleResumeContinue },
            onDismiss: handleResumeDismiss,
          },
        ]
      : [];

  // Mode selection: the three standard ways to add a server.
  if (setupMode === "select") {
    return (
      <div className="space-y-6 page-transition">
        {header}

        <PageAlerts alerts={resumeAlerts} />

        <AddServerChoices
          onChoose={{ fresh: () => goTo("full"), existing: () => goTo("quick") }}
          recommended="fresh"
          disabledReasons={{ fresh: installReason, existing: installReason }}
          details={{
            fresh: [
              `${t("modeSelect.fullCard.bullet1")} ${t("modeSelect.fullCard.bullet1Size")}`,
              t("modeSelect.fullCard.bullet2"),
              t("modeSelect.fullCard.bullet3"),
            ].join(" · "),
            existing: [
              t("modeSelect.quickCard.bullet1"),
              t("modeSelect.quickCard.bullet2"),
              t("modeSelect.quickCard.bullet3"),
            ].join(" · "),
          }}
        />

        {/* Which one? (neutral callout, not a warning) */}
        <div className="flex items-start gap-3 rounded-lg border border-border/60 bg-muted/40 p-4 text-sm">
          <Info className="w-4 h-4 mt-0.5 shrink-0 text-primary" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-medium text-foreground">{t("modeSelect.tips.title")}</p>
            <p className="text-muted-foreground">
              <Trans i18nKey="modeSelect.tips.description" t={t} components={{ 1: <strong className="font-medium text-foreground" /> }} />
            </p>
          </div>
        </div>

        {folderBrowser}
      </div>
    );
  }

  const requirement = !isLastStep
    ? !canProceed
      ? stepRequirementMessage(currentStep)
      : ""
    : missingAdminPassword && !installing && !installComplete
      ? t(setupMode === "quick" ? "quick.step3.missingAdminPassword" : "full.step4.missingAdminPassword")
      : "";
  const showBack = !isLastStep || (!installing && !installComplete);

  const finishButton =
    setupMode === "quick" ? (
      <DisabledReason reason={installReason}>
        <Button
          variant="command"
          onClick={handleQuickSetup}
          disabled={installing || missingAdminPassword || !canInstall}
        >
          {installing ? (
            <>
              <Loader2 className="w-4 h-4 me-2 animate-spin" />
              {t("quick.step3.creatingButton")}
            </>
          ) : (
            <>
              <Plus className="w-4 h-4 me-2" />
              {t("quick.step3.createButton")}
            </>
          )}
        </Button>
      </DisabledReason>
    ) : (
      <DisabledReason reason={installReason}>
        <Button
          variant="command"
          onClick={handleInstall}
          disabled={installing || missingAdminPassword || !canInstall}
        >
          {installing ? (
            <>
              <Loader2 className="w-4 h-4 me-2 animate-spin" />
              {t("full.step4.installingButton")}
            </>
          ) : (
            <>
              <Download className="w-4 h-4 me-2" />
              {t("full.step4.installButton")}
            </>
          )}
        </Button>
      </DisabledReason>
    );

  return (
    <div className="space-y-6 page-transition">
      {header}

      <PageAlerts alerts={resumeAlerts} />

      <Stepper
        steps={stepperSteps}
        onStepClick={installing ? undefined : (id) => setCurrentStep(Number(id))}
      />

      <SectionCard title={currentStepDef.title}>
        <div className="contents" onChangeCapture={() => setFormTouched(true)}>
          {currentStepDef.render()}
        </div>
      </SectionCard>

      {/* The wizard's one footer: Back, why Next waits, Next / Install. */}
      {!installComplete && (
        <div className="sticky bottom-4 z-20 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-border/60 bg-card px-4 py-3 shadow-[0_10px_30px_-12px_hsl(0_0%_0%/0.7)]">
          {showBack && (
            <Button
              variant="outline"
              onClick={() => (currentStep === 1 ? goTo("select") : setCurrentStep(currentStep - 1))}
            >
              <ChevronLeft className="w-4 h-4 me-2 rtl:-scale-x-100" aria-hidden="true" />
              {currentStep === 1 ? t("common.chooseSetupType") : t("common.backButton")}
            </Button>
          )}
          {requirement && (
            <p className="min-w-0 flex-1 text-sm text-warning" role="status">
              {requirement}
            </p>
          )}
          <div className="ms-auto">
            {isLastStep ? (
              finishButton
            ) : (
              <Button variant="command" onClick={() => setCurrentStep(currentStep + 1)} disabled={!canProceed}>
                {t("common.nextStepButton")}
                <ChevronRight className="w-4 h-4 ms-2 rtl:-scale-x-100" aria-hidden="true" />
              </Button>
            )}
          </div>
        </div>
      )}

      {folderBrowser}
    </div>
  );
}

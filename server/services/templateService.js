// Simulation template library: a curated set of built-in PZ rulesets (see
// server/data/templates/*.json) plus user-created templates persisted in
// db.json. Templates are sparse overrides — applying one only ever touches
// the keys it defines, never resets a server to "everything else default".
import fs from "fs";
import path from "path";
import { randomUUID } from "crypto";
import { fileURLToPath } from "url";
import { createLogger } from "../utils/logger.js";
import { ErrorCode } from "../utils/errorCodes.js";
import { serverConfigDirOf, serverConfigDirRefusal } from "../utils/serverConfigPath.js";
import { maskSecretValue, sanitizeErrorParams } from "../utils/sanitize.js";
import { getServer, getSetting, setSetting } from "../database/init.js";
import {
  getUserTemplates,
  getUserTemplate,
  saveUserTemplate,
  deleteUserTemplate,
} from "../database/init.js";
import {
  createTemplate,
  validateTemplate,
  diffTemplate as computeDiff,
  isIniKeyExcluded,
  TEMPLATE_SECRET_KEY_RE,
  resolveIniExclusions,
  withoutExcludedIniKeys,
} from "../utils/templateSchema.js";
import {
  readIniValues,
  mergeIniValues,
  readSandboxValue,
  mergeSandboxSections,
  backupFile,
  writeFilesTransaction,
} from "../utils/templateFiles.js";
import { withFileLocks } from "./fileManagerLocks.js";

const log = createLogger("TemplateService");
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BUILTIN_DIR = path.join(__dirname, "../data/templates");

let builtinCache = null;
const HIDDEN_BUILTIN_TEMPLATES_SETTING = "hiddenBuiltinTemplateIds";

async function getHiddenBuiltinTemplateIds() {
  const stored = await getSetting(HIDDEN_BUILTIN_TEMPLATES_SETTING);
  return Array.isArray(stored)
    ? new Set(stored.filter((id) => typeof id === "string"))
    : new Set();
}

function loadBuiltinTemplates() {
  if (builtinCache) return builtinCache;
  const files = fs.existsSync(BUILTIN_DIR)
    ? fs.readdirSync(BUILTIN_DIR).filter((f) => f.endsWith(".json"))
    : [];
  builtinCache = files
    .map((f) => {
      try {
        const raw = JSON.parse(fs.readFileSync(path.join(BUILTIN_DIR, f), "utf-8"));
        return { ...raw, isBuiltin: true };
      } catch (err) {
        log.error(`Failed to load built-in template ${f}: ${err.message}`);
        return null;
      }
    })
    .filter(Boolean);
  return builtinCache;
}

// Tests need a clean slate between runs that write different fixture files
// into a stubbed BUILTIN_DIR — production never calls this.
export function _resetBuiltinCacheForTests() {
  builtinCache = null;
}

// Every read below leaves out the serverIni keys a template may not carry
// (withoutExcludedIniKeys(), SECURITY 2026-10-20): one stored before a key
// joined the floor -- a DiscordToken, Mods= -- is listed, exported, previewed
// and applied without it.
export async function listTemplates() {
  const hiddenBuiltinIds = await getHiddenBuiltinTemplateIds();
  const builtins = loadBuiltinTemplates().filter(
    (template) => !hiddenBuiltinIds.has(template.meta.id),
  );
  const userTemplates = (await getUserTemplates()).map((t) => ({
    ...t,
    isBuiltin: false,
  }));
  return [...builtins, ...userTemplates].map(withoutExcludedIniKeys);
}

export async function getTemplate(id) {
  const hiddenBuiltinIds = await getHiddenBuiltinTemplateIds();
  const builtin = loadBuiltinTemplates().find((t) => t.meta.id === id);
  if (builtin) return hiddenBuiltinIds.has(id) ? null : withoutExcludedIniKeys(builtin);
  const userTemplate = await getUserTemplate(id);
  return userTemplate ? withoutExcludedIniKeys({ ...userTemplate, isBuiltin: false }) : null;
}

// A template captured or exported by v1.4.17 or older carries every server
// .ini key but eight: Mods=, WorkshopItems=, Map=, UPnP=, DoLuaChecksum=, the
// Discord token's mask... A template may no longer carry those
// (templateSchema.js's DEFAULT_INI_EXCLUSIONS, SECURITY 2026-10-20), and every
// read of a stored one leaves them out (withoutExcludedIniKeys()). Saving or
// importing such a file leaves them out the same way, and says which went,
// instead of refusing the whole template: they never reach the stored
// template, so applying it can't write them.
function leaveOutExcludedIniKeys(template) {
  const kept = withoutExcludedIniKeys(template);
  if (kept === template) return { template, droppedIniKeys: [] };
  const droppedIniKeys = Object.keys(template.serverIni).filter(
    (key) => !Object.prototype.hasOwnProperty.call(kept.serverIni, key),
  );
  return { template: kept, droppedIniKeys };
}

export async function saveTemplate(input) {
  const hasId = typeof input?.meta?.id === "string" && input.meta.id;
  if (hasId && loadBuiltinTemplates().some((t) => t.meta.id === input.meta.id)) {
    return {
      success: false,
      error: "Cannot overwrite a built-in template",
      code: ErrorCode.SIM_TEMPLATE_BUILTIN_READONLY,
    };
  }

  // continuous-bug-hunt round 24 (template export/import safety sweep):
  // this "full exported object" branch used to keep input.meta.id VERBATIM
  // -- saveUserTemplate() below looks up the target row by that exact id,
  // so POSTing a previously-exported user template back through this same
  // route (client/src/lib/api.ts's own templatesApi.create doc comment:
  // "or a full exported template object re-saved as a new user template")
  // silently OVERWROTE the original template of that id in place instead
  // of creating an independent second one -- no confirmation, no diff, no
  // error. Two ways to hit it for real: re-uploading the same exported
  // .pztemplate.json a second time (e.g. a double-submit, or "restore this
  // from my backup file" after editing a few fields), or two operators
  // exchanging exported templates where one re-saves the other's file
  // expecting a NEW template, not a takeover of whichever of THEIR OWN
  // existing templates happens to share that id. The sibling endpoint for
  // this exact same job, POST /templates/import (importTemplate() above),
  // already got this right -- it always mints a fresh id and never trusts
  // the incoming one. Matching that here (instead of only one of the two
  // "turn an exported JSON into a saved template" doors being safe) closes
  // it: every other field of the exported object (schemaVersion, tags,
  // pzBuild, iniExclusions customizations, sandboxVars, serverIni, mods,
  // map, difficulty) is preserved exactly as submitted, only meta.id is
  // never trusted from the caller. The built-in-id rejection above is
  // unaffected (and still tested independently) -- it still runs first,
  // against the ORIGINAL submitted id, before this ever mints a new one.
  const { template, droppedIniKeys } = leaveOutExcludedIniKeys(
    hasId && input.schemaVersion
      ? { ...input, meta: { ...input.meta, id: randomUUID() } }
      : createTemplate(input || {}),
  );
  const { valid, errors } = validateTemplate(template);
  if (!valid) {
    const joined = errors.join("; ");
    return {
      success: false,
      error: joined,
      code: ErrorCode.SIM_TEMPLATE_VALIDATION_FAILED,
      params: sanitizeErrorParams({ errors: joined }),
    };
  }

  const saved = await saveUserTemplate(template);
  return { success: true, template: saved, ...(droppedIniKeys.length > 0 ? { droppedIniKeys } : {}) };
}

export async function deleteTemplate(id) {
  if (loadBuiltinTemplates().some((t) => t.meta.id === id)) {
    const hiddenBuiltinIds = await getHiddenBuiltinTemplateIds();
    hiddenBuiltinIds.add(id);
    await setSetting(HIDDEN_BUILTIN_TEMPLATES_SETTING, [...hiddenBuiltinIds]);
    return { success: true, hiddenBuiltin: true };
  }
  const deleted = await deleteUserTemplate(id);
  return deleted
    ? { success: true }
    : { success: false, error: "Template not found", code: ErrorCode.SIM_TEMPLATE_NOT_FOUND };
}

// deleteTemplate above never deletes a built-in's data -- it only adds the
// id to hiddenBuiltinTemplateIds (see that function). This is the other
// half: previously nothing ever read that list back out, so a hidden
// built-in was invisible everywhere (listTemplates filters it out,
// getTemplate returns null for it) with no way for an operator to even
// learn its id, let alone restore it. Deliberately returns ONLY the hidden
// ones, not the full catalog with a flag on every entry -- the one caller
// (the Templates page's "hidden" section) only ever needs this list.
export async function listHiddenBuiltinTemplates() {
  const hiddenBuiltinIds = await getHiddenBuiltinTemplateIds();
  if (hiddenBuiltinIds.size === 0) return [];
  return loadBuiltinTemplates()
    .filter((template) => hiddenBuiltinIds.has(template.meta.id))
    .map(withoutExcludedIniKeys);
}

export async function unhideTemplate(id) {
  const hiddenBuiltinIds = await getHiddenBuiltinTemplateIds();
  if (!hiddenBuiltinIds.has(id)) {
    return { success: false, error: "Template not found", code: ErrorCode.SIM_TEMPLATE_NOT_FOUND };
  }
  hiddenBuiltinIds.delete(id);
  await setSetting(HIDDEN_BUILTIN_TEMPLATES_SETTING, [...hiddenBuiltinIds]);
  return { success: true };
}

export async function exportTemplate(id) {
  const template = await getTemplate(id);
  if (!template) {
    return { success: false, error: "Template not found", code: ErrorCode.SIM_TEMPLATE_NOT_FOUND };
  }
  const { isBuiltin: _isBuiltin, ...exportable } = template;
  return { success: true, template: exportable };
}

export async function importTemplate(json) {
  // An export from v1.4.17 or older: see leaveOutExcludedIniKeys().
  const { template: incoming, droppedIniKeys } = leaveOutExcludedIniKeys(json);
  const { valid, errors } = validateTemplate(incoming);
  if (!valid) {
    const joined = errors.join("; ");
    return {
      success: false,
      error: joined,
      code: ErrorCode.SIM_TEMPLATE_VALIDATION_FAILED,
      params: sanitizeErrorParams({ errors: joined }),
    };
  }

  // Always mint a fresh id so an imported file can never silently collide
  // with (or overwrite) an existing built-in or user template.
  const template = { ...incoming, meta: { ...incoming.meta, id: randomUUID() } };
  const saved = await saveUserTemplate(template);
  return { success: true, template: saved, ...(droppedIniKeys.length > 0 ? { droppedIniKeys } : {}) };
}

// SECURITY (2026-10-05, PATHS-2): applying a template writes the .ini and
// SandboxVars.lua here, so a configured config folder is used only while it
// is inside the server's own data folder (utils/serverConfigPath.js), and
// only while that data folder meets the data-folder rule (PATHS-1 verifier
// pass 2). Refused, this returns { refused: true, refusal } and the callers
// answer with that refusal (SERVER_CONFIG_PATH_OUTSIDE_DATA or
// ZOMBOID_DATA_FOLDER_REFUSED).
function resolveServerPaths(server) {
  const config = serverConfigDirOf(server);
  const configDir = config.dir;
  if (config.refused) return { refused: true, refusal: serverConfigDirRefusal(config) };
  if (
    !configDir ||
    typeof server?.serverName !== "string" ||
    !/^[a-zA-Z0-9_-][a-zA-Z0-9_ -]*[a-zA-Z0-9_-]$|^[a-zA-Z0-9_-]$/.test(
      server.serverName,
    )
  ) {
    return null;
  }
  return {
    iniPath: path.join(configDir, `${server.serverName}.ini`),
    sandboxPath: path.join(configDir, `${server.serverName}_SandboxVars.lua`),
  };
}

async function readCurrentConfig(template, paths) {
  const serverIni = {};
  if (fs.existsSync(paths.iniPath)) {
    const content = fs.readFileSync(paths.iniPath, "utf-8");
    Object.assign(serverIni, readIniValues(content, Object.keys(template.serverIni || {})));
  }

  const sandboxVars = {};
  if (fs.existsSync(paths.sandboxPath)) {
    const content = fs.readFileSync(paths.sandboxPath, "utf-8");
    for (const [section, values] of Object.entries(template.sandboxVars || {})) {
      sandboxVars[section] = {};
      for (const key of Object.keys(values || {})) {
        sandboxVars[section][key] = readSandboxValue(content, section, key);
      }
    }
  }

  return { serverIni, sandboxVars };
}

export async function previewTemplate(templateId, serverId) {
  const template = await getTemplate(templateId);
  if (!template) {
    return { success: false, error: "Template not found", code: ErrorCode.SIM_TEMPLATE_NOT_FOUND };
  }

  const server = await getServer(serverId);
  if (!server) {
    return { success: false, error: "Server not found", code: ErrorCode.SIM_TEMPLATE_SERVER_NOT_FOUND };
  }

  const paths = resolveServerPaths(server);
  if (paths?.refused) {
    return { success: false, ...paths.refusal };
  }
  if (!paths) {
    return {
      success: false,
      error: "Server has no configured config path",
      code: ErrorCode.SIM_TEMPLATE_SERVER_NO_CONFIG_PATH,
    };
  }

  const currentConfig = await readCurrentConfig(template, paths);
  const diff = computeDiff(template, currentConfig);
  // A secret-like key never reaches the diff (isIniKeyExcluded()); should
  // one ever, its values go out masked, as Server Files shows them.
  diff.serverIni = diff.serverIni.map((change) =>
    TEMPLATE_SECRET_KEY_RE.test(change.key)
      ? { ...change, from: maskSecretValue(change.from), to: maskSecretValue(change.to) }
      : change,
  );
  return { success: true, diff };
}

function prepareIniChange(template, paths, result) {
  // resolveIniExclusions(), not `template.iniExclusions || DEFAULT_...` --
  // the `||` version treated the template's own (attacker-controlled) list
  // as authoritative, so `"iniExclusions": []` (truthy, so `||` never fell
  // back) disabled the RCONPassword/port/ServerName protection at the
  // actual apply-time write site. See 2026-08-24 conv-template-privesc.
  const exclusions = resolveIniExclusions(template);
  const requested = Object.fromEntries(
    Object.entries(template.serverIni || {}).filter(([key]) => !isIniKeyExcluded(key, exclusions)),
  );
  if (Object.keys(requested).length === 0) return null;
  if (!fs.existsSync(paths.iniPath)) {
    throw new Error("Server INI file not found");
  }

  const existing = fs.readFileSync(paths.iniPath, "utf-8");
  const current = readIniValues(existing, Object.keys(requested));
  const updates = Object.fromEntries(
    Object.entries(requested).filter(([key]) =>
      Object.prototype.hasOwnProperty.call(current, key),
    ),
  );
  const skippedKeys = Object.keys(requested).filter(
    (key) => !Object.prototype.hasOwnProperty.call(current, key),
  );
  result.ini = { appliedKeys: Object.keys(updates), skippedKeys };
  if (Object.keys(updates).length === 0) return null;
  return {
    filePath: paths.iniPath,
    content: mergeIniValues(existing, updates),
    original: existing,
    existed: true,
  };
}

function prepareSandboxChange(template, paths, result) {
  if (Object.keys(template.sandboxVars || {}).length === 0) return null;

  if (!fs.existsSync(paths.sandboxPath)) {
    result.sandbox = {
      skipped: true,
      reason: "SandboxVars.lua not found — start the server once to generate it.",
    };
    return null;
  }

  const existing = fs.readFileSync(paths.sandboxPath, "utf-8");
  const { content, applied, skipped, error } = mergeSandboxSections(existing, template.sandboxVars);
  if (error) {
    // Never write into a file the game already rejects. Reported like a
    // missing file: skipped, with the parser's reason.
    result.sandbox = {
      skipped: true,
      reason: `SandboxVars.lua does not parse (${error.message}) — fix it before applying a template.`,
    };
    return null;
  }
  result.sandbox = { applied, skipped };
  // Every value already matches: no backup, no rewrite. A rewrite would also
  // turn bytes that are not valid UTF-8 (a file saved from a cp1252 editor)
  // into U+FFFD.
  if (applied.length === 0 || content === existing) return null;
  return {
    filePath: paths.sandboxPath,
    content,
    original: existing,
    existed: true,
  };
}

function applyTemplateLocked(template, paths, backup, options) {
  const result = { success: true, ini: null, sandbox: null, backups: [] };
  const changes = [
    options.applyIni === false ? null : prepareIniChange(template, paths, result),
    options.applySandbox === false ? null : prepareSandboxChange(template, paths, result),
  ].filter(Boolean);

  // SECURITY (2026-10-05, HT1): each backup by file name, not by its full
  // path. POST /api/templates/:id/apply answers templates.manage, which can
  // be a custom role without the host-path capabilities, and the path named
  // the config folder GET /api/servers gives that role as the placeholder.
  // The page only counts them; the copies sit in the config folder's
  // backups/ folder, where Server Config lists them by name too.
  if (backup) {
    for (const change of changes) {
      const backupPath = backupFile(change.filePath);
      if (backupPath) result.backups.push(path.basename(backupPath));
    }
  }
  writeFilesTransaction(changes);
  return result;
}

export async function applyTemplate(templateId, serverId, options = {}) {
  const template = await getTemplate(templateId);
  if (!template) {
    return { success: false, error: "Template not found", code: ErrorCode.SIM_TEMPLATE_NOT_FOUND };
  }

  const server = await getServer(serverId);
  if (!server) {
    return { success: false, error: "Server not found", code: ErrorCode.SIM_TEMPLATE_SERVER_NOT_FOUND };
  }
  if (server.isRemote) {
    return {
      success: false,
      error: "Applying templates to remote servers is not supported yet.",
      code: ErrorCode.SIM_TEMPLATE_APPLY_REMOTE_UNSUPPORTED,
    };
  }

  const paths = resolveServerPaths(server);
  if (paths?.refused) {
    return { success: false, ...paths.refusal };
  }
  if (!paths) {
    return {
      success: false,
      error: "Server has no configured config path",
      code: ErrorCode.SIM_TEMPLATE_SERVER_NO_CONFIG_PATH,
    };
  }

  const backup = options.backup !== false;
  let result;
  try {
    result = await withFileLocks([paths.iniPath, paths.sandboxPath], () =>
      applyTemplateLocked(template, paths, backup, options),
    );
  } catch (error) {
    // prepareIniChange() throws this specific message when the template has
    // ini keys to write but the server's .ini doesn't exist yet -- was an
    // uncaught throw that fell into templates.js's generic 500 catch.
    // Anything else re-throws: this is a targeted catch for one known
    // condition, not a blanket "apply never fails visibly" swallow.
    if (error instanceof Error && error.message === "Server INI file not found") {
      return {
        success: false,
        error: error.message,
        code: ErrorCode.SIM_TEMPLATE_APPLY_INI_MISSING,
      };
    }
    throw error;
  }

  log.info(`Applied template "${template.meta.name}" to server ${server.id}`);
  return result;
}

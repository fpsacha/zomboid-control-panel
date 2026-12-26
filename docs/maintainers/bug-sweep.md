# Continuing the bug sweep

When the maintainer asks for another pass, start here. Check the current branch, HEAD and `git status --short --branch`, then read the latest entry below. Verify whether earlier local fixes are present before editing the same paths on a different branch. The project layout and test conventions are in `CLAUDE.md`.

1. Pick an open issue or an area with little recent coverage. Trace a normal user action from the UI or route through the service that owns the data.
2. Reproduce the failure with a disposable fixture. Use temporary save folders and mock external services for tests that write files, switch servers or send requests.
3. Make the smallest complete fix and exercise the failure path and its normal counterpart. Run the neighboring tests and applicable lint, type or build checks.
4. Add a dated entry with the base revision, the observed failure, the fix, the tests actually run, and the next area to check. Keep unverified leads separate from reproduced bugs.

## Verification commands

- For one server test file, run `npx vitest run server/tests/<name>.test.js` from the repository root.
- Client, from `client/`, use `npx vitest run <test-path>` and `npx tsc -p tsconfig.json --noEmit`.
- Use `npm run lint:server` at the root and `npm run lint` in `client/`. For broader checks, use `npm run test:server` and `npm run test:client` independently. The platform-specific jobs are in `.github/workflows/ci.yml`.

## Pass history

### 2026-12-02 to 2026-12-03

Started from a clean `fix/bridge-export-316` at `4eab259d`. Tests ran against an isolated checkout on Windows using Node 24.12.0.

- **Backups and restores.** An unreadable nested save folder could yield a successful safety backup. Restore now preserves the live world when traversal fails. A disk write failure also wakes pending archive entries so the directory handles can close. Regressions include an inaccessible player folder and a simulated full disk.
- **Server selection.** Backup operations keep the profile selected at request start for path resolution, ownership checks and deletion. Deleting an archive preserves another profile's same-named history. Last Backup now follows the newest archive visible on disk, including after deletion or a profile switch.
- **Uploaded ZIPs.** Mixed-case ZIP extensions work through listing, download, snapshot, restore and deletion. The file keeps its original name. A folder named with a ZIP extension is excluded from the list.
- **Settings.** The general Save sends edited fields only, preserving other tabs' changes. Changing the panel language preserves a single sign-on draft. Feature enablement checks its stored companion values, and joint HTTP/HTTPS port edits validate the proposed pair.
- **Steam Sync.** An edited panel or username prompts the user to save or test before sending. The popup clears passwords on identity changes and requests Firefox host permission during the click. The four extension suites passed against mocked APIs.
- **Production build.** Vite ignored the previous option for removing console calls. Final bundle inspection found zero of the 24 calls observed before the fix. A development-mode build retained them.

Verification on the final source covered 100 server test files for backup, restore, wipe, settings and the extension (798 passed, five symlink tests skipped on Windows). The 39 client settings and OIDC files passed all 121 tests. Server lint, client TypeScript, and the production build passed. Client lint returned zero errors and the same 70 warnings seen before this pass. The production build also reported its existing large chunks. The source checkout's local frontend was rebuilt. The packaged executable and a running game server were not exercised.

To repeat those selections in PowerShell, run the first two commands at the repository root and the next two in `client/`.

```powershell
$serverTests = rg --files server/tests -g '*[Bb]ackup*.test.js' -g '*[Rr]estore*.test.js' -g '*[Ww]ipe*.test.js' -g 'appSettings*.test.js' -g 'browserExtension*.test.js' -g 'settings*.test.js'
node node_modules/vitest/vitest.mjs run --maxWorkers=3 @serverTests

$clientTests = rg --files src -g '*[Ss]ettings*.test.tsx' -g '*[Oo]idc*.test.tsx'
node node_modules/vitest/vitest.mjs run --maxWorkers=3 @clientTests
```

For the next pass, review the scheduled start/stop/restart paths during a profile switch. Check which profile owns the queued operation and which one receives the result. Packaging, Docker/Linux behavior and a live game server remain outside this pass's verification.

### 2026-12-03 scheduler follow-up (verification pending)

Static review found that a failed active-profile lookup could send a targeted task to the shared connection. The scheduler now propagates the lookup failure and checks that both temporary services loaded the requested profile. A scheduled restart checks its target again before taking the lifecycle lock and stops if it cannot verify the active profile during a later target check.

The default scheduled backup now carries the selected profile through the online check, archive and history. A failed target-list lookup records a failed scheduled backup. An incomplete process observation is treated as unknown under the existing only-when-online policy.

Tests and builds deferred at the maintainer’s request. When requested, exercise a lookup error, a deleted target, a profile switch before the restart lock and during a default backup, and a legacy installation with no profiles.

### 2026-12-03 cron job cleanup and task history (verification pending)

Replaced jobs were stopped but remained in node-cron's process-wide registry. The scheduler now destroys discarded jobs when rescheduling, deleting or shutting down. A running task now keeps its own command, display name and server ID for dispatch, completion notifications, history and activity. Previously an edit or deletion mid-run could change the reported command or attribute the result to another server. Verify repeated schedule edits and an in-flight task renamed or reassigned before completion when testing resumes.

### 2026-12-03 config file safety copies (verification pending)

Config backups now reserve a name with an exclusive file copy, preventing concurrent saves from overwriting each other's safety copies. Retention counts regular files whose parsed original filename matches exactly and protects the newly returned copy after a backward clock change. A source access failure is reported as a failed backup unless the file is genuinely missing. Pending checks cover simultaneous saves, prefix-sharing names, a clock rollback and source permission errors.

### 2026-12-03 template backup discovery (verification pending)

Same-millisecond template saves used to create copies ending in `.bak-2`, which the config backup list and restore endpoint hid. New copies use the shared timestamp and suffix convention, and old copies remain discoverable and restorable. The config backup dialog now classifies INI and Lua backups by their source filename; its INI filter previously hid ordinary timestamped INI backups. Verify both suffix formats and each filter on the next test pass.

### 2026-12-03 config restore profile check (verification pending)

The config backup list includes its server ID. Restore now checks that ID against the profile used to resolve the destination before reading or writing the archive. This covers an open confirmation dialog and missed server-change notifications. Older clients can still omit the ID. Config backup names are URL-encoded when restoring. Pending checks include same-named backups on two profiles, a legacy profile without an ID, and filenames containing a hash or a question mark.

### 2026-12-03 out-of-order Server Config responses (verification pending)

Older form-load responses could overwrite a newer server's configuration or dismiss its loading screen. The page now checks request order after each read. The raw editor tracks which file actually loaded, ignores superseded reads and blocks editing, copying and saving while the selected file is pending. Verify a slow INI read followed by a fast Sandbox read, a failed stale read, and a server switch during a multi-file refresh.

### 2026-12-05 configuration save readback (verification pending)

Saving a raw configuration file refreshed every tab and discarded unrelated drafts. Saves now read back the affected file, keep edits made while the request was pending, and mark newly created files as present. Reloading the page data or switching servers invalidates pending save responses. Pending checks include a raw save with another tab dirty, edits while INI or Sandbox readback is delayed, and a profile switch during a save.

### 2026-12-05 interrupted config writes and server-status polling (verification pending)

Atomic config writes now create their temporary file exclusively with the intended permissions before writing any bytes, and remove it if writing or closing fails. Server Config clears the running status on a server switch and waits for each poll to finish before scheduling another. Verify a disk-full write, Linux owner-only file permissions, a delayed old-server status response and a status request longer than five seconds.

### 2026-12-05 Windows config file lock casing (verification pending)

Concurrent writers using different capitalization for the same Windows path previously acquired separate locks. Single-file and multi-file writers now use the same normalized keys. Template application shares the sorted multi-file acquisition helper, which removes duplicate keys before locking. Verify concurrent editor and file manager writes with differently cased paths, a multi-file request containing both spellings, and distinct case-sensitive paths on Linux.

### 2026-12-05 remote configuration destinations and failed transfers (verification pending)

The SFTP middleware now uses the connection settings that selected the local mirror. PanelBridge sandbox persistence resolves its profile, config directory, server name and remote connection together. A failed refresh or write can no longer serve partially downloaded or unuploaded files from the five-second read cache. A failed atomic remote rename only triggers the compatibility fallback when the server reports that the extension is unsupported.

Pending checks include changing SFTP settings during a request, switching profiles during sandbox persistence, interrupting a multi-file pull, reading immediately after a refused upload, and contrasting an unsupported rename with a permission error.

### 2026-12-05 remote save acknowledgement and INI reload status (verification pending)

Remote config edits, repairs, restores and template applications now wait for the SFTP upload before returning success. The route holds the mirror lock through the handler and upload even if the browser disconnects. A rejected upload reports HTTP 502. The INI editor also reads the reload result when RCON returns a failure in an HTTP 200 response.

Pending checks include a stalled or interrupted upload followed by another request, a disconnect during a file write, a two-file template upload that fails on the second file, remote and local world-snapshot retirement, and a successful INI save followed by an unsuccessful RCON reload.

### 2026-12-05 SFTP replacement on older servers (verification pending)

When atomic rename is unavailable, uploads now move the current file aside, install the replacement, and restore the previous file if installation fails. If restoration also fails, the log records the recovery path. Each upload has its own temporary name. Updated the existing SFTP regression cases and added a rollback case. Run them when test execution resumes.

### 2026-12-05 live mod option edits (verification pending)

Mod option enumeration identifies its server. Both the live change and the follow-up SandboxVars write accept that ID and reject stale edits. Duplicate events for an option share a synchronous in-flight guard. Numeric controls retain full precision, so focusing and leaving a fractional setting no longer rounds and writes it. The input returns to its last confirmed value pending a reply, including after invalid entry or failure.

Check duplicate blur/reset events, fractional options with six decimal places, rejected writes, legacy profiles, and profile changes during enumeration, live dispatch and disk persistence.

### 2026-12-05 world snapshot retirement (verification pending)

The snapshot view now identifies the profile that supplied it. Retiring a snapshot checks that ID before moving the file on a local or remote host. The editor invalidates pending confirmations and responses on profile changes or reload. Concurrent local retirement requests share a file lock so the second sees an already-retired file. Check a switch during confirmation, a missed switch notification, a delayed response after reload and simultaneous retirement on separate mounts.

### 2026-12-05 configuration template contents (verification pending)

Template creation and listing now derive section labels from the raw files the Apply operation can restore. A Sandbox-only template shows its Sandbox section, missing files no longer count as captured sections, and saving a template with no applicable content returns an error. Old empty templates remain deletable. Creation and metadata edits reject invalid name or description types. Verify a Sandbox-only template, a missing INI, an empty legacy template, and invalid metadata.

### 2026-12-05 template profile changes (verification pending)

The configuration paths and template list identify their profile. The editor compares them and sends the listed profile on create, apply and delete. Template mutations reject a mismatched destination before touching template or configuration files. A switch dismisses stale template dialogs and invalidates pending confirmations and responses. Check same-named templates on two profiles, a switch with a confirmation open, a missed switch event, and a failed list refresh following a successful create.

### 2026-12-05 partially uploaded configuration templates (verification pending)

SFTP uploads now identify each file after the remote replacement succeeds. If a later upload fails during template application, the HTTP error includes the confirmed sections for the editor's partial-success warning and refresh. Check a successful INI upload followed by a failed Sandbox upload, and a failure before either replacement. Added deferred regression cases for mismatched profiles on all four template mutations.

### 2026-12-05 remote configuration download integrity (verification pending)

The SFTP reader limits each download to the announced size plus one byte and rejects short or growing files before replacing the mirror. Mirrored files are replaced atomically. When world snapshot retirement falls back to copying, the panel creates the backup exclusively, reads it back, compares the bytes, and rechecks the source size and modification time before removing the original. Verify zero-byte files, growth and truncation during transfer, an incomplete backup, and a source change during copying.

### 2026-12-05 remote log and config browsing in Settings (verification pending)

The log preview follows the most recent request and clears the previous file when another is selected. Changing the SFTP host, credentials or folder invalidates pending responses and clears that destination's results. Remote log tails now use whole-byte offsets and report the original byte count even when UTF-8 decoding replaces an incomplete character. Check two log reads resolving in reverse order, editing the host during a directory listing, and a log tail starting inside a multibyte character.

### 2026-12-05 remote replacement file permissions (verification pending)

Remote edits now read the existing configuration file's permission bits and request them when creating the upload. New INI files request owner-only access. Copying a world snapshot across mounts also carries over its permissions. The SFTP host can further restrict creation permissions through its umask. Verify a 0600 INI, a group-readable 0640 file, a new INI and a cross-mount snapshot copy. Updated the existing upload assertions.

### 2026-12-05 external edits during remote configuration saves (verification pending)

Before replacing an existing remote file, the panel compares its contents with the hash recorded on download. A detected external change aborts the replacement. Creating a new remote config uses non-overwriting rename, and oversized uploads fail before publishing a file the editor could not read again. SFTP does not provide an atomic compare-and-replace, so a concurrent writer can still change an existing file between the final read and rename. Deferred checks cover same-size edits, file creation or deletion during a save, and a conflict on the second file of a template.

### 2026-12-05 remote symbolic links and missing-file detection (verification pending)

Reading a remote config followed a symbolic link, while saving it replaced the link itself. Saves now inspect the directory entry and return an error directing the operator to edit the target. Missing-file detection gives an explicit SFTP status precedence over words in the error message, so a path containing “not found” cannot turn permission denial into a missing file. Deferred regression cases cover symbolic links and an access-denied path containing that phrase.

### 2026-12-05 stale configuration backup dialogs (verification pending)

Backup listings now check their source profile against the open editor. Changing profiles invalidates pending lists and confirmations and dismisses the old list. A late restore response cannot reload the new profile's editor or discard a draft there. Restore buttons are disabled while a restore is pending. Verify a switch during listing, confirmation and restoration, and two listings returned out of order.

### 2026-12-05 config backups in shared server directories (verification pending)

Backup listing and restore now resolve the original filename against the active profile's INI, Sandbox, spawn points and spawn regions. This prevents one profile from restoring a sibling profile's file even when both use the same Server directory. Legacy timestamp names and both collision suffix formats remain supported. The raw editor also rejects inherited object-property names as unknown file types. Updated listing and restore regression cases for shared directories.

### 2026-12-05 concurrent unattended config backups (verification pending)

The pre-restart backup now holds the same per-file lock as the config editor while comparing the current contents, copying the file and pruning old backups. Overlapping unattended requests can no longer both decide to archive identical contents and consume two retention slots. Added a deferred concurrent-request regression case.

### 2026-12-05 profile-bound configuration editor requests (verification pending)

The configuration editor uses the profile ID returned by its paths request for the subsequent INI, Sandbox, spawn file and raw reads and writes, including readback and RCON reload. A missed profile-switch notification can no longer make a request for one profile operate on the next active profile. Requests carrying a stale ID receive HTTP 409 before the file handler or SFTP transfer starts. ID-less older clients remain compatible. Check switches between sequential reads, between save and reload, and while editing raw text, including legacy null IDs.

### 2026-12-05 remote configuration read failures (verification pending)

Server Config now offers Retry for a failed remote read and shows the underlying error. Missing SFTP setup still has its dedicated message, including the legacy remote-server error code. Starting a load clears old file paths so a failure cannot label the current view with the previous profile. Added deferred cases for a remote read failure and a reload request carrying a stale profile ID.

### 2026-12-05 Sandbox diagnostics and repair destination (verification pending)

The local diagnostics check reads the configured Server folder, including supported subfolders, and attaches the checked profile to its fixes. It reports an unreadable file as unchecked and offers creation only for a missing file. The create action checks for an existing file under the writer lock. A profile switch between diagnosis and repair now returns a conflict. Verify a custom config folder, a directory or unreadable file in place of SandboxVars.lua, and a file created after the diagnostic ran.

### 2026-12-05 World Map profile switches (verification pending)

Switching the active server clears World Map diagnostics, live probe results and armed test actions. The open World Map tab fetches the new server immediately. Late probe responses from the old profile and superseded diagnostics refreshes cannot restore old state. Verify by switching servers with a player probe pending and a test action armed, and by overlapping a manual refresh with polling.

### 2026-12-05 Bridge status and concurrent diagnostic probes (verification pending)

Bridge status refreshes immediately on a server switch. Old status and permission responses cannot restore the previous server's badge or access state. A switch during the clear-errors confirmation cancels that action, and a running World Map probe sequence stops before its next request. Concurrent probes track their own loading state. Only the newest response for each probe can update its result. Verify by delaying a status poll across a switch, switching with clear-errors confirmation open and overlapping two different probes with a stats refresh.

### 2026-12-05 Crash log selection and exports (verification pending)

The crash viewer ignores late responses after selecting another file or switching servers. A profile switch clears the old log lists and open crash file. Error messages and empty-file placeholders stay out of exports. A limited preview carries a notice and downloads with a preview suffix. The server continues a short read up to its existing 100,000-byte limit or EOF. Verify rapid file selection, a profile switch during loading, and downloads for an empty file and a file larger than the preview limit.

### 2026-12-05 Clear-display and clipboard failure handling (verification pending)

Clear Display invalidates an in-flight log refresh so its response cannot repopulate a freshly cleared view. The clipboard fallback removes its temporary text field even when selection or the browser's copy command throws. Verify clearing during a delayed refresh and copying in a browser that rejects the fallback command.

### 2026-12-05 Live logs during a history refresh (verification pending)

The panel broadcasts the same identified entry it stores in recent history. The viewer preserves live events received after the history snapshot, drops overlap by entry ID, and keeps at most 500 rows. A failed HTTP refresh now reaches the existing error notification. Verify socket delivery both before and after the history response, with identical messages logged twice and with more than 500 live events.

### 2026-12-05 Live log socket subscription (verification pending)

Diagnostics owns its log subscription and restores it on reconnect while live updates are enabled. Pausing or leaving the page leaves the log room, including when the server is still checking permission to join. Verify opening Diagnostics after connecting, pausing during a delayed join, reconnecting while paused and resuming.

### 2026-12-05 Diagnostics activity source and profile changes (verification pending)

Changing source or server clears the old entries, timestamp and expanded rows. An open Activity tab immediately loads the new server, including when periodic updates are paused. A failed refresh shows an error and keeps any previously loaded rows for the same selection. Pausing no longer starts an extra request. File audit history in this feed is restricted to unassigned rows when no profile exists, and a database error resolving the active profile reaches the route error handler. Verify slow filter changes, an HTTP failure, and a switch while paused.

### 2026-12-05 Performance chart time ranges (verification pending)

Performance history uses the sample timestamps for the selected time window, including after downtime or irregular sampling. Changing profile or range clears the old chart and CSV source, and a failed history request shows an error. Zero memory usage remains a measured zero. HTTP-submitted snapshots record the active profile. Verify sparse and dense sampling, a server switch while a refresh is pending, and the existing limit-only history endpoint.

### 2026-12-05 Dashboard performance refresh overlap (verification pending)

Live telemetry carries the ID and timestamp of the stored sample. A live delivery during a history load survives the refresh and appears once when also present in history. Both paths preserve measured zero memory and disk usage. The sampler skips a failed active-profile lookup instead of recording a shared sample. Verify delayed history, a socket delivery already included in the HTTP response, and a browser clock that differs from the panel host.

### 2026-12-05 Dashboard profile changes during telemetry (verification pending)

An active-server event carrying a profile supersedes an outstanding profile lookup. The live sample handler uses the newly selected ID immediately, including before React renders the change. Leaving Dashboard while its perf-room permission check is pending cancels the join. Verify an older profile lookup completing after a switch and a late sample tagged with that previous profile.

### 2026-12-06 Dashboard roster, activity and world statistics (verification pending)

A server switch clears the old roster, activity, map and zombie count and requests the new server's player activity immediately. A socket roster update supersedes an older HTTP roster request. Latest-request checks stop superseded activity and world-stat requests from overwriting newer results, including after the bridge disconnects. Verify switching between two connected servers and delivering delayed responses or a live roster during a poll.

### 2026-12-06 RCON roster polling across resets (verification pending)

Only one roster query per polling generation is outstanding. A reset, reconnect or stop invalidates older replies and pending login export timers. Commas in player names no longer collapse distinct rosters into the same comparison string. Added deferred regression cases for overlapping polls across a reset and a comma-containing name changing to two separate players.

### 2026-12-06 Delayed player login exports (verification pending)

Bridge and RCON login events now share a pending export per username. A disconnect, replacement login or profile switch cancels obsolete work, even while settings or the Bridge response are pending. The delayed job rechecks the enable setting before dispatch. Invalid retention settings fall back to three copies, so a negative count cannot prune the new export. Verify a quick departure and rejoin, disabling exports during the delay, and switching between servers with the same username online.

### 2026-12-06 Auto-export rotation after a filename collision (verification pending)

With one retained copy, a third export in the same millisecond could reuse the first filename and immediately be pruned as the oldest. New filenames advance beyond surviving suffixes and use exclusive creation. Rotation ignores directories. Added a deferred regression covering three consecutive exports with a retention limit of one.

### 2026-12-06 Character recovery copy rotation (verification pending)

Pre-import copies now share the login export writer's exclusive creation and collision numbering. Both retention paths keep the copy just written even after the host clock moves backward. Directory look-alikes cannot consume a recovery slot. A write failure attempts to remove its partial copy before returning the error. Added a deferred rollback case for a one-copy retention limit.

### 2026-12-06 Export folder cleanup (verification pending)

Folder-cap cleanup checks the exact owner's filename and timestamp format before removing a login export. It preserves unrelated JSON files and correctly recognizes login exports from users whose own names contain the pre-import marker. Added a deferred test covering both cases.

### 2026-12-06 Character import concurrency and bridge changes (verification pending)

A second import targeting the same player, including a case variant, receives a conflict until the first finishes. The import stops if the recovery reply lacks both perks and inventory, identifies someone else, or the bridge changes before dispatch. Commands still waiting for the bridge write queue also check their original connection and pending status before delivery or legacy fallback. Added deferred tests for overlapping imports and empty recovery replies.

### 2026-12-06 Character import section selection (verification pending)

Imports with only display metadata or with every supplied restore section disabled now fail before creating or rotating a snapshot. When the game resolves a case-insensitive username, the recovery copy uses the actual character name so the Saved Exports list can find it. Added a deferred case for both no-op inputs.

### 2026-12-11 Release CI follow-up (runtime verification pending)

Completed the unreadable SandboxVars diagnostic in the eight locales flagged by CI. Server Config, Server Setup and Mods now report clipboard write failures. Updated release regression checks for scoped backup operations and server file paths, and for startup script permissions at exclusive temp-file creation. The Server Config timeouts, JVM busy checks and data-folder template fixture remain under investigation.

### 2026-12-11 Server Config search and data-folder fixture (verification pending)

Editing settings while a search is active reuses the matching translated INI and Sandbox settings until the query, language or relevant schema changes. Unknown-key lookup reuses the static schema key sets. Updated the template creation fixture to capture a real INI setting, matching the current empty-template refusal. The existing CI logs do not establish whether search work caused the Server Config interaction timeouts.

### 2026-12-12 Targeted release follow-up

On `fix/bridge-export-316` at `4eab259d`, reproduced the raw editor discard timeout. Reusing a stable socket fixture across renders brought the isolated case down from a 60-second timeout to 426 ms. Applied the same fixture correction to 21 Server Config test files. The authorized client pass covered 45 files with 4,530 passing checks, including locale parity. Six related server files had 101 checks pass and one platform skip.

The JVM busy fixture now holds a copied shell open on stdin until the second poll. This avoids relying on the name of a copied multicall executable. The startup guard preserves RCON preflight when the process scan failed but separate evidence confirms shutdown. The two targeted server files had 13 checks pass and seven platform skips on Windows. The Linux-specific busy executable checks remain pending. WSL2 could not start the VM and the Docker daemon was offline. These runs preceded the security changes.

### 2026-12-12 Application security audit

See the [audit findings, scan results and verification queue](security-audit-2026-12-12.md). This is a local working-tree pass on `4eab259d`. The separate `v2026.12.2` comparison had clean npm lockfiles already. Updated dependency pins, password recovery, diagnostic redaction, cache headers, data and log folder handling, file permissions, workflow privileges, packaging exclusions and deployment guidance. No deployment, push, release or application rebuild. Runtime checks for this pass await the maintainer's request. Start with the reset-token and Windows ACL cases, followed by support bundles, data moves and the workflow guards.

### 2026-12-13 Project folder cleanup

On `fix/bridge-export-316` at `4eab259d`, removed 180.03 MiB of duplicates and tool caches. The two intermediate executables and 81 obsolete client chunks all matched files in `release/` by SHA-256. Tracing literal asset references from the current client entry page reached all 91 remaining assets. Cleared three Vitest result files, one TypeScript build cache and the empty cache directories. Kept both installed dependency trees, SQL.js verification bundle, Workshop output, release packages, panel data, backups, Git history and pending edits.

Future local builds move finished executables into `release/` and exclude the opposite platform's executable from each archive. The Windows ZIP also skips the Linux tarball. Together those Linux entries accounted for 141.85 MiB in the existing ZIP. Packaging now stops when local data or logs are present in the staging folder or cleanup fails. Updated Git and Docker exclusions, local editor watcher settings and three obsolete workspace tasks.

Verified the checksums of both preserved binaries and archives. Checked JavaScript and PowerShell syntax, all 11 workspace task definitions, ESLint on the changed test file, Git whitespace and ignored tracked files. No build or runtime tests ran. When authorized, run `server/tests/buildMetadata.test.js` and inspect both archives from a disposable dual-platform build. Confirm each includes the matching executable, client assets and launchers, and neither nests the other archive.

### 2026-12-25 Full pass over the source

On `fix/bug-sweep-2026-12` from `5ddbf593`. All 615 source files (about 305,000 lines) were split into 16 areas and read. That gave about 230 findings, some of them duplicates. Each was checked against the code before it was fixed. The CHANGELOG lists what users notice; this entry keeps what the next pass needs.

**Recurring causes**

- **State that isn't tied to a server.** The bridge folder, the SFTP bridge, automatic updates, dialogs, fix lists and banners were set up for one server and used for whichever was active later. Bridge targets now store a server id (`server/utils/bridgeOwner.js`). A page that acts on the active server has to handle `activeServerChanged`, open dialogs included.
- **Forms that send everything.** A save wrote back values as they were when the page loaded and undid changes made elsewhere. Send only edited keys.
- **Success without proof.** Several actions reported success while nothing had happened: chat steps, airdrop announcements, template sandbox parts, copy buttons, Test RCON.
- **Legacy flat settings.** `updateServer()` and `deleteServer()` now keep them in line with the active server. An edit must not clear the shared data folder of a server that has none of its own (`legacySettingsFollowActiveServer.test.js`).

**Not real, or left as is**

- Bridge commands timing out in the first 20 seconds after following to `mod_storage`: not real.
- The all-in-one update stops the panel before it builds the new image, so the panel is down for the whole build. *Changed since: it prepares the image first. Tried on a real Docker host on 2026-12-26: published image, local build with a pinned checksum, a wrong checksum, an image that doesn't start (rolled back), and a running 42.23 Linux game server (world saved and server stopped before the swap).*

**Known gaps**

- Server Config, Files and logs over SFTP share one connection for all servers. *Fixed since: each server has its own (`server/utils/sftpConnections.js`).*
- World Map can still show a car twice, once saved and once live, with a PanelBridge that doesn't send `sqlId` (the car's row in `vehicles.db`) in `getVehiclesDetailed`. With it, the saved copy is left out (`worldMapVehicles.ts`).
- Zips from other tools with 8-byte descriptor sizes, or with descriptors that have no signature, still can't be restored.
- After a panel restart, a tab that was already open keeps the old player count if everyone has left.
- The `truncated` flag of a character import isn't shown, and the remote bridge outbox is never pruned.

**Not verified**

- A real SFTP host, Linux with systemd, Docker, a phone, and a live 42.23 game, above all whether imported items reach the player at once.
- The new texts in the nine other languages have not been read by native speakers.
- Read less closely: `serverConfigSchema.ts` from line 420 on, the developer scripts and the demo files.

**Tests run (Windows).** Server: 1,067 files, no failures, with the six load-sensitive files run on their own; Linux-only cases are skipped there and left to CI. Client: 645 files, 8,578 passed. Type check, lint and the `check:*` scripts pass. In demo mode the load order page and 17 other pages were opened. Most new tests were also run against the old code and failed there; a few small client fixes have no such proof or no test.

**Script safety.** A reviewer's proof script imported server code and opened the checkout's real `data/db.json`. `DATA_DIR` does not redirect it; `server/utils/paths.js` reads `PANEL_PATHS_CONFIG_PATH`. Run server code only through Vitest, whose setup file gives each test its own data folder.

# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project uses dated versions, `YYYY.MM.N` (year, month, and the release number within that month). The PanelBridge mod keeps its own SemVer.

## [Unreleased]

## [2026.12.5] - 2026-12-26

### Added
Restoring a backup or applying a template: if the server is running, you can stop it right in that window.
World Map: an admin can choose another map for a server with a modded world: a pzmap2dzi map, map tiles from a website, or a plain grid (#359).
World Map says when the server's world isn't the Kentucky map.
All-in-one Docker: Settings > Updates shows the progress of an update and why one failed, and checks the free disk space first.
The setup page says where to find the setup token on Docker and Linux.
A mod row on the load order page links to its Steam Workshop page.

### Changed
The PanelBridge folder now belongs to one server; a saved one that doesn't clearly match a server is ignored and has to be set up again.
Each server has its own SFTP connection. With several remote servers, Settings > PanelBridge may ask once which one the saved connection belongs to; two servers that shared one each need their own.
All-in-one Docker: updates prepare the new version first, so the panel and game server only stop for the swap, and a failed download or build stops nothing. Run `bootstrap.sh` once to get this.
Dashboard: Force stop moved to the bottom of the More menu, next to Wipe.
The 42.23 warning offers the restart or install that fixes the Local bridge, instead of only the Workshop.
Hosted servers on 42.23 that upload PanelBridge by hand need it in two places; see the hosted guide.
"Delete backups older than" goes by the date in the backup's name, so an old backup uploaded today counts as old.
"Update server" and "Verify files" start from the branch that is really installed, and ask when it can't be read.
Restart Panel refuses when nothing would start the panel again, and in Docker the data and logs folders can only be changed in the container's settings.
The self-signed HTTPS certificate renews 30 days before it expires; browsers warn about the new one once.
The Events page no longer offers "Teleport self", which could never work from the panel.

### Fixed
Backups, Scheduler, Mods and Players no longer look empty when they failed to load.
Mods on a phone: full names in the load order, and tapping an active mod takes you to its details.
Status colours and small grey text are easier to read, in the dark and light themes.
Server settings: every field now has a name for screen readers.
The player count in an open tab is right again after a panel restart, also when everyone has left.
Importing a character says so when the item limit left some items out.
Remote servers over SFTP: old PanelBridge result files are cleaned up instead of piling up on the host.
The browser extension's small text is easier to read.
Texts about failed updates, restarts and setting ranges are translated in all languages.
World Map no longer shows a loaded car a second time at its saved spot (needs the new PanelBridge).
World Map is about three times faster with many players, vehicles and safehouses.
Windows: the panel starts PowerShell to look for a running server about once a minute instead of 7-8 times, and stays responsive while it reads long mod lists.
PanelBridge works again on Project Zomboid 42.23 when the panel installs it, and players download nothing; restart the server once after updating (#350).
The panel opens much faster: the first visit downloads about 0.5 MB instead of 2.9 MB, because only your language is loaded.
After switching servers, Server Config, Files and remote logs no longer open or save the previous server's files over SFTP.
All-in-one Docker: updates no longer leave old images behind.
Docker: `CORS_ORIGINS` in `.env` works with the panel-only Compose files.
The install guides are corrected, including the command that shows the setup token.
Backup zips open in 7-Zip and unzip again; earlier ones can still be restored from the panel (#346).
Backups with files over 4 GB, or with certain data in them, can be restored.
The load order page no longer scrolls away to a blank page (#366).
Opening the Leaderboard no longer freezes the game on servers with many players (reported by owire).
Give, kill, weather and other bridge commands no longer reach another server after a switch.
Old bridge commands no longer run again at every game server start.
Automatic game updates stop when the active server changes, use its own branch, and leave a game folder another running server uses alone.
Chunk Cleaner no longer removes vehicles from the running server when you clean another save, and large cleanups finish.
Dialogs, fixes and lists left over from the previous server no longer act on the new one.
Changes made between moving the data folder and restarting are kept.
The panel no longer freezes on Windows each time it saves its database.
Servers added with Detect are no longer marked as "no Steam", and their data folder can be changed.
Server Config saves only what you changed, keeps line breaks from gluing mods together, and accepts decimals in extra sandbox options.
Spawn regions the form can't read are no longer deleted by saving it.
Map mods get their Map= entry when added or enabled, and "Repair" leaves local maps and the game's own towns alone.
Turning auto-restart off stops a mod restart that is waiting for players.
Diagnostics no longer reports healthy mods, remote servers or custom launchers as broken, and compares the game port for real.
A game server crash ends its players' sessions, so downtime no longer counts as playtime.
Character import no longer multiplies stacked items, and export includes Short Blade and the Build 42 skills.
Airdrop announcements and scheduled chat messages reach the players.
Saved quick-broadcast presets load in Chat, and broadcasts no longer show twice.
Passwords and keys typed next to the saved dots are stored, and a masked .ini can't be saved with dots as its passwords.
A permission you take away can't come back when you change two at once, and new accounts can get any role you may grant.
Changing the language no longer locks the Dashboard or drops unsaved Discord edits.
Linux: update, stop and start scripts wait for the game server and the old panel to finish.
Many smaller fixes across the mods, players, map, scheduler, files, console and settings pages.

## [2026.12.4] - 2026-12-15

### Added
When Project Zomboid 42.23 blocks the Local bridge, the panel now asks to switch the server to Workshop delivery and restart it.

### Fixed
PanelBridge Auto-configure and startup pick the folder the mod wrote to last, not a leftover one from an old setup.
Support bundles hold the last 7 days of logs and stay small enough for Discord; they used to fill up with the oldest logs and leave out recent ones.

### Security
A password reset token can be used only once, and the reset file gets owner-only access on Windows too.
Support bundles mask nested credentials, process arguments and recognized secrets in logs.
Private API responses are never cached, and data and log folder moves refuse unsafe targets.
Docker pull-request builds no longer get package write access; Dependabot auto-merge is pinned to the checked commit.

## [2026.12.3] - 2026-12-14

### Fixed
PanelBridge installed as a mod (Workshop) works again on Project Zomboid 42.23: the panel follows its files to the new mod storage folder.
The bridge delivery settings now warn when Project Zomboid 42.23 blocks the Local bridge, which needs Workshop delivery.
The SFTP bridge also follows PanelBridge to the 42.23 mod storage folder, so remote servers need no path change.

### Security
Updated ws to 8.23.2 in the server and client (#345).

## [2026.12.2] - 2026-12-12

### Added
- **Mods show when they were added and last updated:** a "recently added" sort on both mod lists, and the added and Steam update dates on each installed mod (#332).

### Fixed
- The Diagnostics "SandboxVars could not be checked" result is translated in every language.
- The Docker images of a release tag are published even before its GitHub release exists, and a re-run still works after `main` moves on (v2026.12.1 was missing its all-in-one image).
- Dependabot updates queue for auto-merge again: GitHub now blocks `pull_request_target` in public repositories by default.

### Security
- Dependencies updated, including patched `tar` (release build tooling) and `ws` 8.23.2 (server and client, fixes a memory exhaustion denial of service) versions that Dependabot could not apply on its own.

## [2026.12.1] - 2026-12-06

### Fixed
- Server Config keeps reads, saves, reloads and sandbox repairs tied to the selected server. Failed remote reads can be retried.
- Dashboard and Diagnostics discard stale responses after server switches. Live logs and performance samples survive overlapping history refreshes, and the Performance chart uses the selected time window.
- Player roster updates handle delayed RCON replies and commas in player names. Login exports and pre-import recovery copies retain the newest copy through filename collisions and clock changes.
- Character imports reject overlapping requests for the same player and stop if the recovery reply is empty or the bridge changes.
- A safety backup now fails when a nested save folder is unreadable, preserving the live world before a restore or wipe. A failed archive write releases open folder handles.
- Backup actions keep the server profile selected when they start. Deleting an archive preserves same-named history on other profiles, and Last Backup reflects the archives still on disk. Uploaded archives with mixed-case ZIP extensions can be listed, downloaded and restored.
- Saving panel settings preserves unrelated edits made in another tab. HTTP and HTTPS ports can be swapped together, and changing language keeps unsaved single sign-on edits.
- Steam Sync checks the saved panel and account before sending and requests Firefox host permission during the button click.
- Production client builds again remove debug console calls while development builds retain them.
- **PanelBridge player export no longer logs an error per item:** worn items are read by index and the nonexistent `getDelta` call is gone (#316).
- **PanelBridge teleports no longer log three errors each:** calls that Build 42 does not have are tried once per server run instead of on every teleport.

## [2026.11.2] - 2026-11-15

### Fixed
- **PanelBridge no longer floods the server log when exporting a player:** trait names are read without a call that always fails on Build 42, and bag contents are only read from items that are containers (#312).

## [2026.11.1] - 2026-11-11

### Added
- Administrators opening the panel over plain HTTP from a public address see a dismissible warning to use an HTTPS reverse proxy, a VPN or an SSH tunnel.
- Roles & Permissions marks the three host-level rights (install server, manage files, manage servers) as equivalent to shell access.
- Schedule & retention has an "Only back up while the server is running" switch: scheduled backups skip a server that is stopped.
- Edit server has an "Extra JVM arguments" field for the generated start script, e.g. `-javaagent:ZombieBuddy.jar` (#303).

### Fixed
- A failed automatic server update is no longer retried (and the server stopped again) on every check: it backs off from 1 hour up to 24 hours, and the banner shows SteamCMD's error line and the live server state (#302).
- The Linux start script says when the folder holds the Windows build of the server instead of only "Java not found" (#304).
- "Only back up while the server is running" no longer skips every backup of a remote (SFTP) server.

### Changed
- archiver 8 (replaces #294).

## [2026.10.4] - 2026-10-31

### Security
- Log entries now escape every terminal control character and indent continuation lines that start with one space.
- Crash logs and the support bundle skip hard-linked files and log folders that link elsewhere.
- A remote server's data folder or an ini import folder can no longer be a Windows network path.
- Very long or deeply nested typed folder paths (Map Cleanup, folder checks) no longer stall the panel.
- PanelBridge state files are no longer written through a hard link.

## [2026.10.3] - 2026-10-30

### Security

- **Docker images take Debian's security updates:** the images now install the base system's pending security patches (OpenSSL, Perl and others) when built, and no longer ship npm, which the panel never runs.

### Fixed

- **Dashboard Live activity shows which day each event happened:** a "Today", "Yesterday" or date heading separates the days, so yesterday's afternoon events no longer look out of order under this morning's.

## [2026.10.2] - 2026-10-29

### Security

- **Live updates no longer take a sign-in token from the address:** the Socket.IO connection reads it from its sign-in data only, as the panel already sends it, so a token copied into a URL or a proxy log can't open one.
- **Problems found can't be fed a fake warning before sign-in:** a crash report sent from the login page no longer counts as the panel's own failed process scan.
- **Server install folders:** a server can no longer be started from a Steam Workshop download folder or a Windows network share, whose files anyone could supply; a server-management role could otherwise have chosen what ran on the host.
- **SteamCMD folder:** SteamCMD is no longer run from a Steam Workshop download folder or a Windows network share; an install role could otherwise have run a program of its choosing.
- **Windows network paths:** SteamCMD, install and server-detection paths can no longer name a network share (`\\host\share`), which made the panel's Windows account sign in to that host.
- A very long run of slashes in a typed install path or a Server Files request no longer stalls the panel.
- **Docker `:latest`:** re-running an older release's image build no longer points `:latest` back at that older version.
- **Docker image builds:** the QEMU and BuildKit helper images that build and push the panel images are pinned by digest (kept current by Dependabot) instead of moving tags.
- **Release builds:** the release tag name is read from the environment instead of being written into build scripts, and the version check refuses an empty tag instead of skipping it.
- **Release builds:** the exe and Linux downloads are built without restoring an npm cache, only from the registry and the lockfiles.
- **CI:** no workflow leaves its GitHub token in the checked-out repository, where build steps and dependencies could read it.
- **Dependabot auto-merge:** write access is limited to the one merge job, which runs main's copy of the workflow and nothing from the update itself.
- **README:** the dashboard screenshot no longer shows real network addresses.
- **Server memory on Windows:** status requests that arrive together share one memory read instead of each starting its own PowerShell.
- **Problems found:** a console line written to make text matching slow no longer freezes the panel while Diagnostics reads the game log.
- **Console page:** such a line no longer freezes the Server Log tab in the browser either.
- **Panel log:** a line break in a name or ID sent with a request can no longer add a fake entry to the panel's log or a support bundle.
- **Chat relay:** a player can no longer get their chat text posted to Discord and the Chat page as a server announcement.
- **Chat relay:** only messages the game delivered are relayed, with the text players saw: a message for a chat the server turned off, or the unfiltered text of a bad-word-filtered one, no longer reaches Discord or the Chat page.
- **Chat relay:** on a server started with `-debug`, chat text copied into the server console can no longer be relayed as another player's message.
- **RCON password file:** the `RCON_PASSWORD_FILE` password is only sent to this machine and `RCON_HOST`; a server on another host uses its own saved RCON password.
- **Passwords in RCON command history and logs:** `setpassword`, `changeoption Password`/`RCONPassword` and unquoted `adduser` passwords (as Discord /rcon sends them) are redacted too, and history saved by older versions is cleaned when the panel starts.
- **Support bundle:** players' passwords and changed join or RCON passwords in the game's admin log are redacted.
- **Console page:** the live server log redacts the same secrets as its download, including the RCON password the game prints with Debug on.
- **Player list:** a player whose name holds a line break no longer adds made-up players to Discord join and leave notices, auto-export or play-time sessions.
- **Player list:** a co-op player's name can no longer make the player list, its polling and the restart's RCON check fail.
- **In-game staff access levels:** granting admin, moderator, gm, observer or a custom role with more than login rights on the Players page, or changing the level of an account that has one, now also needs Run RCON commands, since those levels run console commands in game.
- **Player notes are bounded:** at most 20 tags per note, 5,000 notes and 5 million characters in all, so notes can no longer grow the panel's database without limit.
- **Players › Activity names who acted:** kicks, bans, access-level changes, whitelist edits and game-master actions now record the panel account that made them, also in the panel log.
- **Discord join, leave and death notifications** need View player info to turn on, edit or move to another channel, since they post player names and positions.
- **Discord bot while logins are off:** its token, server and admin or moderator roles can't be changed, nor a command's tier lowered, until panel logins are on, so nothing set then keeps working afterwards.
- **Mod presets:** editing a preset now accepts only Workshop IDs and mod IDs, at most 2,000 of each, and applying one writes only those; a malformed preset could stop the panel from saving its settings.
- **Steam Workshop session kept on Settings save:** saving the Settings page no longer clears the stored Workshop cookies, and clearing them takes the mods permission.
- **Auto-restart on mod update needs Start/stop:** turning it on, or changing its warning and wait for players, now takes the server control permission as well as Mods (and in Settings too), like every other restart; turning it off doesn't.
- **Restart warning text:** writing your own countdown message for players now takes the world-events permission, like any other server broadcast; picking a language's preset doesn't.
- **Docker container actions need Start/stop:** starting, stopping or restarting a server's container from the Servers page now takes the server control permission as well as Docker, as its description says.
- **Scheduled tasks are capped at 500:** creating more is refused with a clear message; a panel that already has more keeps them.
- **Request bodies:** the panel only reads a JSON body on its API, behind its rate limit, and refuses compressed request bodies.
- **Browser extensions with panel logins off:** only an extension you name under Settings > Remote Access (`chrome-extension://<id>` or `moz-extension://<uuid>`) can use the panel; any other installed extension could read it as admin.
- **Steam Sync extension after an in-app update:** the panel now hands out, and keeps next to its executable, the extension of the version it runs; an install updated in place kept the one it was first installed with, without the 1.5.0 HTTPS fix. Reload the extension from that folder once.
- **Steam Sync extension: a panel's sign-in stays with that panel:** after you change the panel address or username, the extension signs in again instead of sending the previous panel's session.
- **Steam Sync extension over plain http://:** before it sends the Steam cookies or the password again, the panel address must prove it is the panel you signed in to, so another network answering at the same address gets nothing.
- **Config templates:** a template saved by v1.2.6 or older no longer shows its RCON and join passwords, and editing one removes them from the file; template files are no longer written through a link to another file.
- **Shared backups folder (Windows):** another server profile's backup can no longer be downloaded, read, deleted or restored by spelling its name in another letter case or by its short name.
- **Backup restore:** an archive can no longer create more files and folders than the disk has room for, nest folders without limit, or open thousands of files at once while it is extracted.
- **Delete server files:** a path that is not a configured server's install folder is refused before the panel looks at it, so the request no longer tells whether a folder exists on the host.
- **Admin password:** the generated start scripts no longer contain it; the panel hands it to the game only for the starts that need it (a new world or a changed password), so other accounts on the host can no longer read it from the .bat or the running server's command line.
- **Crash logs:** the crash-log viewer and the support bundle no longer follow a link placed in the server folder, and log scans no longer hang on a special file there.
- **Workshop items:** an item id that isn't a number (in `WorkshopItems=` or a mod preset) no longer makes the Mods page read folders outside the Workshop folder; presets now take numeric ids only.
- Starting, stopping or restarting another server from the Dashboard's server list, and the Scheduler's Restart now, have the same rate limit as the active server's buttons.
- **Steam branch list:** another website open in the operator's browser can no longer make the panel save and run a SteamCMD folder of its choosing while panel logins are off.
- **Steam branch names:** Install and Update accept only a real branch name (letters, digits, dots, dashes, underscores), so nothing else reaches SteamCMD's command line.
- **Server config folder:** a config folder on a Windows network share outside the server's data folder is refused before the panel touches it, so saving one no longer signs the panel's account in to that host.
- **Server scan folder:** Scan for servers refuses a Windows network share before touching it, as server detection already did.
- **Panel data folder:** it can no longer be moved into the panel's program folder or the web client it serves, or (on Windows) onto a network share, which could expose the panel's secrets.
- **Zomboid data folders:** on Windows a server's data folder can no longer be a network share, which made the panel's account sign in to that host; map the share to a drive letter instead.
- **Windows secret files:** `jwt.secret`, `db.json`, its backups and the other `.secret` files are now readable only by the account that runs the panel, SYSTEM and Administrators, not by every account on the PC.
- **Diagnostics Java check:** no longer runs Java from an install folder inside a Steam Workshop download folder or on a network share that was saved before those folders were refused.
- **Map Cleanup paths on Windows:** a typed custom path can no longer name a network share or device path (unless it is a server's data folder), which made the panel's Windows account sign in to that host.
- **Map Cleanup with the game outside the panel's container:** deleting chunks now also refuses while the server's container runs or RCON still answers, as restore and wipe do.
- **Map Cleanup vehicles:** a chunk whose file couldn't be deleted now keeps its vehicles in vehicles.db.
- **PanelBridge commands can't stall the game server:** the panel refuses command data over 64 KB (512 KB for a character import) or nested more than 32 levels, and PanelBridge reads each command in linear time; one request used to freeze the server for minutes.
- **Bridge command history stays small:** db.json keeps at most 4 KB of each command's data, so a huge or deeply nested command can no longer bloat it or stop the panel from saving.
- **Character import:** PanelBridge stops trying an item type that doesn't exist, and the panel refuses more than 2000 items or an item type that isn't a plain name, so an import file can't stall the game server.
- **Event sequences:** a General or Admin chat step and a noise step need the "Endanger or impersonate a player" permission, like the same actions on their own.
- **World sounds:** a sound played from the World Map or Events page keeps its radius to 10-500 and volume to 1-500, as noises already did; a huge radius froze every connected player's game.
- **PanelBridge over SFTP:** the 16 MB download limit now applies to the transfer itself, not only to the size the remote host reports, so a hostile host can no longer fill the panel's disk.
- **PanelBridge folder files:** the panel no longer follows a link or reads past 16 MB in the bridge folder (inbox cursor and Find Bridge scan included), so a game server account that differs from the panel's can't make it empty or overwrite another file, or run it out of memory.
- **World Map vehicles:** concurrent requests share one read of vehicles.db and an unchanged file is not read again, so map refreshes can't run the panel out of memory.
- **Map Cleanup** removes vehicles in one pass over vehicles.db instead of one per chunk, so a large cleanup no longer freezes the panel.
- **vehicles.db and chunk backups** never follow a link planted in the save folder and only write to new files.
- A vehicles.db or server database with a crafted schema is refused instead of hanging the panel.
- A special file in place of vehicles.db or the server database can no longer tie up the panel's file threads.
- **Map Cleanup** won't remove vehicles while vehicles.db has an unfinished transaction from an unclean stop, which the game would otherwise play back over the cleaned file.
- A failed vehicles.db rewrite no longer leaves a full-size temp file in the save folder, and a successful one is flushed to disk first.

## [2026.10.1] - 2026-10-26

### Added

- **Download server-console.txt from the Console page:** the Server Log tab downloads the game's console log on its own, with the same secrets redacted as in the support bundle, instead of the whole bundle.

### Fixed

- **Mods: the Installed update count matches its list:** an update on a tracked Workshop item that is not in the server config (Deactivated) was counted in the status bar, the Installed badge, the "Updates only" chip (which then listed nothing), the Mod Manager nav badge and the Dashboard.
- **A restart no longer leaves the server down when a Steam install or update holds its relaunch (#269):** it waits up to 15 minutes for the operation to finish, then starts the server, the update check's read-only version lookup no longer holds a start at all, and the mod checker retries a server a failed restart left stopped instead of taking it for offline on purpose.
- **Restart if it goes down: two servers that go down together both come back:** the second one's restart was refused while the first one's ran and it was left down; it now waits for the panel to be free, and a server unticked during the wait stays down.
- **Servers run by a Docker container show their real state on the Dashboard's list:** the process scan can't see a game in another container, so such a server always read as stopped, offered no Stop (Stop answered "already stopped") and was never noticed going down; Docker's answer is used now, as for the active server.
- **Play time isn't counted on a stopped server that shares an RCON port:** the server that was running answered on that port, so its players were recorded on the stopped one too and shown in its row on the Dashboard's list.
- **Servers that share an install are restarted for mod updates too:** once another server's restart downloaded an update into the shared Workshop folder, a server still running the old version looked up to date and was never restarted; a mod published after the server started now counts as behind.
- **Scheduled backups of several servers no longer fail when a restart begins part-way:** a restart that started while one server was being backed up made the next servers' backups fail with "A server restart is in progress"; they now wait for it to finish.
- **Restart if it goes down leaves a server stopped with `quit` from the panel alone:** a `quit` typed in the Console or run by a scheduled task was taken for a crash, so the server was started again 15 seconds later.
- **Stop and Force stop during a Discord /restart:** they were refused for the whole countdown and restart ("A 'discord-restart' operation is already in progress"); they now cancel it, as for a restart started from the panel.
- **Backup retention for every scheduled server:** the scheduled backup of a server other than the active one never deleted its old backups (it looked in the active server's folder), so they piled up past the backup count until the disk filled.
- **Automatic game update when process detection fails mid-stop:** the update was abandoned with the server already shut down, and nothing started it again; like a restart, it now checks the RCON port and the console log, and goes on when they show the server stopped.
- **Start refused for good after a reboot during a Steam update:** a SteamCMD run recorded before the machine restarted could match an unrelated process that reused its pid, and Start, Restart and Steam operations on that folder stayed refused; such a record is now cleared at panel start.
- **Restart on crash after a cancelled restart:** a restart cancelled during its countdown, or called off by a failed save, left its "restart" mark behind, so the next crash was taken for that restart and the server was not brought back.
- **Mods: "on server" in the status bar counts the Installed list:** it counted Deactivated items too (tracked, but not in WorkshopItems=), e.g. 431 on server over 415 in the config.
- **A mod-update restart waiting for players no longer restarts another server:** after a switch of the active server it counted that server's players and restarted it; it now waits for the server the update is for to be active again.
- **Auto-restart on mod updates works per server:** a mod update already restarted for on one server was skipped as "already processed" on the next server made active, which never restarted for it.
- **Mods: applying a preset keeps Map= in step:** the maps of Workshop items the preset drops leave Map= and those of items it adds go in; Map= used to stay as it was.
- **Mods: Enable group adds the maps of a Workshop item it adds to Map=:** a map mod of the group loaded without its map.
- **Mods: removing or deleting an old Workshop item keeps its re-upload loading:** a mod id or map that an item still in WorkshopItems= ships too stays in Mods= and Map= (Remove, Deactivated's Delete from tracking, Delete from disk).

### Changed

- **Versions are dated, not numbered:** releases move from SemVer (`1.6.0`) to `YYYY.MM.N` (year, month, and the release number within that month), so this release is `2026.10.1`. `release.ps1` works out the next version itself and no longer takes `-Bump`. The PanelBridge mod keeps its own SemVer.

## [1.6.0] - 2026-10-23

### Fixed

- **Release builds for a tag with no release yet:** the release workflow's check of an existing release read GitHub's 404 reply as the release's commit and failed, instead of going on to create the release.
- **Players: one request per list switch:** a click on the Banned or Whitelist tab read that list twice, because the tab switches on focus and again on mousedown. It reads it once now, and the whitelist race test runs on CI again.
- **Scheduled backups of a world with hundreds of thousands of files no longer run the panel out of memory (#259):** the backup zip kept an object in memory for every file until it was finished, so a 3.6 GB world of ~870,000 files reached Node's 4 GB limit, crashed the panel and, in the all-in-one image, the game server with it. The zip's file index is now written to disk as the backup runs, so memory stays flat however many files the world has.

### Added

- **Automatic minimum memory:** a server's minimum memory can be 0, which starts it without `-Xms`; the JVM starts small and gives back memory it isn't using, where it never goes below a set minimum. A 0 saved before was read as 4 GB.
- **Choose which servers start with the panel:** Settings › Connection lists each local server under the auto-start switch, and the Dashboard's checkbox adds or removes the active one. It used to start only whichever server was active; a setting saved before keeps doing that until you choose. With a single local server the switch stands alone, as before.
- **Every server on the Dashboard:** with two servers or more, installed or linked, a Servers list shows each one's state, uptime, players and game port, with its auto-start checkbox and a button to show it on the Dashboard, without switching first. It scrolls when there are many, the active server first. The sidebar's server switcher marks which local servers are running.
- **Start, stop and restart any server from the Dashboard's list:** the servers other than the active one get Start, or Stop and Restart, in their row, with the Dashboard's own rules: the world is saved before a stop, a stop that never finishes is forced after a minute, and a restart warns players 5 minutes ahead. The active server keeps its own controls. My Servers' Start and Stop reach another local server the same way, without making it the active one.
- **Restart if it goes down:** a checkbox per server (on the Dashboard's list, or beside auto-start with one server) has the panel start that server again when it stops without the panel asking, such as a crash or `/quit` in the game. It waits 15 seconds, and leaves a server down after 3 restarts in 30 minutes.
- **The panel watches every server, not only the active one:** a server other than the active one that stops on its own is recorded in its server events, and the Dashboard's list updates at once when any server starts or stops.
- **Mods and game updates on every server:** the Dashboard's list of servers marks a server other than the active one whose Workshop mods are behind Steam (the ones its `.ini` lists) or whose game build is behind its branch. With the mod update restart on, a running server with mods behind is restarted to load them, once per set of updates, with the same warning to its players.
- **Memory and disk per server:** each running server's RAM is on the Dashboard's list, with the total against what the machine (or its container) has, and a server whose data folder's disk is filling up is marked.
- **Servers that start together:** Settings › Connection and the Dashboard warn when the servers chosen to start with the panel may use more heap together than the machine has, or share game or RCON ports, and a new wait between servers spaces their launches so the worlds don't all load at once.
- **Scheduled backups of every server:** each server's row on the Dashboard shows its last backup and a Scheduled backup checkbox; the schedule backs up every server checked, one after another, each in its own folder. Until one is checked it backs up the active server alone, as before. Schedule History records each backup, and each restart, under its own server. With two servers or more, the Backups page lists them on the schedule card too.
- **Play time on every server:** sessions and play time are recorded for the servers other than the active one too, from who is on every minute, for the Players page once that server is the active one.
- **Waiting for RCON no longer blocks the other servers:** once a started server's process is up, the 1-3 minutes the panel waits for its RCON hold that server only, so the others can be started, stopped and restarted meanwhile. Switching the active server and a second restart still wait.
- **Why a control is unavailable:** Start, Stop, Restart and Force stop on the Dashboard, on its list of servers and on My Servers say what is in progress (for example "Stop of LNK-OUTBREAK in progress.") instead of failing with "already in progress" when clicked, and a click that races it gets the same reason.

## [1.5.2] - 2026-10-21

### Fixed

- **Windows server detection, root cause:** the panel started one PowerShell check per caller (up to 57 a minute) and on a busy PC they starved each other until every check timed out; checks now share one run, so at most one runs at a time.

## [1.5.1] - 2026-10-21

### Fixed

- **Windows server detection on slow PCs:** the process check asks Windows only for Java and Zomboid processes, waits longer after a timeout, and logs why it failed; on some PCs every check timed out, so Start stayed disabled and an auto-restart left the server stopped.
- **Start and restart when Windows process detection fails:** a closed RCON port plus the game log's shutdown lines now count as proof the server stopped, Start offers "Start anyway" when nothing can tell, and Problems found explains the failing check.

## [1.5.0] - 2026-10-20

### Security

- **SFTP password bound to its host:** the saved PanelBridge SFTP password is only used with the saved host, port and username; testing or saving another target asks for its password.
- **Server .ini RCON and port keys:** a control character in front of RCONPassword, RCONPort, DefaultPort, UDPPort or UPnP no longer gets past the server.configure check in the raw editor, backup restore or template apply.
- **Workshop map folder names:** a map folder whose name holds a line break, ";", "=" or a control character is no longer written to Map=, where it could add other server .ini lines.
- **Character import:** a skill level outside 0 to 10 is refused, and PanelBridge clamps levels and item numbers, so an import file can no longer freeze the game server.
- **Docker memory reading:** the dashboard reads memory only from a container labelled for panel management, like the Docker page, its logs and its actions.
- **Support bundle:** the recent panel log lines in in-memory-log-buffer.json are redacted like combined.log.
- **Demo site deploy:** the client build that publishes the demo runs without a write token; a separate job with no npm code publishes it.
- **Docker `:latest` is the newest release:** main-branch builds now publish `:main`/`:edge` only; dependency updates wait 7 days, only npm patch/minor updates auto-merge, and release builds and images install exactly what the lockfiles pin.
- **Steam Sync extension:** sends the panel password and Steam cookies over plain HTTP only to a panel on your own network (or one address you explicitly allow); anything else needs HTTPS, and a URL typed without a scheme defaults to HTTPS.
- **Docker images:** base images are pinned by digest and the all-in-one image takes Node.js from the official Node image instead of running NodeSource's setup script as root.
- **All-in-one installer:** the install command now fetches `bootstrap.sh` from the latest release (attached to it and listed in `checksums.txt`) instead of `main`, and the `.env` holding the updater token is created owner-only.
- **PanelBridge ignores client commands:** the server-side bridge no longer stores the unused teleport acknowledgement any connected player could send.
- **PanelBridge Workshop download check:** Settings › PanelBridge warns when the Workshop item a server downloaded holds server Lua other than the published file for its version.
- **Character import recovery copies:** the panel keeps the newest ones per player (as many as the auto-export keeps, else 5) instead of one more on every import, forever.
- **Diagnostics log downloads:** only the listed .log files can be downloaded, and the logs folder can no longer be set to the data or program folder (it exposed the panel's secrets to diagnostics roles).
- **Backup "View snapshot":** a snapshot larger than 1 MB is refused instead of being inflated into memory (a small uploaded zip could take hundreds of MB).
- **Backup restore and upload disk use:** a restore stops when an archive inflates past the sizes it records or would nearly fill the disk, and an upload is refused when it would leave less than 1 GB free.
- **Mod conflict scan:** a crafted Workshop file can no longer freeze the panel for minutes while its clothing, translation, script or Lua definitions are read.
- **Mod conflict file comparison:** it no longer follows a symlink or junction out of a mod's media folder (the scan already refused them).
- **PanelBridge files on the panel's machine:** status, result and queue files over 16 MB are no longer read into memory (the SFTP transport already refused them); an oversized result is skipped instead of stalling the queue.
- **Hostile Workshop mods can no longer freeze the panel:** a mod.info, Workshop description or console line built to make text matching slow is now read in milliseconds (panel start, update checks, diagnostics, Console page).
- **Per-player data is bounded:** playtime stats (5,000 players per server), cached character sheets (5,000 / 256 MB per server) and login auto-export folders (2,000 players) now drop the longest-unseen entries instead of growing with every new name that joins; auto-export rotation no longer deletes pre-import snapshots.
- **Server Finder address check:** only plain dotted-decimal IPv4 addresses are queried, so octal or other legacy spellings can no longer reach private addresses on Linux.
- **Less work for signed-out requests:** the Server Files save's large body is read only after sign-in, Socket.IO connection attempts are rate limited per address, and map tiles the map host doesn't have are remembered for 10 minutes instead of fetched again on every request.
- **In-game admin password hidden from logs:** the line where the game prints it on a world's first start is now redacted on the Console page for every role and in support bundles.
- **RCON connection changes:** a server's RCON host, port and password now need the Edit server configuration permission, a new host or port needs the password typed again, and the per-server RCON status is limited to roles that manage servers or run RCON.
- **Backups and the panel database:** only the backup setting decides whether a backup includes the panel database (a request can no longer add it), and the copy it includes leaves out password hashes, sessions and other secrets.
- **Templates:** a template can no longer carry the Discord token, UPnP, ports, Mods, WorkshopItems, Map, DoLuaChecksum or any other secret-like setting, and comparing a template with the server needs the Manage server templates permission.
- **Scheduled tasks:** changing the schedule or the target server of an enabled task now needs the permission its command needs (for example Start/stop for a restart task), not only Manage scheduled tasks.
- **Accounts and roles while logins are off:** accounts, roles, recovery codes and the sign-in key can no longer be changed while panel logins are turned off, so nothing added then outlives the setting.
- **Panel passwords:** a new password needs at least 10 characters, at most 72 bytes (the part the panel actually checks) and must not be one of the most common passwords; existing passwords keep working.
- **Reads open to every role:** saved vehicle positions on the World Map now need View player info, pinging the bridge needs a PanelBridge permission, and the RCON host and port (Dashboard, Servers, server status) are shown only to roles that run RCON, manage servers or edit the server configuration.

### Added

- **Smart load order (server):** the panel plans a big mod list's load order, Workshop and local mods alike (requirements, mod.info hints, Steam Required items, patches, pinned rules, group order and first/last placement), explains each move, checks the list for problems with one-click fixes, and suggests conflict winners.
- **Smart sort:** Auto-sort uses the server planner, shows every move with its reasons and confidence, can put libraries first and patches and translations last, and says what it could not do.
- **Mod health check:** a Health view (and a Dashboard alert) lists what stops mods from loading, with one-click fixes and "Fix all safe issues".
- **"Why is it here?" and pinned order:** each Load order row explains its place, "Always load after/before" rules can be pinned, and conflicts suggest a winner to apply in one click.
- **Mod kinds:** Library, Map, Patch, Translation... chips with a Kind filter, "Needed by N mods" and each item's Steam required items.
- **Mod Manager, mod groups:** group mods that must load in one fixed order (a vehicle pack's library, core, add-ons, then fixes, whoever made them) on the Load order tab; saving the load order keeps each group in order, "Apply group order" fixes a list that is already out of order, and a group can be exported and imported to share it with another admin.
- **Mod groups from the Load order list:** tick mods on the Load order tab and "Create group from selection" opens a new group with them, in load order.
- **Mod groups to organise big mod lists:** a group can have a colour and keep its mods together in the load order, be enabled or disabled in one step (mods another enabled group needs, and PanelBridge, stay on), and the panel suggests groups from shared libraries, multi-mod Workshop items and name prefixes; any Workshop item can carry a note.
- **Mod Manager, "Not enabled" filter:** a chip on Active on server lists only the workshop items that have a mod ID which is not enabled (the gap in "170 of 186 IDs enabled"); a server with no multi-ID items no longer opens an empty list behind the Multi-ID filter.
- **Load order the way the game sees it:** the Mods page data now includes loadModAfter=, loadModBefore= and incompatible= (read like Build 42 reads them), the order the server really loads, what keeps a mod from loading (an empty or spaced require= entry, a require= loop, a missing dependency) and every ordering rule for sorting.
- **Mod Manager, Groups view:** Active on server can list mods by group with Enable all / Disable all per group, every mod row has colour dots and "Add to group" (also for a selection), group blocks on the Load order tab move as one, and a group's conflict badge opens Conflicts filtered to it.
- **Group-aware Auto-sort:** Auto-sort keeps dependencies, each group's order, kept-together blocks and conflict winners, can put a group first or last, and shows why each mod moves before you apply it.
- **Mod list filters and sorting:** filter by group, note, update or missing dependency, sort by name, load order or last update; the panel remembers your chips, and updated mods link to their Workshop change notes.
- **Problems found (Diagnostics):** the server's latest log and the panel's errors read into grouped problems (Lua errors per mod, missing mods, Workshop, Steam, ports, RCON, memory, chunks, crashes), each with its fix and a "Fix all safe issues" with Undo.
- **Fix everything (Mods → Conflicts and Health):** one preview of the safe health fixes, the suggested conflict winners as pinned rules and the smart sort, with what is left afterwards; applies them in one run with a single Undo.

### Changed

- **Mod Manager layout:** one page header and section menu (Library, On the server, Tools) with the view in the URL, a search toolbar (press /), and mod lists that stay fast with 600+ mods.
- **Sidebar:** Panel Users, Roles & Permissions and Single Sign-On are no longer listed separately; they are the Access control tabs of Panel Settings, so there is one way to each.
- **World and player pages:** World Map, Events & Weather, Backups, Map Cleanup, Players, Leaderboard and Chat share one header, alert stack and save bar; each player action has one home, and links such as `/players?player=`, `/world-map?player=`, `/events?section=` and `/backups?panel=schedule` open the right view.
- **Settings, Diagnostics, Discord, sign-in and first-run setup:** one section rail with links that open the right tab, one save bar that asks before unsaved edits are lost, Settings › Backups points to World Backups instead of a second backup list, and Diagnostics' fixes open the Settings tab that holds them.
- **Scheduler redesign:** tasks read as plain schedules ("Every day at 06:00") with next and last run at a glance, one-click presets and Duplicate; the task dialog asks what to run first and previews the next runs instead of showing raw cron.

### Fixed

- **Connect RCON needs RCON permission:** the Dashboard no longer offers Connect RCON to roles that can't run RCON commands, which only got a permission error.
- **RCON input with Chinese input methods:** pressing Enter to pick a character no longer sends the half-typed command.
- **Public Servers needs install permission:** roles without "Install servers" no longer see a Public Servers entry that only opened a permission error.
- **Server Configuration raw editor after a server switch:** the raw editor now reloads the file after a server switch, Refresh or restore, so saving no longer writes the previous server's text over the new server's file.
- **Mod Settings after a server switch:** the tab now loads the new server's mod options instead of listing the previous server's.
- **Sandbox Save keeps Mod Settings edits:** saving the Sandbox tab now writes only the values you changed, so it no longer undoes a Mod Settings change made earlier in the same visit.
- **Mod Manager "Needs attention":** enabled mod IDs that are on no Workshop item on disk are listed again (and counted) under the filter.
- **Playtime across a server switch:** players online when you switch servers now have their session closed on the server they were playing on; before, their playtime was lost and they showed up on the new server's roster.
- **Login auto-exports kept:** a player's pre-import recovery copies no longer count toward the auto-export limit, so a login export is no longer deleted right after it is written, and recovery copies are never rotated out.
- **Player notes and activity ignore letter case:** "bob" now shows and edits the note saved for "Bob" instead of overwriting it from an empty box, and the activity filter finds a player whatever the case.
- **PanelBridge newer than the panel's:** a PanelBridge.lua in the game folder newer than the one the panel ships now reads "Newer than this panel's" instead of an "Update now" that never did anything.
- **World Map dialogs after a server switch:** an open Remove vehicle confirm, spawn-vehicle or custom-drop dialog now closes when the active server changes, so it can't act on the new server; the old server's airdrop markers are cleared too.
- **World Map player card stays live:** the selected player's HP, position and stats now follow the game (Heal shows the new HP), a player who logs off reads as offline with the actions turned off, and the cursor coordinates show whole squares instead of long decimals.
- **PanelBridge dialogs after a server switch:** an open delivery-switch or Lua-checksum dialog now closes (with a short notice) when the active server changes, instead of reopening by itself for the new server.
- **Character import recovery copy in Saved Exports:** the Import/Export dialog now reloads Saved Exports when it opens and after an import, so the pre-import copy it promises (and recent login exports) show up.
- **Update / Verify on an inactive server:** the branch picker now starts on that server's own branch (or public), not on the active server's.
- **Closing the Add mod dialog:** it now stops the SteamCMD download it started; a reopened dialog takes a new URL and no longer fills in with the old mod.
- **Workshop collection chip on the Mods page:** it now counts and syncs the mods on the server (WorkshopItems=), like Settings; a deactivated mod no longer reads as out of sync or gets pushed into the collection, and the count refreshes after a partial sync.
- **Saving the load order with conflicting mod groups:** the warning now names the groups instead of listing their internal IDs.
- **Unsaved load order kept:** Load order moves are no longer thrown away when the Mods page reloads (an update check, a restart, a mod removed) or by "Make X win", and Save no longer undoes mods enabled or disabled elsewhere meanwhile.
- **Mods page after a server switch:** an open Auto-sort proposal and the previous server's conflict scan are cleared, so the old server's mod list can no longer be applied and saved into the new one.
- **Mod conflict list:** added and removed lines in a file comparison are tinted again, and screen readers hear each conflict's severity in your language.
- **Support bundle logs:** accented and other non-English text no longer turns into "��" where the log is read in pieces.
- **Restart and Apply after a re-download:** after a failed update asked you to download it again, the button is enabled once the new download is ready.
- **Failed panel update download:** the Updates card no longer stays on "Downloading".
- **Panel update checksum:** an update check landing during a download no longer fails a valid download as corrupted or tampered with.
- **Waiting for the panel to restart:** the page now waits for the new panel process, so it no longer reloads onto the old one while it is still stopping, and an update that was rolled back is reported at once instead of "the panel isn't responding" after three minutes.
- **Untranslated messages:** Diagnostics fix results, the data-folder change confirmation, the update preflight blocker and the update-downloaded message now appear in your language.
- **All-in-one updater:** an update that fails before its download (an unwritable build folder) now reports "failed" instead of crashing the updater or staying "running", and two quick update requests no longer start two updates.
- **Docker health check on a custom port:** both images now check the port the panel really listens on (`PORT` or the port set in Settings) instead of always 3001, so such a panel no longer reads as unhealthy and the all-in-one updater no longer rolls back its updates.
- **Restoring a zip made by Windows PowerShell on a Linux panel:** backslash-separated archives (Compress-Archive) now restore into their world folder instead of failing with "no world save folder".
- **Restore of an archive without world files:** a backup whose server-named folder holds no world (only a readme, say) is refused instead of replacing the live world; a real world elsewhere in the archive is used instead.
- **Leftover upload temp files:** a backup upload cut off by a panel crash or restart no longer leaves its temporary file in the backups folder forever; the next backup removes it.
- **Mod added by URL not enabled after a reboot:** a mod the server does not have yet is now downloaded with SteamCMD when you add it, so its mod IDs are read from its files and written to Mods= with it; before, a mod whose description does not state its mod ID was only added to WorkshopItems=, so the server downloaded it after it had read Mods= and it stayed off.
- **Farming Speed description:** it now says higher is faster (2 = twice as fast) in every language; it used to say the opposite.
- **Servers sharing a game folder:** Delete files, Clear Folder, Update and Quick Setup now refuse while any server using the same game folder runs, and deleting a shared folder lists the other servers first; before, deleting a stopped server's files could wipe a running one's.
- **Restart during a mod download:** the server now starts again instead of staying down because a Workshop item was still downloading.
- **Install SteamCMD automatically:** with the path field left empty it now installs to the default folder instead of failing with "Invalid installation path".
- **Second Update click while an update runs:** it is refused without resetting the running update's Steam manifest.
- **Quick Setup UPnP switch:** it is now written to the new server's config (UPnP=) as the full install already did; it used to have no effect.
- **Setup wizard RCON host:** a server created by the wizard now gets the panel's RCON host (RCON_HOST in a two-container Docker setup) instead of always 127.0.0.1.
- **Discovered server without a config:** a found install whose save folder has no server .ini yet now says so and offers Review & Add, instead of an Add dialog with nothing to pick and a disabled button.
- **Adding a discovered server:** when only making it active fails, the panel now says it was added but is not active yet and refreshes the list, instead of "Failed to create server" (a retry then said it already exists).
- **Non-Latin chat and player names:** a Cyrillic, Chinese or other multi-byte character the game was still writing when the panel read the log no longer turns into garbled characters in chat relays and death notices.
- **Mod conflict scan follows what Build 42 loads:** it compares only common/ and the newest 42.x folder (not a B41 media/ or older version folders), and winners follow the order the server really loads, required mods first, including ones missing from Mods=.
- **Fewer false mod conflicts:** readme, license and Workshop art files, B41 .txt translations and script files that define the same things are no longer conflicts; a translation conflicts only on the same text key with a different value.
- **Missed mod conflicts now found:** a shared script file that drops another mod's items, an item or recipe redefined from another file, a Lua global redefined by another mod, and mods declared incompatible; a patch overriding the mod it require=s shows as intended.
- **Changing a user's role from an allowed remote origin:** the panel's CORS settings now allow PATCH, so that request's preflight no longer fails.
- **Editing the active server:** saving it no longer drops and reconnects RCON unless the RCON connection itself changed, and the reconnect warning is translated.
- **Panel Users for a role that only manages users:** the page loads the role list instead of showing an empty page.
- **SteamCMD detection:** detecting SteamCMD, which saves the folder it finds as the SteamCMD setting, now needs the Install & update permission instead of Run world events; the Update dialog uses the typed folder for other roles.
- **Run world events permission description:** it now also lists the alarm, gunshot and helicopter events, releasing safehouses, the live server console log and the game update check, in every language.
- **SSO link confirmation:** after you link a sign-in identity to a panel account, Settings › Users now says which address was linked; the message never appeared.
- **Single Sign-On edits kept across Settings tabs:** unsaved Single Sign-On fields no longer vanish when you open another Settings tab before saving.
- **Single Sign-On display name help:** it now shows the button text ("Continue with Keycloak") instead of a raw `{{name}}`.
- **Skip to content in the demo:** the keyboard skip link now moves to the page content instead of opening "Page Not Found".
- **Discord Start, Stop and Refresh keep your edits:** unsaved bot settings, event notifications and command permissions no longer snap back to the saved values when you start, stop or refresh the bot.
- **Switching servers without the permission:** for a role without servers.manage, the active-server menu now lists the other servers greyed out and says why, instead of ending in "Switch failed".
- **Manage roles link on Panel Users:** it is shown only to a role that can open Roles & Permissions; others were sent to the General tab.
- **Old panel addresses:** bookmarks such as `/serverconfig?tab=sandbox` or `/users` keep the rest of the address when they open the page's new home, and "Page Not Found" is in your language.
- **Phone menu in Arabic:** the navigation drawer now slides in from the right, next to the menu button, instead of from the left.
- **Confirmation dialogs dim the page again:** the page behind an "Are you sure?" dialog is darkened, primary buttons show their hover state, and the sidebar's connection notice has its coloured border.
- **PanelBridge read as offline for Moderators:** Players, Events & Weather, World Map and Leaderboard now see a running bridge for roles without a PanelBridge permission, so God mode, weather, the clock and the other bridge controls are no longer greyed out for them.
- **Admin chat that went out over RCON:** when the game's chat or PanelBridge isn't available and an admin or general chat message is sent over RCON, the Chat page now warns that every player saw it instead of saying "Visible only to admins in-game".
- **Map Cleanup keys and switches:** 1 and 2 switch the tool again instead of opening the Dashboard or Console (and losing the selection); after a server switch the new server's save opens, not the first one in the folder; "Save as default" is disabled with the reason for roles without Edit server configuration; the switches have names for screen readers.
- **Backups: a switch to include the panel database (without passwords):** World Backups › Schedule & retention can turn it on again; backups from the Dashboard and Diagnostics used to carry it, but since only this setting decides it was off on upgraded installs with no way to change it.
- **Backup download and Create Backup:** a refused or failed download now says why instead of doing nothing, and a double click on Create Backup no longer starts a second backup over the first.
- **Events & Weather RCON actions:** time speed, teleport and vehicle spawn are disabled with the reason for roles without Run RCON commands, instead of ending in a permission error.

## [1.4.17] - 2026-10-18

### Fixed

- **Stop and Force stop during a restart:** they now cancel the restart and turn the server off instead of being refused with "A 'restart' operation is already in progress"; a cancelled restart ends at once (countdown, save, stop, start or RCON wait) and starts nothing.
- **Sandbox labels match the game:** settings showing another setting's text (Stats Decrease and Endurance as food spoilage, Locked Houses as house alarms, Fish/Nature Abundance as farming, zombie Strength as the XP multiplier, half-English Animal Aging) now use the game's own wording in every language. Legacy Farming reads as farming speed (1 = Very Fast), and Spawn Zone Clear's options no longer run backwards.

## [1.4.16] - 2026-10-16

### Added

- **Leaderboard diagnostics now include a bounded, SteamID-redacted audit of kill-counter baselines, jumps, resets, deaths, and new lives, with totals before and after each recorded change.**

## [1.4.15] - 2026-10-15

### Fixed

- **Server Configuration raw editor:** duplicate tab-change events no longer trigger duplicate raw-file reloads.

## [1.4.14] - 2026-10-13

### Fixed

- **PZ Memory row reads "always full":** the dashboard now plots the game container's anonymous memory (heap and native -- the figure that predicts an OOM kill) instead of Docker's cache-inclusive usage. A game server mmaps gigabytes of textures and map files, so usage sat at 4-5 GB of a 6 GB limit while only ~1.5 GB was actually in use; page cache is reclaimed on demand and never gets a container killed. The Docker page still reports cache-inclusive usage, matching `docker stats`.
- **Docker updater stuck on a stalled download:** the updater now gives up on a silent or stalled release download (30 s connect, 60 s below 1 KB/s, 30 min total), so the next update is accepted instead of answered "already in progress" until its container is restarted.
- **Paused or crash-looping Docker game container:** it no longer reads as "running" (the dashboard says it is paused or restarting), Start on a paused container tells you to unpause it instead of "already running", and Stop works on both.
- **Docker update stopped the server for nothing:** the panel now checks that the update is still available and that the update controller is reachable, accepts its token and is idle before it saves and stops the game server, instead of leaving the server down after a refused update.
- **Docker container Start/Stop/Restart on the Servers page:** the page now waits up to 3 minutes for Docker (it gave up at 15 s and showed a failed toast while the stop was still running), so a heavy world no longer looks like a failure or invites a second click.
- **Restart Panel in the Docker image:** the panel now exits non-zero when restarted from the dashboard, so a container with `restart: on-failure` comes back instead of staying stopped.
- **Restart Panel on Windows:** the Start.bat window no longer closes after a plain restart (the panel exits for Start.bat to relaunch it instead of starting a copy of itself), so a later Restart and Apply has a supervisor to apply the update.
- **All-in-one Docker stop:** `docker stop`, a reboot, an image update or Restart Panel now saves and quits the running game servers first (up to 90 s) instead of killing them mid-run; Docker gets a 120 s stop timeout from the compose file.
- **PanelBridge updates from the Steam Workshop (#235):** a new bridge version now triggers the same warned auto-restart as any other mod update; Steam's public API never lists the bridge item, so the panel read its update time from the item's change notes instead.
- **Discord "Server Stopped/Started" after switching servers:** activating a different server no longer posts a false stop or start notice for it.
- **Discord join/leave flood after a restart:** restarting the panel or the PanelBridge, or switching servers, no longer posts a "joined"/"left" message for every player who was already online.
- **"Server Started" posted twice:** starting the server from the panel posts one Discord notice instead of two (the second used to arrive when RCON came up).
- **Discord /start on a remote server:** it now says the panel cannot start a remote server (like /restart and the Start button) instead of launching a local process from its settings.
- **Discord "Send test message" after a failure:** it now goes out even while the bot has paused posting to the channel after repeated errors, and a successful test (or saving another channel, server or token) resumes notifications at once instead of after up to 30 minutes.
- **Discord notifications with odd player names:** a name containing line breaks or a very long name can no longer add lines to, or fill, a join/death/leave message (names are flattened and cut at 64 characters).
- **Discord /players with link-like names:** a player named like a link ("[x](https://...)") is shown as plain text instead of a clickable link.
- **Discord setup saved a placeholder as the bot token:** saving the Discord settings with the token field left alone when no token was saved yet now asks for the token, instead of storing the word "KEEP_EXISTING" and trying to log in with it.
- **Discord slash commands re-registered on every save:** saving the Discord settings with the admin or mod role left empty no longer re-sends the slash commands to Discord each time.
- **Discord command permissions "failed" after saving:** if Discord is unreachable when the slash commands are updated, the save now succeeds and the page warns that the commands will update later, instead of reporting an error for tiers that were stored.
- **"Scheduled restart cancelled" with the event switched off:** the Discord cancellation notice now follows the Scheduled restart toggle instead of posting about a restart Discord was never told about.
- **Discord /kick reason and history:** the reply shows the reason the server actually received (accents are folded, unsupported characters dropped), and the kick now appears in the player action history like a kick from the Players page.
- **Discord settings saved but the bot could not reconnect:** changing the token or server ID now shows a warning with the reason when the bot fails to reconnect, instead of "saved successfully".
- **Discord event messages cut at 500 characters:** the template box stops at 500 characters, the length the server keeps, instead of silently dropping the rest on save.
- **Discord bot not coming up after a reboot:** when Discord or the network is unreachable as the panel starts, the bot now keeps retrying in the background (15 s up to 10 min) instead of staying down until you start it by hand; a bad token still isn't retried.
- **Switching to a server with no RCON password:** the panel no longer keeps talking to the previous server's RCON (kicks, bans, Stop and the player list went to the wrong server); it repoints and just stays disconnected until a password is set.
- **Old chat reposted after switching servers or saving the active server:** the log watcher no longer re-reads the whole current chat and death log from the top, so Discord, the Chat page and death notices don't repeat old messages.
- **Console log load:** opening the Console page no longer pulls the whole `server-console.txt` (hundreds of MB on an old server) in one go; the stream sends at most the last 256 KB and the pane keeps its 500 lines.
- **Console log that appears later:** if the game's log did not exist when you opened the Console page, the log pane now shows up as soon as the file is created instead of staying on "not found".
- **Console log after a game restart:** every open Console tab now resyncs when the game recreates its log, not just the first one to poll.
- **Stopping the server over RCON:** Stop no longer answers "failed" when the game closes the RCON connection as it shuts down, and a dropped RCON connection is now noticed (and retried) on the very command that hit it.
- **Passwords in the debug log:** an `adduser "name" "password"` run over RCON no longer shows the password in the panel's debug log lines (the reply and "command skipped" lines were not redacted).
- **Dashboard PZ memory:** the memory row now reads the active server's own game process (not the first Project Zomboid process on the machine), and a remote server, or one the panel can't see, shows no PZ memory row instead of the panel's own memory.
- **After switching or stopping a server:** the Dashboard telemetry no longer shows the previous server's last sample for up to a minute, the sidebar Players badge no longer keeps the old count after a stop or a switch, and the Chat page drops the previous server's messages.
- **Kill Player (PanelBridge update):** the Kill button now kills the player; it always failed with "not dead" (and had already removed godmode) because the bridge dropped the one argument the game needs.
- **Events Clock day (PanelBridge update):** the Clock card shows the real day of the month (it showed one less) and Set Time sets the day you typed (it set one more), including the 1st, which it used to refuse.
- **Frozen server on a damaged bridge file (PanelBridge update):** a truncated or hand-edited command or queue file in the bridge folder no longer hangs the game forever (and again after every restart); it is reported as unreadable.
- **Bridge memory growth (PanelBridge update):** the bridge forgets old command ids again; the list of already-run commands grew with every command until the server restarted.
- **Commands run after a timeout:** a bridge command that waited behind a long task is skipped once the panel has reported it timed out (it used to run 15-30 s later anyway, so a retry doubled hordes, airdrops and item gifts).
- **Templates hidden built-ins:** hiding a built-in template now shows it in the Hidden section (with its Restore button) right away instead of after a page reload.
- **Server Finder version filter:** "Clear all filters" now resets the version filter too, and a refresh that drops the filtered version falls back to all versions instead of leaving an empty list.
- **Leaderboard after a server switch:** the board now clears and reloads for the new server at once instead of showing the old server's players for up to 30 seconds, and a slow answer for the old server can no longer overwrite it.
- **Game clock edits reverted by the poll:** a picked hour, day or month on the Events page's Game clock now stays put until you apply it, instead of being reset to the game's time within 10 seconds.
- **Events Bridge tools without bridge.command:** roles without the permission (Technician, Moderator by default) no longer see the section or poll safehouse/faction lists into endless 403s with a permanent "could not refresh lists" message.
- **Server Config after switching to a never-started server:** the Server Settings, Spawn Points and Spawn Regions tabs now empty instead of showing the previous server's values (and saving them into the new server).
- **Server Config unsaved edits:** switching tabs or between Form and Raw with unsaved edits now asks first (raw edits used to be dropped silently), and the leave-page warning also covers raw Spawn Points and Spawn Regions edits.
- **RCON password ending in a space or tab:** a password pasted with a trailing blank is now refused when saving (the game trims the end of each server.ini line, so its password differed from the panel's and every RCON login failed).
- **Backups on a nearly full disk:** with a backup count of 1 the only backup is no longer deleted to make room for its replacement (the backup is refused for lack of space instead), so a failed new archive can never leave you with none.
- **RCON reconnect interval:** Settings, the API and the RCON service now all use 5-600 s (1-4 used to save fine but silently run at 5), and a never-saved interval shows and saves as the old 60 s instead of 5.
- **Mods= backslash prefixes:** adding a mod to the server no longer strips the `\` prefix from the other entries on the Mods= line (the game ignores it, but your file keeps it).

## [1.4.13] - 2026-10-11

### Added

- **Discord /leaderboard:** anyone in your Discord server can see the top 10 by kills, longest survival or deaths (who can use it is set under Commands, like /players).

### Fixed

- **Mod Manager ignored list (#232):** tick several ignored mods and remove them in one go, or clear the whole list from a toolbar above the list (it asks first); the per-row button is now called Un-ignore with a tooltip, and the trash tooltip says the entry stays on the list.
- **Dashboard memory of a Docker-managed server:** the PZ Memory row shows the game container's real memory use now (it used to show the panel's own memory, ~0.1 GB, because the game runs in its own container and the panel could not see its process).
- **Empty players bar:** the dashboard's players row fills its bar against MaxPlayers from the server's own INI now (`3 / 4` online), instead of rendering an empty track next to the count. The count itself now prefers the PanelBridge's live roster while its heartbeat is alive — the RCON-poll fallback froze at the last known roster through RCON outages (exactly the window in which players disconnect), so the row could keep showing the pre-outage count.
- **Similar server names:** a server called "Survival" no longer claims the running process of "Survival Hard", so Force Stop no longer kills both.
- **Backups of the wrong world:** when a server's own world folder is missing, a backup or restore no longer uses another server's folder in its place, and a server whose world folder is spelled a little differently is no longer refused a start.
- **PanelBridge with a spaced server name:** a server whose name has spaces (e.g. "AU-NZ Auckland PvE") now auto-connects to the bridge folder the mod actually creates, instead of never finding it.
- **Start scripts changed your values:** a data folder like "D:\Games (x86)\PZ Data" or an admin password like P@ss%w0rd!&x$y is now written to the start script exactly as saved (special characters used to be deleted, so the game used another folder or password); a double quote or line break in either is refused when saving.
- **Data folder with a trailing backslash:** "D:\Zomboid Data\" no longer breaks the game's -cachedir argument, and the panel stores and uses the folder without it.
- **Spaces around the server name:** Install and Quick Setup no longer create "MyServer .ini" and similar files when the name was typed with spaces around it.
- **Stopped server shown as running:** a `tail`/`less` on the server log or the start-server script is no longer mistaken for the server process, so Start and Stop act on the real Java server.
- **RCON log noise and cut-off replies:** the panel log no longer warns "Orphaned RCON response" for every RCON connection and every 30 s Servers-page check, and long replies such as `showoptions` are shown in full instead of cut at 4086 bytes.
- **Backups and times:** the hour keeps two digits in the languages that write it that way (German, French, Ukrainian, Portuguese, Chinese, Haitian Creole), so `20:00` is no longer followed by `8:00`.
- **Blocked browser storage:** the sidebar and the update banner no longer crash the whole panel in a browser that blocks site data; they just forget the collapsed state and dismissal between visits.
- **Live-updates notice:** the red "Live Updates Unavailable" box no longer flashes on every page load, and no longer stays on the public demo; it only appears once a connection has actually failed.
- **Reconnecting notice:** the first retry after a failed connection reads "Attempt 1/10" instead of "Attempt 0/10".
- **Connection messages:** the Reconnected and Connection Lost toasts and the connection-error details in the status popover are translated in every language instead of always English.
- **Public demo Leaderboard:** the demo shows a sample scoreboard (with a "Not read yet" row and the diagnostics line) instead of "Leaderboard unavailable".
- **Leaderboard in Arabic and other languages:** the table headers and number columns follow the reading direction, and the days unit after the best days is translated instead of always "d".
- **Scheduler timezone picker (Arabic):** the search icon and the dropdown arrow no longer overlap in right-to-left layouts.
- **Collapsed sidebar:** the icon rail has a Sign out button (with the signed-in name in its tooltip), so you can sign out without expanding the sidebar.
- **Discord /kick:** a long reason no longer makes the reply fail after the player was already kicked; the game and the reply both use the first 100 characters.
- **Discord command access:** a permission change saved while the bot was still registering its commands now reaches Discord instead of waiting for the next restart.
- **Leaderboard, accounts sharing a SteamID:** a split-screen guest or an alt account on the same Steam account gets its own row instead of adding the other account's kills every time the two switch or the minute sweep runs (PanelBridge update; rows that already merged keep their totals).
- **Player deaths on the same tile:** a second death on the same tile within 5 minutes (a fixed spawn tile) is no longer dropped from the Discord notice, the player history and the live death event.
- **RCON password with `$`:** `Pa$$w0rd` and similar are now written to the server's .ini exactly as typed (characters were lost or duplicated, so RCON login failed after every start).
- **RCON password with `=` or `;`:** a password with `=` or a line break is now refused (the game reads server.ini only up to the first `=`) instead of being saved as a different one than the game uses, and `;` is written as typed.
- **Raw editor, backup restore and saved configs:** changing the RCON password or the game/RCON ports there now needs the `server.configure` permission, as the structured editor already did.
- **Applying a saved config:** it no longer deletes your server's RCON password, server password and tokens.
- **Network and server errors:** "Unable to reach the server", request timeouts, the stock "not found / no permission / server unavailable" texts and the "Try again in N seconds" wait are translated in every language instead of always English.
- **Sign-in and first-run errors:** the wrong-password, blocked-origin and "could not create the admin account" messages are translated in every language instead of always English, and a login that times out says so instead of "check your password".
- **Show/hide-password buttons (Arabic):** the eye button in Setup, Settings and Server Setup no longer sits on top of the typed text in right-to-left layouts.
- **Restart Panel behind a proxy, in Docker or on HTTPS:** Restart Panel and Restart and Apply Update now wait for the panel at the address you are already on instead of `hostname:<saved port>`, so they no longer spin for three minutes and report a failure when the panel is back; only a real port change redirects to the new port.
- **Settings saved with warnings:** when the server could not reload part of a saved change (server manager, RCON or CORS), Settings now shows a warning listing it instead of a plain green "Settings Saved".
- **First-run setup that was already completed:** if an admin account already exists when you submit the setup form, the panel now moves on to the sign-in screen instead of leaving "Setup already completed. Use login instead." on a form with no way to log in.
- **Untranslated defaults:** the confirm dialog's "Are you sure?" title and buttons, the page-loading skeleton, the "frontend and backend versions do not match" screen and the Server Setup version descriptions are translated in every language instead of English.
- **Old bans missing from the activity log:** kicks, bans and access-level changes are now kept separately (up to 5000) from the connect, disconnect and death rows, so a busy server's join/leave traffic no longer pushes a ban out of the history within days.
- **Kick and ban reasons:** a reason such as "cheating [RDM]", "RDM / KOS" or one in another alphabet is no longer refused with "Invalid reason format"; it is shortened to what the game can carry (as the form already said), and the SteamID-ban note takes any text.
- **Players with a space at the start or end of their name:** Kick, Ban, Unban, Access Level and the other player actions now act on "Bob " or " Bob" exactly as listed instead of on the different account "Bob".
- **Player notes and tags after a reload:** the notes and tags you saved on the Players page show again after reloading the page (the notes tab was empty, so saving again replaced the stored note).
- **Player dialogs kept the last player's input:** after cancelling Teleport for one player, the next player's Teleport dialog no longer teleports the first one; Access Level no longer opens pre-set to the level just granted; the Voice Ban name and the character export (and its downloaded file name) follow the selected player.
- **Switching the active server on the Players page:** the selected player, the God mode / Invisible badges of a same-named player, the vitals, playtime, SteamID bans, whitelist and the activity log of the previous server are cleared (the open log reloads), and a slow answer for the old server can no longer overwrite the new server's data.
- **Map Cleanup, vehicles of a whole cell:** selecting a cell's top-left chunk with Delete vehicles on no longer deletes the vehicles of the cell's other chunks; the whole cell is cleared only when no chunk of it is left.
- **Map Cleanup, file names:** deleting chunks only accepts the file names the scan lists, so a role with Map Cleanup access can no longer delete players.db, vehicles.db or other save files.
- **Map Cleanup, live vehicles:** cancelling the force-delete dialog or a refused delete no longer removes the live vehicles; they are removed only after the chunks were deleted.
- **World map tiles stalling:** when the map service blocks its description files, tiles no longer wait up to 8 s for them on every request, and an expired map-build lookup no longer holds up every tile; the last known build is served while it refreshes in the background.
- **Scheduled restart of a remote server:** a restart task, the auto-restart job, the mod-update restart and Discord /restart no longer shut a remote server down and then fail to start it; they refuse up front, and a restart task can't be saved for a remote server.
- **False "Scheduled backup failing":** a scheduled backup tick that arrives while an earlier scheduled or a manual backup is still running is skipped instead of logged as a failed "Backup already in progress" (real failures still show).
- **Sidebar status dot:** a scheduled restart of a server that isn't the active one no longer turns the active server's dot (and Dashboard/Servers status) to "stopped"; the restart's status updates now name their server.
- **RESTART_WARNING_MINUTES=0:** the automatic restart countdown honours 0 (restart at once) instead of using 5, and a value above 60 is held to 60 with a log line.
- **Scheduler DST warnings:** zones that change the clock only around Ramadan (Africa/Casablanca) are now recognised as observing DST, and the spring-forward check is cached so starting with many schedules no longer spends a second or more on it.
- **Backup on a full disk:** a backup that fails part-way no longer leaves a truncated .zip, deletes your last good backup through retention or tells Discord "backup complete"; a locked final rename is retried.
- **Restore and wipe with the server in another container:** Restore Backup and Wipe now refuse while RCON shows the server up (or when its state cannot be checked) instead of trusting a process scan that cannot see another container.
- **Failed restore left a copy of the world behind:** when a restore fails part-way (disk full, write error) it now stops extracting and removes its staging folder, which used to be re-created and filled with the rest of the archive; leftover `.restore-staging-*` folders are cleaned up at start-up and before the next restore.
- **Backup taken before a restore or wipe is kept:** it is now named `pre-restore-…` / `pre-wipe-…` and the automatic backup limit no longer deletes it (the newest 3 are kept); with "Maximum Backups to Keep" at 1 the next scheduled backup used to delete the only copy of the replaced world.
- **Backups on a nearly full disk:** a backup, restore or pre-wipe backup is now refused up front with the sizes needed and free (instead of failing part-way and filling the disk the server saves to), and a backup that has reached its count first deletes the oldest backup it would delete anyway when that frees enough.
- **RCON auto-reconnect setting:** "Auto-reconnect" and "Reconnect interval" in Settings now work (they were saved but ignored and the panel always retried every 60 s); off stops the background retries, the interval is applied at once (5-600 s).
- **Editing a server undid UPnP:** saving the edit dialog (a rename, say) no longer rewrites UPnP in the server config from an old value or shows a "Warning" toast; only an actual UPnP change is applied.
- **Update Server dialog:** picking a branch no longer restarts the SteamCMD lookup, and typing the SteamCMD path no longer runs it on every keystroke or saves half-typed paths as the SteamCMD setting (only a folder that holds SteamCMD is saved).
- **Minimum memory above maximum:** adding or editing a server (and the legacy memory setting) now refuses a minimum above the maximum with a clear message, instead of saving a server whose start script the Java VM rejects.
- **Install wizard:** the memory sliders now show the saved values instead of always resetting to 4 and 8 GB, and the suggested RCON password is generated with the browser's secure random source.
- **Add Server when activation is busy:** if the new server was created but could not be made active right away (another action was running), the dialog now closes with a clear "added, not active yet" notice instead of reporting a failed add, so a retry no longer creates a duplicate; adding the same name in the same data folder twice is refused.
- **Mod IDs with `$` in them:** adding, removing or reordering mods no longer mangles the server .ini when a mod ID or map folder name contains `$&`, `$'` or `$$`.
- **Hand-edited Mods= lines:** a padded list such as `Mods=A; B;C ` no longer makes Remove, Disable or Delete silently do nothing for B and C, and the Collection Sync page reads a `WorkshopItems = ...` line with spaces around the `=` like every other page.
- **Mods with an all-digit ID:** adding, removing, deduplicating, deleting or syncing an unrelated mod no longer drops a mod whose ID is a number (such as 3519629457) from the Mods= line.
- **Which mod ID gets enabled:** Add mod and Sync Mod IDs now enable the ID the game really loads (the last `id=` line of the newest mod.info) instead of the first, and no longer list the other `id=` lines or older version folders as extra mods.
- **Conflict scanner, odd folder names:** a mod whose folder is not named after its ID or title is now scanned for conflicts instead of being skipped as inactive.
- **Missing-dependency resolver:** resolving the dependencies of a long mod list no longer re-reads every downloaded mod once per dependency (so the panel stays responsive), and a request with more than 200 dependencies is refused with a clear message.
- **Importing a collection keeps your backup:** importing or re-enabling many mods now writes the server .ini once (one backup of the config as it was before) instead of once per mod, which pushed the pre-import backup out of the 10 kept.
- **Importing mods that are not downloaded yet:** the import looks up their mod IDs on Steam like Add Mod does, and when an ID is still unknown it says the mod was added to WorkshopItems only (start the server to download it, then Sync Mod IDs) instead of "Restart the server to load the new mods".
- **Server name with spaces:** a running server whose name contains spaces is detected again, so the panel no longer shows it stopped and then refuses a second start with "RCON port already in use" (#223).

## [1.4.11] - 2026-10-10

### Changed

- **Leaderboard diagnostics:** the panel log and the support bundle now say how many leaderboard rows exist, which online players have none, and how many were never read.

## [1.4.10] - 2026-10-09

### Fixed

- **Zomboid data folder refused:** a data folder that also holds files or folders the panel does not know (beside Saves, Lua, db, Server...) is accepted again; v1.4.9 refused it with "the panel won't list or read it".

## [1.4.9] - 2026-10-08

### Security

- **Delegated account managers:** a role allowed to manage users or roles can no longer demote, delete or sign out an account, or narrow or delete a role, that holds more than it does; a helper could depose every admin.
- **Admin role:** a capability unticked in the built-in admin role can be ticked again; until now only a hand edit of db.json brought it back.
- **Recovery codes per admin:** a code now resets only the admin who generated it, and generating asks for the current password; older codes stop working, so generate new ones in Settings › Security.
- **Change password:** wrong current passwords now count like sign-in failures, 10 per 15 minutes, until you sign in again with your password; anyone holding a session could guess it about 3 times a second.
- **Sign-in during a password change:** a sign-in or refresh still in progress when the password is changed or reset no longer gets a session that survives it.
- **Sessions end:** a kept-signed-in session now ends 30 days after sign-in however often it is used, and a replaced refresh token used again signs that account out everywhere; a copied cookie used to work forever.
- **Sign out everywhere:** Settings › Security ends every session of your own account, and the Users page can sign another account out everywhere; before, only a password change or a new JWT secret could.
- **Several tabs at once:** tabs refreshing together take turns, and one that loses the race no longer clears the sign-in cookie they share, which could sign every tab out; a passing refresh failure no longer leaves a tab that looks signed in while every action fails.
- **Keep me signed in unticked:** you stay signed in while the browser is open, for up to 12 hours, instead of being signed out 15 minutes after sign-in.
- **Sign-out has to reach the panel:** if it doesn't, the tab stays signed in and offers Retry; on a shared PC the next person could open the panel as you.
- **Sign-out reaches every tab:** the browser's other panel tabs sign out too; they stayed usable for up to 15 minutes.
- **No silent account switch:** a tab whose session refresh comes back as another account reloads; it went on acting as that account under the old name.
- **Sign-in check at load:** an error from the panel or a proxy shows a Retry card, or the reason when the panel refuses this address; it showed the panel as if logins were off.
- **Recovery behind a same-host proxy:** a request carrying a proxy's headers no longer counts as coming from the panel host, so strangers can't see whether a reset-token file exists when `TRUST_PROXY` is unset.
- **SSO provider settings:** only admins can change the issuer, client, secret, redirect URI or plain-HTTP switch, and a discovery URL naming another issuer is refused; a settings-only role could sign in as an admin.
- **SSO links:** a link callback must come from the browser that started it, before that admin is signed out everywhere, and linking asks the provider for a fresh sign-in; a leaked link URL or the admin's own provider session could link the wrong identity.
- **SSO client secret:** Test Connection and a new issuer need that provider's own secret; the saved one could be sent to any issuer.
- **Linked SSO identities:** Users lists each account's links with an Unlink button that also signs the account out, and a new link names the address it linked.
- **SSO rate limits:** sign-in and linking have their own budgets and unknown callbacks stop before reaching the provider; one stranger could block SSO behind a shared address.
- **SSO discovery URLs:** if your issuer URL contains `/.well-known/`, run Test Connection after upgrading; one on a different host from the issuer it names is now refused, so enter the provider's issuer URL instead.
- **Sign-in cookie on other ports:** pages on another port of the panel's host or another LAN address no longer get cookie access to the API, so they can't read a sign-in token; origins in Remote Access or `CORS_ORIGINS` keep it.
- **Log flooding:** refused origins and unreadable request bodies count toward the rate limit, log once or not at all, and long paths and error messages are cut; strangers could push the sign-in history out of the logs.
- **Docker behind a proxy:** new `PANEL_BIND_ADDRESS` publishes port 3001 on one address (set `127.0.0.1` with `TRUST_PROXY`; a proxy in its own container joins the panel's Docker network first), and a hop-count `TRUST_PROXY` now warns at startup; Docker bypasses UFW, so anyone reaching 3001 could forge their address past the sign-in limits.
- **Live updates expire with the sign-in:** a live connection now closes when its 15-minute token runs out and the panel quietly reconnects with a fresh one; a stolen token kept the feed open until a restart.
- **No stack traces:** errors outside the API answer with a plain status text; the exe and script installs showed install paths to anyone.

### Added

- **Date format:** pick day/month/year, month/day/year or year-month-day in Settings › General › Appearance, for every date in the panel; Automatic now follows your browser's region too.

### Changed

- **Scheduler:** restart and broadcasts sit at the top, with one countdown choice and a preview of each message, the schedule right below, and the timezone and warning text together in one settings card.

### Fixed

- **Leaderboard missed players:** kills and days are now read for everyone online, not only while the Leaderboard page is open, and a death no longer loses kills.
- **Toggles on phones and tablets:** switches are pills again instead of big circles, and checkboxes keep their size, both still easy to tap.

## [1.4.8] - 2026-10-07

### Changed

- **Sidebar footer:** a tidier layout with a "Support me on Ko-fi" button; a pending panel update now shows as an amber version tag, and the live-updates notice opens its details and Retry on tap or keyboard.
- **Phones and tablets:** collapsing the sidebar on desktop no longer leaves the mobile menu stuck as an icon rail.

## [1.4.7] - 2026-10-07

### Fixed

- **Online Players closed the panel:** the exe now carries the SQLite engine inside it instead of a `sql-wasm.wasm` file the updater never shipped, and a SQLite engine that can't start no longer closes the panel.

## [1.4.6] - 2026-10-06

### Security

- **Live updates by role:** install progress, scans, PanelBridge status, deaths, the player list and chat reach only roles allowed to see them (#193, thanks @mrbean56).
- **SFTP host keys:** a remote server's key is pinned on first connect, and a changed key waits for your OK in Settings › PanelBridge (#193, thanks @mrbean56).
- **More from #193:** `?token=` works only on the mod-conflict stream, update checks are admin-only, plus safer restore staging, owner-only `.bat` scripts, HS256-only tokens and an optional updater checksum pin (#193, thanks @mrbean56).
- **Server folders confined:** data and config folders must be the game's own, checked on save and on use; a server-management role could read and write files anywhere on the host.
- **Remote servers:** backups, the console log and wipe no longer use a remote server's data folder on the panel's own computer.
- **Discord permissions:** changing the bot's token, server, roles, command tiers or chat relay needs the permissions the change unlocks, and a wipe keeps tiers the caller can't change.
- **Discord server scope:** commands, the chat relay and notifications work only in the configured Discord server; the Discord page lists channels the bot stopped posting to.
- **Disk exhaustion:** the public thumbnail and map-tile proxies no longer fetch or cache arbitrary items; anyone could fill the panel's disk.
- **Sign-in lockouts:** failed sign-ins pause only the sending address, and a browser that signed in before keeps its own count; strangers could lock an account out.
- **Reset tokens:** a hand-made token must be random hex from a documented command, common weak values are refused, and wrong guesses no longer delete the file.
- **Setup and DNS rebinding:** live connections wait for the first account, and with logins off the panel answers only its own addresses.
- **Host paths and secrets by role:** folders, launch commands, credentials and account names are hidden from roles that can't change them, error text included, and masked secrets no longer show their last 4 characters.
- **Linux service installer:** root never runs a file the panel's account can change; that account could gain root.
- **Forged deaths:** player deaths come from PanelBridge instead of the game log, which a crafted co-op name could forge.
- **PanelBridge leaderboard:** no longer kept in world-readable mod data keyed by SteamID.
- **Smaller fixes:** no status-scan process flood, no player-export collisions, no setup token in logs, no forged log lines, and backup or disk alerts only for roles that can act on them.
- **Power and water writes:** Events › Power and water writes SandboxVars.lua only into a config folder Server Config allows; a moderator could write into a refused one.
- **Update PanelBridge:** the bridge fixes ship in the mod; Workshop servers get them once the item is updated and the server restarts.

### Fixed

- **Stable installs the newest build:** Stable now asks Steam for the stable branch by name, so a folder once on 42.19 no longer stays there.
- **Leaderboard deaths:** the Deaths column now counts on dedicated servers.
- **Reset token file:** a token file written by PowerShell's `>` or `Out-File` now works, and the guide has a tested command per platform.
- **Console log:** a server with no data folder of its own finds its log, or the Console page says what to set.
- **Discord relay channel:** emptying the field now clears it.
- **World Map vehicles:** Repair, Set Fuel, Set Battery and the siren work again on Build 42, and Repair is the game's own admin repair (#199).
- **Vehicle alarm and hotwire:** Alarm On now leaves the alarm armed, and hotwiring unlocks the doors for connected players too.
- **SandboxVars corruption:** saving the Sandbox page no longer turns a mod table into a number, which stopped the server from starting (#197).
- **Sandbox settings undone on restart:** PanelBridge no longer creates a world `map_sand.bin`, and Server Config warns about an existing one and can move it aside (#197).

## [1.4.5] - 2026-10-05

### Security

- **Start commands are admin-only:** setting a server's start command or custom launcher now requires admin, is confined to the install folder, and is re-validated at launch; a non-admin with server-management rights could run any program on the host.
- **Role deletion can't escalate:** deleting a role can no longer move its members onto a role with capabilities the caller lacks (a role manager could make themselves admin), and editing, renaming or deleting a role now disconnects affected users' live sockets.
- **Windows folder picker:** the folder-picker endpoint no longer builds its PowerShell command from request text; a non-admin with install rights could run commands on a Windows host.

## [1.4.4] - 2026-10-04

### Security

- **Authentication bypass fixed:** an API path spelled in another letter case (`/API/...`) skipped the login check; config restores and edits on such paths also skipped their "server must be stopped" check (#193, thanks @mrbean56).

## [1.4.3] - 2026-10-02

### Fixed

- Windows: a restart no longer leaves the server down when the process scan can't read the exiting server or an unrelated java.exe (#190, thanks @djcyphers).
- A mod-update restart waiting for players is cancelled once the server is restarted any other way after the update was found, instead of restarting it a second time (#189, thanks @JeesusKrisostoomus).
- **Another server on a Windows or Linux host:** Server Setup proposes its own folders beside the active server's (`<name>` and `<name>_Data`) and warns when its data folder is another server's.
- Server Settings read server.ini as the game does and flag what it rejects or skips (`Public= true`, `PVP = true`, a line starting with `=` that voids the whole file); editing one writes a line the game reads (#182, thanks @p3x1187).

## [1.4.2] - 2026-10-02

### Added

- **Several PZ servers in the all-in-one container:** Server Setup puts extra servers on a new `pz-servers` volume with their own ports (UDP 16261-16270, `PZ_GAME_PORTS`) and data folder; rerun `bootstrap.sh` to add both (#183, thanks @Lynkes).
- Debug › Diagnostics warns about a leftover `natives/` folder from an older game build, or a `ProjectZomboid64.json` that loads it first.

### Fixed

- Linux: the panel's start script loads the game's current `linux64/` libraries before a leftover `natives/` folder, which crashed 42.21 servers during world saves (`UnsatisfiedLinkError`).
- A stuck server's failed Stop, Restart or update now says what to do next (Force stop, or the host for a remote server) and what it costs; Settings › Updates no longer calls it "Download Failed".
- Server Files: a .zip download asked for right after another one finished no longer fails now and then with "Too many uploads or downloads".
- Server Settings match Build 42.21 (ranges, defaults, new Show Coordinates option) and a save no longer adds Build 41 keys (#182, thanks @p3x1187).
- The panel refuses a start on a game port another running server uses, a Docker folder that isn't on a volume, and a Docker update while other servers run, and says why (#183).
- Haitian Creole counts no longer fall back to English when the system's default language has a "many" plural form (#183).

## [1.4.1] - 2026-09-30

### Added

- **Server Files:** browse, edit, upload, download and delete files in each server's game and Zomboid folders (local, Docker or SFTP), with a 7-day Trash; admin-only by default.
- **Character tab on the Players page:** skills and XP, traits, condition and a searchable inventory, live or last known, with "Worth a look" hints.

### Changed

- The old "Manage server files" permission is now called "Edit server config files"; the file manager has its own "Manage server files" permission.
- The Vitals tab is now part of the Character tab, which needs only "View player info".

### Fixed

- Dialogs and World Map's item and vehicle pickers keep long values and their buttons on screen (Templates preview, Custom item drop; thanks Sr. Renegade).
- Uploads to the panel, including world backups, are no longer cut off after 5 minutes on a slow connection.
- Players: Import character now shows in the player's activity log.
- PanelBridge over SFTP keeps syncing after the host's SFTP service restarts or stops answering, instead of stalling until the panel restarts.

### Security

- Dependency updates for Socket.IO's engine.io and brace-expansion denial-of-service advisories.

## [1.4.0] - 2026-09-28

### Added

- **Brazilian Portuguese (pt-BR):** the whole panel, using Project Zomboid's own pt-BR terms, plus a pt-BR in-game restart warning.
- **Server uptime** on the Dashboard and Servers cards, counting live from the real process start time.
- **Custom cron schedule for backups**, checked as you type, with the next run shown.
- **Load Order: Move to top / up / down / bottom** buttons on every row.
- **PanelBridge from the Steam Workshop (opt-in, Preview, #168):** pick per server in Settings > PanelBridge; it lets you turn `DoLuaChecksum` back on. Item [3809901056](https://steamcommunity.com/sharedfiles/filedetails/?id=3809901056), mod id `ZCPB`.
- **Safe switching:** the Workshop switch previews every change, backs up the ini and undoes everything if a step fails.
- **Maintainer tools** to build and publish the Workshop item (`npm run workshop:build`, `scripts/workshop/publish.mjs`).

### Changed

- The panel-installed PanelBridge is now updated before every server start, not only when the panel starts.
- PanelBridge runs only on dedicated servers and reports how it was loaded (panel-installed or Workshop).
- Settings > PanelBridge warns when a Workshop server is launched without Steam; such servers can't be switched to Workshop.
- The bridge version only changes when its Lua changes.
- Status API: `uptime` is `null` when unknown; responses add `startedAt` and `serverTime`.

### Removed

- The unused `/api/panel-bridge/install-local` and `/install-mod` endpoints.
- The panel-installed bridge no longer writes a client file or a root `mod.info` into the game folder.

### Fixed

- Start replaces Stop within seconds after a stop, and stopped remote servers no longer show as running.
- Auto-start and restarts always use the server's own start script and current passwords (#167).
- The Backups restore view now always finishes (#166).
- Scheduled backups that land on a restart run right after it instead of being skipped for good.
- Every dialog fits the window (Edit Server could not be scrolled).
- Mod Settings saves a list setting's last choice and no longer shifts its labels (#169, thanks @rmssantos).
- Events: game speed shows 1× at normal speed, and the step count shows its text instead of a raw key.
- Load Order: drags end cleanly and the list is locked while saving.
- Cron ranges that wrap past midnight (e.g. `0 22-2 * * *`) are accepted.
- Servers installed in a Steam library use their own Workshop folder, and mod update checks start once the first item downloads.
- `DoLuaChecksum`, `Mods=` and `WorkshopItems=` are read exactly like the game reads them.
- Diagnostics gives the right PanelBridge advice for both install methods, and its fix buttons open Settings > PanelBridge.
- Leaderboard labels all-time kills and total kills apart, with accents restored.
- A failed restart task is logged once, and a Dashboard Start waits for RCON once.

### Internal

- Dependency updates (#164, #165).

## [1.3.8] - 2026-09-20

### Added

- **A save-backed Leaderboard page now ranks survivors by days survived, current and all-time zombie kills, deaths, and favorite weapon.** PanelBridge collects lightweight telemetry in the world save, keeps offline survivors visible, and the page adds searchable rankings, podium highlights, live/offline presence, stale-data handling, and automatic refresh.
- **Haitian Creole now meets the sandbox translation readiness gate.** Its 733 sandbox labels retain the full key set, with 720 translated values and only numeric/game placeholders left unchanged, so Kreyòl is offered in the language picker again.

### Fixed

- **Weather command units are explicit and tested.** The RCON rain path converts its 0-1 client fraction to Project Zomboid's integer 1-100 `startrain` argument exactly once, while PanelBridge climate controls keep their 0-1 contract.

## [1.3.7] - 2026-09-18

### Added

- **The panel now tells a crash from a deliberate stop.** The server card and the Dashboard show why the server process ended: a stop or restart from the panel, an RCON `quit`, or a crash with its exit code or signal.
- **Scheduled Tasks show each task's next run time**, and the Scheduler shows scheduled-backup health: the last scheduled backup's result (with its reason on failure) and the next run.
- **Demoting a local server's last in-game admin now asks for confirmation**, naming the account, so nobody is left without full admin commands by accident.
- **Destructive commands typed in the Console ask first.** 19 commands verified against the game (`quit`, `banuser`, `banid`, `kickuser`, `setaccesslevel`, `changeoption`, `removezombies` and others) open a confirm dialog naming the command and the server; arguments are not echoed, so a typed password is never shown.
- **Workshop items that provide several mods now report the extra mod ids** when added or synced, instead of silently enabling only the first.
- **Playtime statistics are kept per server**; player notes stay shared across servers.

### Changed

- **The sidebar is regrouped by object: Dashboard, then SERVER, WORLD, USERS and PANEL.** Panel Users, Roles & Permissions and Single Sign-On now have menu entries, and Browse Public Servers sits under SERVER.
- **Settings pages say where you are.** The page title follows the active tab, and the header Save button is hidden on Users, Roles and SSO, which save on their own.
- **Settings > Bridge is split into collapsible sections** (Status & setup, Remote connection, Remote config & logs, Install & updates).
- **Auto-start now saves immediately from Settings**, the same as from the Dashboard.
- **Debug tabs are renamed** Checks & Fixes and Live Status, each with a one-line explanation.
- **SteamCMD self-heal runs in the background.** Install and Steam update respond at once and report progress and the outcome over the live connection, instead of timing out in the browser after 15 seconds and showing "Installation failed" while the work continued.
- **The Dashboard shows the age of the last update check**, and an unconfirmed force-stop reads as requested, not done.
- **Haitian Creole is hidden from the language picker** until its sandbox labels are translated (87% were still English). The translation files are kept.
- **Confirm dialogs and toasts name their target**: whitelist removals, player actions and server confirms say which player or server they act on.
- Disabled controls across Settings, Dashboard, Console, Events, Server Setup, Discord, Mods and Roles now show why they are disabled and match the permission the server actually checks.

### Removed

- The Console **Server Info** and **Get Memory** quick buttons: `serverinfo` and `getmemory` are not Project Zomboid commands.

### Fixed

**Game commands**

- **Start Rain intensity was 100x too weak**: the value was divided by 100 twice, so a 100% slider produced 1% rain.
- Lightning, Thunder, Alarm and Create Horde refusals from the game were reported as success; they are now shown as failures.
- Console broadcasts containing quotes or line breaks broke the game's parser while the panel said "Broadcast Sent"; messages are sanitized and a refusal keeps the draft.
- Kick/ban reasons are previewed exactly as the server will send them; RCON rejection replies for `banid`, `unbanid`, `addsteamid` and `removesteamid` are recognized; player rows are parsed exactly as the game emits them.
- `quit` is no longer reported as sent when the socket write failed; the Discord `/kick` reason reaches the game.

**Multiple servers**

- **Switching the active server no longer lets one server's data reach another.** Pages drop late responses from the previous server; writes built from the old server's data are refused (backups, mods, templates, console, events, players, settings, debug fixes).
- The Console refetches log, history and RCON status when switching between two configured servers, and RCON output is tagged per server.
- Per-server logs, Steam ban lists, player rosters, performance history, install and Steam update progress, and scheduled-task command logs are scoped to their own server.
- Backups are attributed to their owning server when profiles share a backups folder, and another server's backup can no longer be snapshotted or downloaded.
- Editing the active server's paths reloads the log tailer, so chat and death detection follow the new path.
- Save Current Config (Templates) closes if the active server changes while it is open.

**Scheduler, backups and lifecycle**

- One Schedule History row per restart outcome; refused auto-restarts, "already running" skips and failed restart-warning broadcasts are recorded; schedules in a daylight-saving spring-forward gap are flagged.
- A revoked Discord bot token stops the bot and says so.
- Backups are refused while a server restart is in progress; restarts of a stopped server use the managed start.
- systemd `deactivating` is no longer treated as stopped; provider activation is refused while the service is deactivating; unparseable Windows process scans fail closed; Windows uptime is recovered after a panel restart.
- A Docker panel self-update confirms the game server stopped first.

**Files and configuration**

- Server `.ini` rewrites keep the file's CRLF line endings (RCON, UPnP, network settings, mod saves, raw editor).
- Applying a template keeps a sandbox value's decimal format and matches nested keys only at an identifier boundary; re-saving a full template creates a new one instead of overwriting.
- 20 sandbox options and the rat-index bounds match Build 42 `SandboxOptions`, with a drift gate against the game jar.
- World Map tile floors are limited to the published Build 42 layers (-1..7) and Floor Up stops at the top floor; right-click coordinates match the game's square.
- Deleting mods from disk strips their map folders from `Map=`; chunk deletion reports failure when every deletion failed.
- The installed Steam branch is read from the manifest's MountedConfig; SteamCMD `ERROR!` output on exit code 0 now fails an install or update.

**Interface**

- Chat no longer hangs when no quick-message presets are saved, labels whisper/faction/safehouse/radio/shout lines, and sends general chat as the game's literal `Admin` (this also stops duplicated messages in non-English languages).
- In the raw config editor, Discard clears the Unsaved changes badge, and Discard stays usable while the server runs.
- A running server's status dot is green instead of the same grey as unknown.
- Coded errors are translated on Console, Debug, Mods, Map Cleanup, Backups and Roles instead of showing raw English.
- Dialogs that overflowed a phone-sized screen are capped so their buttons stay reachable; keyboard shortcuts are suppressed while a dialog is open.
- Missing translations filled for the story-chance "Always Tries" option and German Single Sign-On.

### Security

- OIDC sign-in now honours the account lockout that password sign-in enforces.
- Creating a server from discovery requires `servers.manage`, not the scan-only `servers.discover`.
- Symlinks are resolved before root-containment checks.
- User role changes are serialized with role edits to prevent an admin-lockout race.
- Export filename headers strip quotes; Discord notification values are markdown-escaped and capped at 2000 characters.

## [1.3.6] - 2026-09-17

### Fixed

- **Build 42 teleport actions now use the current `teleportplayer` and `teleportto` RCON commands**, and the Events target-player action no longer depends on the unrelated global target toggle.
- **PanelBridge no longer loses fast command results as orphaned responses** while the inbox write is completing; lifecycle status also refreshes immediately while final start/stop confirmation continues in the background.

## [1.3.5] - 2026-09-14

- **World Map POIs now use a compact direct-filter rail and distinct map markers.** Search results no longer cover the map for category browsing; all ten POI types have high-contrast pictograms, exact-location pointers, collision-aware labels, and separate hover and selected states.
- **Checking Workshop mods now communicates that it scans for updates without applying them.** The Mods page refreshes tracked status after a scan and opens Updates Only automatically when updates are found.
- **SSO configuration now rejects redirect URLs that cannot reach the panel callback.** Reverse-proxy path prefixes remain supported, while mistyped callback paths fail before they can lock users into a broken sign-in flow.
- **SSO account linking now rejects deleted or unknown local accounts before opening the identity provider**, instead of making an administrator finish sign-in and MFA before reporting a generic link failure.
- **OIDC callbacks now require an explicit login or link flow type**, so malformed flow cookies are rejected before token exchange or account resolution.

## [1.3.4] - 2026-09-14

- **Linux supervisor tests now run reliably on Windows.** The harness uses native Git Bash when available and stdin-based execution, avoiding WSL path conversion and temporary-directory locking that previously caused nine false failures in the full server suite.

## [1.3.3] - 2026-09-13

- **Google/SSO can now be linked to an existing local account from Users.** Local usernames remain punctuation-free; an administrator creates the account with a local username, then starts a verified provider flow with the new Link SSO action.
- **OIDC configuration and callback handling are hardened.** Unsafe or malformed issuer/redirect URLs, non-boolean transport flags, and scopes without `openid` are rejected; provider requests have bounded timeouts; link state expires and cannot fall back to login; callback linking is admin-authorized atomically and fails closed on malformed or duplicate identities.

## [1.3.2] - 2026-09-13

- **SteamCMD setup and updates now recover when SteamCMD is missing on Windows as well as Linux**, report the self-heal progress in the visible installation log, reject concurrent downloads safely, and avoid false Linux 503 responses caused by an unavailable Windows-only process probe.
- **Discord configuration changes are serialized against the running bot**, preventing overlapping config, webhook-event, or command-permission saves from racing with reconnects.
- **Translation fallback parameters now resolve correctly**, and 31 previously unmirrored fallback keys are present across all nine supported locales.
- **Support bundles now collect deeper and broader logs**, including nested PZ/install logs, SteamCMD logs, alternate server paths, additional log extensions, and per-root scan counts.
- **Support bundles now include sandbox-option diagnostics**, with PZ and PanelBridge versions, exception excerpts, triggering command counts, configured mods, and installed mod metadata for Build 42 compatibility investigations.

### Fixed

**PanelBridge / Project Zomboid Build 42**

- **Build 42 vehicle polling no longer attempts indexed access on Set-shaped Java collections**, eliminating the repeated RuntimeException spam that could hide vehicle state from the panel.
- **Java collection traversal is now iterator-first across players, inventory exports, utilities, zombies, safehouses, factions, catalogs, and sandbox options**, with honest failures when a collection cannot be read.
- **PanelBridge no longer reports fabricated zero counts or successful mutations when a collection read, verification read-back, or deferred utility scan fails.** Bulk vehicle removal now separates attempted work from confirmed removals.
- **PanelBridge result queues recover from reset or malformed state without reusing an existing outbox sequence.** Reader/writer open, write, and close failures are bounded and retryable, and expired commands are counted consistently.
- **Player-targeted actions now distinguish an unreadable online-player list from a genuinely offline player.** Faction creation and disbanding return explicit Build 42 API-limit errors instead of attempting nonexistent methods.

**Teleport synchronization**

- Added a bundled client-side PanelBridge companion. Server teleport requests now ask the client to apply the local position and acknowledge the result; the panel presents this as requested/unverified when client receipt cannot be synchronously proven.
- The installer now keeps the server Lua, client companion Lua, and `mod.info` manifest synchronized, repairing stale or missing companion files without rewriting an already-current server Lua file.

**SteamCMD / installer**

- Windows now self-heals a missing SteamCMD installation instead of failing immediately, matching the Linux path.
- Concurrent SteamCMD downloads are rejected before they can overwrite one another.
- The setup UI now shows SteamCMD self-heal progress when installation begins from a later setup step.
- Linux no longer reports a false 503 when a Windows-only process-state probe is unavailable.

**Discord**

- Configuration, webhook-event, and command-permission updates now serialize against the Discord bot singleton, preventing stale overlapping writes and reconnect races.

**Localization**

- Registered fallback keys with interpolation parameters now receive their values correctly instead of rendering unresolved placeholders.
- Missing fallback keys are mirrored across every supported locale and guarded by tests.

**Diagnostics**

- Support bundles now retain enough PZ, SteamCMD, and PanelBridge context to investigate sandbox-option exceptions and identify candidate mods without guessing.

## [1.3.1] - 2026-09-10

**TL;DR:**

- **Two admins editing roles at the same moment could permanently remove every user able to manage roles or accounts, with no way back in.** Fixed.
- **v1.3.0's RCON fix is now actually complete.** That release fixed one of four places the panel hardcoded an unreachable RCON address on the two-container Docker/Unraid topology; the other three (a fresh install, Quick Setup, and manually reconfiguring RCON) are fixed now too.
- **The native "Browse for folder" dialog on Windows could hang the request forever** if it lost focus or was simply left open.
- **A same-millisecond timing collision could make the panel misjudge which world backup was actually newest** — including which one automatic retention cleanup prunes as "old."
- **The Docker Start/Stop buttons could disappear for several seconds after a single dropped status check, and World Map could go dark for a genuinely running server after one failed lookup** — both now hold their last known-good state through a momentary blip instead of reading it as confirmed-gone.
- **The chat/player-action log viewer could get stuck showing the previous game session's log after a restart**, and in one case would replay the same old messages over and over instead of settling on the new session.
- **An unattended nightly server update could hang forever with nobody watching** if SteamCMD itself stalled — the same stall-detection the manual Install/Update buttons already had was never wired into the automatic path.
- Smaller fixes: installing/updating SteamCMD could corrupt its own download if triggered twice at once; starting the Discord bot twice in close succession could double every relayed chat message; a diagnostics check for RCON command rejections has never appeared on the Diagnostics page, in any language, since it shipped; and several other panel screens showed untranslated English text regardless of your chosen language.

### Fixed

**Role & user management**

- **Two admins editing roles at the same moment could together strip every role of the ability to manage roles or manage user accounts — a permanent lockout with no recovery path.** Each edit checked "does at least one other role still grant this" against the state *before* either edit landed, so two edits that were each individually safe could combine into an unsafe one. Role changes are now serialized the same way user-account changes already were, so a second edit is checked against what the first one actually did, not against stale state.

**RCON**

- **Completes a fix v1.3.0 only did one quarter of.** v1.3.0's release notes said a hardcoded RCON address (the one our own official Unraid two-container template explicitly warns against) was fixed — but that was true only for servers added through "Find my server." A fresh install, Quick Setup, and manually reconfiguring a server's RCON connection all still wrote the same unreachable address on that exact topology, with no error anywhere. All four now agree.

**Docker / server status**

- **The Docker Start/Stop buttons could vanish from a server's card for several seconds after a single status request happened to fail**, even though the panel still had a perfectly good, only-slightly-stale answer about whether a container was there. They now keep showing what they last knew instead of reading one dropped request as "this container doesn't exist."
- **World Map's live player/vehicle tracking and bridge status could go dark for a server that was actually running fine**, and — unlike every other place this can happen — never recover on their own for the rest of the page visit. A single rejected "is there an active server" check was being read as a confirmed "no," which then forced every dependent signal (including bridge connection status) to the same wrong answer. It now keeps the last known state instead of asserting a negative it doesn't actually have.
- **The Players page could keep showing "bridge offline" long after the bridge had actually reconnected**, because it only ever checked bridge status once, when the page first loaded. It now re-checks on the same schedule every other page already uses. Separately, the brief window between "page loaded" and "first status check finished" could render as a confident "offline" instead of "checking" on the Players and Events pages and World Map's roster.
- On a slow or heavily loaded host, the server's shown running/stopped status could very rarely flip to a stale answer moments after you'd already gotten a correct one, if an old, slow status scan finished after a newer one. Fixed. RCON connection attempts also got a little more headroom against ordinary network jitter.

**SteamCMD / installer**

- **An unattended nightly server update could hang forever, with nobody watching, if the SteamCMD process itself stalled.** The manual Install and Update buttons already detected and reported a stalled SteamCMD; the automatic overnight path never had the same protection.
- **Installing or updating SteamCMD could corrupt its own download if triggered twice at once** — a double-click, or an automatic install/update starting while a manual download was already running. The second attempt is now refused with a clear message instead of silently overwriting the first one's file.
- **On Windows, the native "Browse for folder" dialog (used when picking an install path by hand) had no time limit at all.** If the dialog lost focus — a known quirk on Windows — or was simply left open, the request behind it hung forever with no way to recover except restarting the panel. It now times out the same way the equivalent Linux dialog already did.
- Hardened the discovery API against silently picking one server out of two or more real ones found at the same mount — the panel's own discovery screen already shows a picker whenever this happens, so this closes a gap in the underlying endpoint rather than changing anything you'd have seen.

**Panel updater**

- Hardened the in-app updater's download cleanup against a narrow, unreproduced race: retrying a failed download quickly enough could, in principle, let the previous attempt's own delayed cleanup delete the retry's file out from under it. Each download attempt now gets its own cleanup target instead of sharing one.

**Discord bot**

- **Starting the Discord bot twice in close succession — a double-click, or the panel automatically reconnecting after a settings save while a manual start was already underway — could connect it twice, doubling every relayed in-game chat message.** A second start attempt is now refused while one is already in progress, the same way a second SteamCMD download already was.

**Backups**

- **A same-millisecond timing collision — two backups landing in the exact same millisecond, which a fast or near-empty world can do — could make the panel misjudge which of two backups was actually newest.** For the panel's own internal settings-recovery backups, this meant the wrong one could be used to silently recover from a corrupted settings file. For your actual world backups, the same bug affects what the Backups page reports as most recent and which backups automatic retention cleanup prunes as "old" — a genuinely newer backup tied with an older one could be the one deleted. Fixed for both.

**Chat & player-action logs**

- **The chat/player-action log viewer could get stuck displaying the previous game session's log after a restart**, when two files' timestamps landed close enough together to tie at the filesystem's own resolution — in one case it would settle on the wrong file forever; in another, it alternated between replaying both files' entire contents over and over instead of settling at all. Both are fixed.
- **In one rare case — a backup/volume restore, a remount, or someone manually touching a log file while the panel keeps running — a stale, already-read log could be picked up as "new" and have its entire old content replayed into the chat/player-action log as if it had just happened.** Fixed.

**Diagnostics**

- **A diagnostics check for rejected RCON commands has never appeared on the Diagnostics page, in any language, since it shipped.** It was silently computing a real result and then being filtered out before anyone saw it, due to a mis-labeled internal category. It now shows up like every other check.
- **A mod-compatibility or crash-log check that merely timed out (a slow or unresponsive disk, for example) could report a confident "nothing wrong" instead of "couldn't tell."** These two checks now say plainly when they weren't able to finish.
- Diagnostics page section headings, and a handful of remaining untranslated strings on the Scheduler, Mod Settings, and PanelBridge connection-status screens, are now translated in every supported language instead of always showing English.
- Diagnostics' "Clear Stale Locks" action now refuses to run while a start, stop, restart, wipe, or other server-lifecycle action is already in progress, closing the same class of gap already closed for those actions.

**Build and deployment**

- Docker images now receive the release build SHA explicitly, avoiding noisy `git: not found` startup probes and keeping frontend/backend provenance metadata aligned in images without a `.git` checkout.
- The repository RCON maintenance helper now runs correctly under the repository's ESM package configuration.

**Login & account recovery**

- **Clicking "Lost password" on a slow connection, before the panel finished checking whether local or code-based recovery was available, could route you into attempting a local reset even if you already held a valid recovery token or code.** It now waits for that check to actually finish before deciding.

**Display ordering**

- A handful of file listings (activity feed, crash logs, PanelBridge SFTP logs, player data exports, config templates, and the panel updater's own log history) could show items in a different, meaningless order across restarts or platforms whenever two files' timestamps tied exactly. All now sort consistently. The one case that was more than cosmetic — the raw backup-file listing under Server Files — could show backups in a genuinely wrong order under the same kind of tie; it now sorts by each backup's own recorded time instead.

**Config files**

- Restoring a saved server config file (server.ini, SandboxVars, etc.) from a backup now goes through the same file-locking and atomic-write path every other config save on that page already uses, closing a narrow window where a restore could interleave badly with another save to the same file.

### Internal

- Extended test coverage and CI-gate reliability work across the log-tailer, config-backup, and diagnostics-translation fixes above, plus two Windows-specific test-only timing fixes (a shared test-teardown race, a client test asserting on an in-flight status transition) that had no effect on the running panel.
- Expanded Docker/Unraid troubleshooting documentation (`docs/install/docker.md`) to cover the RCON-host, Quick Setup, and discovery fixes above.
- A late RCON response arriving after its own command had already timed out is now logged instead of silently vanishing, matching how the PanelBridge connection already handled the identical case.
- Routine internal cleanup: three cases where a timer was left running instead of being cleared, and a renamed internal helper whose old name overstated what it actually does (it can't cancel the operation it wraps, only stop waiting on it).
- Added live-shaped Fengari regressions for iterator-only collections, queue-state corruption, client teleport IPC, installer payload parity, player lookup failures, and unverifiable action presentation.

## [1.3.0] - 2026-09-09

**TL;DR:**

- **The Docker/Unraid experience has been rebuilt end to end: the panel now finds your existing Project Zomboid server for you instead of asking you to type paths, and a serious bug that broke RCON forever for anyone following our own official Unraid template is fixed.**
- **Server Configuration → Mod Settings, and vehicle lookups, no longer time out on modded or high-population servers.**
- **The Sandbox tab now reads real min/max limits from your running server, and a sandbox value saved out of range can no longer permanently disable Save.**
- A handful of smaller fixes: the Backups page no longer says "Never" after a restart when real backups exist on disk, World Map's Heal/God buttons show the real error instead of a bare toast, and an in-app update can no longer show the wrong version in its own success message.

### Added

**Docker/Unraid onboarding**

- **The panel can now find your Project Zomboid server for you.** Instead of typing a path and hoping, it scans the common Docker/Unraid mount locations (including this project's own container layout and the popular community Unraid template's) and tells you in plain language what it found at each one — a complete server, files with no data, data with no files, a folder it can't read, or nothing mounted — so you can add the one that's ready with one click. This now runs every time you visit the Servers page, not only when you have no servers yet, and the Dashboard's "Quick Start" button now sends you here instead of always defaulting to the from-scratch install wizard.
- **If you run the official Unraid template with the panel and Project Zomboid in separate containers, you can now let the panel read your Docker socket** — an optional, off-by-default field in the template — so it automatically translates a path you can see on the host into the path it can see inside its own container, instead of you having to guess which side's path to type.
- **Installing Project Zomboid no longer requires typing the SteamCMD path by hand.** If you leave it blank, the panel now looks in the same places it already checks automatically, and inside our own all-in-one Docker image it already knows exactly where SteamCMD lives. You only need to type a path yourself if none of that finds it, and if so the panel now tells you exactly where it looked.

**Sandbox settings**

- **The Sandbox tab now reads the real minimum/maximum for every value from your running server**, instead of a table baked into the panel that goes stale whenever a game update changes the defaults. A new toggle in Settings lets you save a value outside that range anyway, for the rare case you know better than the game's own limits.

### Fixed

**Docker/Unraid (RCON)**

- **A server profile created through "Find my server" could look completely set up and still never connect, with no error anywhere.** If you followed our own official Unraid template with the panel and the game server in separate containers, the panel would find your install, your save data, and your settings file, correctly read the real RCON port and password out of it — and then hard-code the one RCON address our own template explicitly warns you never to use in that setup. Every step looked like it worked; no command from the panel ever reached the server. The panel now uses the RCON host you actually configured.

**PanelBridge / mod communication**

- **Server Configuration → Mod Settings could fail with "The request timed out. Check your connection and try again" even when your connection was fine.** On a heavily modded server, reading every sandbox option can legitimately take longer than the panel allowed for — and there turned out to be two separate, disagreeing internal deadlines (one in your browser, one on the panel's own server side), so raising only one changed nothing. Both are now raised together.
- **The same "no response from mod" timeout could also hit vehicle lookups on servers with a lot of vehicles**, for the same reason, and now gets the same longer allowance. Safehouse and faction lookups stay fast regardless of server size and were deliberately left unchanged.
- **World Map's Heal and God-mode buttons showed a bare, reasonless error whenever the connection to the game was down**, unlike every other button on that page. They now show the same real explanation the rest of the panel already gives.
- **The panel now tells you when your bridge mod is out of date or speaking a different protocol version than it expects**, including when you connect over remote/SFTP — previously this got no signal about it at all.

**Sandbox settings**

- **Once a sandbox value was saved outside its valid range, it could never be saved again — not even back to a valid value.** The panel's own range check, meant to stop you saving a bad value, was also blocking the fix. Fixed.

**Backups**

- **The Backups page could say "Last Backup: Never" right next to a correct, non-zero backup count, on every panel restart**, even with real backups already on disk. The displayed value only tracked backups made since the panel last started and never checked disk on its own. It now does.

**Scheduler & installer**

- **A scheduled restart's "another operation is already in progress" message now names the server it's actually about**, in the common case where it previously always read as a generic, unhelpful message.
- **Installing Project Zomboid, running Quick Setup, or updating SteamCMD for a server could start while a wipe, restore, or template apply was already running for that same server.** All three now wait for the same lock those operations already respect.
- **An in-app update could, in a rare timing case, report the wrong version number in its own "update complete" message** if a routine background update-check happened to land in the middle of a download. Fixed.

### Internal

- A failed bridge command, a missing thumbnail, and a client retry could each happen without leaving any line in the log files the panel's own documentation tells you to check when troubleshooting. All three now log.
- The i18n duplicate-string checker used in CI no longer flags plural forms that don't exist in English but are required in other languages, which had been failing CI on every commit.
- Routine dependency updates and error-code documentation cleanup.

## [1.2.21] - 2026-09-09

**TL;DR:**

- **If you are on v1.2.15 or older, in-app updating has been impossible - not unreliable, impossible - and this release fixes it.** Every attempt staged the download correctly, swapped correctly, and was then rejected by the new version and rolled back. Re-downloading could never help, because the file being rejected is written by the version you are updating *from*. (#149)

### Fixed

**Panel updater**

- **In-app updates from v1.2.15 or older always failed, every time, on every machine.** When an update is prepared, the running panel writes a small record of what it staged, and the incoming version reads it back before starting. v1.2.16 added a new required entry to that record but kept its version number unchanged - so the record written by v1.2.15 was structurally valid, correctly produced, and unconditionally rejected by everything after it. The update rolled back and the panel returned to the old version, with no way through: the record is regenerated by the old version on every attempt, so each retry reproduced the identical failure. Nothing the user did could affect the outcome, and the panel's own advice to re-download the update was guaranteed not to help.

  Records from older versions are now recognised and accepted, and newly written ones carry a correctly incremented version number so this cannot recur. **This fix lives in the incoming version, so it applies itself: updating to this release from an affected version now works.** (#149)

- **Integrity checking of the staged interface files is preserved for every version that has it.** The first attempt at the fix above keyed the check on the record's version number, which would have silently skipped verification for v1.2.16 through v1.2.20 - the majority of installs - because those versions also write the older version number. The check now runs whenever a checksum is present, so it is skipped only for records that genuinely never had one.


## [1.2.20] - 2026-09-09

**TL;DR:**

- **Two separate ways a Windows update could be thrown away after it had already worked.** In one, a perfectly good update was rolled back because the panel was simply already running; in the other, the swap succeeded and the panel then told you the downloaded file had vanished and to download it again - which never helped, because re-downloading produced the identical file. Both fixed (#149).
- A scheduled restart that actually failed - server unreachable, container restart failed, or another operation already in progress - could be recorded in Schedule History as "Completed successfully".
- The Backups page could show a confident "Off - no scheduled backups" before it had loaded, and let you click the toggle while showing it.
- Start, Stop and Force-stop on the Dashboard stopped looking busy the moment the request was accepted, rather than when the server actually finished.

### Fixed

**Panel updater (Windows)**

- **An update that applied correctly could be rolled back and lost because the panel was already running.** A single-instance lock refusal from the freshly-updated program was misread as "the new version failed to start", so the supervisor restored the old one - and since rolling back does not release the lock, the restored version hit exactly the same refusal. The result was a lost update *and* a panel that still would not start. The Windows launcher now checks the exit reason before deciding an update failed, matching what the Linux launcher already did.
- **After a failed update the panel said the prepared file "has disappeared - download the update again", which was wrong, and following that advice could never work.** The file was gone because it had been correctly installed and then correctly rolled back. Re-downloading the same version reproduces the same failure exactly, so this message sent people through the same 70 MB download over and over. The panel now explains what actually happened and no longer suggests re-downloading in this case; the "re-download" advice remains where it is genuinely correct, such as antivirus quarantine. (#149)
- **When an update fails, the panel's own startup output is now saved into the update log**, so the specific reason it refused to start is recorded rather than lost. This capture is limited to the update-apply window and bounded in size, so ordinary restarts are unaffected. The launcher also now records each step of the file swap as it happens, instead of only some of them - a log that was silent on success could not be used to tell "this step worked" from "this step never ran".
- **The panel reported "cause: unknown" for this failure while the real reason was written in its own update log.** That specific outcome had never been mapped to an explanation, so it fell through to "unknown". It is now reported as its own distinct cause, and the update log panel also includes the program's own error log, so the underlying reason is visible rather than merely referenced.

**Scheduler**

- **A scheduled restart that failed could be recorded as "Completed successfully" in Schedule History.** Only one specific failure was passed on; every other one - RCON unreachable, the process scan failing, a container restart failing, the old server never confirming it stopped, the new one never coming back, or another operation already holding the lock - was silently treated as success. In most cases the real failure was also recorded, so the history showed a genuine failure immediately followed by a false success, reading as though it had recovered on its own. In the "another operation already in progress" case there was no failure entry at all, only the false success.

**Honest reporting of unknown state**

- **The Backups page showed "Off" and "no scheduled backups" before it knew, and left the toggle clickable.** If the status could not be loaded, the page presented a confident answer that might be wrong and let you act on it. It now shows that the state is unknown and disables the toggle until it loads, matching what the equivalent control in Settings already did.
- **Start, Stop and Force-stop on the Dashboard cleared their busy state as soon as the request was accepted, not when the server actually reached the new state.** The buttons became clickable again - and Start reported success - while the server was still starting or stopping. They now wait for confirmation, and if the server does not reach the expected state in time they say so plainly instead of implying it worked.

### Internal

- Added regression tests covering the "we don't know yet" states shipped in 1.2.19 (the sidebar server indicator and the mod-conflict indicator), which had been fixed but not guarded against future changes.


## [1.2.19] - 2026-09-08

**TL;DR:**

- An update interrupted partway through (a reboot, antivirus, or a forced close) could delete the panel's only working copy of itself and then report it as untouched - leaving no way back except a manual reinstall.
- Applying a server config template could show no warning and stay clickable even while the target server was actually still running (Docker-managed or remote installs) - that safety check now works correctly there too.
- On a host running more than one server, several places could get a Docker-managed or remote server's running state wrong the same way - Manual Restart and Quick Broadcasts, the live performance chart, and checking a server before applying a template to it - all now share one correct check.
- SteamCMD reliability on Linux: a fresh install could fail on a sandboxing setting that has nothing to do with the game folder's own permissions (#147), and a panel crash mid-install could let the very next Start launch straight over a half-written install - both fixed.
- The panel updater could get stuck saying "an update is already in progress" forever after one failed restart, and clicking Download twice fast enough could corrupt the staged update file - both fixed, plus two smaller update-route reliability fixes.
- Automatic server updates warn connected players again right before the restart even if the original warning was missed, and the Dashboard now shows a live notice as one is scheduled and when it finishes, instead of nothing until you refresh.
- The panel's self-signed HTTPS certificate had no address information in it at all (Common Name only), and a cached one never regenerated even after the machine's own addresses changed (joining a VPN or Tailscale, for example) - both fixed, so a strict HTTPS client gets a certificate that actually covers the address it's connecting to.
- Linux: a single-instance lock refusal was misread as an ordinary crash and retried until giving up with the wrong explanation, an OpenRC Stop/Start could report success without ever issuing the command, and a hard-killed panel could leave an orphaned copy running underneath a freshly-started second one - all fixed, plus update rollback now triggers on any crash right after an update instead of only two narrow cases.
- A background cleanup step that runs on every panel start could delete a same-looking file it never created, and a rollback could abandon a staged update folder with nothing ever cleaning it up - both now scoped strictly to what the updater itself staged.
- On a host running more than one server, installing, quick-setting-up, Steam-updating, wiping, or deleting files could check or act on the wrong server, or race an in-progress SteamCMD operation - closed across all of those routes; the in-game PanelBridge companion mod could also stay silently pointed at the previous server after a switch.
- Manually clicking Retry (or a Refresh button) while a background auto-retry was already pending could silently stack a second attempt underneath it, across Servers, Mods, Players, Scheduler, and Server Config - fixed at all five sites.
- Calling the panel's internal "stop server" step with no arguments returned a confident success without checking or stopping anything, the same shape as the OpenRC bug above - the unused default that made this possible has been removed.

### Fixed

**Panel updater**

- **An update interrupted partway through (a reboot, antivirus, or a forced close) could delete the panel's only working copy of itself and then report it as untouched** - leaving no way back except a manual reinstall. The supervisor's own cleanup step now checks whether a working copy still exists before clearing out backups, and if something does still go wrong it names the exact file to rename back by hand instead of claiming nothing was touched.
- **A failed Windows Supervisor restart could leave the panel thinking an update was still in progress, forever** - every later restart attempt was wrongly rejected with "an update apply is already in progress," with no way back short of killing the process externally.
- **Clicking Download twice in quick succession could corrupt the staged update file** - both clicks could get past a guard that didn't actually take effect until after an async permissions check had already started.
- **A failure reading the panel's own update status could occasionally surface as a generic server error** instead of the same structured error every other update check already gives.
- **A Docker-managed server that got stopped to apply an update, which then failed, gave no indication the server had already been stopped** - it no longer tries to auto-restart on a failed apply (that risks launching over a corrupted install), and now says plainly that the server needs a manual restart. *(This specific message is covered by unit tests only - no Docker daemon was available to exercise it against a real container during this release's testing.)*
- **The updater's own startup cleanup could delete a file it never created**, if that file simply happened to share the naming pattern of an in-progress download - proven with a real example file before fixing it; the cleanup now only ever touches files this process staged itself.
- **A rollback could abandon a staged update folder on disk with nothing ever cleaning it up** - it's now swept automatically on the next panel start.
- **A hash-verification step that failed with no output at all was misdiagnosed as antivirus quarantine** - the two now report distinctly; a related preflight gap (whether the actual binary download host, not just the API host, is reachable) is now checked too, as is a silently-failed log-folder creation that used to leave a whole failed apply attempt with zero diagnostic trail.
- **Preflight only proved the install folder was writable, not that the live program file itself could be renamed** - a per-file restriction (matching what real antivirus-blocked installs look like) used to pass preflight cleanly and only surface mid-update, at the worst possible moment; it's now checked directly.
- **A database read failure blocking an update gave a raw technical error with no next step** - it now says plainly that restarting the panel will attempt its built-in recovery.
- **Windows update failures now log the real underlying error text for the remaining swap steps**, and an Access-Denied case no longer collapses into the generic "file in use" troubleshooting message.
- Update status now stays live end-to-end: a failed background check reaches the screen immediately instead of waiting for the next page load, a clean "no update available" result is no longer discarded as if nothing had been checked, and game-server (not just panel) update checks now remember why the last one failed.

*This release's updater fixes were verified end-to-end against a real GitHub release: a real ~87MB asset download, a real apply, a real respawn, with the on-disk binary hash confirmed changed - not just unit-tested in isolation.*

**HTTPS & certificates**

- **The panel's self-signed HTTPS certificate had no address information in it at all** - only a Common Name, which modern browsers ignore for hostname validation, so every connection showed the harsher "certificate not valid for this address" warning instead of the milder self-signed one, on every address including plain localhost.
- **A cached certificate was reused forever without checking it still covered the address actually being used** - one generated before an operator joined a VPN or Tailscale kept failing indefinitely even after the fix above shipped once. The panel now regenerates when a currently-used address is missing from the certificate, without regenerating (and invalidating an already-trusted certificate in the browser) just because an old address is no longer in use.

**Linux panel supervisor**

- **A single-instance lock refusal (another panel instance already running) was misread as an ordinary crash and retried until giving up, describing the wrong problem** - it's now recognized immediately and stopped cleanly, matching how Windows has always handled it.
- **OpenRC's Stop/Start shortcuts could report success and skip the actual command entirely if the underlying status check itself failed** (a missing binary, a permissions issue, a timeout) - a transient probe failure could tell an operator "Server is already stopped" without a stop ever being attempted.
- **A panel killed hard enough (SIGKILL, or a shutdown slow enough to time out) could leave its detached process running, and the next launch would start a second panel against the same data folder** - the panel now detects a still-alive previous instance on startup and reclaims it before proceeding, refusing to start (rather than running two at once) if the old process won't stop.
- **An update rollback on Linux only triggered for two specific error codes** - any other crash right after an update (an actual bug in the new release, for instance) exhausted the crash-loop retry budget against the same broken binary instead of rolling back to the known-good backup sitting right there; it's now presence-based, matching Windows.
- **A Linux crash-loop giving up after an update had no idea an update was even in progress** - it now names the exact backup files and manual recovery commands when one is still staged, instead of a generic failure message.

**Server status & actions**

- **The "Apply Config Template" button could stay enabled with no warning even while the target server was actually running, on Docker-managed or remote installs** - applying a template overwrites the live server config, and this safety check is now correct for those providers too.
- **Manual Restart and Quick Broadcasts on the Scheduler page could stay wrongly disabled on a Docker-managed or remote server that was genuinely running.**
- **The live performance chart's running/stopped signal, and checking whether a non-active server is running before applying a template to it, could get a Docker-managed or remote server's state wrong the same way** - all of these now share one correct, provider-aware check.
- **Confirming a Start or a Stop from the Servers page could read a stale cached flag instead of the server's real, current state** on a host running more than one server - a Stop could time out after 30 seconds reporting "not confirmed" on a server that had actually already stopped, and a Start could report success before the process had truly been observed running.
- **Installing, quick-setting-up, or Steam-updating a server could check whether a completely different server was running instead of the actual target** - all three routes now correctly resolve and check the server the operation is actually about.
- **Wiping a server's world or deleting its files did not check whether a SteamCMD install/update was still active for that install path** - could race a fresh install/update and touch files mid-write; both now refuse while one is active.
- **A failed Start, Stop, or Docker container action didn't refresh the panel's view of the server's real state**, sometimes leaving the status looking stale until the next manual refresh - it now refetches immediately.
- **A Docker container action route reported "Container is not managed by this panel" even when the real problem was Docker itself being unreachable** - the two are now told apart, so a transient Docker daemon hiccup doesn't send an operator to re-map a mapping that was never broken.
- **A stopped, still-in-progress, or unknown-state server could show as confidently "Stopped" or "Running" in three more places** - a non-active server's status badge, the moment right after clicking Start/Stop, and the sidebar's Active Server dot on every page - all three now correctly show "Unknown" instead of guessing.
- **Calling the panel's internal "stop server" step with no arguments returned a confident success without checking or stopping anything at all** - the unused default that made this possible has been removed; every real call site already passed the correct value explicitly.
- **The in-game PanelBridge companion mod's link could stay pointed at the previous server after switching the active server**, silently routing in-game commands (weather, player actions, world stats, safehouses, vehicles) to the wrong server - it now repoints itself on every switch, not only when the newly active server happens to have RCON configured.
- **A hard panel crash while players were online could leave their sessions dangling** instead of being closed properly - the third and last such exit path, after the two already covered.
- **An unscanned mod's conflict indicator could look visually identical to a confirmed-clean one** - it now only shows "clean" once a conflict scan has actually run for that mod.
- Manually clicking Retry (or a Refresh button) while a background auto-retry was already pending could silently stack a second attempt underneath it - fixed across Servers, Mods, Players, Scheduler, and Server Config (five sites total).
- 429 (rate-limited) responses now say when to try again instead of a generic "try again later" with no number.
- Login, account setup, and password reset now report errors through the same consistent path as the rest of the panel.

**Scheduler**

- **Re-enabling a previously-disabled scheduled task didn't re-check whether the caller still holds the permission its stored command needs** - editing a task's command, and manually running one, were already checked; toggling one back on was the one remaining way to arm a stored command without holding the right permission. Disabling a task, or editing it without touching enabled, remain unaffected.
- **Sub-hourly schedules in DST-observing timezones now show a warning** explaining the one occurrence a year that scheduling gap silently drops, instead of no warning at all.
- Manual reload/retry on the Scheduler page no longer stacks a duplicate attempt under an in-flight automatic one.

**SteamCMD & Steam installs**

- **A fresh Linux install could fail with "Missing file permissions" or "Missing configuration" no matter how the install folder's own permissions were set** - the real block was a sandboxing setting on SteamCMD's own separate config/cache folder, unrelated to the game install path; fixed with no new configuration needed (#147).
- **A panel crash while a Steam install or update was running could let the very next Start launch the game server directly over a half-written, still-in-progress install** - the panel now remembers an in-progress Steam operation even after a crash, not only while it was still running as a live process.

**Automatic server updates**

- **Connected players could go un-warned before an automatic update's restart if the original warning happened to be sent during a brief RCON disconnect** - the server now sends a second, immediate warning right before the actual restart regardless of what happened minutes earlier.
- **Leaving the Dashboard open through an entire automatic update gave no live signal at all** - no "restarting in N minutes," no notice when it finished, nothing until you navigated away and back. The panel now shows both live.

**Localization**

- **Arabic dashboard numbers could render in the wrong order** (e.g. "23.8/31.3 GB" shown as "31.3/23.8") for disk, memory, and swap usage - a right-to-left text-direction quirk, now isolated correctly.
- **Arabic, Ukrainian, Spanish, and French pages could show raw English words mixed into otherwise-translated, count-based text** (singular/plural minute and item counts) - the missing grammatical forms those languages need have been filled in.
- **The same Arabic number-order quirk also affected the Debug page's memory figures, server config's mod-settings group/option counts, and paired minimum/maximum and range hints throughout the panel** - all now isolated the same way as the dashboard fix above.
- **The panel's rollback-recovery messages, and a handful of update-preflight and diagnostics strings, existed in English only and weren't visible to the translation check that is supposed to catch that** - backfilled into all 9 languages (English text as an interim placeholder where a native translation hasn't been authored yet).

## [1.2.18] - 2026-09-07

**TL;DR:**

- The sidebar status dot no longer shows a server as Running before it can actually be connected to, and a Stop that never gets confirmed now escalates to a force-kill instead of hanging forever.
- Fixed a serious bug where deleting a server's files could delete a **different, still-running** server's files instead.
- Windows updater: long downloads, backups, restores, and world wipes no longer get killed early and falsely reported as failed.
- On multi-server hosts, status detection no longer mixes up similarly-named servers or hides a running non-active server as stopped.
- Non-Steam (GOG) installs no longer see a red error checking for mod updates - the panel now explains plainly that Workshop updates don't apply.

### Fixed

**Server status & actions**

- **The sidebar status dot showed a server as Running the moment its process started, well before it could actually accept a connection** - it now shows Starting, and Not Responding if it never comes up.
- **A Stop that PZ never confirmed could leave the server running indefinitely with the panel stuck** - it now force-kills the process after 60 seconds if a normal shutdown doesn't finish.
- **Deleting a server's files could recursively delete a different, still-running server's install folder instead**, with no bad timing required.
- **On a host running more than one server, a stopped server could appear Running** (mistaken for a similarly-named server that was actually up), **and a genuinely running non-active server could appear Stopped.**
- **Restarting the panel while players were online could leave their sessions marked connected**, so their next join looked like a brand-new one instead of a reconnect.

**Windows updater**

- **A long download could report "failed" while it was still succeeding**, and a disk-space or permission block resolved outside the panel had no way back except a full reload.
- **Clicking retry on a download already in progress showed a dead-end message instead of live progress.**
- **Backup, restore, world wipe, Stop, and Force Stop could be reported as failed simply for taking longer than 15 seconds**, even when they were working correctly.
- **An update interrupted mid-download could leave a leftover partial file behind forever** instead of being cleaned up.
- **A panel update rolled back at exactly the wrong moment (a crash or forced shutdown) could corrupt the panel's database**, leaving it unable to start.
- **A permanently-failed update could keep retrying the same failed step on every restart, forever**, instead of giving up and leaving the current version running.

**Mod Manager**

- **The "Fix Path" button did nothing when clicked**, unless a restart happened to already be pending.
- **Non-Steam (GOG) installs got a red "Update Check Failed" error clicking Check Updates** - the panel now explains plainly that Workshop update checking doesn't apply, instead of throwing an error (#148).
- **A brand-new server could report mod updates that actually belonged to a previous server on the same host** - freshly installed mods showing dozens of "updates ready" that weren't real.

**PanelBridge (in-game mod)**

- **A malformed internal data file could crash the in-game PanelBridge mod** instead of being safely ignored.
- **A backward change to the game server's clock could permanently disable PanelBridge's self-healing checks.**
- **SFTP-managed servers on hosts that don't support overwrite-on-rename could fail to sync their mod-update tracking file on every attempt** (#146).

## [1.2.17] - 2026-09-07

### Security

- **Editing a role's own capabilities directly could grant it more than the person making the change
  actually held themselves** - a self-service path to full administrator access, reachable by any
  custom role holding only role-management permission, with nothing else standing in the way. Editing
  a role's capabilities now refuses to add anything beyond what the acting user's own role already
  grants; narrowing or renaming an existing role is unaffected.
- **GET /panel-bridge/status exposed unmasked file-system paths to anyone signed in, regardless of
  role: the panel's own local SFTP cache directory, and, for a remotely-managed server, the remote
  server's own save and mirror directory paths.** None of those three fields were used anywhere in the
  panel, so they were removed outright rather than gated. The two fields genuinely shown on the
  Settings page's PanelBridge card - where the bridge is installed, and its status-file path - now
  require the same bridge-related permission the /ping fix below also introduced.
- **Anyone signed in to the panel could see the names of players currently online, whatever their role**
  - the panel-bridge status ping returned the live player list with no player-viewing permission
  required, unlike every other place the panel shows who is on a server. The same response also
  exposed the mod's installation path on the game server and, for a remotely-managed server, the
  panel's own local mirror path. The ping now returns only what it is for - whether the bridge is
  reachable and which server answered.
- **A backup's existence, filenames, and the panel's own file-system paths could be read by anyone with
  a valid login, regardless of role** - none of the three read-only backup routes (status, list,
  history) required any capability at all. They now require holding at least one of the three
  backup-related permissions (manage, download, or restore); a role holding only one of the three can
  still see what there is to act on.

### Fixed

- **Updating to v1.2.16 could leave the panel unable to start again at all, failing every subsequent
  launch with `Update startup validation failed [invalid_bundle]` (exit code 76) and no indication of
  what to do about it.** v1.2.16 itself caused this. **This is most likely to happen if you moved your
  install folder, reinstalled the panel to a new location, or restored it from a backup or zip while an
  update was staged but not yet applied** - the leftover update record no longer matched where the
  panel actually lived, and a startup check that used to give up permanently on exactly that mismatch is
  what caused the stuck state. **If your panel is stuck this way right now**: delete `update-bundle.json`
  and `.update-applying` from the folder containing the panel executable, then start it again - that
  fix works whether or not you're already on this release. Going forward, the panel recovers from this
  on its own: a stale or corrupted update record is now rolled back automatically at startup instead of
  blocking every future launch, and if the record itself is unreadable, the panel restores from its own
  backup copy and quarantines the bad record so it can't cause the problem again.
- **Restarting the panel (including "Restart and Apply Update") could drop you on an error page even
  when the restart worked** - and could equally show success when it had not. The page waited a fixed
  three seconds and then reloaded regardless of what had actually happened, which was never long enough
  to be safe: the panel answers the restart request *before* it shuts down, so "success" only ever meant
  the old process agreed to exit, not that a new one came back. The page now waits for the panel to
  actually answer again - and checks the version that answers, so it cannot reconnect to the old process
  on its way out - reloading only once the new panel is genuinely up, and offering to keep waiting if it
  is taking longer than expected.
- **A backward step in the system clock - an NTP correction, a daylight-saving change, or a manual
  clock adjustment - could permanently disable four separate self-healing safety checks**, each going
  quiet exactly when it was needed most: the mod-update auto-restart grace period, the player-count
  forced-restart watchdog, a stuck mod-conflict-scan lock's auto-reset, and the panel bridge's stuck
  outbox-resync recovery. Each compared the current time against an earlier reading of the same wall
  clock, so a step backward could hide hours or more of real elapsed time; all four now measure elapsed
  time with a clock that can only move forward.
- **Saving RCON or network settings, editing a mod's load order or INI entries, or editing server files
  (sandbox settings, spawn points/regions, templates) right after switching the active server elsewhere
  in the panel could, in rare cases, combine data from two different servers** - reading one server's
  config path but another server's name, for example - instead of cleanly using either the old server
  or the new one. All three files now read the active server once per action instead of two or three
  times separately.
- **Clearing or deleting a server's install folder could act on the wrong server's actual running
  state** if a different server was the one currently active in the panel - the safety check requiring
  the target to be stopped was reading whichever server happened to be active, not the one actually
  being deleted. Applying a server-config template, and restoring or overwriting server files, had the
  same gap: each could trust a running/stopped check for the wrong server immediately after switching
  the active one. All three now re-verify the real, current state of the actual target before
  proceeding.
- **Creating a backup could label the archive with the wrong server's name if the active server was
  switched elsewhere in the panel while the backup was being written** - the archive's actual contents
  could come from one server while its filename and history entry named a different one, discovered
  (if at all) at the worst possible time: restore. Creating a backup now reads the active server once
  for the whole operation instead of re-deriving it three separate times.
- **Deleting map chunks or a region, clearing or deleting a server's install folder, or applying a
  server-config template could run at the same moment as starting that same server**, letting a live
  game process read files mid-delete or a half-written config - each of these checked only that the
  server was stopped at the instant the operation began, not for the whole operation that followed. All
  three now hold the same server-wide lock Start/Stop/Restart, world wipe, and backup restore already
  use, so a start landing mid-operation is cleanly refused instead of racing it.
- **Being rate-limited after too many failed login attempts showed the same "check your username and
  password" message as an actual wrong password** - telling you to recheck credentials that were never
  the problem. Being rate-limited now says so.
- **On Linux, a self-update interrupted by a crash, power loss, or out-of-memory kill at exactly the
  wrong moment could leave the panel binary, or its own start script or service file, missing entirely
  - refusing to start on every subsequent attempt with no automatic recovery.** The panel-binary swap
  and the launcher-file swap can no longer leave anything missing even if interrupted, and a detected
  version mismatch on the next startup now rolls back automatically instead of leaving the panel stuck
  exiting forever. When manual recovery is still needed for another reason, the startup failure log now
  names the exact journal file to check, matching the standard the Windows updater's own failure
  messages already held themselves to.
- **An invalid `PORT` environment variable or a corrupted panel-port setting silently fell back to port
  3001 with no explanation** - the panel would start, just not where you configured it, with nothing in
  the log to say why. It's now logged as a warning naming the value that was rejected.
- **Two requests landing in the same millisecond - deleting map chunks/regions for the same save, or
  two players triggering the same missing map tile at once - could silently share one backup folder or
  one temporary cache file instead of each getting their own**, undermining the very backup a
  destructive chunk/region delete depends on. Both now generate a genuinely unique name per request.
- **Uploading a backup file could hang forever, with the upload button stuck disabled and no error
  shown, if the connection stalled partway through** - the upload had no timeout at all, unlike every
  other request the panel makes. It now gives up and reports a failure after 3 minutes with no
  progress.
- **The Import Template dialog could get stuck open with a blank text box and no error** if reading the
  selected file failed partway through (for example, a removable or network drive disappearing right
  after the file was picked). A failed read is now reported instead of silently doing nothing.

## [1.2.16] - 2026-09-07

### Security

- **A crafted path value could leak the panel's own secrets, one request at a time.** Two routes (the
  map-chunk cleaner's custom path, and the server-edit existence check) expanded `%VAR%`/`${VAR}`/`$VAR`
  references in a path and echoed the *expanded* value back in their error message when it didn't
  resolve to something real - so a caller holding only chunk-management or server-management
  permission (neither implies admin) could read `JWT_SECRET`, `RCON_PASSWORD`, `STEAM_API_KEY`, or an
  OIDC client secret by submitting a value like `%JWT_SECRET%` and reading the rejection. Expansion
  still works for legitimate paths; only the echo changed, and it now always returns your literal
  input, never the expanded value.
- **Any account with diagnostics access - not just an administrator - could read any file in the
  server's install directory by name**, including the generated startup script that embeds the admin
  password in plain text, through the crash-log download route. That route checked a filename only
  against a blacklist (no `..`, no path separators), not against what a crash log actually looks like;
  it now uses the same allow-list shape check the crash-log *listing* route already applied.
- **Every documented way of ending a session - regenerating the signing secret, changing or resetting
  a password, changing a user's role, deleting an account, or logging out - was a no-op for any live
  Socket.IO connection.** Sockets authenticate once at handshake and were never re-checked afterward,
  unlike every HTTP request; a connection open before any of those actions kept working, and kept its
  RCON-password-bearing room membership, indefinitely, with nothing server-side enforcing the
  disconnect. All six triggers now forcibly disconnect the affected sockets, which reconnect and
  re-authenticate transparently.
- **A role holding only the ability to run RCON commands could redirect every operator's live RCON
  connection to a host and port of its choosing** - including keeping the server's real password,
  which was then sent to that address - through the reconnect endpoint, which never received the same
  permission check its sibling test-connection endpoint was given in an earlier release. It now
  requires the same server-management permission whenever a request actually changes the connection
  target; a plain reconnect to the already-configured server needs nothing extra.
- **Creating a user, or changing a user's role, could hand out capabilities the person doing it didn't
  hold themselves** - a self-service path to administrator with no admin cooperation required, for any
  role that already held user-management. Both actions now refuse to grant a role holding any
  capability the acting user doesn't already have, and an account can no longer change its own role at
  all, closing the same one-click-accident shape already closed for account deletion.
- **A crafted admin password or data-path value could inject an extra line into the generated startup
  script**, which the panel then runs as part of launching the server - the input sanitizer stripped
  shell metacharacters but not carriage-return/line-feed characters, the one thing standing between
  those two fields and the script. All control characters are now stripped, not just the ones already
  covered.

### Added

- **The panel is now available in Ukrainian.** Українська joins the other seven languages - every
  screen, dialog, error message and health check.
- **The panel now renders right-to-left, and Arabic is the first language that needs it.** العربية
  (Modern Standard Arabic) joins the other eight languages, with the whole interface mirrored to
  match - not just text, but layout, icons, and every interactive control. A browser reporting any
  Arabic regional variant (Egypt, Saudi Arabia, Palestine, and others) is detected as Arabic
  automatically, the same way the panel already detects regional variants of its other languages.
- **The Server Config page is now fully translated, in every supported language, and its search box
  now matches on the setting's translated label as well as its English name** - translation coverage
  went from 330 of the page's 1,736 individual settings to all of them, and search previously only
  ever matched English text regardless of your language. A Simplified Chinese display bug for boolean
  settings was also fixed in the same community-contributed pass.

### Fixed

- **A Windows server could fail to start with no visible error at all** if its install folder, or the
  panel's own folder, contained a space or one of `&` `(` `)` `^` - including Steam's own default
  install location. The panel would report "Server process exited immediately after starting" with
  an empty (or misleading) launch log and nothing else to go on (#141).
- **A custom start command containing a quoted value with a space (`-servername="My World"`) could
  fail to start the server silently**, with no error and no log at all - worse than the bug above,
  since nothing indicated a failure had even happened.
- **A browser set to a region-specific language (`fr-FR`, `de-DE`, and similar) silently fell back to
  English** on first load instead of detecting the base language.
- **Two sandbox settings that take a comma-separated list (World Item Removal List, Loot Item Removal
  List) silently turned every comma you typed or pasted into a period**, making the shipped default
  value impossible to re-type through the settings page (#143).
- **The "this change will not survive a server restart" warning for restoring or shutting off
  power/water stopped appearing** after an earlier cleanup mistakenly treated it as dead code; it is
  now shown again, with the reason when one is known.
- **The Backups page gave no indication that a backup or restore was already running** if it was
  started by the scheduler, from another open tab, or before the page was loaded - Create Backup and
  every row's Restore button stayed clickable and would fail with no visible cause. The page now
  reflects the server's own in-progress state.
- **A failed panel self-update almost always reported "unknown" as the cause**, even when the real
  reason (antivirus quarantine, a file locked by another process) was recorded in the update log.
- **A failed automatic rollback after a self-update gave no signal about whether it would happen again
  or what to do about it.** The panel now says plainly whether the same failure is likely to recur on
  the next restart, and names the exact files to delete by hand to clear it.
- **The Debug page's diagnostic bundle showed a wrong or nonexistent path for a server's install and
  install-logs listings** when that server used a custom start script rather than the default
  launcher.
- **The Docker update-preflight check showed a "warning" every single time, regardless of your actual
  setup**, training it to be ignored; the explanation is now shown as informational text instead.
- **A "blocked by another operation" message when starting, stopping, or restarting a server didn't
  say which operation or which server** - it now names both.
- **Restoring a backup, saving Server Config, wiping a server, or deleting map chunks could silently
  act on the wrong server** if the active server was switched elsewhere in the panel first. Restoring
  a backup could overwrite a different server's live world than the one shown on screen; Server Config
  saves and world wipes could target one server while having been confirmed against another; and a
  chunk-cleaner delete mid-scan could remove the wrong server's map data with no undo. All four now
  re-check which server is genuinely active at the moment of the destructive action - the restore and
  Server Config confirmations now name and re-verify the real target instead of trusting what was
  loaded on open, and a world wipe now holds the same lifecycle lock Start/Stop/Restart already do, so
  a start can't land in the middle of its pre-wipe backup. Reordering a server's mod list is also now
  blocked, not silently misdirected, across the same kind of switch.
- **Several pages kept showing the previous server's data after switching the active server elsewhere
  in the panel** - the Players roster, Events, Chat, and Debug's diagnostics, the Console, the
  Dashboard's live performance chart (after a reconnect), Settings' PanelBridge card, and the log
  tailer feeding the chat/admin-log relay to Discord could all silently lag behind a switch, even
  though the underlying actions already acted on the real, current server. All now refresh
  automatically the moment the active server changes.
- **A second backup, template-apply backup, character-import safety snapshot, or same-name backup
  upload landing in the same millisecond as another could silently overwrite it**, with both
  operations still reporting success - affecting the panel's own database backups, server-config
  template backups, player character-import recovery copies, and duplicate-named backup uploads. All
  now disambiguate a genuine collision instead of colliding.
- **Certain file-read errors during a support-bundle or mod-collection download could crash the
  entire panel process**, not just fail the one request - a support bundle's log-file zip, a mod
  extension-bundle download, and a large backup upload could each trigger it under the right timing
  (a log rotating mid-download, a locked file, a disk issue). All three now fail just the one request.
- **The panel could fail to start entirely, generating its own self-signed HTTPS certificate**, on a
  rare encoding edge case in the certificate's serial number that a strict certificate parser
  rejected; a corrupted or invalid custom certificate file could crash the whole panel the same way,
  before it ever started listening. Both are now handled without taking the process down.
- **On Windows, extracting the panel to a folder your account can't write to (Program Files without
  administrator rights is the common case) crashed the panel immediately with a raw, unexplained
  error**, before it even printed its version. It now shows a clear message naming the likely cause
  and the two ways to fix it (move the install, or run as Administrator) - and the install wizard's
  own error for the same underlying problem stopped telling non-admin Windows users to run
  `chown`/`chmod`, commands that don't exist on Windows.
- **Setting up a Linux server as a managed systemd service, following the panel's own documented
  steps in order, failed on step three with a permission-denied bus error** - the suggested commands
  ran a systemd step before the one that makes it possible on a freshly created service account. The
  steps are now in a working order, and a failure here shows the real underlying error instead of a
  generic "not installed" message that pointed at the wrong fix.
- **A Docker deployment run under an enforced non-root container runtime failed partway through
  startup with an unexplained error** instead of a clear one, since the image assumes it starts as
  root to fix bind-mount ownership first. It now fails immediately with a named cause when that
  assumption doesn't hold.
- **Typing or pasting an install path with a trailing slash could nest a fresh server's default data
  folder inside its install folder** instead of placing it alongside it, silently - which then
  permanently confused the "Delete Everything" safety check for that server, with nothing connecting
  the two. Fixed at both places a fresh server's default data path is derived.
- **A Windows panel self-update could be refused forever and misreported as a corrupted download**,
  on some installs, even though the downloaded update was completely valid - several unrelated
  path-handling bugs in the verification step (a PowerShell module that fails to autoload on some
  systems, a long username or install path throwing off a path comparison, a trailing slash
  corrupting a file-move step) could each independently produce this. All are fixed, verification now
  uses a method that doesn't depend on the affected module at all, and a related Linux-side bug that
  conflated a missing staged file with genuine corruption is fixed too.
- **A failed self-update could report your install as damaged ("rollback failed, journal retained for
  recovery") when nothing was actually touched** - the rollback check couldn't tell "a backup was
  never made because the failure happened before that step" apart from "a real backup went missing."
  It now only reports a genuine loss. Windows updates also now verify the downloaded file's integrity
  right before installing it, closing a corruption window between the last check and the install that
  Linux updates already closed; the same verification now covers the downloaded web-interface bundle,
  which previously wasn't checked at all.
- **A self-update stuck partway through applying, on Windows, could crash-loop forever retrying the
  same rollback** instead of stopping - it's now bounded to two attempts before halting with a clear
  message naming the exact files to delete by hand to recover.
- **A panel self-update download that failed partway could leave a corrupted partial file that blocked
  the next attempt, and a certain kind of connection failure during the periodic update check could
  permanently stop the panel from ever checking for updates again** until restarted - both silent.
  Both are now cleaned up and handled correctly.
- **Turning on automatic updates after an update was already showing as available did nothing**, and
  a scheduled auto-update that failed once never retried on a later check either - both looked like
  automatic updates were silently broken. The panel now reconsiders on every periodic check instead of
  only the first time an update appears.
- **The update preflight check silently skipped its disk-space warning whenever it couldn't actually
  determine free space**, instead of saying so - it now shows an honest "couldn't check" warning
  rather than staying quiet.
- **A Linux install stuck in a crash loop retried only a third as long as the same situation on
  Windows** before giving up, due to a missing backoff-escalation step - both platforms now retry with
  the same increasing delay and the same total budget.
- **Restoring your single oldest backup could delete the very archive being restored, before the
  restore finished reading it** - the mandatory pre-restore safety backup ran the normal retention
  cleanup, which didn't know one of the backups on disk was the one currently being read. Retention
  now skips safety backups taken immediately before a restore or a wipe.
- **A scheduled task, backup, or auto-restart that got skipped because the host was asleep, frozen, or
  under heavy load never showed any sign it had happened** - the panel now logs it and records it in
  Schedule History, instead of it looking identical to a task that was simply never configured.
- **A schedule running more often than once an hour can pause for up to an hour across a
  daylight-saving fall-back**, a real limitation of the underlying scheduling library - the panel now
  warns about it up front for any schedule in that range, rather than leaving an operator to discover
  a missed run on their own.
- **A scheduler timezone saved as a raw UTC offset (like "-05:00") instead of a real timezone name
  would silently drift by an hour on every daylight-saving transition**, with nothing to notice it by
  - raw offsets are no longer accepted; every real timezone name, including older aliases, still
  works.
- **A PanelBridge command could hang forever with no error** if its result arrived after the panel
  had already considered it timed out following a long stall or host suspend - a background cleanup
  could discard the command's tracking entry without ever telling the code waiting on it that it
  failed. It now always settles that wait, one way or the other.
- **Reconfiguring the SFTP-based PanelBridge connection could leave a leaked, still-running connection
  behind if the final step failed**, and could then report itself as configured against a connection
  that wasn't actually running - both fixed.
- **A player still connected when the game server crashed, hung, or was stopped from the panel could
  silently lose their in-progress session's playtime** - the panel never recorded a matching
  disconnect for a session that ended this way. Sessions now close out correctly in all three cases.
- **A bulk "remove vehicles in area" action could report success without actually removing anything**,
  trusting only that the underlying call didn't throw rather than confirming the vehicles were
  actually gone - it now verifies by re-checking afterward, matching the same fix already applied to
  removing a single vehicle.
- **A hand-edited server `.ini` file with spaces around `Mods=`, `WorkshopItems=`, or `Map=` could
  make nine different mod-related actions silently see an empty or wrong list** - the conflict
  scanner, the Mods page itself, duplicate-ID detection, config validation, presets, disk-mod
  detection, the Steam-collection diff, "Sync from server", and stale map-entry cleanup all now
  tolerate the same spacing every other part of the panel already did.
- **"Sync from server" could label a Workshop item with a completely unrelated mod's name** when
  Steam's own name lookup and the on-disk name both failed, by falling back to matching two unrelated
  lists by list position - it now falls back to a generic placeholder that a later refresh can still
  correct, instead of a wrong name that looked plausible and never got fixed.
- **Uploading a large backup file held the entire upload in memory at once** before writing it to
  disk - a multi-gigabyte upload now streams straight to disk as it arrives instead.
- **If the panel's own database file went missing, the panel could treat it as a brand-new install and
  silently overwrite a fully intact backup history with an empty one**, instead of recovering from it;
  a corrupted database file next to an empty backup history was also being overwritten before a
  forensic copy of it was ever saved. Both gaps are closed - a missing database now recovers from
  backups exactly like a corrupted one, and a corrupted file is always preserved for inspection first.
- **A setting saved immediately before a manual or scheduled database backup could be missing from
  that backup** - the backup could be taken before the change had actually finished writing to disk.
  Backups now wait for any pending write to finish first.
- **Applying a server-config template, or saving Sandbox settings, could silently drop part of the
  change while still reporting success** - a template's own backup could fail with no warning shown,
  and a Sandbox key with no matching line in the file to update was returned by the server but never
  actually shown to you. Both now show a warning naming what happened.
- **Several two-column layouts (Settings' and Server Config's side navigation, and a couple of smaller
  form splits) didn't mirror at all in a right-to-left language** - swapping both the column order and
  the column sizing the same way canceled itself out, leaving everything on its original side. Fixed
  across all affected layouts.
- **Sliders, dropdowns, tabs, menus, and other interactive controls never actually adapted to a
  right-to-left language**, despite the rest of the interface mirroring correctly - the underlying
  component library's own direction setting was never connected to the panel's language switch. It
  now is, and switching language updates these controls immediately, not just on next load.
- **A right-to-left language could show several smaller visual glitches** - a search icon or
  password-visibility toggle overlapping typed text, the World Map's zoom/floor/layer controls
  overlapping the roster panel, and a couple of status banners not appearing symmetrically - all found
  and fixed by checking actual rendered screenshots rather than just the code.
- **A long-running mod-conflict scan's progress could appear hung** even though it was working,
  because its progress updates were being buffered by gzip compression instead of delivered as they
  happened - live progress streams are now exempted from compression.
- **A host going to sleep or pausing while a player was connected credited them with the entire
  suspended time as playtime** on their next disconnect - detected suspend gaps are now subtracted
  from the recorded session.
- **A server could very rarely be confused with an unrelated Project Zomboid process that happened to
  reuse the same process ID**, on the fast lookup path that skips a full host scan after a restart -
  it now requires the same positive-ownership signal the full scan already requires.
- **A critical low-disk-space banner could silently disappear on its own** when a single disk-space
  reading came back unverifiable (an unreachable mount, a permission hiccup), instead of staying up
  until the problem was confirmed resolved - it now holds the last known state rather than treating
  "couldn't check" as "all clear."

## [1.2.15] - 2026-09-03

### Fixed

- **Clicking a player marker on the World Map could fail to open the player dossier**, especially
  while the marker was moving or on touch devices; selection now follows the rendered marker and
  exposes the player details and available actions consistently.
- **The GitHub Pages demo crashed on the Templates route** because its fetch shim did not implement
  the simulation-template list response; demo mode now supplies valid built-in templates and preview
  data, while the page also handles malformed list payloads safely.

### Added

- **The panel is now available in Traditional Chinese.** 繁體中文 joins the other six languages -
  every screen, dialog, error message and health check. The language picker remembers the choice in
  your browser, and a browser already set to Taiwan, Hong Kong or Macau Traditional Chinese is
  offered zh-TW instead of Simplified Chinese or English. Project Zomboid's own vocabulary is kept
  where a player would expect it: mod IDs, Workshop IDs, chat tags and SteamCMD output stay as the
  game prints them. Judgment calls versus the existing Simplified Chinese strings are listed in
  `client/src/locales/GLOSSARY.zh-TW.md`.

## [1.2.14] - 2026-09-02

### Fixed

- **Refreshing a client-side route in a standalone build could show “Page not available”** because
  Express rejected the embedded frontend’s hidden parent directories; the SPA fallback now resolves
  `index.html` relative to its configured client root.
- **The diagnostics page warned that the server process was missing** when the panel and the game
  server run in separate containers - it now says the check does not apply there.

## [1.2.13] - 2026-09-02

### Fixed

- **A standalone executable could be paired with an older on-disk web interface** when users replaced only the raw binary or a supervisor handoff left `client/dist` behind; packaged binaries now carry and serve their matching frontend, and legacy mixed installs stop on an explicit recovery page instead of serving mismatched code.
- **The AIO or updater image could inherit GHCR's moving `latest` tag** through Docker metadata's automatic semver flavor and replace the generic panel image; those image pipelines now publish only their explicit `aio-*` and `updater-*` tags.
- **Build 42 vehicle polling could flood the dedicated log with `VehicleParts` `getClass` errors**, and World Map/Events kept polling vehicle details when that data was not needed; PanelBridge now avoids the invalid userdata probe, while both pages pause vehicle enumeration when hidden or inactive.
- **A standalone release could still be assembled with a stale or drifted frontend**, even when its metadata claimed the right version; releases now embed the exact frontend, record every client-file hash, and refuse mismatched source or packaged trees.
- **Linux release archives could lose executable permissions on Windows**, and an archive staged inside its own source tree could grow indefinitely; the build now stages outside `release/` and preserves explicit modes through the release script.
- **The Servers page could offer Start while status was unknown or borrow a local process match for a Docker server**; lifecycle selection now respects the provider, preserves scan uncertainty, and fails closed while active status is unavailable.
- **A late status response could be displayed for the wrong active server after switching profiles**; responses are now tied to the requesting server and invalidated on transitions.
- **PanelBridge diagnostics and player cheat fallbacks could index Java userdata as a Lua table**, producing the same Build 42 Kahlua error outside vehicle polling; all dynamic probes now use the guarded invocation path.

## [1.2.12] - 2026-09-01

### Fixed

- **The German system-status label translated a healthy server as “Gesund”**, which sounds like a
  medical status; it now uses the operational wording “Betriebsbereit”.

- **Server Configuration lifecycle help and path placeholders remained in English** in the German,
  French, Spanish, Haitian Creole, and Simplified Chinese locales; the full profile-editing help
  block is now translated while technical commands, paths, and identifiers remain unchanged.
- **The panel update confirmation could show English preflight warnings inside a translated
  dialog**, including the staged-update message; preflight messages now carry translation keys and
  are localized across all supported panel languages.
- **A deleted Workshop warning could remain after its ID was removed with the X action**, because
  the cached Steam result outlived the tracking record; removed and ignored IDs are now excluded
  from the warning while still-tracked deleted mods remain visible.

## [1.2.11] - 2026-09-01

### Security

- **A local user on the same machine could read fragments of files the panel can read**, by
  planting a symlink where the update log is looked up - symlinked entries are now skipped.
- **An over-long path in a remote-config or SFTP request could stall the panel for everyone**,
  not just the sender - those paths are now length-capped before being parsed.

### Fixed

- **Automatic restart warnings were fixed English strings with no operator control**, leaving
  multilingual servers unable to communicate countdowns consistently; operators can now select
  English, Chinese, French, German, Spanish, or Haitian Creole presets and safely customize the
  countdown template with `{count}` and `{unit}` placeholders.
- **Saving RCON, port or UPnP settings could rewrite an unrelated line of the server config** if
  its text happened to contain one of those setting names - each now matches only its own line.
- **Discord reported the server as offline when the panel and the game server run in separate
  containers** - and start, stop, restart and player commands all misjudged it the same way.
- **Server Stop and Force Stop no longer wait through the RCON reconnect loop when the server
  connection has already dropped**, and native Force Stop also terminates the detached launcher
  process tree.
- **Standalone builds now inject the same build SHA and API contract metadata into the frontend
  and backend**, preventing a false update-recovery screen with an `unknown` backend.
- **The Dashboard could keep reporting `Request failed, retrying` while a server was intentionally
  stopping**, because its player poll started a second retry loop; dashboard player reads are now
  single-attempt and the normal poll interval remains the retry mechanism.
- **A supervised Linux panel restart could launch a second panel instead of letting `start.sh`
  relaunch the newly activated binary**, leaving the staged `.new` file behind or causing a port
  race; the supervisor now owns that relaunch.
- **A fresh Build 42 world could start with no power even while its sandbox shutdown countdown
  still allowed electricity**, leaving the Events toggle unable to repair the contradictory live
  state; PanelBridge now restores startup hydro power only while that countdown remains active.
- **Scheduled server messages stripped Chinese and other non-ASCII text before the UTF-8 RCON
  transport could send it**, causing garbled or empty broadcasts; messages now preserve readable
  Unicode while still removing command delimiters and control characters.
- **Editing a server with no Docker container saved the JSON value `null` as the literal string
  `"null"`**, making a native process look like an unavailable container; null is now preserved.

## [1.2.10] - 2026-08-31

### Security

- **A crafted install path could run shell commands on a Linux server managed as an OpenRC
  service** - service-script values are now escaped against OpenRC's own second, unquoted read.
- **Deleting or checking the size of a save could reach outside the intended save folder** using
  `.` or `..` as the save name - both are now explicitly rejected everywhere a save name is
  accepted.
- **Two ChunkCleaner read routes (list and browse saves) had no permission check at all** - both
  now require `chunks.manage` and show an honest denial instead of a misleading empty result.
- **The panel's outbound server-discovery queries could be fed a spoofed reply from any address,
  including internal ones** - both sockets now only accept a reply from the address actually
  queried.
- **The PanelBridge SFTP password was stored in plain text in the panel's own database file** -
  now redacted on disk like every other saved credential.
- **A secret could reach a Discord message if it didn't match the shape the redaction filter
  expected** - redaction now matches every known secret value directly.
- **A custom `JWT_SECRET` had no minimum-length check**, so a one-character override could weaken
  every session token - a 32-character minimum is now enforced.
- **A stolen access token kept working for up to 24 hours after you logged out** - access tokens
  now expire in 15 minutes.
- **Data and secrets directories on Linux installs could end up world-writable**, depending on the
  host's umask - both now get an explicit, owner-only mode.
- **Live RCON command output was visible to any role that could view diagnostics, not just roles
  that could run RCON commands** - it now has its own, correctly-gated channel.
- **Activating a server broadcast its RCON password, in plain text, to every connected browser** -
  the notification is now sanitized like every other server-detail response.
- **Eight actions that can target or impersonate a player were reachable by any role holding only
  the broad automation permission** - now gated behind the narrower player-targeting permission.
- **A join password with a space around its `=` in the server config could reach Discord in plain
  text** - spaced config values are now read correctly wherever secrets get scrubbed.
- **Clearing a server's RCON password didn't actually delete it - it came back on the next
  restart.**
- **Restoring a backup from a specially-crafted filename could write outside the intended config
  folder** - the derived filename is now independently re-validated before use.
- **A diagnostic mod action could be triggered by any role holding only the general automation
  permission, without the stricter diagnostics permission it should require** - now correctly
  requires both.
- **Several Linux secret and config files could end up more permissive than intended**, especially
  after being regenerated - all now keep a locked-down, owner-only mode.

### Added

- **A live Vitals tab for players**, backed by real PanelBridge player-detail data instead of the
  moderation-only view that existed before.
- **A Kill Player action**, guarded by typing the player's own name to confirm.
- **Live weather conditions and five new environment controls on the Events page** (view distance,
  daylight, night strength, desaturation, ambient light), backed by real PanelBridge reads.
- **Zombie count and current map name on the Dashboard**, read live from the server.
- **A PanelBridge diagnostics tab on the Debug page**, with one-click fixes for a missing
  sandbox-vars file, a read-only database file, a stalled mod checker, and an offline Discord bot.
- **A Discord gateway health indicator** that shows when the bot's own connection to Discord is
  down, not just a failed message.
- **Steam Workshop health on the Mods page** - mods Steam no longer recognizes, or the panel can't
  identify, are now called out.
- **A searchable timezone picker for the scheduler**, so scheduled tasks run against the timezone
  you actually intend.
- **A quiet, dismissible indicator when the panel's own update check fails**, instead of that
  failure being invisible.
- **The support bundle now captures Docker container and systemd/journald service logs**, not just
  the panel's and game server's own log files.
- **Linux game servers can now be installed as managed systemd or OpenRC services** instead of a
  bare background process.
- **Unresolved `Mods=` entries are now triaged** (typo, still downloading, on disk but not
  registered, or genuinely missing), with a fix or guidance offered per cause.
- **A way to end a triggered helicopter event early**, instead of only being able to wait it out.
- **A custom weather front control, a "clear zombies near this player" action, chat
  delivery-status notes, and a compact health indicator on each player's roster row.**
- **Contextual help tips on risky or non-obvious controls**, across Players, Events, World Map,
  Servers, Server Finder, Chat, Chunk Cleaner, Backups, Console, and Scheduler.

### Changed

- **Player access-level options now come from your server's own role table when available**, with
  a corrected built-in list as the fallback.
- **Every enable/disable button pair on the Events page is now a single toggle showing real
  current state and responding instantly**, instead of two buttons and a several-second wait.
- **Role capability descriptions are now shown on demand via a help icon** instead of always
  expanded, shortening the Roles & Permissions page.

### Fixed

- **A panel-initiated restart could leave a server unable to start again** if the previous process
  was still shutting down - now checks the actual binary file, not just the process table.
- **PanelBridge command round-trips could intermittently hang for the full 15-second timeout** if
  more than one panel process shared a bridge folder - the sequence counter now resyncs
  continuously.
- **Several PanelBridge-backed actions (killing/healing a player, utility restore/shut-off) could
  report success on a mutation that had already failed** - each now reports what actually
  happened.
- **Weather, sandbox options, and per-player reads could lose everything to one bad field** - each
  field is now read independently, and several previously-empty fields now return real values.
- **Vehicle actions reported "Vehicle not found" for problems that had nothing to do with the
  vehicle** - a failed vehicle-list read and a genuinely missing vehicle are now reported
  distinctly.
- **A horde spawned behind a player, and the helicopter/horde-event actions more broadly, could
  pick the wrong direction or the wrong API entirely** - both now use the one API each actually
  supports.
- **RCON commands like ban, unban, and whitelist add/remove could report success on a command the
  server had rejected** - the classifier now catches every rejection, unfoolable by a player's
  name.
- **A dropped RCON connection could go undetected until the next command was sent** - the panel
  now recognizes the drop by its real error code.
- **The Add Remote Server dialog claimed weather and world-event controls would work over RCON
  alone** - they don't, and the banner now points at the SFTP bridge setup that actually enables
  them.
- **A batch of real mobile-layout defects were fixed across Settings, Events, Players, Debug,
  Console, World Map, and Chat** - truncated text, overflow, other layout breaks - desktop
  untouched.
- **An uncollapsible roster panel, a section pick that left you scrolled above its own content, and
  a hidden Activity Log column** were part of the same mobile-layout sweep - all fixed on mobile
  only.
- **Chat broadcast placeholder text was clipping mid-word**, worse in French and Spanish than
  English - fixed by trimming a redundant clause instead of shrinking the text further.
- **A failed scheduled backup, or a scheduler running against the wrong timezone, gave no visible
  signal** - failures now surface on the Auto-Backup card, with the real timezone shown.
- **Backup listing and pruning could pick the wrong file when two backups were created within the
  same instant** - both now sort by the timestamp embedded in the backup's own filename.
- **Restoring a backup no longer trusts a corrupted archive, and a restore in progress can no
  longer be interrupted by a second restore or a new backup starting.**
- **The panel could report having regenerated a start script, or saved a mod ID, when neither was
  actually true** - both now reflect what actually happened.
- **Mods, workshop items, and map entries with unusual whitespace in the server's `.ini` file could
  be missed or duplicated on save** - all affected sites are now whitespace-tolerant.
- **Dashboard status could lag well behind what the server was actually doing**, and the
  Stop/Force Stop/Restart buttons could stay stuck disabled even when the server was
  controllable - both closed.
- **A stale session token, or certain reconnect failures, required a full page reload to
  recover** - the dashboard's live connection now recovers on its own.
- **A single bad reply from the game-server discovery scan could crash the entire panel
  process** - it's now caught where it occurs.
- **Several Linux-specific installation and discovery gaps** - bare-metal SteamCMD, Flatpak's
  workshop folder, an extensionless launcher, a root-owned first run, and a bare `EACCES` - all
  fixed.
- **The updater could lose recent database changes, corrupt a Windows path, or miss a failed
  supervisor recovery** - all fixed, and frontend/backend bundles now activate together as one
  unit.
- **A sustained Discord rate limit could hang the notification path indefinitely** - sending a
  Discord message is now bounded.
- **The spawn browser's "recent" rail could overflow the dialog and had no way to clear it** -
  both fixed.
- **Saving a data path that didn't actually point at a Zomboid data folder was accepted
  silently** - it's now checked at save time.
- **Docker containers reported the panel's version as `v0.0.0`, which blocked the panel from
  loading entirely** - both backend and frontend build identifiers now resolve correctly in a
  container.
- **A blocked automatic update showed a generic "Unknown" reason when a Steam install or update
  was already running** - it now explains that clearly, in your own language.
- **A handful of error messages and update-related notices were still showing in English
  regardless of your language setting** - now translated in every supported language.
- **A French admin choosing "Normal" for a vehicle's spawn rate was actually saving what the
  English list calls "High"** - a real, silent misconfiguration, now corrected.
- **Several other French setting labels described the wrong setting entirely**, from a shared
  label being reused across unrelated settings - all corrected.
- **The RCON console's command box stayed clickable even when disconnected, and gave the wrong
  advice after a mid-session drop** - both now match the connection state correctly.
- **Eight pages that should have shown "Access Denied" instead showed "No Data"** - all eight now
  show the correct message.
- **The mods conflict panel's "Fix All" button could mark a missing dependency as fixed even when
  it wasn't** - it now checks the real per-item result before marking anything fixed.
- **A name/host/port collision when editing a remote server was only shown as a toast that faded
  away** - the colliding fields now stay marked until the collision is resolved.
- **Running a sequence of world events could report complete success even when some steps failed**
  - it's now reported accurately, with a real partial-success view.
- **A PanelBridge command response containing certain special characters could come back with
  garbled text** - fixed.
- **Over an SFTP-based PanelBridge connection, a command could fail with "no response from mod"
  even after a real answer arrived, or the connection could stall silently** - both fixed.
- **Deleting a built-in template hid it with no way to bring it back** - the panel now shows
  hidden built-in templates and lets you restore one.
- **An unexpected server error could show as one run-on sentence with no punctuation** - a
  separator is now added automatically.
- **A rare, inconclusive result from the panel's startup safety check could let two copies of the
  panel run against the same server at once** - it now refuses to start instead of assuming it's
  safe.
- **Importing a Steam Workshop collection reported a mod count that could be higher than what you
  actually got** - the response now reports which items were skipped.
- **A scheduled task using a comma-separated list of hours could bypass the panel's 5-minute
  minimum spacing between runs** - now caught regardless of how the hours are listed.
- **A scheduled backup's skip note said a file "vanished during archiving" even when it was a
  symlink deliberately excluded** - the note now describes the actual cause.
- **Wiping player or world data could report "nothing found to delete" even when the delete
  itself had actually failed** - a real deletion failure is now reported as one.
- **"Stop All Weather" now clears rain that was forced on from the panel** - previously it stopped
  storms but left that rain falling indefinitely.
- **Triggering a storm while one was already running silently did nothing but reported success, and
  "Generate Weather" never worked at all** - both now work, and a busy trigger explains why.
- **14 weather and climate controls could report success on a change that silently failed to
  apply** - they now confirm the change actually took effect.
- **The snow and rain toggles on the Events page labeled weather as "online" or "offline"**,
  wording meant for a connection, not a condition - now "active" and "inactive".
- **A PanelBridge mod fix could sit undelivered on a server indefinitely** - the updater now
  compares the mod file's real content, not just its version label.
- **A successful mod-update auto-restart wasn't always recorded as handled**, risking an
  unnecessary second restart.
- **Collecting a support bundle, or viewing container logs, could hang indefinitely if Docker
  itself was slow** - now bounded.
- **A backup that deleted successfully could be reported as a failure** if its own log entry
  failed to write - fixed.
- **The Server Console's "RCON disconnected" banner didn't always appear when a reconnect attempt
  failed.**
- **On Windows, a real, running dedicated server launched in an unusual way could be confidently
  reported as not running** - now treated the same cautiously as the Linux side already is.
- **A failed disk or process scan could be silently read as "the server is confirmed stopped"** - a
  failed scan now reads as "unknown" instead, so real warnings aren't suppressed.
- **Uploading a backup after being idle for a while could fail outright with a session error**
  instead of quietly refreshing your session, unlike every other action.
- **The template preview screen could show the wrong label for a setting about to change**, since
  two unrelated settings share an internal name - both now labeled correctly.
- **The safeguard against restarting into a game process that hadn't finished shutting down was
  accidentally skipped on every real restart** - restored.
- **Failing to delete a user account could silently drop keyboard focus with no indication of
  where it went** - focus now returns to a sensible place.
- **The French UI's error message for a failed custom item drop misnamed it as a failed
  airdrop** - corrected.
- **Auto-sort by dependencies could wrongly mark an installed mod as missing** if its ID only
  differed from its requirement by letter case - both now match the same way.
- **A launcher script saved with an uppercase file extension could silently break PanelBridge
  auto-update and mod installation** - the install folder is now found regardless of extension
  case.
- **Starting, restarting, or updating a server could run at the same time as an in-progress Steam
  install/update** - concurrent operations against the same install now refuse instead of racing.
- **A critical disk-health alert could silently clear itself the moment the disk became
  unreachable** - it now fails safely instead of silently, along with a related config-edit safety
  warning.
- **Enabling, reordering, or reapplying a preset for a mod whose ID looks like a Steam Workshop ID
  could silently drop it** - the panel now checks the mod's actual files on disk first.
- **Several small visual inconsistencies were fixed across Players, Events, Debug, Settings, and
  Chat** - mismatched button styling, a touch-only tooltip gap, mismatched header chrome.
- **A chunk-selection action affecting the wrong area, and moderation buttons that looked enabled
  when blocked**, were part of the same visual-consistency pass - both fixed.
- **The Dashboard could label stale performance numbers as "live" even when the server's status
  couldn't be confirmed** - it now shows an honest "unconfirmed" label instead.
- **The Dashboard's list of items needing attention wasn't sorted by severity** - the most urgent
  issues now appear first.
- **A remote server missing its SFTP setup showed both a calm warning banner and a duplicate red
  error toast saying the same thing** - the duplicate toast is now skipped.
- **A long template description could overflow its card, and deleting a built-in template warned
  "this can't be undone" even though it's always reversible** - both fixed.
- **The Debug page showed duplicate buttons where only one actually worked, across 17 diagnostic
  checks** - it now shows one working action for each check.
- **The Debug page's Health/PanelBridge headlines, and the World Map's "mod connected" status,
  could contradict their own detail or claim an issue before the first check ran** - both now match
  reality.
- **Several Settings tabs had confusing or wrong states** - Updates and About could claim "Up to
  date" before ever checking, and Backups' empty message didn't explain why Backup Now was
  disabled.
- **The PanelBridge card had a layout gap, and Workshop cookie fields showed before they were
  relevant** - both part of the same Settings cleanup, both fixed.
- **The initial Setup screen's Submit button stayed clickable with an invalid panel port** - it's
  now disabled until the port is valid, matching every other field.
- **A technician-level role running RCON commands saw nothing in the Console Output panel**, and a
  failed command's response could wrongly flip the connection banner back to "online" - both fixed.
- **Settings and Sandbox tabs showed a false "file missing" warning for a remote server that
  simply had no SFTP bridge configured** - the badge is now suppressed for that case.
- **Clicking Install twice during server setup could wipe the in-flight install log and start a
  second install underneath the first** - fixed, along with a Max RAM slider capped below its own
  field.
- **Starting a new backup shortly after a previous one finished could make its progress display
  revert to a generic "Creating backup..." message** instead of the new backup's real progress -
  fixed.
- **Several Events actions showed only a generic "Action Complete" message, and the Utilities
  status kept showing a stale reading after the bridge disconnected** - both fixed.
- **The Settings page's PanelBridge badge could say "Connected" with an enabled Ping button even
  when the panel couldn't actually send commands** - both now reflect the real connection state.
- **Panning the world map could show hard-edged black rectangles over otherwise-loaded terrain**,
  on some map versions - the viewer now compares every field before deciding nothing changed.
- **A fully configured remote server could be told "No server configured" on the Dashboard, Server
  Config, or Live Activity** - all views now recognize a configured remote server correctly.
- **Submitting Add Remote Server twice could silently create two identical remote server
  entries** - a duplicate with the same name, RCON host, and RCON port is now blocked.
- **Several pages could flash a false "none found" message while data was still loading, or hang
  with no error after a failed fetch** - each now shows a real, retry-able error instead.
- **Over an SFTP-based PanelBridge connection, the panel's automatic recovery from a stuck command
  queue never actually worked** - it now uploads what that recovery depends on, in the correct
  order.
- **Raw log files in a downloaded support bundle were never scanned for passwords, tokens, or
  session cookies**, unlike the diagnostics summary in the same bundle - now redacted the same way.
- **No-clip, God Mode, and invisibility could report success on a player without the change
  actually taking effect** - the panel now bypasses the player's own in-game permissions to apply
  it.
- **The Powers tab showed God Mode, Invisible, and Noclip as a confirmed "off" even when their real
  state had never been reported** - an unknown state now shows plainly, with both actions offered.
- **The kill-confirmation box showed the exact name you needed to type, in placeholder gray,
  indistinguishable from having already typed it** - the box now starts genuinely empty.
- **Spawn tab's Give Items and Spawn Vehicles descriptions could truncate mid-word** - now clipped
  cleanly with an ellipsis instead.
- **A confusing Roster "seen" count, Vitals' uncolored secondary stats, and the teleport tile's "B42
  MP" shorthand** all now explain themselves, via a help tip or plainer wording.
- **A manually configured PanelBridge bridge path could be lost after a panel restart** - it's now
  saved with your settings and restored automatically.
- **The PanelBridge diagnostics tab could describe your game version's build capabilities
  inaccurately**, including reporting an unverifiable capability as a failure - wording and
  detection corrected.
- **Exporting a player's data could silently merge two different worn containers that only looked
  identical to the panel, losing items in the process** - each is now kept separate correctly.
- **A sandbox option change could appear not to have taken effect for up to 5 minutes after
  saving it** - the panel was serving a stale cached copy, now correctly refreshed after a change.
- **Exporting or importing a player's data could crash entirely if a single perk couldn't be read**
  - losing traits, worn items, and inventory too - an unreadable perk is now just skipped.
- **Importing player data could report a level restoration as failed even though the level change
  had actually landed** - the reported result now matches what was actually restored.
- **Changing a sandbox option could show a false "World not available" error even though it
  saved**, and a manual world save could never succeed at all - both now use the correct save call.
- **A server alert could silently degrade to an ordinary chat message with no banner, without
  falling back to RCON like other broadcasts already do** - alerts now fall back to RCON the same
  way.
- **A failed PanelBridge action could show a generic "Command failed" message instead of its real,
  more specific reason** - the actual error and diagnostic detail now reach the screen.
- **The safehouse "Add Player" button could silently add whichever player happened to be first in
  the server's online list, not the one you meant** - you must now pick a player before it works.
- **A player, item, or vehicle action could be wrongly reported as unsupported on your game version
  even though it works** - a caching bug confusing two different objects is fixed.
- **Adding/removing a player from a faction, or changing a faction's tag, could report success even
  when it wasn't synced to connected players** - the response now says when it only applied
  locally.
- **The World Map's player dossier could show blank hunger, thirst, and fatigue** for a selected
  player - it now displays their real, live values.
- **The Events page's time-speed slider could show a stale multiplier** after a change made via
  RCON, another admin, or a server restart - it now shows the real, current speed.
- **Vehicle repair, refuel, and battery actions could silently fail** on a real, repairable vehicle
  because the panel read its parts from the wrong place - all four now work correctly.
- **A vehicle's siren had no toggle on the Events page, and the World Map's siren indicator never
  lit up** - both fixed, with a new Siren button added.
- **Map tiles cached in your browser could keep showing an old game build's imagery** for up to a
  week after an update - tile addresses now include the build, so tiles can't go stale.
- **A configuration change saved right as the panel was shutting down could be silently lost** -
  shutdown now waits for the save to finish first.
- **The live chat and admin log view could silently freeze on an old session's log file** when two
  log files shared an identical timestamp - the panel now reliably picks the newest one.
- **A crash or failed save could leave stray temporary files behind indefinitely**, slowly
  consuming disk space - failed saves now clean up after themselves.
- **Saving server settings through the structured config editor could silently convert a
  Windows-style file's line endings** - the original line-ending style is now preserved.
- **After a Linux in-place update, the anti-flicker startup script could be blocked by the
  browser's security policy for a few seconds** - the policy now stays in sync with newly-installed
  files.
- **Toggling "Start server automatically" could fail to actually save the change** - the setting
  is now sent as a real on/off value instead of text that could be misread.
- **A Docker/container install that couldn't self-update was told to run `git pull`, which does
  nothing in a container** - it now gives the correct container-update instructions instead.
- **PanelBridge.lua could be installed with permissions too strict for the account running the game
  server**, so the mod silently never loaded - now installed with permissions that account can
  read.
- **Restarting or updating the panel on a bare-metal Linux install could also stop the running
  Zomboid server**, since both shared a process group - panel restarts are now isolated from it.
- **The Linux launcher now warns plainly if your install isn't using the protected launcher**, so
  this failure mode is visible instead of silent.

## [1.2.9] - 2026-08-28

### Fixed

- Horde spawning now uses the coordinate-aware Build 42 API and reports zero-result failures honestly.
- Workshop cookie extraction now ignores expired cookies and pairs fresh credentials from the correct browser profile and domain.
- Vehicle and player map actions now work on click/tap, guard against stale or offline state, and prevent overlapping commands.
- Packaged updates preserve matching frontend/backend bundles and retain recovery data when Windows file operations fail.
- Unsafe client mutations are no longer retried automatically after uncertain transport failures.

## [1.2.8] - 2026-08-27

Completes the configuration-loss fix that v1.2.7 only half-delivered. If you run scheduled
restarts, this release matters more than v1.2.7 did.

### Security

- **Scanning for SteamCMD could run a program from a folder chosen in the same request.** When the
  panel needed the SteamCMD executable, it accepted the folder to look in as part of whichever
  request was being handled, and checked only that the path was absolute and contained no `..` -
  not that it was the folder you had actually configured. An account able to reach those routes
  could therefore point the panel at a directory of its choosing and have it run whatever
  SteamCMD-named file was there. Exploiting it also required some separate way to place a file at
  that location first, and every built-in role that can reach these routes already has equal or
  greater power by ordinary means - but a custom role built around installing the server alone
  would have gained more than its description implies. The executable is now always resolved from
  your saved SteamCMD path: browsing to a new location still works, it simply has to be saved
  before it is used.

- **Testing an RCON connection let you reach any address, not just your server.** The "test
  connection" action connects to whatever host and port it is given, and required only the
  permission to run RCON commands - a permission whose description promises the ability to talk to
  *your configured server*, not to open a connection to any address on your network. An account
  with only that permission could use the panel to find out which internal hosts and ports accept
  connections. Blocking local and private addresses was not an option, because same-machine and
  split-host installations legitimately use exactly those. Testing a connection now also requires
  permission to manage servers - if you can add a server, you can test one - and the target host
  and port are recorded in the log.

### Fixed

- **A scheduled restart could replace your server's settings with defaults.** This is the other
  half of the problem described in v1.2.7, and on its own it is the half that actually bites.
  The panel writes a start script for your server with the save-data location and server name
  written directly into it, and regenerates that script when you start the server from the panel.
  A *scheduled* restart never regenerated it. So if you changed your data path or server name in
  settings and then let a scheduled restart happen before ever starting the server manually, the
  server was launched with the old location still baked into the script. Project Zomboid, finding
  no configuration where it was told to look, created a fresh default one - which is why the
  password stopped working, the mod list emptied, and every sandbox setting reverted. Scheduled
  restarts now refresh the start script and RCON configuration exactly as a manual start does.

- **Nothing automatic ever took a configuration backup.** Backups of your server configuration were
  only ever made when a person edited and saved something, so no restart - scheduled or manual -
  and no automated task ever produced one. The single event most likely to damage a configuration
  unattended was the one event with no backup behind it, which is why the panel's own backup screen
  had nothing to offer when this went wrong. Every restart now takes a configuration backup first.
  A restart that changes nothing does not add a duplicate, so scheduled restarts cannot quietly
  push your real backups out of the retention limit.

- **Importing a Steam collection failed every time for any collection containing another
  collection.** Steam collections can contain sub-collections, and the panel treated those exactly
  like ordinary mods: listed as importable, tracked, written into the server configuration, and
  finally sent back to Steam as items to add. Steam refuses to place a collection inside another
  collection, for any account, regardless of how the browser session was set up - so the import
  failed completely and reported an error that pointed at login credentials, sending at least one
  person looking in the wrong place for days. Sub-collections are now recognised and skipped, with
  a notice saying so, and the error message names the actual cause instead of showing a raw
  protocol response.

- **A failed bulk action showed only the first error.** Selecting many mods and acting on them
  collected every failure correctly but displayed only one, so forty-seven different problems and
  forty-seven copies of the same problem looked identical. The result now says whether the failures
  shared one cause or how many distinct causes there were.

- **The panel reported regenerating a start script it had not written.** When a server was
  configured to use its own launcher file, the panel still attempted to rewrite the start script,
  quietly discarded the resulting error, and logged that it had regenerated the script anyway.
  Anyone investigating a configuration problem would have read that line as proof the script was
  current.

### Added

- **Custom launcher support.** If you point the panel at your own `.bat`, `.sh` or `.exe` instead
  of a server folder, that is now a supported mode rather than something that happened to work.
  The panel launches your file and does not attempt to manage or regenerate it, and the Add and
  Edit Server dialogs say so plainly - including the consequence, which is that memory, admin
  password, data path and server name changes made in the panel will not reach the server unless
  you put them in your script yourself. Existing setups already pointing at a launcher file keep
  working exactly as before. Server paths are now also checked when saved: previously neither the
  install path nor the server path was validated at all.

## [1.2.7] - 2026-08-27

### Security

- **Live log, performance, and player-list streams over the socket connection were gated on being
  logged in, not on permission.** The equivalent web requests already checked the specific
  capability each of those needed - diagnostics access for logs and performance, player-list access
  for players - but the socket subscriptions feeding the dashboard's live updates only checked that
  a session existed. A moderator account, which never holds diagnostics access under the default
  roles, could still subscribe to the same live diagnostics stream an administrator sees. All three
  subscriptions now check the same capability their web equivalents require.

- **A password typed into an RCON command reached the logs, the command history, and a live
  broadcast to every connected dashboard, in plain text.** Typing `adduser` to whitelist a player -
  or anything else typed directly into the RCON console - is the one command that carries a real
  password, and six separate places wrote it out unredacted: the saved command history, a
  debug-level log line, two warning-level log lines shown when the server rejects a command, the
  log line written for every command run through the console, and the live broadcast that pushes
  each command and its response to every dashboard subscribed to the log stream. Two of the six
  fire at the default log level, so no special configuration was needed to leak. All six now redact
  the password before it leaves the function that would have written or sent it.

- **The server's RCON and join passwords were readable in plain text in more places than the
  console.** Scanning for existing servers copied a discovered server's real RCON password into the
  browser and back on every scan. The raw and structured configuration-file editors returned the
  live password in the response and displayed it in a visible field. Saving a configuration template
  kept a permanent, plain-text copy of whichever password was set at the time, with no way for a
  later password change to ever reach it. All four now mask or omit the password at the point it
  would have left the server, and saving a masked field back no longer overwrites the real password
  with the placeholder.

- **A role granted a broad automation capability could reach specific, more sensitive actions it was
  never meant to.** Kicking, banning, or banning by IP or Steam ID; god mode, invisibility, noclip,
  and healing any player; and scheduling a server restart, save, or broadcast message each has its
  own capability when reached directly - but all of them could also be reached through the generic
  PanelBridge command relay or the task scheduler using only the broader capability those systems
  require, bypassing the narrower one entirely. Not reachable through any built-in role, which
  already holds both capabilities involved, but a custom role built around automation or
  world-event permissions could gain moderation or GM-tool power as an unintended side effect. All
  of the affected actions now also check the same specific capability their direct route requires.

- **Sending a message as the server, or endangering a specific player, required only the same
  permission as changing the weather.** Eleven actions that can put words in the server's mouth or
  put a named player in danger without their consent - admin and general chat broadcasts, spawning
  zombies near or behind a player, triggering a horde, and playing a gunshot, alarm, or other sound
  at a player's location - shared a capability with genuinely world-wide, non-impersonating effects.
  They now have their own capability, admin-only by default for both moderators and technicians,
  including when scheduled rather than triggered directly.

- **Eight of the permissions an administrator can grant undersold what they actually allowed.**
  Diagnostics access can copy the entire data directory - including every server's RCON password and
  the panel's own signing secret - to any path outside a short system-directory blocklist. RCON
  access grants read access to the full, unredacted command history. Mod management can extract the
  operator's live Steam session from their browser and overwrite the panel's stored Steam
  credentials. Five more descriptions had similar gaps. All eight now name what they actually grant,
  in every language the panel supports.

- **Deleting a server's install folder or map data checked that the target folder looked right, not
  that it was the right folder.** Deleting an install folder only required a marker file with a
  recognizable name to exist somewhere in the target directory - trivial to create anywhere on the
  host - and the map-chunk deletion tools accepted a custom path validated mostly by matching pieces
  of its name against expected words. Both now require the path to genuinely belong to a server or
  save location the panel already knows about, not just look like one.

- **The panel handed out a live Steam login token over its own API.** Extracting Steam credentials
  from a browser profile returned the session cookie and login token in the response body, so an
  account with mod-management permission - which includes the technician role, below administrator -
  could ask one endpoint for the panel host's live Steam session. The extraction now saves the
  credentials on the server and returns only whether it worked; the token never crosses the wire.

- **A server name could be made to point somewhere it should not.** The panel validates server
  names carefully everywhere it manages several servers, but one older settings screen accepted the
  name without checking it, and that value was used to build a file path. A name containing path
  navigation could therefore read or overwrite files outside the folder it was meant to stay in,
  including the name of the startup script the panel runs. Setting it required an account with
  permission to change panel settings, and the affected code path only runs on installations still
  using the original single-server settings rather than a server profile - but neither is a reason
  to leave it. The name is now checked when it is saved *and* again every time it is read, so an
  unsafe value already stored on an existing installation stops working too, without any migration
  step. It is ignored rather than used, and the panel behaves as though no name were set.

### Fixed

- **A server's saved settings could be replaced with a blank configuration when it started.**
  Before starting a server, the panel checks whether that server already has a configuration file,
  so that it can add the remote-console settings it needs on a genuinely new one. That check looked
  in only one of the four locations the rest of the panel recognises - different Project Zomboid
  installations and versions keep the file in different places, and the panel has always accepted
  all four everywhere else. On an installation whose real configuration lives in one of the other
  three, the check could not see it, concluded the server had never been set up, and wrote a fresh,
  almost-empty configuration in its place. Project Zomboid then supplied its own built-in defaults
  for everything that file did not mention - the server password, the mod list and every sandbox
  setting - which from the outside looks exactly like the server reverting to default. This was also
  the one configuration write that did not take a backup first, so the panel's own backup screen
  could not undo it. The check now looks in every location the panel recognises, and only treats a
  server as new when no configuration exists in any of them. Reported by a user whose settings and
  mod list reverted after a restart; this closes a demonstrated gap in the panel's own handling of
  those locations, and whether it was the exact cause of that report is still being confirmed.

- **Two backups taken within the same millisecond silently destroyed one of them.** Startup-script
  backups and configuration-file backups were both named from a timestamp precise to the
  millisecond, so two taken close together - an edit saved twice quickly, several servers backed up
  in the same pass - produced the same filename, and the second silently overwrote the first with no
  warning. Both now add a counter to the name the moment a collision would occur, so every backup
  taken is kept.

- **Fixing the collision above broke which backup got deleted first.** The counter added to a
  colliding backup's filename sorts before the plain name it disambiguates from as plain text, so
  the configuration-backup pruner - which compared filenames as text rather than the time the file
  was actually created - could rank the newest backup in a colliding pair as older than it really
  was, and delete it first while keeping the truly older one. This is very likely the cause of a
  report received today that backups looked inconsistent, with the most recent one over a week old.
  The pruner now sorts by the backup file's real creation time.

- **Two restore requests arriving close together could both run at once.** The panel refuses to
  start a second backup restore while one is already in progress, but the flag that blocks it was
  only set after an earlier check finished, leaving a window where two requests - a double-click
  before the button disabled, two admin sessions, a retried request - could both pass the check and
  restore concurrently, silently mixing or losing data. The flag is now set before that check begins.

- **Docker panel updates no longer stop after building with a duplicate container-name error.**
  The updater now gracefully replaces an existing manually created panel container before Compose
  recreates it, and uses the same safe replacement path during rollback.
- **A server created by the setup wizard could not start at all.** The admin password you typed was
  never saved with the server, so the panel launched Project Zomboid without it - and on a brand new
  server, where the game has to create the admin account, it stopped and asked for the password on a
  console that was not there, then exited. The logs showed only a Java error. Reported by two people
  on Discord, whose workaround - setting the password again on the server's own screen - was itself
  the clue: that was the only path that ever saved it. The wizard now saves it, and if a first start
  would fail for this reason the panel refuses and tells you where to set it instead of launching a
  server it knows will die. Three other settings were being dropped the same way, including the
  Docker container name, and a test now fails the moment a fourth one is.

- **Starting a stopped server quietly overwrote your startup script.** Every start rewrote
  `StartServer.bat` and its Linux twin with the panel's own generated version, so any Java or JVM
  flags you had added by hand disappeared with no warning - and the only nearby explanation said the
  panel would "detect" the file, which is the opposite of what it did. The panel now notices when the
  file is not the one it last wrote, keeps a timestamped copy beside it, and tells you where that
  copy is. Your configuration changes still take effect every time.

- **The UPnP tick box did nothing.** It was saved in two places and read in none; the setting that
  actually matters lives in the server's own configuration file, which only one screen ever wrote.
  Setting it in the wizard, or later on the server's own page, now reaches that file - and the panel
  says plainly that the change applies the next time the server starts, because that is when the game
  reads it.

- **"Restart initiated" was all you ever got.** Starting a restart or running a scheduled task by
  hand reported success immediately - meaning the request was accepted, not that it worked - and a
  genuine failure was written only to a log file you would never see. The real outcome now reaches
  you when it happens, wherever you are in the panel.

- **A badge could say three mods needed updating long after they were updated.** The count was only
  ever sent when it went up, never when it went down, so it could be wrong in one direction for the
  rest of the session. And the OIDC "Discovery succeeded" panel stayed on screen after you edited the
  client secret, implying credentials had been verified when they had not - so a broken login could
  be saved with a green tick in front of it.

- **Wiping a server destroyed the whole world with no way back.** Deleting the map, players or
  accounts had no backup step at all, while the equivalent chunk-deletion tools have offered one
  for a long time - and the confirmation only reassured you that your settings were safe, never
  saying the world itself was gone for good. A wipe now takes a backup first, on by default, and
  stops without deleting anything if that backup fails. The dialog says plainly what is about to be
  lost, and shows the backup's progress so a large world does not look like a freeze.

- **Closing the tab during an install lost the outcome entirely.** The wizard reported progress to
  the page and nowhere else, so a refresh, a stray click, or simply waiting elsewhere during a
  multi-gigabyte download meant the result - success *or* failure - arrived to nobody. The wizard
  now remembers an install was started and offers to pick it up where you left off.

- **"Failed to create server entry", on a server that was created.** Registering the new server and
  switching to it shared one error path, so a problem with the second step reported the first step
  as broken. The two now report separately.

- **The panel told you, in every language, to set an .ini key Project Zomboid does not recognise.**
  It said `LuaChecksum=false`; the real key is `DoLuaChecksum`. Anyone who followed the instructions
  exactly left the setting at its default and PanelBridge silently never worked. Corrected in 26
  places across all six languages, including the demo data, which was reading the wrong key for real.

- **The panel sent you to a button that had been renamed.** "Test SFTP" became "Verify and prepare
  SFTP", but the setup walkthrough and an SFTP error message still used the old name in all six
  languages. The last one lived in the message shown when the failure is unrecognised - exactly when
  you are already stuck.

- **Saving any setting failed when SFTP was switched off** (#118). The panel shipped `22` as the
  default SFTP port and then refused it, because one port rule was shared between ports the panel
  opens itself and ports it connects to elsewhere. Those are now separate rules, and the fields of any
  switched-off feature - SFTP, HTTPS, mod auto-restart, update warnings, auto-export and
  auto-reconnect - no longer block unrelated saves. Turning a feature on and configuring it in the
  same save still validates, because the check reads the settings you are submitting rather than the
  ones already stored.

- **The dashboard said "Container down" while the Docker panel showed it running** (#114). The status
  badge was reading a local process scan that cannot see inside another container. It now reads the
  container itself, and says "unknown" rather than "down" when it genuinely cannot tell. The badge
  turned out to be one of four places that made the same mistake: the dashboard headline (which also
  decided whether Start and Stop were available), the server cards, and the sidebar status dot -
  which had no such check at all, so it was wrong on every page for Docker and remote servers
  alike.

- **Number fields snapped back to a default the moment you cleared them.** Clearing a port to retype
  it silently restored `27015` or `16261` under your fingers. Fields across the setup wizards, server
  settings, players, scheduler, mod options, the item spawner and the map tools now keep what you
  typed and refuse on save instead. Memory sliders and summary screens no longer render `NaN` while
  a field is mid-edit.

- **Advice you could see but not act on.** The PanelBridge status badge told you where to go and was
  not clickable; empty screens could not offer a destination at all. Both now work. RCON
  authentication failures and permission-denied errors also point at the place that fixes them, and
  the login screen explains why local account recovery is unavailable instead of staying silent.

### Added

- **Swap is now shown alongside memory on the dashboard.** Host memory sitting at 95% is either
  perfectly normal or nearly fatal, and the panel had no way to tell you which. The telemetry card
  now reports host swap on Windows, Linux and macOS. A machine with no swap configured is shown as
  exactly that - a real answer, not an alarm - and if the figure genuinely cannot be read, it says
  so rather than reporting zero.

### Changed

- **Error messages now speak your language, and say what to do about it.** The panel already
  translated most of its failures, and then showed you the raw English one anyway, because the screen
  read the wrong half of the reply - so a French user saw an English sentence that had been sitting
  translated in the same file all along. Roughly a hundred and thirty places across every page now
  use the translated message, and point at the screen that fixes the problem where one exists. SFTP
  and player-moderation failures gained proper translated messages of their own, keeping the specific
  detail - the path, the error code - rather than replacing it with something vaguer.

- **Warnings now match what is actually at stake.** Stopping a server looked as alarming as deleting
  one, on one page but not another; kicking or banning a player from the moderation tools happened on
  a single click with no confirmation at all, while the same action elsewhere asked first. Fifty-two
  confirmation and warning styles were reviewed against a single rule - how recoverable is it, and
  does it affect anyone but you - so that the serious ones stand out instead of blending into the
  routine ones.

- **Buttons for actions your role could not perform were often still clickable.** The server was
  already the real authority - every one of these routes was already gated there - but roughly a
  dozen pages let you click through to a request the server would then refuse, sometimes only after
  a confirmation dialog and a wait. Servers, Mods, Players, Discord, the RCON console, Scheduler,
  Chat, the Dashboard, server setup, Backups, ChunkCleaner, WorldMap, Templates, and server
  configuration now disable or hide those controls up front, and a new lint rule stops a future page
  from shipping the same gap.

- **Installation guides for every setup**, in `docs/install/`: Windows, Linux, Docker and Unraid,
  rented/managed servers, and a symptom-first troubleshooting guide. They ship inside the release
  archive, so they work with no internet. The README is now a one-read chooser rather than five
  platforms interleaved.

## [1.2.6] - 2026-08-25

### Fixed

- **Horde spawning now creates zombies on Build 42 instead of reporting a false success.** The
  PanelBridge was calling a different `VirtualZombieManager` overload that does not accept map
  coordinates, then treating the resulting no-op as a confirmed spawn. It now uses the coordinate
  API, counts returned zombies, and reports failure when none were created.
- **Docker panel updates no longer stop after building with a duplicate container-name error.**
  The updater now gracefully replaces an existing manually created panel container before Compose
  recreates it, and uses the same safe replacement path during rollback.
- **Docker-managed servers no longer appear stopped on the Dashboard.** Active status now reads the
  mapped container from Docker instead of scanning only the panel host, refreshes after lifecycle
  actions, and reports an unknown state when Docker status cannot be verified.
- **Manual backups no longer retain hundreds of thousands of ZIP entries in the Node.js heap.**
  Large saves now stream file data while writing the ZIP central directory to disk, and abandoned
  backup temporary files are cleaned up before the next run.
- **Manual upgrades no longer leave a permanent false update-failure banner.** If the panel is
  already running a newer version and the obsolete staged binary is gone, the old pending marker
  is cleared automatically; genuine failed applies remain visible and retryable.
- **New Docker installs no longer start an unreachable Project Zomboid server.** The primary
  Docker setup now uses a one-command all-in-one installer when the panel owns PZ. It validates
  Docker, generates secrets and LAN access settings, pulls exact release images with a local-build
  fallback, installs PZ, and publishes both required UDP ports automatically. The panel-only setup
  remains available for existing servers.
- **Conflict scans with heavily overlapping mod files no longer exhaust the panel's Node.js heap.**
  The grouped pair output now has its own global budget, preventing a bounded file index from
  expanding into millions of duplicate pair-file rows while building the response.
- **Mod conflict results now stay truthful after load-order changes.** Critical, Medium, and Low
  pair totals are mutually exclusive; winner badges refresh after reordering; cached scans detect
  order changes; incomplete scans cannot report a clean result; and labels distinguish
  higher-impact conflicts from low-impact file overrides.
- **Mod and update shortcuts now open the relevant settings directly.** Workshop Collection's
  Configure action opens the Mods tab, and the sidebar Update badge opens the Updates tab.
- **Reviewing an unresolved `Mods=` diagnostic now opens the setting that can fix it.** The action
  opens Server Configuration filtered to `Mods`, carries the exact unresolved IDs into a visible
  warning, and no longer sends operators to the unrelated missing-dependencies screen.
- **Lifecycle operations now fail closed when process state is unknown.** Server start/restart,
  backup restore, Docker panel updates, status reporting, and the Windows force-stop path no
  longer treat a failed process scan or unconfirmed kill as a clean stop.
- **Backup and scheduler settings reject malformed values instead of silently coercing them.**
  Six-field cron schedules, invalid booleans/counts, malformed numeric query limits, and invalid
  discovered ports are now refused or safely bounded.
- **Scheduled-task mutations roll back completely when rescheduling fails, and deleting a missing
  task no longer reports success.**
- **Standalone and discovery metadata now stays truthful.** Linux launchers no longer promise a
  fixed port, Steam Finder preserves false dedicated flags, and malformed discovery settings are
  reported instead of replaced with defaults.
- **Backup archives are safer and more reliable.** Same-millisecond filename collisions are
  avoided, symbolic links are not followed outside the save directory, and audit-log failures no
  longer turn completed backup/restore operations into hangs or false failures.
- **Player toggles and RCON ports now require correctly typed input, and diagnostics preserve an
  unknown server state instead of displaying a false stopped state.**
- **Server Finder now handles A2S challenge responses, and PanelBridge enforces its command budget
  for rejected or duplicate queue entries as well as successful commands.**
- **Multi-server profiles reject malformed bodies, ports, flags, and empty updates; startup will
  not auto-launch a duplicate server while process detection is unavailable.**
- **Active-server RCON changes now report reconnect failures instead of silently claiming a refresh.**
  Malformed persisted RCON ports fail closed, and per-server status keeps healthy profiles visible
  when another profile contains invalid data.
- **Scheduler, configuration, player, and PanelBridge endpoints now fail cleanly on malformed bodies
  and boolean values.** Cron previews and unattended jobs share the same five-minute guard, including
  bare minute ranges, and malformed task/profile IDs cannot be truncated into another record.
- **Game-port guidance now matches the derived UDP-port limit.** The valid maximum is 65534, while
  RCON retains the full 1-65535 range.

## [1.2.5] - 2026-08-25

### Fixed

- **Standalone self-updates could apply a stale executable from a mismatched release.**
  Updates now verify that the downloaded binary and release archive share the
  expected version and checksum, and the release pipeline refuses to publish
  artifacts built from a different package version.

- **Fresh all-in-one installs could fail with SteamCMD's misleading "Missing file
  permissions" error.** SteamCMD and the panel now receive an explicit writable
  home directory instead of inheriting an invalid root home in non-interactive
  containers.

## [1.2.4] - 2026-08-25

### Fixed

- **Scheduled backups could exhaust the packaged panel's Node.js heap on large
  saves.** Backup traversal now uses bounded directory handles and feeds ZIP
  entries one at a time instead of materializing directory listings or the
  archiver's recursive glob queue.

## [1.2.3] - 2026-08-24

### Fixed

- **INI validation feedback**: identify the invalid INI values that keep the save action disabled, instead of leaving the operator without an explanation.

## [1.2.2] - 2026-08-24

### Fixed

- **Reverse-proxy requests triggered `ERR_ERL_UNEXPECTED_X_FORWARDED_FOR`** when Express saw
  `X-Forwarded-For` but did not trust the configured nginx hop. `TRUST_PROXY` now accepts a hop count,
  IP, subnet, or comma-separated IP/subnet list, and the Docker/systemd templates document how to set it
  without enabling unsafe trust-all behavior (#110).

- **World Map fallback zoom stopped at low resolution when build discovery returned HTTP 403.** The
  hardcoded 42.20.0 fallback now preserves its verified level-22 tile ceiling while still falling
  back to coarser tiles for individual missing edge tiles.

- **Windows server-state checks could not distinguish an empty successful process scan from a failed
  PowerShell probe.** The panel now invokes PowerShell explicitly, reports diagnostics, and fails
  closed when the probe returns an error or stderr output.

- **World Map bridge polling could overlap while large responses were still in flight.** Player and
  vehicle/safehouse polling now uses single-flight gates to prevent competing requests and reduce
  memory pressure.

- **Windows release packages could contain an LF-only `Start.bat`.** The launcher generator now
  writes CRLF line endings for reliable Windows execution.

## [1.2.1] - 2026-08-23

### Fixed

- **World Map went black above ~137% zoom** while player and vehicle markers kept showing (#109). The
  panel assumed the map was rendered to full depth and asked for tiles that do not exist. It now checks
  how deep the map really goes, and covers any missing tile with the next coarser one instead of nothing.

- **Scanning a large mod library for conflicts could crash the panel.** The file index was capped per
  mod but not in total, so it grew until memory ran out - 150 mods was enough to exhaust 4GB. Now capped
  overall, and it tells you when the conflict list is incomplete rather than showing a partial one.

- **A scheduled task could be set to run every few seconds.** The five-minute minimum only understood
  5-field cron; a 6-field one had its seconds column read as minutes. Seconds-precision schedules are
  now rejected with a clear message.

- **A config template could rewrite your RCON password, ports and public server name.** The list of
  protected settings was read from the template itself, so a template declaring it empty switched the
  protection off. That list is now fixed in the panel and a template may only add to it.

- **Applying a template to a non-selected server skipped the are-you-stopped check.** The panel can only
  inspect the active server, so it now declines and asks you to switch to that server first.

- **Twelve places showed "something went wrong" when the panel knew exactly what failed** - clearing the
  server log, seven actions on the Debug page, the Dashboard auto-start setting, and loading your
  servers, scheduled tasks and backups. All now report the real reason.

- **Two more places where text or a button ran off a phone screen:** the Server Log's file path, and the
  button row above Server Configuration that pushed Save past the right edge.

- **Scanning a large mod library froze the rest of the panel.** The scan never paused, stalling the
  player list, RCON and every other tab. Just under 0.7s in a single block, now under 30ms.

- **Ban and Unban by Steam ID accepted anything you typed**, unlike the allowlist field beside them. All
  three now enforce 17 digits.

- **The panel's own port accepted any number, then sent you to a dead address.** Restart Panel pointed
  the browser at whatever you typed while the panel fell back to 3001. Out-of-range ports are now
  refused, as on the HTTPS port field.

- **Out-of-range numbers in the Install and Quick Setup wizards were silently replaced.** Type port 80
  and the server installed on 16261 with no message. Those fields now refuse and name the valid range.

- **Mod thumbnails did not load for anyone in 1.2.0.** Image tags cannot send a login header, and last
  release's group-wide permission gate rejected them before checking anything else. The exemption is now
  explicit at the gate, with a test.

- **Add/Edit Server accepted out-of-range game and RCON ports.** Only one of the four fields had a range
  check; all four now do.

- **Removed Create Faction and Remove Faction from the Events page.** Project Zomboid provides no way to
  do either from a mod, so both had always failed.

- **Four more places could act on a server whose state the panel could not determine** - deleting chunks
  or a region, restoring a backup, applying a template, and clearing stale locks. All now refuse rather
  than treating "cannot tell" as "stopped".

- **A sandbox setting could report saved and be gone after restart.** The game's world-save result was
  discarded, so a failed save still reported success. It is now checked and reported.

- **Several RCON-only actions reported success while doing nothing**, because only one wording for
  "the game refused this" was recognised. Kicking never sent the reason, releasing a safehouse cannot
  work over RCON at all, and god mode/invisibility on another player used the self-targeting command.

- **Three more places reported success without checking:** the second half of a template apply, a
  Discord reconnect after changing token or server ID, and the reload half of save-and-reload.

- **The off-screen-button bug fixed for Backups was hiding on three more screens** - Scheduler, Debug
  Logs and Players. The fix now lives in one shared component instead of being copied a fifth time.

- **Several disabled buttons and badges explained themselves only to a mouse.** The Mods page
  Add/Remove buttons, the PanelBridge connection badge and a mod conflict badge now work for keyboard,
  touch and screen-reader users.

- **Player traits never loaded on Build 42.** All three method names the bridge tried are absent from
  B42. Fixed alongside two of the same kind: enum sandbox options and inventory progress values.

- **Deleting the active server left the panel talking to the deleted one.** The database updated but the
  connection layer was never told. It now uses the same path as activating a server.

- **Password changes had no length limit and were silently truncated.** The hashing stops reading after
  72 bytes, so two long passwords sharing a prefix unlocked the same account. Overlong passwords are now
  rejected.

- **The Server Log's "Clear" button deleted the real log file** while its tooltip promised it did not -
  permanently, with no confirmation. It now asks first and the tooltip is honest.

- **The "server is running" notice claimed every setting needed a restart**, untrue on three of the four
  screens it appeared on. It now says that some changes need a restart and the save confirmation tells
  you which.

- **The map repeated the same format-discovery lookup for every tile** on first load. One lookup is now
  shared.

- **Missing map tiles were indistinguishable from a page frozen mid-load.** The upstream service is
  missing a block of Build 42 tiles; confirmed-missing tiles now render as a deliberate-looking area.

- **Map Cleanup read your entire save twice on open.** Both answers now come from one pass - on a
  147,000-chunk save, 15.3s to 5.6s.

- **Behind a reverse proxy, every visitor looked local.** Local-machine account recovery decided by
  request address, and with nginx or Caddy in front every request arrives from localhost. The panel now
  detects the proxy, stops claiming it can tell, and points you at the two paths that still work.

- **"Cannot verify whether the server is stopped" - the panel could never confirm a stopped server on
  Windows.** An empty process list read as a failed check, so anything needing a confirmed-stopped
  server refused forever. Three related faults fixed alongside. Not new in 1.2.0 - the old code read a
  failed check as "stopped", so a wipe or update could have run against a live server; 1.2.0 made it
  visible.

- **Thirteen faults in the in-game bridge**, found by the first automated audit of all 96 commands -
  mostly reporting success without checking. Hotwires reported as crashes, unverified horde counts, and
  the same fault in healing, teleport, god mode, noclip, sandbox settings and the power/water controls.

- **A Diagnostics check silently stopped answering on large saves.** The stale-lock scan timed out and
  showed nothing at all - no error, no warning - while the abandoned scan kept running. It now stops
  cleanly and says it could not finish. The manual clear-stale-locks action had no time limit at all.

- **Map Cleanup opens roughly twice as fast**, following the earlier fix: the initial save listing
  walked every chunk file before you had picked a save, then the next step walked them again. 13.7s to
  6-8s on a 147,000-chunk save.

- **The wipe preview froze the whole panel while counting** - over twenty seconds of unresponsiveness on
  a large save, for every signed-in admin. It no longer blocks, and says so if it cannot finish rather
  than presenting a possibly-incomplete total.

### Added

- **In-game actions now report whether they were confirmed** - confirmed by reading the game's state
  back, done but not verifiable, or no verification at all (meaning your bridge mod is older than the
  panel). Toggles now wait for that confirmation instead of switching the instant you click.

- **The panel is now available in Haitian Creole.** Kreyol ayisyen joins the other five languages - all
  55 sets of text, around 7,000 strings. Translated carefully from a shared glossary but not by a native
  speaker; the genuine judgment calls are listed in `client/src/locales/GLOSSARY.ht.md` for review.

- **Two more Debug page health checks:** one reports how many mods have no Workshop thumbnail and why
  (and stops re-requesting them once it knows Steam is unreachable), the other lists RCON commands the
  game itself refused over the last day.

## [1.2.0] - 2026-08-22

> **TL;DR:** This is a big update. The panel now has broader multilingual support,
> translated server settings and contextual help, stronger config, server lifecycle,
> mod, workshop, backup and authentication workflows, richer support bundles, and
> a substantial reliability, security and release-tooling pass. Earlier releases
> below cover Build 42 compatibility, PanelBridge, Docker, map handling, Discord,
> and the fixes that made the panel safer to operate day to day.

### Added


- **The support bundle now knows about everything this release added.** The zip you generate from the
  Debug page is what someone looks at when they are trying to help you, and it had not kept up. It
  now also reports your single sign-on configuration, which roles exist and who holds them (so
  "why can this person not see X" is finally answerable), how the World Map worked out which map
  build to use - including whether `curl` is even installed on the host - the health of the panel's
  own database writes, your recent backup runs, the Discord bot's connection state, and whether the
  game server was actually running at the moment the bundle was made. It also records which
  language the panel was being used in - and says so plainly when it cannot tell, rather than
  guessing English, because a wrong guess in a support file is worse than an honest gap. Passwords, tokens and client
  secrets are still masked, and the bundle's own "what is not in here" list has been kept accurate.

- **Help where people actually get stuck.** A small "?" next to a setting now explains what it does,
  what happens if you get it wrong, and what the sensible choice is - in all five languages. It
  opens on tap as well as hover, so it works on a phone, and it is reachable by keyboard and
  readable by a screen reader. There are fifteen of them across nine screens, and that number is
  deliberate: most settings in the panel already show a permanent description under the label, and
  adding an icon there would only repeat what is already on screen. These are the places nothing was
  explaining - things like the difference between a Workshop item's numeric ID and the internal mod
  ID it actually registers (leave one out and part of the mod silently will not load), what RCON is
  and why changing its password elsewhere makes the panel lose control of the server, that applying
  a config template overwrites rather than merges, and what a Discord bot's requested permissions
  do - and, just as importantly, what they do not.
- **Server setting names and descriptions can now be translated.** The Server Configuration page
  draws its 154 server settings and 269 sandbox settings from a schema that held its text in English
  only, so that page stayed English no matter which language you picked. The text now resolves
  through the translation system, falling back to the English in the schema wherever a language has
  no entry yet - so nothing changes until a translation exists, and English never needs one.
- **The panel is now available in German**: every screen, dialog, error message and health check -
  6,855 pieces of text across 54 files - has been translated, and Deutsch now appears in the
  language picker alongside English, French, Simplified Chinese and Spanish.

  German addresses you as *du*, the way a tool you run for your own server should, and buttons read
  as instructions rather than commands (*Speichern*, *Neu starten*). Project Zomboid's own
  vocabulary stays where a German-speaking player expects it: *Mod*, *Chunk*, *Sandbox* and
  *Safehouse* keep their English forms, as do mod IDs, Workshop IDs, chat tags like `[ADMIN]`,
  `SERVER.INI` section names and SteamCMD's own output - so what you read in the panel still matches
  what you see in a real log. A shared glossary keeps one word per concept across every screen.

  German is longer than English - roughly a third longer, on average - so labels that live in narrow
  spaces were written short on purpose: status chips, tab names, table headers and the CPU / RAM /
  Netz / Disk row on the server card keep the compact wording German server tooling already uses.

  Sentences that name something you picked - a mod, a player, a preset - were rewritten so the
  grammar around them cannot go wrong. German changes the article and the ending depending on the
  word being substituted, which no translation can know in advance, so those messages put the name
  after a colon or at the front of the sentence instead of guessing.

- **The panel is now available in Spanish**: every screen, dialog, error message and health check -
  6,855 pieces of text across 54 files - has been translated, and Español now appears in the
  language picker alongside English, French and Simplified Chinese.

  Spanish addresses you directly, the way a tool you run for your own server should, and keeps
  Project Zomboid's own vocabulary where a Spanish-speaking player expects it: mod, chunk and
  sandbox stay as they are, along with mod IDs, Workshop IDs, chat tags and SteamCMD's own output.
  A shared glossary keeps one word per concept across every screen.

- **The panel is now available in Simplified Chinese**: every screen, dialog, error message and
  health check - 6,855 pieces of text across 54 files - has been translated, and 简体中文 now appears
  in the language picker alongside English and French. The choice is remembered in your browser.

  Project Zomboid's own vocabulary was kept where a Chinese-speaking player would expect it: mod IDs,
  Workshop IDs, chat tags like `[ADMIN]`, `SERVER.INI` section names and SteamCMD's own output are
  left exactly as the game and the tools print them, rather than translated into something you could
  not match against a real log. A shared glossary keeps one word per concept across every screen -
  the same term for "server", "backup" or "permission" wherever you see it.

  A test enforces that Chinese has every key English does, with no gaps and no leftovers, so the
  translation cannot quietly rot as the panel grows.

- **Panel settings, Integrations and Operations are reachable before you add a server.** With no
  server configured, thirteen of the fifteen sections in the menu were switched off - including
  three that have nothing to do with a game server. You can now open your own panel settings and set
  up Discord on a fresh install. The sections that genuinely do need a server still say so, and now
  say it in a tooltip you can actually see rather than one that takes a second to appear and never
  appears at all on a touchscreen.

- **Roles & Permissions groups its capability list, and the pages that load slowly say so.** The
  permission matrix opens with twelve groups you can collapse, so a long list is navigable instead
  of endless; everything starts expanded, so nothing changes unless you want it to. Users, Roles and
  Settings now show the shape of the page while it loads rather than a bare spinner.

- **A Sign-in (OIDC) settings screen: single sign-on can be set up from the panel itself, without
  editing environment variables and restarting.** OIDC (Google, Authentik, Keycloak, Azure AD and
  anything else that speaks the standard) previously had to be configured by editing environment
  variables and restarting; it can now be configured under Access Control > Sign-in, and the change
  takes effect immediately. Enter your provider's address, client ID and secret, and press Test
  Connection to check the provider answers before you save.

  The redirect URI - the one value your identity provider needs and that you cannot guess - is
  worked out from the address you are actually using to reach the panel, so it is correct behind a
  reverse proxy, and is offered with a single action that fills it in and copies it. The client
  secret is stored outside the main database, is never sent back to the browser (not even masked),
  and is never shown back to you once saved. If you had already set any of this through environment
  variables, those still win, per field, so nothing you pinned deliberately gets overridden.
- **You can now delete a user**: the Users screen could create and list accounts but there was no
  way to remove one. There is now. The panel refuses to delete the last account that can manage
  users and roles, so you cannot empty out your own administrators, and it refuses to let you
  delete your own account - ask another administrator to do that, since deleting yourself would
  sign you out mid-action with nothing left to sign back in to.

  **Deleting someone takes effect immediately, not whenever their session would have expired.** If
  they are signed in right now on another machine, their very next click fails. This was verified
  by signing a real session in and deleting the account underneath it, not by reading the code.
- **A Users screen, and a new Access Control section in the menu**: there is now a screen listing
  everyone who can sign in to the panel, and a form to add someone. The role picker offers every
  role that actually exists on your panel, including ones you created yourself, rather than only
  the three built-in ones. Users and Roles & Permissions have moved out of Settings & Tools into
  their own Access Control section, since managing who can do what is not a tool.

- **The three Access Control screens now look like the rest of the panel**: Users, Sign-in and
  Roles & Permissions were built last and did not quite match the twenty screens around them.
  They now carry a short label above their titles the way the panel's other sections do - one that
  names the page rather than the section, since no two sibling pages elsewhere in the panel repeat
  the same one. Users' header icon matches its own menu icon, the Sign-in form is split into
  Provider and Advanced groups presented the way Settings presents its own groups, instead of seven
  fields of identical weight, and the permissions grid's twelve group headings read as headings
  rather than as more rows. No colours, fonts or components were invented for this - every change
  reuses something the panel already does elsewhere.

- **Server install and update progress now reports in French**: the running commentary while the
  panel installs or updates a server - downloading, extracting, verifying, saving RCON settings,
  installing the PanelBridge mod, and the completion and failure lines - is now written in French
  instead of English.

  **SteamCMD's own output is deliberately left exactly as SteamCMD prints it.** Those lines are the
  tool's words, not the panel's, and translating them would mean showing you French that SteamCMD
  never produced and that would not match a real SteamCMD log if you compared them. The two kinds of
  line were previously indistinguishable to the panel; they now travel differently, and a raw
  SteamCMD line is structurally incapable of being translated by accident.

- **Debug > World Map now reports in French too**: the fourteen health checks behind the World Map
  tab - whether the map tiles were found, which game build they came from, whether the PanelBridge
  mod is running and heard from recently, and which save the panel is reading - are now written in
  French rather than falling back to English. Checks whose wording genuinely changes with the
  situation get a properly written French sentence for each case, not one sentence with a word
  swapped out. As with the Diagnostics tab, a test enforces that every check has both languages and
  that no entry is left behind for a check that was removed.

- **Debug > Diagnostics now reports in French**: 46 of the 47 health checks - their titles, their
  verdicts and the specific details they carry, such as how many mods are affected or which folder
  is missing - are now written in French rather than falling back to English. Checks whose wording
  changes with the situation, not just the numbers, get a properly written French sentence for each
  case instead of a translated sentence with an English word dropped into it.

  One check is still English: the configuration-drift check, which stitches together a variable
  number of separate findings into one sentence. Translating it correctly means changing what the
  server sends, not just the wording, so it was left alone rather than half-done.

  A test now enforces that every check the panel can produce has both an English and a French
  entry, and that no leftover entry survives for a check that was removed - so this cannot quietly
  rot the next time someone adds a health check.
- **The parts of the panel that appear on every screen are now in French too**: the
  connection-status indicator, the server and PanelBridge status badges, the disk-space warning
  banner, both crash-recovery screens, the keyboard shortcuts dialog, the folder browser, the
  "add discovered server" wizard, and every Simulation Templates dialog. Previously a French
  operator could open any of these from an otherwise-French page and land back in English.
- **A Roles & Permissions screen, so the permission system is something you can actually see and
  use**: until now roles and their permissions existed only inside the server, with no way to look
  at them. There is now a screen at Roles & Permissions showing every role as a column and every
  permission as a row - 27 permissions in 12 groups. Tick a box to grant a permission, untick it to
  take it away, and it saves as you go. You can create a role, rename it, delete it, and put a
  person on it.

  The screen refuses, with the reason spelled out, any change that would leave nobody able to manage
  users and roles - so you cannot lock yourself out of your own panel by editing the wrong box. The
  permission list is read from the server rather than written into the screen, so it cannot drift
  out of date. Available in English and French.
- **A custom role can now actually be given to someone**: previously the permissions work let you
  create a role but only the built-in administrator, technician and moderator roles could be assigned
  to an account. Any role can now be assigned. The panel refuses a change that would leave nobody able
  to manage users and roles, so it is not possible to lock yourself out by moving the last
  administrator onto a role that cannot undo it.
- **Regenerate the login signing key from Settings**: an administrator can now replace the key that
  signs login sessions, from Settings > Security. You would do this if a backup taken before this
  release - which still contains the old key in plain text - may have been exposed. It signs out
  every user on every device immediately, including you, and the screen says so twice before you
  confirm it.
- **Roles are becoming editable, not fixed**: the panel now stores roles in its database with a list
  of what each one is allowed to do, instead of three names hard-coded into the program. Upgrading
  changes nothing you can see - your existing administrator, technician and moderator accounts keep
  exactly the permissions they have today - but it is the foundation for creating your own roles and
  editing what each may do. The screen for that comes next.

- **French, phase 2 - Dashboard, Console and Players**: the dashboard, the whole Console page (server
  log viewer, RCON console, quick commands, broadcasts and command history) and the whole Players page
  (roster, kick and ban dialogs, item and vehicle spawning, XP, powers, notes, activity log and
  character import/export) are now available in French, alongside sign-in, first-run setup and the
  navigation. Project Zomboid's own log tags and Steam ID formats stay as the game writes them. The
  remaining screens follow.

- **French language support (phase 1)**: sign-in, first-run setup and the sidebar navigation can now
  be switched between English and French, with the choice remembered in your browser. The remaining
  screens are still English only and will be translated in stages.

- **User roles**: accounts can now be created as **administrator**, **technician** or
  **moderator** instead of every account being an administrator. Technicians can operate the server
  — start, stop, backups, mods, configuration — while moderators hold in-game player authority, and
  only administrators manage user accounts. The last remaining administrator cannot be demoted, so a
  panel cannot be locked out of its own account management.

- **Sign in with SSO (OIDC)**: administrators can now enable sign-in through an external identity
  provider — Google, Discord, Authentik, Keycloak, or any standards-compliant OpenID Connect
  provider — alongside the existing username and password login, which always keeps working as a
  fallback even if SSO is unavailable. An external sign-in must already be linked to a local
  account to succeed; unrecognised identities are refused rather than automatically given access.

- **First-run setup now requires a setup token**: the very first account can no longer be claimed by
  whoever reaches the panel first. On a fresh install the panel prints a one-time setup token to its
  startup log, and the setup screen asks for it before creating the administrator account. Restarting
  the panel reprints the same token if it is lost, so this cannot lock anyone out. Previously a panel
  reachable over the network before setup was completed could be taken over by any stranger who found
  the port, and every page answered without a login until setup finished - now everything except the
  setup screen itself refuses until an account exists.

- **Exposure warning on startup**: a panel still awaiting first-run setup that is reachable on a
  network address now says so loudly in its startup log, naming the address, rather than leaving the
  window silently open.
- **Adding a new language is now a two-step job**: translators can add a language by registering one
  line and dropping in a folder of translation files - nothing in the application code needs
  changing. Language names are shown in their own language (Deutsch, not German), and a check fails
  loudly with the exact missing keys if a translation is incomplete. See
  `client/src/locales/README.md`.

### Fixed

Ordered so what actually hurts you comes first: things that can lose data or leave you locked out,
then who can do what, then places the panel told you something that was not true, then general
reliability, then interface and translation.

#### Data loss, dangerous actions, and things that never worked at all

- **Deleting a server's files could be done while the server was still running, and without
  confirming anything.** Removing a server with "delete its files too", and clearing a stuck
  install folder, both go through an endpoint that recursively deletes an entire Project Zomboid
  install directory - not just the saves. Wiping the world, which does comparable damage, refuses
  unless the request explicitly confirms it and refuses while the server is running; deleting the
  files checked neither. It only ever ran from a screen that asks you first, so nothing could have
  gone wrong by accident - but the only thing standing between a mistake and a deleted install was
  a screen remembering to ask. It now refuses both cases, and, like wiping, refuses outright when
  it cannot tell whether the server is running rather than assuming it is stopped.


- **On a phone, the Backups page could push the buttons for your backups completely off the side of
  the screen.** When a backup's filename was long - which it is whenever the server has a
  descriptive name, since the filename is built from it - the rows in the Backup Files list grew
  wider than the screen, carrying the view, restore, download and delete buttons out of sight. That
  list cannot be scrolled sideways, so those buttons were not just awkward to reach, they were
  unreachable: on the one page where they are how you get your data back. Most obvious in German or
  another language with longer labels, but it happened in English too. Rows now stack on narrow
  screens, so the buttons stay reachable and the filename stays readable.

- **Every support bundle ever generated was silently missing five pieces of information.** The
  section describing your server's configuration - the settings checksum, the effective settings,
  the mod list, the Workshop item list and the map - was failing to build because of a missing
  internal reference, and the safeguard that stops one faulty section from destroying the whole zip
  quietly swallowed the error and moved on. So the bundle always looked complete and never was. It
  builds correctly now.


- **The panel was quietly deleting backups you uploaded yourself**: automatic cleanup kept only the
  most recent backups and treated an archive you had uploaded by hand exactly like one the panel
  made on a schedule. On the default settings that meant a backup you deliberately saved was deleted
  within a couple of days, with nothing to tell you it had happened. The code even carried a note
  saying uploaded archives were protected - they were not. They are now: automatic cleanup skips
  them entirely.

- **If the panel could not tell whether your server was running, it assumed it was stopped.** The
  check that looks for the running game process reports a plain "not running" both when the server
  is genuinely stopped and when the check itself fails - an unreadable process list, a permissions
  problem, a hung scan. Four things trusted that answer and acted on it. **Wiping the world** could
  therefore proceed against a server that was actually running. **Updating the server through
  SteamCMD** could too - it even caught the check's own error and carried on regardless. The
  unattended auto-updater would skip saving and shutting down cleanly first. And an automatic mod
  restart could mark the update as handled without ever performing it, so it would never be retried.
  All four now tell the difference between "stopped" and "cannot tell", and refuse to act on the
  second.

- **Three things stopped working without saying so.** Mod update checking silently fell back to a
  weaker local-only comparison during a Steam outage, and reported nothing. Disk monitoring returned
  exactly the same "plenty of space" shape whether the disk was healthy or the volume had become
  unreachable, so the low-disk warning went quiet at precisely the moment it mattered. And the
  short-lived cache used when editing configuration on a remote server was keyed only on the server
  name, so changing the host or credentials and immediately reading a file could serve content
  fetched over the old connection. All three now report their real state.


- **"Success" messages that were not true**: 42 places in the panel showed a green success message
  as soon as the request came back, without checking whether the action had actually worked. Banning
  or unbanning a player, giving an item, spawning a vehicle, triggering a scheduled task, restarting
  the server and sending a broadcast all reported success even when the game server was offline and
  nothing had happened. The two worst were the restart and the broadcast: an operator would announce
  a restart to players and walk away, or believe players had been warned, when neither had taken
  place. All of these now show the real error the server returned.

- **If you locked yourself out of the local administrator account, the recovery form could never
  work.** Resetting a lost local password requires a one-time token that the panel writes to
  `data/reset-token.txt` - but the form had no field to type it into. The token was therefore always
  empty, the submit button was enabled anyway, and pressing it failed every time with a complaint
  about the missing token. This is the panel's only self-service way back into a locked-out local
  admin account, and it could not be completed by anybody. The form now has the field, and the
  button stays disabled until you fill it in.

- **A wrong HTTPS certificate path or port could stop the panel starting at all, permanently**:
  Settings accepted any text in the HTTPS certificate path, key path and port fields without
  checking them, and saved it with a success message. Nothing went wrong until the next restart -
  possibly days later - at which point the whole panel failed to start, not just HTTPS, and stayed
  down until someone edited the stored setting from the filesystem. Anyone without that access was
  locked out of their own panel by a single save. Those fields are now checked when you save, with
  a message naming the problem; and if a path that was valid later becomes invalid - moved, deleted
  or permissions changed - the panel now starts with HTTPS switched off and says so, instead of
  refusing to start.

- **The panel would not start at all on some Windows machines**: the launcher started the panel by
  its bare filename, which relies on Windows searching the folder the launcher is sitting in. That
  search is switched off by a setting some corporate and security-hardened Windows images apply, and
  when it is off the panel never starts - you get "is not recognized as an internal or external
  command", five retry attempts, and a "Panel crashed" banner that tells you nothing useful. The
  launcher now uses the full path. The rest of the launcher was checked for the same mistake; this
  was the only place it occurred.

- **The World Map was blank - every single tile was 404ing.** The upstream map host moved: tiles
  and the per-build descriptors are now served from `tiles.pzmap.org` and no longer sit under a
  `/maps` path segment. The panel was still asking for the old address, so nothing loaded at all.
  Only part of the site moved, which is what made this awkward - the map's build list is still on
  the original host and asking the new one for it fails outright - so the panel now keeps the two
  apart and uses the right host for each. The browser-direct fallback, used when a deployment lets
  the browser reach the map but not the panel, had the old path hardcoded separately and was fixed
  too. **Debug > World Map** was also reporting on the wrong address, in all five languages; a
  diagnostic that is wrong about the thing it exists to diagnose is worse than none, so it now
  probes what the panel actually requests.

- **"Ping" on the Server Finder never worked, and said "N/A" instead of saying so.** The ping
  request was sent without the panel's own credentials, so the server rejected it before it ever
  reached the game server being tested - every time, for every signed-in user. The page then showed
  "N/A", which is exactly what an unreachable server looks like, so a working server and a broken
  feature were impossible to tell apart. Pings now return real times.

- **You can now edit server configuration without stopping the server.** The panel used to refuse
  every configuration save while the server was running - the `.ini`, sandbox settings, spawn points
  and spawn regions - on the grounds that Project Zomboid would overwrite the file on shutdown and
  throw your work away. We tested that against a real Build 42 server rather than assuming it: a
  shutdown does not touch those files at all, and the next startup keeps an edit made while the
  server was running. That applies to a forced stop as well as a clean one. So the refusal was
  protecting against something that does not happen. Saving now works whenever you like, and tells
  you plainly that the change reaches the running game when the server restarts. **Restoring a
  backup and applying a template still require a stopped server** - those replace a whole file at
  once rather than editing values, and that is a different question we have not yet answered.

- **The Sandbox tab claimed to reload settings it cannot reload.** After saving sandbox settings the
  panel sent the game a "reload options" command and could report "saved and reloaded". That command
  only re-reads the main server `.ini`; it has never applied sandbox values. Until now the claim was
  unreachable - the save itself was blocked while the server ran, so the command always failed and
  you saw the honest "restart to apply" message instead. Allowing saves on a running server would
  have made it reachable for the first time and it would have "succeeded" while doing nothing. The
  panel no longer makes that claim for sandbox settings; it tells you to restart, which is true in
  every case.

- **Changing a mod setting told you to do something impossible.** Editing a mod setting reported
  "Stop the server before editing configuration" - but the Mod Settings page cannot load with the
  server stopped, so following the instruction left you with no way back in. The panel already had
  the honest message written for this case and a generic error lookup was burying it. **And the
  change now actually sticks.** The panel was refusing to save the setting to disk while the server
  ran, on the assumption that Project Zomboid rewrites its configuration on shutdown and would throw
  the edit away. We tested that against a real Build 42 server instead of assuming it: a clean
  shutdown does not touch `SandboxVars.lua` or the server `.ini` at all, and the next startup
  preserves a change written while the server was running. So the refusal was protecting against
  something that does not happen, on the one setting that could never be saved any other way. Mod
  settings now apply to the running game and survive a restart.

- **Turning mods on could silently leave some of them switched off.** When the panel writes your mod
  selection into the server configuration, a mod whose internal ID cannot be worked out is left out
  of the active list while still being subscribed - so the game downloads it and never loads it,
  and the panel used to report plain success. Saving now warns you when that happens and names the
  mods affected, so "I subscribed it and it never loads" has a visible cause instead of being a
  mystery. The underlying limitation is unchanged: a mod whose ID cannot be resolved still cannot
  be enabled automatically.

- **A panel with no server configured yet could mistake somebody else's Project Zomboid server for
  its own.** Before you point the panel at a server it had no name to work with, so it assumed
  `servertest` - which is Project Zomboid's own default server name. If the machine was already
  running a vanilla PZ server, that server matches, and the panel identified it as *definitely*
  the one it manages. On a box where you installed the panel alongside a server you were already
  running, it could report that server's state as its own before you had finished setting anything
  up. A panel that does not know which server it manages now says so instead of guessing, and
  treats any process it cannot identify as exactly that.

- **Servers created without a name all shared one.** If you did not fill in the in-game server name,
  the panel permanently wrote `servertest` - Project Zomboid's own default name - into its database
  as if you had chosen it. Everything downstream then treated that as your real server name forever,
  so two servers set up this way would quietly point at the same configuration and save files. The
  panel now takes a name from the display name you did provide, and refuses to create the server if
  neither is usable, rather than inventing an identity and writing it down.

- **The French wording for "Wipe server" said "reset", not "erase"**: the dialog title, the
  confirm button and both menu entries used *Réinitialiser* - the word this panel uses for ordinary,
  recoverable resets elsewhere - directly above body text correctly warning that the action deletes
  everything permanently. A French-speaking operator read a reassuring title over an alarming
  description. It now says *Effacer*. The same mismatch on the "Wipe the world" permission label is
  fixed too. Delete-old-backups and chunk deletion were checked and were already correct.

#### Who can do what

- **Anyone who could reach the panel could create an administrator account, with no password**:
  requests to the account-management endpoints were not checking who was calling them. On any panel
  that had finished setup, a request with no credentials at all could list every account, create a
  new administrator, change any account's role, or sign every user out. The screens always implied a
  login was required; the server was not enforcing it. It is enforced now. **If this panel has ever
  been reachable from outside your own machine, review your accounts and treat any you did not create
  yourself as suspect.** This was not introduced by any recent change - it dates back several months.
- **Permission checks now refuse by default instead of allowing by default**: underneath the
  account-management bug above sat the reason it was possible - if the panel could not tell who was
  making a request, the permission checks treated that as "nothing to check" and let it through. That
  was written when it was safe, and it quietly stopped being safe. Every request now has an identity
  attached before any check runs, and if one is ever missing, the panel now refuses by default. The
  practical difference: a future mistake of this kind produces a door that will not open, which
  someone reports the same day, instead of one that is open to everybody, which went unnoticed for
  months.
- **Anyone who could reach the panel could see where every player was standing**: one address used
  by the live map returned, for every player currently online, their name, their exact position in
  the world, and how injured they were - without asking for a login. On a PvP server that is enough
  to hunt someone. It now requires an account with permission to view players, which all three
  built-in roles have, so nothing you already use stops working. A comment in the code describing
  this address as deliberately public has been corrected, so it does not get re-opened later.
- **Downloading a backup now needs permission**: every other backup action - create, delete,
  restore, upload - required a permission, but downloading required none, so any account of any
  role could pull down a complete copy of your world save. If a backup had ever been taken with the
  panel's own settings file included, that copy also contained the stored password hashes for every
  account. Downloading now needs its own "download backups" permission.

  **On upgrade**, that permission is granted automatically to any role that could already manage
  backups, so nobody loses access they had yesterday. You can take it away again per role from
  Roles & Permissions.
- **A role that could only manage scheduled tasks could actually run any server command**: the
  "manage scheduled tasks" permission let someone save a task containing any command at all and
  then run it - including shutting the server down or banning players - and those runs did not
  appear in the command history. Anyone who built a limited role such as a backup operator was
  granting far more than the permission's name suggested. Saving, editing or running a task whose
  command is not one of the ordinary ones (restart, save, broadcast) now also requires the
  permission for running server commands directly.
- **Role permissions now actually restrict access everywhere**: every panel route has been reviewed
  and now enforces the role that matches what it does. Diagnostics and database maintenance are
  administrator-only; mods, server files, scheduling and integrations are administrator and
  technician; in-game player actions - kick, ban, whitelist, teleport - are open to moderators as
  intended, and read-only status pages stay open to everyone signed in. Previously, once any account
  existed beyond the first administrator, many of these were reachable by any signed-in user
  regardless of role, including the endpoints that back up and compact the panel database.
- **Server start, stop, install and configuration endpoints now enforce technician-or-above**:
  starting, stopping, restarting or force-stopping the server; installing or updating it through
  SteamCMD; editing its RCON or network settings; and browsing the host filesystem to set any of
  that up were previously reachable by any signed-in account, including moderators — the same gap
  the role-permissions review above closed for diagnostics and file management, just missed in this
  file. In-game tools (weather, world events, server messages, releasing a safehouse) and read-only
  status pages are unaffected and stay open to everyone signed in.
- **PanelBridge integration and panel configuration endpoints now enforce technician-or-above**:
  connecting or reconfiguring the PanelBridge mod link, its own diagnostics and item/vehicle catalog
  scans, saving the game world through it, editing the panel's server config or RCON settings, and
  CORS diagnostics were previously reachable by any signed-in account, including moderators. In-game
  GM tools that live in this same file — weather, zombie and player events, sound, chat, utilities,
  character import/export — are unaffected and stay open to every role, same as the equivalent tools
  elsewhere in the panel.
- **Restoring a backup no longer comes with the Technician role by default**: previously any
  administrator or technician account could roll the live world back to an older backup. Deleting,
  pruning or creating backups is routine housekeeping and stays with Technician, but restoring one
  discards everything since that backup for every player currently on the server — a decision about
  other people's time, not a maintenance task — so it now ships granted to Administrator only.
  **This is a default, not a restriction.** "Restore a backup" is its own entry in Roles &
  Permissions, so you can tick it back on for Technician, or for any custom role you have made,
  whenever that suits how your team works.
- **Only the panel's own startup script may run inline**: the browser was previously told to allow
  any inline script on the page, which weakens the main defence against a script being injected into
  it. It is now restricted to the exact fingerprint of the panel's own theme bootstrap, recalculated
  on every start so it can never go stale. **Inline styles are still permitted** - that half is
  scoped as separate work and is not fixed by this change.
- **A built-in role could be deleted, despite the screen saying it could not**: the Roles &
  Permissions screen greys out delete for the built-in administrator, technician and moderator
  roles and says they cannot be removed. Only the button was stopping it - the server never
  checked. Anyone able to manage roles could delete the administrator role itself, not just remove
  someone from it. The server now refuses outright, so the message on screen is now true of the
  system and not just of the button.
- **Giving a custom role permission to manage users now actually works**: the screens for listing
  and creating accounts were still checking for the built-in administrator role by name, rather than
  checking the permission. So you could tick "manage users" for a role you had created, the panel
  would save it and show it as granted, and that role still could not see the user list - the tick
  box now means something. Changing an account's role already worked correctly; it is the other two
  that were inconsistent with it.

  One deliberate exception, left as it is on purpose: regenerating the login signing key is still
  administrator-only and cannot be delegated to a custom role. It signs everybody out of every
  device immediately, including you, and there is no way to undo it or wait it out - so it is not
  something one role should be able to do to another.
- **RCON password, Discord bot token and Steam session moved out of `db.json`**: these credentials now
  live in their own files rather than inside the database, so none of them are swept into a database
  backup by accident. Existing installs move them automatically on the first start after upgrading -
  same values, safer location, nothing to re-enter. **Any backup taken before this upgrade still
  contains all three in plain text inside `db.json`**, and those are not fixed retroactively.
- **The login signing key no longer lives inside `db.json`**: the key the panel uses to sign your
  login sessions has moved into its own file, so it is no longer copied along every time `db.json` is
  backed up. Existing installs move it automatically on the first start after upgrading - it is the
  same key in a new place, so nobody is signed out. **Any backup taken before this upgrade still
  contains the old key in plain text**; those are not fixed retroactively. If one of them may have
  been exposed, an administrator can regenerate the key, which immediately signs out every user on
  every device. There is no button for this yet - it is available to administrators through the
  panel's API at `POST /api/auth/regenerate-jwt-secret`, and a Settings control is coming.

#### Places the panel told you something that was not true

- **The World Map now actually works out which map build to use, instead of always guessing.** The
  panel is supposed to ask the map service which build is current. It had been failing every time
  and silently falling back to a build number written into the panel - which happened to be right,
  so nothing looked wrong. Two separate things were broken. The address it asked no longer exists;
  the map site moved to a different one some time ago, so every request was answered with "not
  found". And the request itself was being refused by the map site's bot protection, which rejects
  the panel's own network library but not the standard `curl` tool the panel already ships with -
  so discovery now goes through that instead. There was also a third problem waiting behind those
  two: the panel walked the list of builds from oldest to newest and stopped at the first usable
  one, so a genuinely newer build would never have been reached even once the requests started
  working. It now asks the map service directly which build is current, and only falls back to
  searching the list - newest first - if that one is not usable yet.

- **The Debug page and the Chunk Cleaner named map websites the panel had stopped using.** Their
  labels still pointed at the addresses the map tiles used to come from, two moves ago - in all five
  languages, because the English was wrong and every translation faithfully repeated it. The labels
  now simply say which game build they refer to, which is the part that was ever useful: both builds
  are served from the same place now, so the address could no longer tell them apart, and the Debug
  page already shows the exact address it is testing directly underneath.

- **The panel could stop noticing new Project Zomboid map releases without ever saying so.** The
  World Map works out which map build to use by asking the upstream map site, and if that lookup
  fails it falls back to a build number written into the panel. That fallback had been failing
  silently - and because the hardcoded build happens to match the current one, everything looked
  healthy. The first sign of trouble would have been the next time Project Zomboid released a map
  update: the panel would have quietly carried on serving the old geometry, and it would have shown
  up as a map that is subtly wrong rather than as an error. **Debug > World Map** now has its own
  check for this and says plainly when the panel is using the fallback and why, in all five
  languages. The underlying lookup is still blocked by bot protection on the upstream host, which
  is not something the panel can fix from its side - so the point of this change is that you will
  find out, instead of finding out from a wrong map.

- **"Test connection" on the Sign-in page did not test your credentials.** It fetched the
  provider's public configuration document and reported success - which proves only that the issuer
  URL is reachable. A wrong client ID, a wrong client secret, or an unregistered redirect URI all
  passed the test, and you found out by signing out and getting stuck. The test now actually
  authenticates against the provider's token endpoint and can tell the three cases apart: your
  credentials are accepted, your credentials were rejected, or it could not determine an answer -
  and "could not determine" is never reported as success.

- **Crash Logs showed the wrong folder's logs if you had moved your data directory**: the Crash
  Logs tab looked for crash reports next to wherever the panel happened to be started from, rather
  than in the data directory you configured. If you have ever used the "move my data folder"
  setting, that tab has been showing you the old location - and on a developer machine it was
  displaying an unrelated log file entirely, with test data in it, presented as genuine crash
  history. Every other log view in the panel already got this right. A file cache used by the
  SFTP connection had the same fault and is fixed too.

- **"Database accessible" always claimed to know nothing**: the Diagnostics check that reports on
  your database always printed "? collections, 0 MB" no matter what was actually stored. It was
  counting the wrong kind of value and reading a size that was never provided, so it could never
  have shown a real answer. It now reports the real figures.

- **Invented server on an unconfigured panel**: the Server Configuration page and its sibling
  file, sandbox and spawn-point pages no longer present a fabricated `servertest` server — fully
  populated and fully editable — when no server has actually been added through Server Setup or My
  Servers. Those pages now correctly report that nothing is configured; a genuinely configured
  server, including one relying on settings carried over from an older install, still loads exactly
  as before.

- **Stopping the server usually worked but often said it had failed.** When Project Zomboid shuts
  down it closes the panel's command connection as it goes - which is what a successful shutdown
  looks like. The panel treated that closed connection as a failed command, so pressing Stop could
  report an error while the server was, in fact, stopping perfectly normally. The panel also skipped
  marking the server as stopped in its own records when that happened, so its state could disagree
  with reality until the next status check. Scheduled restarts logged the same false failure.
  A shutdown that ends with the server closing the connection is now recognised as what it is: a
  successful stop. The two cases that genuinely mean the command never arrived - the server already
  being stopped, or still starting up - are still reported as failures.

- **The player activity log could record actions that never happened.** Kicks, access-level
  changes, god mode, invisibility, noclip, and granting items, XP or vehicles were all written into
  the activity history as soon as the panel sent them - without checking whether the game server
  actually accepted the command. If the server was offline or restarting, the command quietly went
  nowhere while the history recorded it as done. Reviewing what an administrator had done would
  then show actions that never reached the game. Bans and whitelist changes were already fixed for
  this; these eight had been missed. The history now records an action only once the server has
  confirmed it.

- **Bans recorded that never happened**: banning, unbanning or voice-banning a player — by username
  or by SteamID — while the game server is offline or restarting no longer writes the action into
  the panel's own ban list and history as though it had succeeded. Previously the in-game command
  silently did nothing while the panel recorded it anyway, so its ban list could permanently
  disagree with the server.

- **Scheduled tasks could vanish from the Scheduler page even though they were fine.** The page
  loaded its tasks alongside several other things, and if any one of those other requests hiccupped
  - the preset list, the run history, the scheduler's own status - the whole load was discarded and
  the page said "no tasks scheduled". Your tasks were there, still scheduled, still running. Each of
  those side requests now fails on its own without taking the task list down with it.

- **The Bridge status could say "offline" long after the bridge came back.** The panel stops polling
  the game bridge when it sees a failure, and the thing that restarts the polling was the polling
  itself - so once it stopped, nothing was left to notice a recovery. Restarting the game or
  reloading the mod would reconnect the bridge while the panel went on showing "Bridge offline"
  until you reloaded the page. It now keeps checking and recovers on its own.

- **The Console could keep showing RCON as "online" after the connection had died.** The page only
  recognised two specific raw connection errors, but the server translates most real disconnects
  into readable sentences first - so the messages the page was watching for never arrived, and the
  badge kept its last known good state. Sending an announcement did not update the badge at all,
  even on the errors it did recognise. Both now react to the messages the server actually sends.

- **Accents were stripped from ban reasons before they reached the server**: a ban reason written
  in French was recorded intact in the panel's own log but arrived at the game server with the
  accented letters removed entirely - *répété* became *rpt* - so the two records disagreed and
  nothing told you. Accented letters are now converted to their closest plain equivalent
  (*repete*), which the server can carry, and the same conversion is used for broadcasts.

#### Reliability and clearer feedback

- **Windows panel recovery after a crash**: on Windows the panel launcher only restarted the panel
  when an update was being applied, so any other crash left it stopped — waiting on a keypress —
  while the game server carried on running unattended. It now relaunches automatically, backing off
  between attempts, and still stops and shows the exit code if the panel is crashing repeatedly
  rather than hiding a genuine problem behind an endless restart loop. A clean shutdown stays shut
  down. Takes effect in the next Windows build.

- **Stuck "stop in progress" after a wedged kill**: force-stopping the server no longer hangs
  forever if the operating system's own kill command stalls — for example under antivirus
  interference. The panel gives up waiting after a bounded time, stays able to start, stop and
  restart the server afterwards, and tells you plainly when it could not confirm the process
  actually exited instead of silently reporting success.

- **Server Setup could hide the one thing stopping you finishing.** An admin password is required
  before a server can start, and the final button refuses without it - but the field sat inside the
  collapsed Advanced Options section among genuinely optional toggles. You could work through every
  step and only discover the requirement at the review screen at the end. It now has its own visible
  card, like the RCON settings, and the step tells you it is missing at the point you can act on it.
  Both the quick and full setup flows.

- **Failed actions showed a blank or generic error instead of saying what went wrong**: on the world
  map, every vehicle action - repair, refuel, replace battery, remove, hotwire - reported failure as
  a bare "Error" with no explanation at all. Teleporting a player, calling an airdrop and spawning a
  vehicle were the same. The specific messages had been written, but the code holding them could
  never run, so nobody ever saw them. 29 of these unreachable failure paths were found across the
  world map, Settings, Console, Debug, Backups, Servers, Chat and Events; 13 of them were showing
  you meaningfully worse information than intended.

- **"Test Connection" failures said "Action failed" instead of naming what failed**: a request that
  the server answered with an explicit failure was being reported under a generic title, because the
  code meant to handle that case could never run. The real reason was already shown underneath; now
  the heading matches it.

- **"Failed to start bot - check configuration" now tells you what is actually wrong.** The Discord
  bot reported the same sentence whatever went wrong, and the real reason was being thrown away one
  line before the response was written - the server knew, logged it, and then discarded it. The most
  common cause is not a configuration mistake at all: this bot needs the **Server Members** and
  **Message Content** privileged intents, which are toggles in the Discord Developer Portal that are
  off by default and are separate from the token. A correct token and correct IDs fail every time
  until those are on, and nothing in the panel said so. Start failures now name the cause - missing
  intents, a bad token, no token at all, or Discord not answering - and the intents message says
  plainly that it is not a credentials problem. The reason also stays on screen: it is recorded
  against the bot's status rather than shown once, so leaving the page and coming back still shows
  why the last start failed, and it clears itself as soon as a start succeeds.

- **Setting up single sign-on now tells you what it found.** There are presets for Google,
  Authentik, Keycloak, Azure AD, Okta and Auth0 that fill in the shape of the issuer URL and the
  scope each expects, so you are editing an example rather than guessing the format from scratch -
  Keycloak wants a realm in the path, Azure wants a tenant, and nothing in the panel used to say so.
  Custom is still the default and behaves exactly as before. After a successful test the panel also
  shows what the provider actually returned - its endpoints and the scopes it advertises - so you
  can check it against your provider's admin screen instead of taking "success" on trust.

- **A start command the panel warns about could still be saved.** The server edit dialog flags a
  start command containing characters it will not accept, but saving went through anyway - and the
  server applies the same rule when you actually press Start. So you could save, be told it saved,
  and only discover the problem later with nothing pointing back to the dialog. The dialog now
  refuses it at the point you save.

- **RCON reconnect targeting**: a panel with no server configured no longer repeatedly attempts RCON
  logins against whatever happens to be listening on the default port, and once a server is added it
  is targeted correctly — including one that has no RCON password set yet — instead of silently
  falling back to defaults. A server added while the panel is running is picked up on the next
  reconnect attempt, with no restart.

- **RCON reconnect stability**: a failure while automatically restarting Panel Bridge after RCON
  reconnects no longer has a path to crash the entire panel process.

- **Server-running detection after a panel restart**: the panel now remembers the process it started
  and rechecks that one directly first, falling back to the full host-wide process scan whenever
  there is any doubt — the process died, or its command line no longer matches. Recognizing an
  already-running server after the panel restarts or updates is faster, and no longer depends solely
  on scanning and pattern-matching every process on the machine.

- **Map Cleanup took far too long to open, and the wait got dramatically worse the bigger your
  save was.** Two separate causes, both fixed. The scan read your save's chunk directories strictly
  one at a time, so the wait tracked the *number of directories* rather than the amount of data -
  measured on a test save, splitting the same 9,000 files across more directories took four times
  longer with no extra data to read. On a NAS or a spinning disk, where each read costs far more
  than on an SSD, that difference is much larger. Separately, the page asks for the file list and
  the storage totals at the same time, and the totals were walking parts of the save up to three
  times over, competing with the file list for the same disk. The totals are now gathered in a
  single pass, and both walks read a bounded number of directories at once instead of either
  one-at-a-time or all-at-once. On the same test save the file list went from 1.5s to 0.4s and the
  totals from 1.25s to 0.65s - but the number that matters is the two together, which is what
  actually happens when you open the page: it was swinging between 1.7 and 12.4 seconds and is now
  a steady 1 second. The unpredictability was most of what made it feel broken.

- **Dragging the Map Cleanup map was jerky.** Panning or drawing a selection redrew the whole map
  on every single mouse movement the browser reported - dozens of full repaints a second, each one
  redrawing every visible chunk. The map now paints at most once per frame no matter how fast the
  mouse moves: in a test firing 60 movements in a single burst, the old code would have attempted 60
  repaints and the new code does exactly one. The map itself is unchanged - same chunks, same
  colours, same selection behaviour - it simply stops doing work it was throwing away.

- **Two places recorded a failure and then lost it.** A diagnostics auto-fix that failed, and the
  inline actions on the Events page (vehicle repair, alarms, locks, adding a player to a safehouse),
  both reported problems only as a pop-up notification. Once it faded, or you changed tabs, there
  was no sign anything had been attempted. Both now leave a record you can still see afterwards.

- **A failed backup left an error card on screen forever.** When backup creation failed immediately,
  the error card was shown but never scheduled to clear itself, unlike every other backup error. It
  now clears like the rest.

- **The Voice Ban button did nothing the first time you pressed it.** If you opened Voice Ban for a
  selected player and left the name field as-is, the first press was silently ignored - no error, no
  message - and only a second press worked. It now works on the first press.

- **On Windows, a failed installation told you to edit a Linux service file.** When the install path
  is not writable, the panel appended advice about editing `zomboid-panel.service` and restarting
  the service - instructions that do not exist on Windows, which is a fully supported platform here.
  The advice is now shown only on Linux.

- **The lost-password button could describe the wrong thing.** For an administrator who had already
  saved recovery codes, the button offered to create a recovery file while actually opening the
  recovery-code entry form. It now says what it does.

#### Interface and translation

- **Users, Roles & Permissions and Sign-in have moved into Panel Settings.** They used to be their
  own "Access Control" section in the left sidebar; they are now tabs alongside the panel's other
  settings, and the sidebar section is gone. **Existing links and bookmarks still work** - the old
  addresses redirect to the right tab. Two long-standing layout annoyances were tidied up in the
  process: the Roles & Permissions grid header, where each role's name, badge, member count and
  buttons sat on three uneven lines with the "Capability" heading floating at mid-height; and the
  Sign-in page, which put six mostly-short fields on their own full-width rows and made a short
  form feel long. Related fields now share a row on wider screens and stack again on a phone.

- **Two different server settings were both called "Safety System".** The anti-cheat toggle and the
  safety-system toggle shared a label, so there was no way to tell which one you were changing.

- **Chinese showed a stray Latin "s" on Chinese words, and German pluralised three phrases wrongly.**
  The Mods screen worked out plural endings in code - add an "s" unless the count is one - and handed
  the same answer to every language. That is an English grammar rule, and it was correct for French
  and Spanish by luck only. Chinese does not inflect for number at all, so eight messages had a Latin
  letter stuck onto the end of Chinese text on screen. Those messages now use real per-language plural
  forms, and the languages that were quietly relying on the old behaviour were corrected at the same
  time - French had a missing elision and several past participles frozen in one form regardless of
  count.
- **Latin full stops and commas appeared inside Chinese sentences.** Several toasts and diagnostics
  lines are assembled from fragments, and the code joined them with an English full stop and an
  English comma. Chinese punctuates with its own full-width marks and its own enumeration comma, so
  the result read as a Chinese sentence with foreign punctuation grafted on. The separators now
  follow the language.
- **Times and dates followed the wrong language.** The dashboard's performance charts formatted their
  time axis for US English regardless of your language, and three timestamps on the Server
  Configuration page followed your browser's language rather than the one you chose in the panel - so
  a German panel on an English browser showed German text with US times.
- **Switching language left some text in the old one until you reloaded the page.** The "last
  checked" time on Debug > Diagnostics, the dashboard's performance chart axis and a diagnostics
  action label were all computed once and then kept, so picking a new language changed the rest of
  the screen around them while they stayed as they were. They now change with everything else, the
  moment you pick.
- **The page heading overlapped its own buttons in German, French and Spanish.** On My Servers the
  description ran underneath the button row rather than beside it. The buttons were laid out at their
  natural width inside a column capped at 48%, so they simply overflowed it; they now wrap within
  their column. English was unaffected only because its description happens to be short enough.
- **The world map's control label was cut off in German**, rendering as "STEUERL" in a rail built for
  a four-character English label. It now reads "Strg", which is what a German keyboard has printed on
  that key.
- **Template comparisons and difficulty badges were English-only**, showing "On", "Off", "(not set)"
  and "Custom" in every language, and now also show translated server-setting names rather than raw
  English ones.
- **Relative timestamps in Debug were English-only** - "5m ago", "just now" - regardless of language.
- **Error messages that mention a specific thing now say it in French too**: messages that name a
  permission, a role, a count or a reason - such as refusing a change that would leave nobody able to
  manage roles - previously fell back to English, because the panel had no way to carry that
  detail across in a translatable form. It does now, and the permission is named using the same
  wording the Roles & Permissions screen uses.

  Eleven more of these were finished off in the same way: the messages about deleting too many map
  chunks or too large a region, rejecting an invalid mod or Workshop ID, an unknown server, an
  unrecognised airdrop preset or item type, character data with nothing usable in it, and a failed
  sandbox-repair backup. Each of them names a specific count, ID or file, and each now carries that
  detail across so the French version says it too instead of dropping back to English.

  The last two were a different problem and needed a different fix. "This folder is not writable"
  and "cannot read this folder" each ended with a line of advice that changed completely depending
  on whether the panel runs in Docker or directly on the machine, and on Windows versus Linux -
  four and two entirely different sentences respectively, all sharing one message. Those are not one
  sentence with a blank in it, so they are now separate messages, each written properly in both
  languages, rather than a French frame with an English instruction stapled on the end.
- **"Restart now" no longer files its failures under "Auto Restart"**: a restart you triggered by
  hand was recorded in Schedule History as though it had been automatic, so a failure looked like a
  scheduled job misbehaving.

- **A normal mod state was styled like a problem.** A mod whose ID has not been resolved yet - the
  ordinary state before it has been downloaded - was shown with the same warning styling as a real
  duplicate-ID conflict, so routine setup looked like something had gone wrong. It is now shown as
  information, which is what the code always intended it to be.

- **Browse Public told you to do things you could not do.** The page invited you to copy a server
  address and to click a row for more detail; neither was possible - the row had no click handler
  and there was no copy control anywhere on it. The address is now a copy button that confirms when
  it has copied, so the instruction is true.

- **The World Map's "no players" message could be unreadable on a phone.** The text is drawn onto
  the map itself and was centred without accounting for the floating zoom and layer controls, so on
  a narrow screen the first words of it sat underneath an opaque button.

- **The save picker on Map Cleanup squeezed a whole list row into a closed drop-down.** When shut it
  reused the full multi-line entry - name, date and size - inside a single-line control, so a long
  save name was cut to around fifteen characters and you could not tell which save was selected.

- **The rights matrix is readable at full size**: with 27 permissions across 12 groups, scrolling
  the table lost track of which column was which role and which row was which permission. The role
  headings and the permission names now stay pinned while you scroll.

- **The unRAID Community Applications listing showed a broken icon.** The template pointed at an
  image file that has never existed in the project; it now points at the panel's actual icon.

### Security and maintenance

- **Any non-administrator account could take over the administrator account.** The recovery-codes
  endpoint checked that you were signed in, but not *who* you were - and the recovery codes it
  issues have never belonged to the caller, they belong to the administrator. So anyone holding a
  moderator or technician account could ask for a fresh set of administrator recovery codes, receive
  them in plain text, and use one from the sign-in screen to set the administrator's password to
  whatever they liked. Two requests, no cooperation from the administrator, and it would also have
  quietly invalidated whatever recovery codes the real administrator had saved. Reading and
  generating those codes is now administrator-only, and there are tests holding that gate shut.

  **If you run an older version and have ever created a second account of any kind, treat this as
  live.** The same endpoint is ungated in 1.1.x. Upgrading closes it; until then, an administrator
  can regenerate their recovery codes to invalidate any set that was issued behind their back.

- **Steam branch lookup could run an arbitrary program on the host**: the Steam-branches endpoint
  (used when picking which PZ build to install) took a SteamCMD folder from the request and ran
  whatever executable it found there, without checking the path first — unlike every other endpoint
  that takes a filesystem path. A technician account, which is meant to operate the game server and
  nothing more, could have pointed it at any program on the machine and had the panel run it. It now
  validates the path the same way installation and update do, and refuses anything that isn't one.
  Two related gaps in the PanelBridge mod-connection settings, where a relative folder path was
  silently accepted instead of rejected, were fixed the same way.

- **The RCON command history was readable without a permission check**, and it can contain
  whitelist passwords typed into the console.

- **Leftover database copies after a crash**: if the panel is killed while saving, a full copy of
  the database file — including the RCON password and login secret — no longer lingers on disk
  indefinitely. It is cleaned up automatically the next time the panel starts, once it can confirm
  the process that left it behind is no longer running.

- **Changing two permissions quickly could silently put one of them back.** On the Roles &
  Permissions grid, each tick sends the role's whole capability list. Ticking or unticking a second
  box before the first had finished saving built that second request from the state as it was
  *before* the first change - so whichever save landed last won, and the other change was quietly
  undone. The dangerous direction is removal: an administrator taking two capabilities away from a
  role in quick succession could end up giving one of them back, with the grid showing it as
  removed. Responses arriving out of order could do the same thing on their own. Each change is now
  based on the most recent state rather than the state on screen when the page last drew, and a
  reply that has already been superseded is ignored instead of applied.

- **The panel now hides administration it knows you cannot use.** Until now every signed-in
  account, whatever its role, could see Users, Roles & Permissions and Sign-in in the menu and open
  those pages - the server refused the actions behind them, but the pages themselves opened and
  simply failed. That mattered more once these became tabs inside Panel Settings, a page people open
  for ordinary reasons, so they are now shown only to accounts whose role actually grants the
  capability, and typing the address directly does not get you in either. **The server has not
  become more permissive:** every one of those actions was already refused server-side and still is.
  This only stops the panel offering you doors that were always locked. If the panel cannot work out
  what your role allows, it shows the tabs rather than hiding them, so a hiccup cannot lock an
  administrator out of their own settings.

- **A single-use recovery code could be used more than once.** Recovery codes are meant to work
  exactly once, and each redemption marks the code as spent. But two redemptions arriving at the
  same moment were each reading the stored codes before either had written its result, so both saw
  an unused code and both reset the password. The redemption path now takes the same lock the panel
  already used for creating users and changing roles, so redemptions are handled strictly one at a
  time and a spent code is spent.

- **Renaming a role could lock you out of your own panel, instantly and permanently.** The panel
  works out what you are allowed to do by looking up your role *by its name*. Renaming a role
  changed the role but left every member still pointing at the old name, so the lookup stopped
  matching and everyone in that role lost every permission they had - in a single request, with
  no warning. Renaming the administrator role locked the entire panel, including the person who
  had just done it. The safeguards that stop you removing your own last administrator did not
  help, because they only watch for permissions being taken away, and this was only a rename.
  Built-in roles can no longer be renamed at all, and renaming a custom role now updates every
  member with it.

- **A backup could be left truncated and still appear in the list as a normal backup.** Archives
  were written straight to their final filename, so a crash or a power cut partway through left a
  half-written file sitting in your backup list with nothing to distinguish it from a good one -
  which you would only discover when you tried to restore it. Backups are now written alongside and
  moved into place only once the archive has closed cleanly.

- **Server Setup could tell you it had finished when it had not.** Both the full and the quick
  install wizards showed the success screen as soon as the game files were downloaded, even if
  adding the server to the panel afterwards failed - so the files were on disk, the server was
  missing from My Servers, and nothing said why. The wizards now only claim success when the server
  really was added, and say plainly what happened when it was not. Re-running setup is safe.

- **The panel's own update check could fail open.** Before downloading a panel update, the panel
  runs a preflight check to refuse early if applying it would fail. If that check could not reach
  the server it returned nothing at all - and "we don't know" was being read as "everything is
  fine", so the download went ahead exactly when the safety check had failed. It now refuses unless
  the check actually passed.

- **GitHub release notes**: releases now publish the real changelog entries for their version. The
  matcher that pulled them out of this file depended on which `awk` the build runner happened to
  ship — under one of them it matched nothing at all, and the release quietly published a generic
  "See CHANGELOG.md for details" placeholder instead. A version with no changelog section now also
  logs a visible warning in the build output rather than passing silently.

## [1.1.55] - 2026-08-21

### Fixed

- **Server Configuration crash**: tolerate missing numeric keys while loading older or partially generated server profiles.
- **Sandbox decimal input**: accept comma decimals such as `0,8`, normalize them to `0.8`, and reject malformed or out-of-range numeric values before saving.
- **Configuration editing feedback**: show why local configuration must be saved while the server is stopped and disable save actions while it is running.

## [1.1.53] - 2026-08-20

### Fixed

- **Build 42 configuration ownership**: keep shared gameplay settings such as `MinutesPerPage`, loot respawn, and blood lifespan in the SandboxVars editor instead of exposing duplicate INI controls with conflicting defaults.
- **Configuration save verification**: show the resolved config file path and verify INI writes by reading the value back from disk.
- **Server lifecycle status**: keep the Servers page synchronized through start and stop transitions, including delayed process shutdowns and status events.
- **Remote RCON setup guidance**: clarify that the host field is the machine running Project Zomboid and that `127.0.0.1` is only correct when the panel shares that machine.

## [1.1.52] - 2026-08-20

### Fixed

- **Workshop update detection**: automatically find the Steam Workshop ACF from common server and SteamCMD layouts, refresh detection when switching or editing servers, and provide a direct folder picker when the path is missing.

## [1.1.51] - 2026-08-20

### Added

- **Scheduled tasks**: schedule commands weekly with a visual Monday-to-Sunday selector.
- **Discord presence**: show the live player count and configured capacity, such as `Playing 19/32`.
- **Server launch mode**: choose Steam or non-Steam dedicated-server launch mode when editing a local server.

### Fixed

- **World Map access**: use the current `pzmap.org` host for browser-direct B42 tiles when the panel host receives a Cloudflare 403.
- **Dashboard server controls**: stop events now reach connected dashboards immediately, stale composed status no longer overrides live local process status, and stopped servers no longer retain stale uptime.
- **Portable world restores**: restore world saves from archives whose nested folder names differ from the destination machine.
- **First-run panel port**: persist the selected setup port and fall back to a free port when the requested port is occupied.

### PanelBridge

- Updated PanelBridge to `1.7.38` for this panel release. No protocol changes.

## [1.1.50] - 2026-08-19

### Fixed

- **Fresh install admin password**: fresh installs and quick setup now persist the entered administrator password into the created server profile, so the first launch receives `-adminpassword` instead of waiting for unavailable console input.
- **PanelBridge installer safety**: remote profiles are rejected with clear manual/SFTP guidance, invalid local paths are blocked, duplicate installer logic was removed, and a newer installed bridge is never downgraded.
- **SFTP chroot guidance**: permission failures for `/home` paths now explain that chrooted accounts must use the path visible in their SFTP client without the `/home` prefix.

### Security and maintenance

- **Repository hardening**: added CODEOWNERS, a security reporting policy, Dependabot configuration, CodeQL analysis, immutable GitHub Action pins, deterministic Pages installs, and protected `main` branch settings.
- **Template catalog controls**: administrators can now hide built-in templates from the panel as well as delete custom templates.
- **Dependency security**: updated vulnerable React Router, PostCSS, Nanoid, JS-YAML, Socket.IO parser, Undici, and brace-expansion lockfile entries; root and client audits now report zero vulnerabilities.
- **Fresh install admin password**: newly installed servers now persist the setup password into the created profile so the first launch receives `-adminpassword`.

## [1.1.49] - 2026-08-18

### Added

#### Player access

- **Whitelist management**: the Players page now lists per-server Build 42 whitelist accounts without exposing passwords, shows roles, Steam IDs, last connections, and online status, and supports account creation, removal, and allowed Steam ID management. Remote-server rosters remain unavailable until the remote database transport is implemented.

#### Backups

- **Server snapshots and durable history**: new backups embed a secret-free snapshot of the server identity and selected INI/sandbox settings. The Backups page can inspect the snapshot and shows persisted history for the active server.

#### Multi-server and Docker

- **Per-server RCON visibility**: each server card now reports its own bounded, short-lived RCON probe rather than showing connection truth only for the active profile.
- **Opt-in managed Docker controls**: explicitly labeled containers can expose state, CPU, memory, network, and disk metrics plus guarded start, stop, and restart controls. Docker access is disabled by default and requires both `PANEL_DOCKER_CONTROL_ENABLED=true` and the `zomboid-panel.managed=true` container label.

#### Hosted servers

- **Direct SFTP setup path**: remote server cards now select the intended profile before opening PanelBridge SFTP settings. The README includes simple Windows, Linux, macOS, Docker, Unraid, and Indifferent Broccoli installation steps.

#### Templates

- **Reusable server templates**: preview curated or saved templates against the active server, then apply selected `server.ini` and sandbox settings after the server is stopped. Templates exclude identity, network, and secret settings; local writes are backed up and roll back if a paired file update fails.

#### Server operations

- **Mount discovery and guided connection**: scan configured and common local Project Zomboid paths, inspect discovered server settings, and add an exact discovered server profile without typing paths or exposing RCON credentials in the browser.
- **RCON connection diagnostics**: test reachability and authentication from Servers or Settings before relying on control actions.
- **PanelBridge local installation**: when a local server is activated, the panel can install and verify the bundled bridge Lua file atomically.
- **Storage and server health**: surface low-disk and database write-circuit faults, and report host/process, RCON, and PanelBridge signals separately.

#### Remote servers

- **Edit a remote server's configuration over SFTP**: the Server Configuration page was closed to remote servers entirely, because everything under it reads and writes the panel host's own filesystem. Point Settings > PanelBridge at the remote `Server` folder and the panel now mirrors `<server>.ini`, `SandboxVars.lua`, `spawnpoints.lua` and `spawnregions.lua` over the SFTP credentials PanelBridge already uses, edits the local copy, and writes the changed files back atomically. Only `.ini` and `.lua` files are ever transferred, and only the four the editor touches. Requests are serialized so two overlapping saves cannot lose each other's edits. Sandbox settings applied through PanelBridge now persist on remote servers too.

#### Servers

- **Spell out what a second server on the same machine needs**: adding another local server now lists the four things that must be unique (install folder, Zomboid data folder, config name, ports) and the one thing that is safe to share (SteamCMD itself), and flags a real clash against the servers you already have — same config name, same RCON port, a game port within one of another server's pair, or a shared save or install folder.

#### Discord

- **Keep Q shouts out of the Discord chat relay**: the relay's "Which messages to forward" setting gains a "Public chat without yells" option, so `HEY!`, `HEY YOU!` and `OVER HERE!` no longer flood the channel every time someone presses Q. Build 42 labels both ordinary talking and yells as `Local`, so the panel now reads the chat room id from the game's own delivery log line to tell them apart.

### Fixed

- **Remote PanelBridge SFTP reliability**: setup now prepares remote queue folders, gives actionable recovery guidance, protects queue transfers from partial uploads, recovers queue numbering after a cleared panel cache, and records sanitized SFTP diagnostics in support bundles.
- **SandboxVars nested tables**: structured sandbox saves now preserve the `Music` and `Debug` tables instead of corrupting their child settings into top-level values.
- **SteamCMD update path input**: asynchronous SteamCMD detection no longer overwrites a path entered while the update dialog is open.
- **Remote server dashboard status**: provider-aware host, RCON, and PanelBridge signals prevent a reachable remote server from being reported as stopped solely because it has no local process.
- **Local config edit safety**: configuration mutations now fail closed while the local game server is running or its state cannot be verified, preventing Project Zomboid from overwriting edits from memory.

- **Build 42 map visibility now matches the game**: Map Player Visibility includes the new `Friends and nearby players` value and the `Everyone` value, instead of treating value 3 as Everyone and hiding value 4.
- **Custom start commands now persist**: editing a managed server keeps its Custom Start Command and reloads it into the server manager when that server is active.
- **Lightning controls work on Build 42.20**: PanelBridge now triggers the server-side ThunderStorm event directly instead of relying solely on the ClimateManager transmit helper, which could report success without producing a visible strike.
- **SteamCMD retries are no longer blocked by failed setup**: an installation or update error before the SteamCMD process starts now clears its operation lock, so the next attempt is not rejected as already in progress.

- **Linux release compatibility**: pin standalone Linux artifact builds to Ubuntu 22.04 so the binary remains compatible with hosts using the documented glibc 2.28+ baseline. v1.1.44 was built through the moving `ubuntu-latest` runner after it moved to Ubuntu 24.04.

#### World Map and Chunk Cleaner

- **Blank Build 42 map tiles**: Project Zomboid moved its map build list behind a versioned static directory and removed the old `42.19.0` fallback. The panel now discovers the upstream static path dynamically, falls back to the available `42.20.0` geometry, and permits browser-created tile blobs under its Content Security Policy.

#### Managed Docker servers

- **Containerized servers could immediately come back after Stop**: stopping PID 1 through RCON or a host process kill triggered Docker's restart policy. Dashboard controls, Discord commands, scheduled restarts, and manual lifecycle actions now use Docker for explicitly managed containers. A running world is saved first; a failed save cancels the operation.
- **Docker control could appear available but lack socket permission**: supplemental container groups are preserved when the image drops privileges, and socket-access failures are surfaced instead of looking like an empty container list.

#### Safety and recovery

- **Docker stop/restart could skip the world save**: running managed containers now require a successful server-scoped RCON save before Docker is allowed to stop or restart them. Stopped containers can still start without impossible RCON checks.
- **Concurrent backup-history updates could lose a record**: history mutations are serialized so overlapping backup completion and deletion cannot overwrite each other.
- **Docker mappings by container name were rejected**: lifecycle requests now use the exact container reference stored on the server profile and revalidate its managed label immediately before acting.
- **Connection failures were dead ends**: RCON and PanelBridge failures now link directly to the relevant configuration surface.

#### Security and reliability

- **Safer local administration**: sensitive configuration fields are masked in responses, filesystem browsing is confined to approved roots, and server-name validation prevents path traversal.
- **Reliable local path defaults**: empty saved paths now fall back to `PZ_SERVER_PATH` and `PZ_SAVE_PATH` when configured.

#### PanelBridge

- **Repeated Lua stack traces in the game server log**: when a Java method is missing on a Build 42 server the game reports it as an error with no message, so the bridge never recognised it as unavailable and called it again on every poll. Vehicle, healing, and game-time queries could each fill the log with the same trace. The bridge now stops calling a method that has never once succeeded, while a method that has worked before is never disabled by a single broken modded object.
- **Game-time reads could flood the server log with Lua stack traces**: querying optional clock fields that Build 42 does not expose generated a trace per probe. The bridge now reads only the documented core clock values and derives minutes locally.

#### Discord

- **Chat relay privacy clarity**: the broad relay option now names Local chat explicitly and warns that it is forwarded to Discord; choose General tab only to keep proximity chat private.
- **Server start and stop notices could disappear permanently**: duplicate suppression now expires after one minute, so a missed state observation cannot silence later lifecycle notifications while still preventing repeated notices from overlapping checks.

#### PanelBridge

- **Healing a player could flood the server log with Lua stack traces**: the Build 42 handler still probed optional health, stat, and moodle methods. Project Zomboid logs each unavailable Java probe even when it is caught, so healing now uses only the documented body-part collection.
- **Build 42.20 startup errors**: capability caching now stringifies the Java class wrapper instead of calling its incompatible `getName()` member, preventing a non-fatal Lua error on every server start.
- **Healing a player could flood the server log with Lua stack traces**: Build 42.20 does not expose several optional body-damage APIs to Kahlua, and attempting to probe them logs an engine error even inside `pcall`. Healing now uses the known body-part slots without probing those unavailable APIs.
- **Killing a player could report success without killing them**: the command used unverified health fallbacks and returned success even when its final death check failed. It now uses Build 42's native death path and returns the failed verification to the panel.

#### Server status

- **A running systemd server could display as Offline**: strict per-server process ownership intentionally refuses to claim another local server, but a systemd-launched server can be difficult to attribute even when the panel's own RCON connection and PanelBridge heartbeat prove it is alive. Status reporting now accepts either direct connection as live evidence while keeping strict ownership requirements for stop and force-stop operations.

#### Event Console

- **Game Clock claimed success while changing nothing**: Build 42 can reject a clock setter from the Lua bridge, but the bridge discarded that error and still told the panel the time had changed. Clock updates now verify the requested hour, day, month, and year before reporting success; failures return their real reason instead.
- **World Map could flood a server log with Lua stack traces**: newer Build 42 revisions can expose a vehicle collection without a callable `get` method. The bridge now skips that unsupported live-vehicle source rather than repeatedly calling it while the map polls; saved vehicle markers remain available.

#### World Map and vehicles

- **Live vehicles could silently disappear from the World Map**: the bridge decided whether a Build 42 method existed by reading it as a property, but Project Zomboid exposes many Java methods that are callable while that property reads as empty. Every loaded vehicle was then discarded, leaving the map showing only saved markers with no fuel, battery, or repair controls. The bridge now determines availability by calling the method once and remembering the answer, so a method that genuinely is missing is attempted once per server session instead of on every poll.
- **Vehicle repair and area removal could report work they never did**: repairing a vehicle counted parts it had not actually changed, and removing vehicles in an area reported them as removed even when no removal method applied. Both now count only operations that genuinely succeeded.
- **Panel data went stale for several seconds after an action**: vehicle, safehouse, and player readouts are cached briefly to keep polling cheap, but the cache was not cleared when an admin action changed the world, so a refuel, repair, or battery change appeared not to have worked until the cache expired. Any state-changing command now refreshes those readouts immediately.
- **Game time and weather could report invented values**: the same property-based check made readings such as the in-game year, minute, view distance, and thunderstorm state fall back to hardcoded defaults instead of the server's real values.
- **Admin actions could report success while doing nothing**: the same property check gated 138 further call sites, so on affected Build 42 revisions the action was skipped and still reported as done. Healing a player could leave stats, wounds and moodles untouched; restoring or cutting power could skip light switches; and weather, sandbox, faction, teleport, item-spawn and vehicle commands could all silently no-op. Every one of these now reports what actually happened, and the heal result lists only the parts that were really restored.

#### Performance

- **Reduced the bridge's disk writes and per-tick work**: each command wrote its queue position to disk twice and persisted its counter once per result, and the legacy command file was re-read every quarter second even though the panel only writes it when a queued command fails. Bookkeeping is now written once per tick and the legacy file is checked on its own slower schedule.

#### Discord

- **Restart notices never reached the Discord chat channel players actually watch**: every countdown line the scheduler broadcasts in-game (`[SERVER] *** RESTART IN ... ***`) was filtered out of the Discord chat relay to avoid spamming ~13 messages per restart, but that filter also swallowed the one message players need most — that the restart is actually happening now (or was cancelled). The countdown ticks are still suppressed; the restart's outcome ("RESTARTING NOW", "Restart CANCELLED") is now relayed like any other server message.

## [1.1.31] - 2026-08-05

### Added

#### Settings > Mods

- **"Remove everywhere" for a mod you never want back**: every row in the collection table now has a single destructive action that takes the mod out of the Steam collection, the server config (`WorkshopItems`, `Mods` and `Map`), and the downloaded files on disk, then untracks it and adds it to the ignore list so a later scan can't quietly bring it back. Previously this took four separate steps across two pages, and nothing stopped the mod reappearing afterwards. Deleting a mod from disk now also clears its map folders from `Map=`, which it should always have done.
- **Add and remove mods from the server straight out of the collection table**: rows in Settings > Mods only ever offered collection and tracking buttons, so a mod sitting in the collection but not on the server could be spotted there but not acted on. Each row now also carries "To server" or "From server", matching the Mods > Import collection panel.

#### Documentation

- **Unraid and Indifferent Broccoli deployment guide**: the README now separates the panel's own `/app/data` and `/app/logs` state from shared Project Zomboid `/pz-server` and `/zomboid` mounts, explains RCON networking and PanelBridge access for a separate PZ container, and includes an importable Unraid template. It also calls out that `/panel-data` and `/panel-logs` are unused paths.

#### Project

- **A lint rule that stops the panel from ignoring a failed command**: many services here report failure by returning `{ success: false }` rather than by raising an error, and a third of the bugs fixed in this release were a discarded result — the panel telling you an action had worked when nothing had checked. `local/require-result-handling` now fails the build when the result of one of those calls is thrown away. Deliberately ignoring one is still allowed, but has to be written as `void`, so it shows up in review.

### Fixed

#### Server control

- **Stopping the server could lose progress, in three more places**: the panel's own Stop button, the automatic game-server update, and the pre-update shutdown before a Docker panel update all issued a save followed immediately by a quit without checking whether the save worked. A failed save meant quitting anyway and discarding everything since the last one. Each now refuses to shut down and says why. (The same fault was fixed in Discord's `/stop` earlier.)
- **Actions reported success when the underlying command had failed**: saving the server configuration, testing the RCON connection, `/start` in Discord, restarting from the panel, and scheduled tasks all announced success without checking the result they were handed. A scheduled task whose RCON command failed was recorded in the history as having run.

#### Discord

- **`/restart` always claimed the restart was starting**: the scheduler reports a refusal or a failure by returning a result rather than by raising an error, so the command ignored it. Asking for a restart while one was already running, or when the server failed to come back, still answered "Server restart initiated". The command now reports what actually happened, falling back to the notification channel if the warning period outlasted Discord's reply window.
- **Restart warnings were announced twice in game**: `/restart` sent its own warning immediately before the scheduler began its countdown with the same message. The duplicate is gone — and because it was the one countdown line without the `[SERVER]` prefix, it was also the only one still leaking into the chat relay.
- **/stop shut the server down even when the save failed**: the world save and the shutdown were issued back to back without checking the first one, so a failed save quietly cost everyone their progress since the last one. It now stops and reports the failure instead.
- **A cancelled restart was announced only in game**: Discord was told the restart was coming and then never told it had been called off, leaving anyone watching from Discord expecting the server to go down.
- **The restart countdown flooded the chat relay**: every warning, including the final second-by-second ticks, was forwarded to Discord on top of the single restart notification. Those broadcasts now stay in game where they are aimed.
- **In-game chat stopped reaching Discord**: v1.1.28 narrowed the relay to the General tab, but Build 42 records ordinary talking as `Say` and Q shouts as `Local`/`Shout`, so almost nothing was forwarded while server notifications kept arriving normally. All public chat is relayed again, and Discord > In-Game Chat Relay now has a "Which messages to forward" choice for anyone who wants the General tab only. Faction, safehouse, radio, whisper and admin chat are still never forwarded.
- **Turning the chat relay off only stopped half of it**: messages still flowed from Discord into the game, including from the notification channel when no separate relay channel was set. The switch now covers both directions, and is labelled as such.
- **Chat could arrive in Discord out of order**: relayed messages were sent in parallel, so Discord ordered them by whichever request finished first. They are now sent in the order the game logged them.
- **Chat could pile up faster than Discord accepts it**: a busy server or an in-game spammer could queue relayed messages without limit. The queue is capped and reports what it dropped rather than falling further and further behind.
- **In-game chat could inject formatting into Discord**: player names and messages were posted to Discord unescaped, so anything typed in game could apply Discord formatting — including a link with harmless-looking text pointing anywhere. Player text is now escaped, as it already was everywhere else.
- **Messages typed in Discord vanished when the game server was unreachable**: they were dropped with no reply and nothing in the channel to say so. Discord now gets a short notice, at most once a minute.
- **A broken chat channel silenced server notifications**: one circuit breaker covered all Discord sends, so three failures relaying chat to a deleted channel suppressed start/stop/backup notifications to a perfectly healthy channel for up to 30 minutes. Each channel now fails independently.
- **Nobody was announced for joining an empty server**: join and leave notifications were held back until the panel had seen at least one player online, which it works out from the previous poll. On an empty server that condition is never met, so the first person to arrive after every restart — and after every time the server emptied out — joined silently. The panel now tracks that it has taken a first look, separately from whether anyone was in it.
- **A blank notification template could silence Discord entirely**: an event enabled with an empty template, or one whose only placeholder resolved to nothing, sent an empty message. Discord rejects those, and three rejections in a row suppressed all notifications for half an hour. Blank templates can no longer be enabled, and a notification that renders to nothing is skipped instead of sent.
- **Turning on an event notification saved a blank message**: the switch enabled the event without filling in the template, so it sent nothing. Each event now starts from a sensible default wording.
- **Saving one notification could reset the others**: the events endpoint replaced the whole configuration with whatever was sent, so a partial update wiped every event it did not mention. Updates are merged now.
- **Long notifications were rejected**: a template plus a long player name could exceed Discord's message limit, failing the send and counting against the same suppression that silences later notifications.
- **Send Test Message always claimed success**: the result of the send was discarded, so the one button whose job is to prove Discord works reported "sent" even when the channel was wrong or the bot could not post. It now reports the failure.
- **The Admin and Moderator role settings did nothing**: every command was also locked on Discord's side to members holding Discord's own Administrator permission, so a role named in the panel could not see the command at all, let alone run it. Discord-side locks are now only applied when no role is configured, and changing a role re-registers the commands immediately instead of waiting for a bot restart.
- **Moderators could be refused their own commands**: the role check only understood a cached guild member, so an uncached one — whose roles arrive as a plain list — read as having no roles at all.
- **Discord IDs of valid length were rejected by the setup form**: the page required 17 to 19 digits while the server accepts 15 to 21.
- **A failed settings load looked like a fresh install**: if the configuration request failed, the page cleared everything and showed the first-time setup wizard, with no indication anything had gone wrong. It now keeps the last known values and says the read failed.
- **Saving and starting in one step reported the wrong failure**: if the bot failed to start, the message claimed the configuration had not been saved, when it had.

#### Chat

- **Chat messages could vanish from the panel's Chat page**: every message was tagged with the current millisecond, and a single read of the log file often produces several lines within the same millisecond. The page treats a repeated tag as a duplicate delivery, so when two people spoke at once only one of them appeared.
- **Players with an apostrophe in their name never appeared in Discord**: the chat log parser stopped reading the name at the first quote, so the whole line failed to match and every message from, say, O'Brien was dropped silently and permanently.
- **Chat messages were dropped at log-read boundaries**: the log tailer discarded any line that straddled two polls, and re-read one byte each time, corrupting the line after it. Partial lines are now held until the rest arrives. A log burst larger than 1MB is still skipped, but it now says so in the panel log instead of vanishing.
- **The first messages after a log rotation were missed**: when Project Zomboid started a new chat or user log, the tailer jumped to the end of it, skipping anything already written. It now reads a rotated file from the start, while still skipping history on panel startup.
- **Chat never started on a server that had not run yet**: the log tailer gave up if `server-console.txt` and the `Logs` folder were missing when the panel booted, which is exactly the case on a first start, and never looked again. It now keeps watching and picks the logs up as soon as the game server creates them.

#### Mods

- **A failed mod-update restart could block every later one**: the pending-restart flag was only cleared when the restart threw, not when it reported failure by return value, leaving the panel convinced a restart was still in flight.
- **Deactivated mods were silently deleted from tracking**: loading the mod list pruned every tracked mod missing from `WorkshopItems=` — exactly the set the Mods > Deactivated tab exists to show. The tab emptied itself on the next refresh, so a deactivated mod disappeared for good as soon as any other mod was removed. Deactivated mods are now kept until you re-enable or delete them.
- **The collection compared itself against the wrong thing**: drift was measured against the locally tracked mod list rather than `WorkshopItems=`, so a mod removed from the server still counted as "in sync" for as long as it stayed tracked, and the "Mismatch" badge could read 0 above a list of 26 rows. Every row is now classified against what the server actually loads, and the counts match the list they filter.

#### Mods > Conflicts

- **Mods could be reported as conflicting with themselves**: a mod that ships the same file under both `media/` and a Build 42 `42/media/` folder was counted twice, producing a nonsensical "ModA vs ModA" pair and inflating the file counts of every real pair it appeared in.
- **Translation files that failed to parse were silently treated as safe**: an unreadable or unparsable translation file now counts as a possible conflict instead of being skipped, matching how script and clothing files already behaved.
- **Script and clothing files with no definitions were reported as conflicts**: an empty file cannot collide with anything, and is now treated as additive. Only files that genuinely could not be parsed still fail closed.
- **A file was reported as identical when only one copy could actually be read**: the scan now requires every copy to be verified before calling a shared file safe.

#### Mods > Load order

- **A dependency cycle broke the load order of unrelated mods**: auto-sort used to give up on every mod it could not place and append them all in their old order, so a mod that merely required something caught in a cycle could still be sorted above it. Cycles are now detected precisely, and only the dependencies inside a cycle are ignored.
- **Auto-sort disagreed with the Conflicts tab about missing dependencies**: a `require=` satisfied by a `<required>_<suffix>` fork was accepted on the Conflicts tab but reported as missing by auto-sort, which then failed to order against it. Both now use the same rule.
- **Padded `require=` entries were treated as missing dependencies**: surrounding whitespace is now trimmed, and a requirement declared several times is only reported once.

#### Backups

- **Old backups were logged as cleaned up even when the deletion failed**, and a failed automatic update no longer reports nothing when the server does not come back.

### Changed

#### Mods > Conflicts

- **Conflict scan is faster and uses far less memory**: file sizes are compared before hashing, so files that obviously differ are never read; hashing is streamed instead of loading whole files into memory; `sandbox-options.txt` and `fileGuidTable.xml` are skipped before being read rather than after; and Lua files are parsed once instead of once per scanning pass.
- **Conflict scan progress no longer appears to stall**: the comparison phase reports progress instead of jumping from 60% to 85%, the stream sends a keep-alive so proxies do not drop long scans, and closing the page now stops the scan instead of letting it run to completion.

#### Mods > Load order

- **Load-order auto-sort reports each dependency cycle separately**: two unrelated circular dependencies used to be listed as one group of mods, which made it impossible to tell which mods were actually looping. Each cycle is now shown on its own, and the messages shown when there is nothing to sort explain whether the requirements are simply not enabled.

#### Settings > Mods

- **The Steam collection is now reconciled one mod at a time**: the "Sync all" / "Sync now" buttons are gone. Each row states plainly whether it is missing from the collection, in the collection but not on the server, or in sync, and carries its own buttons to add or remove it from the collection and from the server. Bulk operations are still available by ticking rows first.

## [1.1.30] - 2026-08-05

### Added

- **Settings that were previously unreachable**: the game server can now be set to start with the panel from Settings → RCON, and automatic character exports (including how many copies to keep per player) moved into Settings → Backups. The export retention limit had no interface at all before.
- **Where the rest of the settings live**: Settings → About now lists the pages that own their own configuration, such as server profiles, the Discord bot, scheduled tasks, game server config, and chat quick messages.
- **Automatic game-server updates**: an opt-in Settings → Mods & Workshop control can announce an update, wait a configurable player-warning period (15 minutes by default), save and stop the server through RCON, update through SteamCMD, and start it again. It never stops a server without RCON, only schedules one job, and attempts to restart after a SteamCMD failure.
- **Password recovery codes**: admins can generate one-time recovery codes in Settings → Security. The login page accepts a recovery code when normal access is unavailable, without requiring filesystem access.
- **Read-only remote server logs over SFTP**: Settings → PanelBridge can list and safely read the tail of remote `.log` and `.txt` files without granting write access.
- **Editable scheduled tasks**: existing scheduler tasks can be edited from the panel, including their schedule, command, and enabled state.

### Changed

- **Settings page reorganised**: the sections are grouped into Panel, Game server, Automation, and System in a sidebar instead of a single row of tabs that wrapped onto two lines. The former Panel tab held the port, remote access, and the updater in one long page; those are now separate sections, and the single-field API Keys tab was folded into Mods & Workshop. Existing links such as `?tab=rcon` still open the right section.
- **Mods navigation and active-server workflow redesigned**: the former nested tab maze is now a flat grouped navigation rail. Installed Workshop items, what the server actually loads, conflict repair, collections, and maintenance actions are distinct destinations. The Active on server view adds an attention filter, compact/detailed density, an always-available inspector, honest enabled-state colour, and shared row primitives.
- **Events and server configuration restyled**: Events now uses a searchable section rail and compact action groups; Server Configuration and Events no longer use the decorative corner-bracket treatment that made panels look misaligned.
- **Conflicts view extracted**: the 1,400-line conflict surface now lives in its own component with shared mod types and row primitives, making further repair-workflow changes safer.

### Fixed

- **Container failed to start under a non-root Kubernetes securityContext** ([#34](https://github.com/fpsacha/zomboid-control-panel/issues/34)): a pod that pins `runAsUser`/`runAsGroup` with `runAsNonRoot: true` never starts as root, so the entrypoint's `chown` failed with "Operation not permitted" and killed the script, and `setpriv --clear-groups` would then have failed too because `setgroups()` needs `CAP_SETGID`. Adding the `CHOWN` capability does not help, since Kubernetes only places it in a non-root container's bounding set. The entrypoint now detects that it is already running as a non-root user, skips both the ownership fix and the privilege drop, and executes the panel directly; it prints a note when the running UID/GID differs from `PUID`/`PGID`. Plain Docker and Docker Compose are unaffected and keep the existing `PUID`/`PGID` behaviour. The init-container and `command` overrides previously needed as a workaround can be removed.
- **Discord no longer reports the server online while it is still starting**: the Server Started notification now waits for an authenticated RCON connection instead of firing as soon as the Java process appears.
- **Chat no longer duplicates panel-sent General messages**: the page now recognises the server log's `[Admin] message` echo as the matching optimistic local entry.
- **Build 42 top-down map tiles load again**: the map proxy resolves the current upstream build and image format rather than assuming the old WebP endpoint.
- **Build 42 RCON command failures are visible**: unsupported commands now return a failure instead of appearing successful.
- **PanelBridge vehicle operations work with Build 42 Java collections**: live vehicle details, lookup, repair, battery, and area removal no longer discard valid loaded vehicles.
- **Vehicles near a player showed "no telemetry"** (PanelBridge 1.7.21): the World Map listed cars read from `vehicles.db` rather than live ones, so a car parked beside a player reported no fuel or battery and offered no repair or battery controls. The mod checked whether the game's vehicle list had a `get` field before reading it; that list reports its size correctly but does not expose `get` as a field, so every loaded vehicle was discarded. A live server with 21 loaded vehicles returned none. Vehicle lookup by id failed the same way, which also broke repair, battery, and area removal. Restart the game server once to load the updated mod.
- **Unresolved Workshop-mod review now opens the repair workflow**: the diagnostics action previously showed only a toast. It now opens Mods → Conflicts → Dependencies and starts the existing review scan, where each candidate can be checked and added individually.
- **RCON-only hosted servers no longer appear stopped**: profiles without local install, server, or save paths are now identified as provider-managed. Diagnostics explain that local process monitoring is unavailable while RCON controls remain usable.
- **RCON host with stray whitespace silently failed to connect**: a host copied from a game-server-provider panel often carries a leading or trailing space, which made the connection fail DNS resolution. The panel reported no players, Discord reported the server offline, and broadcasts failed, with nothing in the log to explain why. Whitespace is now stripped when the host is saved and when it is loaded, so existing configurations repair themselves.
- **Unreachable RCON is now reported**: a host that cannot be reached was only logged at debug level, leaving no diagnosis in the normal log. It now logs a throttled warning naming the host and port.

## [1.1.29] - 2026-08-04

### Added

- **Docker and Kubernetes secret files for credentials**: `RCON_PASSWORD_FILE` and `STEAM_API_KEY_FILE` read the value from a mounted secret file. The file takes precedence over the environment variable and over the value saved in Settings, so the credential is never written to the panel database.
- **`STEAM_API_KEY` environment variable**: the variable was documented in `.env.example` but never read by the panel. The Steam Web API key can now be supplied by environment, secret file, or Settings.
- **Support bundle server details**: the diagnostics bundle now includes a sanitized server configuration summary (selected INI settings, mod, workshop and map lists, and a sandbox integrity check) plus the installed Project Zomboid branch and Steam build ID.

### Fixed

- **Restoring a backup can no longer destroy the world** (#33): the archive is extracted to a staging folder and only swapped into place after it completes successfully. A corrupt or truncated backup now leaves the existing save untouched, and a failed swap restores the previous save automatically.
- **Restoring a backup on Windows**: the restore reported completion before every extracted file had finished writing, which made the final step fail with an `EPERM` error. It now waits for all files to be flushed.
- **Concurrent server wipes**: two wipe requests arriving at the same time could both pass the "wipe already in progress" check and delete the same save folder together.
- **Mod preset updates reported a false failure**: the preset was saved correctly, but the panel returned an error afterwards, so the change appeared not to have applied.
- **Network settings reported a false failure**: the server INI and panel settings were written correctly, but the response failed in the same way.
- **Discord integration could not reach the Discord API**: a dependency version override forced the Discord REST client onto an unsupported release, so every request failed with a header type error. Discord requests now work again.
- **Mod list loading failures are visible**: a failed mod list request previously left the page silently empty. The panel now reports the failure, retries once automatically, and explains how to retry manually if that also fails.
- **Backups of large saves use less memory**: counting files for the progress bar no longer walks the entire save tree in parallel.
- **Dashboard performance panel could break when telemetry first arrived**: the chart component changed its React hook count between renders, which React rejects. It now renders consistently whether or not history data is present.
- **Two slow memory leaks**: the client-error rate limiter and the CORS origin cache both grew without bound from values supplied by callers, and never released old entries.

### Security

- **Support bundles no longer reveal parts of secrets**: masked values previously kept the last four characters of passwords, tokens, and API keys.
- **Server wipe rate limiting**: the wipe endpoint is now covered by the same strict per-operation limit already applied to other destructive actions such as deleting server files and map regions.
- **Updated vulnerable dependencies**: `ip-address` (address parsing that could bypass SSRF and trust-boundary checks), `socket.io-parser` (memory exhaustion from zero-attachment packets), and `undici` (cookie and cache-directive handling). `npm audit` now reports no known vulnerabilities.

## [1.1.28] - 2026-08-03

### Fixed

- **Build 42 world-map floors**: map tiles now consistently use the upstream JPEG format, basement level B1 is selectable, and labels include Ekron, Brandenburg, Irvington, and Echo Creek.
- **Persisted vehicle visibility and actions**: the map reads parked-car positions from `vehicles.db` when vehicles are not streamed into memory. Database-only markers no longer offer controls that need a loaded game vehicle. Loaded vehicles use Build 42-compatible repair and battery APIs.
- **Map vehicle spawning**: coordinate-based map spawning now uses the supported Build 42 RCON `addvehicle` path instead of an unavailable PanelBridge command.
- **Map interaction**: player markers scale at close zoom, and long player or vehicle context menus remain inside the map with scrolling instead of being clipped.
- **Discord chat relay**: local Q shouts and Shout-channel messages remain visible in the panel but are no longer forwarded to Discord. Only public General chat is relayed.
- **Windows self-update extraction**: staged client archives retain their `.zip` extension, so PowerShell `Expand-Archive` no longer rejects them after a successful download and checksum verification.
- **Windows self-update recovery**: extraction now also makes a temporary `.zip` copy when an older staging path is extensionless, preventing the `Expand-Archive` format error reported in #30.

## [1.1.27] - 2026-08-03

### Fixed

- **Negative skill XP after character restore**: PanelBridge now ensures restored cumulative XP is never below the restored skill level's threshold. This prevents invalid states such as Welding level 5 with 0 XP, which Build 42 displays as negative progress.

## [1.1.26] - 2026-08-03

### Fixed

- **Sandbox configuration before first launch**: the Sandbox editor now opens with Project Zomboid defaults and creates a valid `SandboxVars.lua` on its first save, instead of requiring an administrator to manually create the file.
- **Build 42 anti-cheat settings**: replaced stale Build 41 controls with the current Build 42.20 anti-cheat keys and their correct Ban, Kick, Log, and Disabled values.
- **Valid item IDs**: item actions now accept Build 42 IDs that start with digits or contain documented punctuation, including `Base.556Clip` and `Base.3030Bullets`.
- **Vehicle map spawning**: map vehicle spawns now use the supported RCON `addvehicle` command on Build 42, returning a direct success or failure result instead of relying on unavailable Lua APIs.
- **Windows launcher line endings**: `Start.bat` is now always distributed with CRLF line endings, preventing `^M` command failures on Windows.

## [1.1.25] - 2026-08-03

### Fixed

- **Obsolete image settings**: removed the login, loading, and server-icon image controls. These INI options existed in Build 42.13, but Project Zomboid later made them obsolete and now discards them during `reloadoptions`, making the panel appear not to save the selected files.
- **Character inventory restore**: PanelBridge 1.7.17 now exports Build 42 inventory and worn-item Java lists correctly, so imported characters recover their saved items.
- **Discord relay and permissions**: Discord-to-game messages no longer echo back as duplicates, dedicated relay channels work both ways, and role-protected slash commands stay locked when no role is configured.
- **Discord delivery resilience**: invalid or non-text channels now report failed sends, oversized game-chat messages are capped below Discord's limit, and failed bot login cleanup no longer throws.
- **World map alignment**: custom map tiles and proxy bounds now remain centered with the game world.

## [1.1.24] - 2026-08-03

### Added

- **Docker runtime PUID/PGID**: prebuilt panel images now accept `PUID` and `PGID` environment variables, so bind-mounted PZ directories can use their existing owner without rebuilding the image. Startup re-owns only panel state and logs, never game or save mounts.

## [1.1.23] - 2026-08-02

### Fixed

- **Linux release artifacts**: the standalone Linux build no longer attempts to bundle SSH2's optional architecture-specific native addons. SSH2 uses its built-in JavaScript fallback, allowing GitHub Actions to create Linux binaries and archives again.

## [1.1.22] - 2026-08-02

### Fixed

- **First server startup**: the setup wizard now persists the configured admin password. New servers launch with `-adminpassword` instead of Project Zomboid attempting an unavailable interactive stdin prompt and exiting immediately.

## [1.1.21] - 2026-08-02

### Fixed

- **Remote server status**: remote servers are now considered online when RCON is connected or PanelBridge has a fresh heartbeat. The dashboard no longer marks a healthy hosted server inactive just because there is no local Java process to inspect.
- **SFTP PanelBridge commands**: queued commands upload before remote status/result reads and have a 60-second timeout, preventing high-latency VPS SFTP syncs from timing out before the game mod can respond.

## [1.1.20] - 2026-08-02

### Added

- **Remote PanelBridge over SFTP**: VPS and hosted-server operators can connect PanelBridge with SFTP credentials and an absolute remote bridge path. The panel synchronizes only the small status, queue-state, command-result, and queued-command files through a local cache. The Settings flow tests connectivity, reports round-trip latency, masks the saved password, and offers a configurable 2-10 second sync interval.
- **Mapped-drive support for remote PanelBridge**: an explicitly configured read/write path, including an SFTP-mounted drive such as RaiDrive, can now power PanelBridge for a remote server.
- **Force Stop**: Dashboard now provides a confirmation-gated emergency stop that kills the managed PZ process without requiring RCON. It refuses ambiguous multi-server process detection rather than risking the wrong server.
- **Collection cookie shortcut**: Workshop Collection now has a compact paste action for a Steam `Cookie:` header or copied cURL request. It extracts and stores `sessionid` and `steamLoginSecure` without navigating to Settings.
- **Utility controls**: Events has direct restore/shutoff actions for server electricity and water.

### Changed

- **PZ memory reporting**: normal JVM heap allocation is now shown as `normal` instead of being treated as a host-memory alert. Actual host RAM pressure remains monitored.
- **Scheduled restarts**: a restart stays pinned to the server it started against, even if the active server changes in the panel.

### Fixed

- **Sandbox and utility persistence**: edits to top-level sandbox values now write `<server>_SandboxVars.lua`, so changes survive restart. PanelBridge 1.7.16 also applies electricity/water changes correctly in the running world.
- **Unsafe backup restore**: restore is blocked while the target server is still running, preventing the running world from overwriting the restored save.
- **Mod-update restart settings**: legacy settings are normalized on load, and unknown player count keeps an automatic restart on hold instead of restarting blindly.
- **Workshop sync feedback**: Steam-rejected collection items now return their resolved titles rather than opaque IDs alone.

## [1.1.19] - 2026-08-01

### Fixed

- **Standalone update download failed with `expected MZ header, got 0x504b`**: the updater correctly downloaded the Windows ZIP needed to refresh `client/dist`, but incorrectly validated it as an executable. ZIP and gzip package signatures are now validated separately from executable signatures.

## [1.1.18] - 2026-07-31

### Fixed

- **Mod-update auto-restart could leave the server offline**: Settings saved the toggle and delay under different keys from the mod checker. After a panel restart it restored auto-restart as disabled, detected updates, and never scheduled the server restart. Existing values now migrate automatically, and saving the settings applies them to the running checker immediately.

## [1.1.17] - 2026-07-31

### Fixed

- **Standalone auto-updates left the web UI behind**: the updater downloaded only the executable, while the dashboard is served from the adjacent `client/dist` directory. It now verifies the matching platform archive and refreshes that directory too, without touching `data/`.

## [1.1.16] - 2026-07-31

### Added

- **Dashboard LAN Address picker**: Settings > Panel Settings now lists each non-internal IPv4 interface, so hosts running Tailscale, ZeroTier and a physical LAN can choose the address shown on the dashboard.

### Fixed

- **Dashboard React crash**: the LAN-address change accidentally returned an unresolved Promise as `{}` from panel-info. The dashboard now receives a real IP address.
- **Removed mods remained tracked**: tracking added IDs from `WorkshopItems=` but never removed old records. Opening Mod Manager now reconciles the list with the active server INI and prunes IDs no longer configured there.

## [1.1.15] - 2026-07-31

### Fixed

- **Mod settings did not survive a restart**: changing a setting on the Mod Settings tab only set the value on the running server. Nothing ever wrote `<server>_SandboxVars.lua`, which is the file the server reads at boot, so every mod option silently reverted on the next restart. Each edit is now written to that file as well.
- **Mod settings often had no effect at all**: PanelBridge set the value on the Java option but left the `SandboxVars` table stale, and that table is what mod code actually reads. The bridge now refreshes it (PanelBridge 1.7.15).
- **Numeric mod settings rejecting valid input**: options whose minimum was a fraction, such as `0.001`, refused whole numbers, because browsers count valid values up from the minimum in step increments. Only genuine integer options are constrained now.
- **Add XP was missing nine B42 skills**: Blacksmithing, Carving, Glassmaking, Knapping, Masonry, Pottery, Animal Care, Butchering and Tracking could not be selected at all.
- **Add XP silently doing nothing**: the perk name was quoted, which the server tokenises as two arguments and then rejects without an error.
- **God mode and invisibility**: these commands have no form that targets another player, so over RCON they were always a no-op. They now go through PanelBridge, which sets the flag on the player.
- **World Map tiles failing to load ("signal.lost / tiles offline")**: an earlier merge's map fallback and geometry-resolution logic had been committed but never actually deployed to the live server, so the client called a resolve endpoint the running backend didn't have. Redeployed; tiles load again.

### Added

- **Settings > Network: Dashboard LAN Address**: pick which detected network interface's IPv4 the dashboard displays, for hosts running more than one network (e.g. Tailscale and ZeroTier at once).

### Changed

- **Add XP perk list**: perks are now grouped by category and labelled the way the in-game skills screen labels them, rather than by internal id. Twelve differ, including Carpentry, Foraging, Welding and First Aid.

## [1.1.14] - 2026-07-30

### Fixed

- **World Map tiles**: the fallback that switches to a fully-rendered older B42 map build when the newest one isn't rendered upstream yet was deployed live in v1.1.12/v1.1.13 but never actually committed — this release includes it for real. If tiles were still failing to load on 1.1.13, this fixes it.
- **Public IP**: the address shown on the dashboard now expires its cache after 6 hours instead of indefinitely, so a residential ISP rotating your WAN IP no longer leaves a stale, no-longer-yours address displayed forever.

## [1.1.13] - 2026-07-30

### Fixed

- **World Map vehicle layer stuck at "0 loaded"**: `vehicles:get(i)` was called with no safety check, unlike the `.size` lookup right above it. On this game version that call threw "Object tried to call nil in pcall" for every vehicle every ~5s, flooding the server console. Now guarded the same way, along with a third call site that had the identical issue. PanelBridge bumped to 1.7.13, which also folds in the fork's parallel 1.7.11/1.7.12 work.

## [1.1.12] - 2026-07-30

### Fixed

- **"Remove from server" leaving mods active**: the action could report success and ignore-list a mod while silently leaving it in `Mods=`/`WorkshopItems=`. Ignore-list writes are now gated on the INI edit actually running, and `delete-disk-mod` got the same fix.

## [1.1.11] - 2026-07-29

### Docker

- **Compose installer**: documented `docker-compose.install.yml` for starting the published panel image with persistent Docker volumes.
- **Release package**: made the included Compose installer and its exact command visible in the generated release README.

### Fixed

- **Stale Steam operations**: install and update locks now track the SteamCMD process and clear automatically when that process has exited, preventing a dead operation from permanently blocking its install path.

## [1.1.10] - 2026-07-29

### Fixed

- **Linux first-time server installation**: the setup wizard now offers the safe systemd service path, `/opt/zomboid-panel/data/pzserver`, and explains that the paired `_Data` folder is created automatically for settings and save data.
- **Folder picker errors**: Linux directory browsing now reports the actual filesystem error code and the required service-account permissions instead of a generic “Access denied”.
- **Release documentation**: the packaged Linux README and the main setup guide include a copy-paste command for creating the safe install folder. They also explain how to use a custom `/opt` path safely through `ReadWritePaths`.
- **Clean dependency installs**: regenerated both lockfiles so `npm ci` no longer fails on a fresh checkout.

## [1.1.9] - 2026-07-29

### Fixed

- **PanelBridge on Build 42 build 24449161** — the Project Zomboid update released on 2026-07-29 restricted `getFileWriter` to an extension whitelist. Writing a `.json` file now returns `nil`, so the Lua mod silently failed on every file it owns and the heartbeat, queue state, and command results stopped reaching the panel. The server appeared permanently unresponsive.
- **Bridge file naming** — PanelBridge `1.7.8` appends `.txt` to every file it writes (`status.json.txt`, `outbox/res-<seq>.json.txt`, and so on). The folder layout is unchanged. Files the panel writes — `commands.json` and `inbox/cmd-*.json` — keep their plain names, because the panel is not affected by the restriction.
- **Backwards compatibility** — the panel prefers the new `.txt` files and falls back to the legacy names, so a server still running an older mod or an older game build keeps working without manual migration.
- **PanelBridge 1.7.4 regression** — reverted the `.init` sentinel shortcut added in 1.1.7. It skipped the sentinel write whenever the file already existed, which was never the real cause of the Build 42 failures.

## [1.1.8] - 2026-07-29

### Fixed

- **First-time reverse-proxy setup**: CORS block messages now explain how to set `CORS_ORIGINS` before an administrator account exists, without relaxing the origin policy.
- **Docker path permissions**: install and data-path validation now identifies missing writable bind mounts and container UID/GID ownership. The shipped Compose example correctly marks the PZ install mount writable for panel-managed install, update, and start workflows.

## [1.1.7] - 2026-07-29

### Fixed

- **PanelBridge on Build 42**: startup now accepts its existing `.init` sentinel instead of failing when Build 42 refuses to reopen it with `getFileWriter`. This restores PanelBridge initialization and its `status.json` heartbeat after a server restart.
- **PanelBridge version reporting**: the Lua runtime now reports `1.7.4`, matching the existing mod metadata so version-based deployment can recognize the fixed mod.

## [1.1.6] - 2026-07-29

### Fixed

- **Docker SteamCMD support**: the standard amd64 Docker image now uses a glibc-based runtime with Bash and the required 32-bit SteamCMD libraries, so Linux Docker installations can use the panel's SteamCMD setup and update workflows. The image remains multi-architecture for arm64 remote-server administration. Thanks to @Lynkes for identifying the Docker compatibility issue in [#16](https://github.com/fpsacha/zomboid-control-panel/pull/16).
- **Clean Docker builds**: the image no longer requires an untracked generated browser-extension ZIP that is excluded from the Docker build context. The extension download endpoint continues to report clearly when a bundle is unavailable.

## [1.1.5] - 2026-07-29

### Fixed

- **Unstable-to-Stable server upgrades**: fixes a SteamCMD bug where a dedicated-server install previously mounted to the Unstable branch could not update to Public (Stable), failing with an opaque access-denied exit code. The panel now backs up and clears only the stale app manifest before rebuilding Stable branch metadata. Save data, Workshop downloads, and game files remain in place.

## [1.1.4] - 2026-07-29

### Changed

- **Portable all-in-one Docker setup**: the public installer now resolves the latest release, stores its build state in a normal per-user directory by default, and uses Docker named volumes for panel data, logs, the PZ installation, and world saves. It no longer assumes an Unraid filesystem layout or a `zomboid.tower` hostname.
- **Portable network configuration**: new installs default to `http://localhost:3001`; remote-access, LAN address, and WAN address values are explicit optional configuration rather than values copied from a specific deployment.

## [1.1.3] - 2026-07-29

### Fixed

- **Docker update controller startup**: the updater image now clears the Docker CLI base image entrypoint before starting Node, preventing `node server.js` from being interpreted as a Docker subcommand and allowing the panel update controller to become healthy.

## [1.1.2] - 2026-07-29

### Added

- **Docker in-panel updates**: all-in-one deployments can now update from Settings. The token-protected updater saves and stops Project Zomboid through RCON, downloads the chosen GitHub release, rebuilds and health-checks the container, and restores the prior source and image if the rollout fails.

### Fixed

- **All-in-one Docker paths**: Workshop scanning and B42 log discovery now use the configured `PZ_SERVER_PATH` and `PZ_SAVE_PATH` when no panel server record exists yet.
- **All-in-one server status**: the Docker image includes `procps`, so the panel can use `pgrep` and `ps` to detect the running Java server accurately.

### Changed

- **Docker network addresses**: all-in-one deployments can set the LAN and WAN addresses in `.env`, preserving correct join and panel links after an in-panel update.

## [1.1.1] - 2026-07-28

### Added

- **Dependency-aware load order auto-sort**: the Load Order tab can now propose an order that places every mod declaring `require=` in its `mod.info` after the mods it depends on. Mods without a declared dependency keep their existing position, so the arrangement you built by hand is preserved rather than replaced by an alphabetical list.
- **Reviewable sort proposal**: auto-sort never writes on its own. It presents the mods that would move with their before and after positions, and the order is only staged when you apply it and saved when you confirm with Save Order.
- **Sort diagnostics**: circular `require=` chains are reported by name and keep their current order instead of being reordered arbitrarily, and requirements that point at mods which are not enabled are counted and surfaced rather than silently discarded.

### Changed

- **Focused move reporting**: the proposal lists only the mods whose position genuinely had to change, instead of every mod whose index shifted because an entry above it moved.

## [1.1.0] - 2026-07-28

### Added

- **Collection-first Steam Workshop management**: the Collection tab now identifies whether each item is tracked, in the Steam collection, and configured on the active server. Add collection items directly to the server, or remove server mods individually or in bulk after changing the Steam collection.
- **Complete server-enable action**: adding a mod from Collection updates `WorkshopItems=`, discovers and writes its internal mod ID to `Mods=`, includes map folders when available, and begins tracking the mod for update checks.
- **Safer collection synchronization**: optional collection-only mods are now a first-class neutral state instead of a false mismatch. Sync adds tracked mods that are missing from Steam without silently deleting optional collection items.
- **Operational dashboard signals**: added host disk headroom, next scheduled maintenance action, and current console error count to the dashboard.
- **Clearer collection actions**: bulk actions are disabled when they cannot apply to the current selection, and every mod row states whether it is on the server.

### Fixed

- **Mod removal semantics**: Collection-tab untracking no longer creates an ignore rule or changes Steam membership. Server removal consistently removes the mod from the server INI and tracking state, then mirrors to Steam only when collection auto-sync is enabled.
- **Workshop title resolution**: tracked and deactivated mods now resolve their real Steam titles automatically when local workshop files are unavailable; generic `Workshop Mod <id>` labels are repaired and persisted without manual intervention.
- **Steam collection rate limiting**: collection mutations use a dedicated limiter so normal collection management no longer collides with sensitive-operation limits.
- **Collection title accuracy**: placeholder tracked names no longer block Steam title lookups in the collection view.
- **Mod configuration reliability**: server mod removal handles Workshop IDs, internal mod IDs, and map-folder cleanup together; collection-driven server actions follow the same safe path.
- **Settings reliability**: browser-extension downloads are packaged in Docker images and clipboard copy falls back for browsers running on non-HTTPS local panel URLs.
- **Dashboard polish**: telemetry rows retain fixed geometry, the removed trace mode no longer leaves stale controls, and duplicated oversized error verdicts were replaced by a compact errors work item.

### Changed

- **Steam collection workflow**: the Collection tab is now the practical place to reconcile Steam membership with server configuration. With auto-sync enabled, removing a mod from the server also removes it from Steam; with auto-sync disabled, Steam membership stays unchanged and the UI says so.
- **Advanced mod actions**: `Remove from server INI` and `Remove from server` now have distinct names, shared destructive iconography, and hover explanations that make their tracking behavior explicit.

## [1.0.77] - 2026-07-22

### Added

- **SteamCMD discovery**: the server update dialog now detects and saves an installed SteamCMD path automatically, including the `/home/steam/steamcmd` location used by the all-in-one Docker image.
- **Branch details**: the server update dialog now explains the selected Steam channel and displays its Steam build number and last-updated time when available.

## [1.0.76] - 2026-07-22

### Fixed

- **All-in-one Docker update controller**: update and rollback Compose commands now load the deployment `.env` file, preserving required CORS and controller-token settings when the panel container is recreated.

## [1.0.75] - 2026-07-22

### Added

- **All-in-one Docker updater**: an opt-in, token-protected controller can download a tagged GitHub release, rebuild the all-in-one image, recreate the panel container, verify its health, and roll back the source and image if the rollout fails.
- **Docker update workflow**: Settings now offers an explicit Docker update confirmation that saves and stops Project Zomboid through RCON before recreating the container.
- **Host-independent bootstrap**: the all-in-one setup script runs Docker Compose inside the updater image, so Unraid hosts do not need a local Docker Compose installation.

## [1.0.72] - 2026-07-22

### Fixed

- **Configurable Steam Workshop update frequency**: the Mod Update Settings interval now accepts whole-minute values from 1 to 120 and applies a saved change immediately, without restarting the panel.
- **One-minute polling regression**: Settings stored values in minutes but startup treated them as milliseconds and clamped them to one minute. Existing millisecond values are migrated safely, and invalid values are rejected.
- **Mod-check timer edge cases**: rescheduling clears stale delayed startup checks without interrupting a pending player-aware restart; unexpected scheduled-check failures are caught and logged.

## [1.0.70] - 2026-07-17

### Added

- **Sandbox diagnostics + auto-repair**: detects a corrupted `SandboxVars.lua` (mismatched braces) and surfaces it as a critical Debug finding, with a one-click automated repair action (backs up the original file first, refuses to write unless the repair is verified syntactically balanced).

### Fixed

- **SandboxVars.lua values containing commas inside quotes could get corrupted when edited through the Sandbox editor**: settings like `WorldItemRemovalList` and `LootItemRemovalList` were truncated at the first comma inside the quotes, corrupting the file and preventing the dedicated server from booting. Quoted string values are now treated as atomic when parsing/writing.

## [1.0.68] - 2026-07-16

### Fixed

- **PanelBridge mod (v1.7.4): server freeze on Restore/Shut Off Utilities**: restoring or shutting off power/water scanned tens of thousands of grid squares synchronously on the game tick, freezing the whole server for every player. The scan now runs as a background job chunked across ticks when triggered from the panel.
- **PanelBridge mod (v1.7.4): character import drained real skill points**: restoring a saved character's perk levels called the skill-point-consuming `LevelPerk` variant, silently spending the live player's own unspent skill points on every restore. Now uses the no-cost restore path.

## [1.0.65] - 2026-07-13

### Fixed

- **Discord bot crash on newer Node versions (full fix)**: the earlier fix only covered slash-command registration. The Discord client's internal REST — used for login, notifications, the "Send Test Message" button, chat relay, and command replies — still crashed on Node 22+/24+ with the `Symbol(sensitiveHeaders)` header error. All Discord API traffic now goes through the safe request path.

### Security

- **Discord mention injection**: player-controlled text (in-game chat relay and player join/leave/death notifications) could ping Discord roles or users via raw mention syntax like `<@&roleId>`. The bot now blocks all outbound mentions, so relayed chat and notifications can no longer ping anyone.

### Changed

- Replaced the deprecated Discord `ephemeral` reply option with the current `MessageFlags.Ephemeral` form.
- Added a request timeout to the Discord token test so a stalled Discord API can no longer hang the check.

## [1.0.64] - 2026-07-07

### Fixed

- **World map and chunk cleaner tile loading**: fixed the Project Zomboid map tile breakage after the B42 CDN migration from b42map.com to map.projectzomboid.com. The panel now proxies tiles through the backend and resolves the current B42 map directory dynamically from upstream metadata, so newer map builds continue to work without manual updates.
- **Discord bot startup crash**: fixed a compatibility issue with newer Node/undici versions that caused the Discord bot to crash during REST requests. Discord API calls now use a safe request path that avoids the header constructor failure.
- **Server names with spaces**: server creation and validation now accept names containing spaces while still rejecting unsafe path characters.

### Changed

- **Release pipeline**: removed the hard dependency on the old garage deployment share so packaging and release steps no longer block on that dead target.

## [1.0.27] - 2026-05-13

### Fixed

- **Mod update restart loop for mods removed from INI**: if a previously subscribed mod was deleted from `WorkshopItems=` but still had a newer version on Steam, the panel kept flagging it as "Update available" and queued a `Restart Pending` cycle that could never resolve (a restart can't apply a mod the server isn't subscribed to). `modChecker.checkForUpdates()` now filters out updates for any workshop ID not present in the active server's INI before they reach the auto-restart pipeline.
- **"Flags out of sync" false positive from phantom updates**: `getStatus().updatesAvailable` was counted directly from the Workshop ACF without consulting the server INI, so even after the filter above the UI still showed `1 mod update reported by Steam — flags out of sync` and prompted a re-check. The status count is now filtered against `WorkshopItems=` as well.
- **Cancelling a pending mod-update restart silently disabled future auto-restarts for those mods**: `cancelPendingRestart()` left the `processedUpdates` dedup map populated, so the next poll cycle treated the same Steam timestamps as "already processed" and skipped them indefinitely. The map is now cleared on cancel, re-arming detection on the next check.

## [1.0.6] - 2026-04-16

### Fixed

- **RCON detection with WinGSM and other wrappers**: the panel failed to detect servers launched through WinGSM because the wrapper's process arguments did not match the old strict regex. `isWindowsDedicatedServerCommandLine` now recognizes WinGSM-wrapped launches, native `ProjectZomboid64.exe` with `-server`/`-servername`, and generic Zomboid command lines.
- **RCON startup port-probe fallback**: when Windows process detection returns a false negative (permissions, wrappers, unusual launchers), the panel now probes the RCON port directly at startup and connects immediately if it is listening, instead of waiting up to 60s for the auto-reconnect loop.
- **Stale RCON credentials after editing active server**: previously, editing the active server's RCON host/port/password kept the running RconService using cached credentials until the panel was restarted. Editing the active server now reloads and reconnects RCON and refreshes ServerManager paths when relevant fields change.
- **Force stop failed on wrapped servers**: the Windows force-kill path used a hardcoded PowerShell pipeline that only matched the raw `zombie.network.gameserver` Java class. WinGSM-wrapped or native-launcher processes were not stopped. Force stop now scans processes via WMI, matches them with the shared wrapper-aware logic, and falls back to generic kill only if detection fails.
- **Log download 401 errors**: "Download combined.log" and "Download error.log" in `/debug` used plain `<a href>` links that skipped the JWT bearer header. Replaced with authenticated `Blob` downloads.

### Added

- **Support Bundle ZIP**: new "Download Support Bundle (.zip)" button on `/debug` aggregates panel logs (`combined.log`, `error.log`), Zomboid install logs (`connection_log`, `workshop_log`, `content_log`, etc.), server runtime logs (`server-console.txt`, chat/debug logs), and any matching crash dumps (`hs_err_pid*`) into a single zip stream for bug reports.

### Changed

- **Safer Windows force stop**: `-server` / `startserver` in a command line alone no longer counts as a PZ server match. The native launcher or an explicit Zomboid path is now required, so unrelated Java processes on the same machine (for example a Minecraft server started with `java -server`) can never be falsely identified or killed by the panel.

## [1.0.1] - 2025-04-12

### Added

- **World Map — Vehicle overlay**: see every vehicle on the map, color-coded by fuel level. Right-click for quick actions (repair, fill fuel, charge battery, remove).
- **World Map — Safehouse overlay**: safehouses rendered as isometric diamonds with owner labels. Active safehouses glow brighter when a player is connected.
- **World Map — Toggle buttons**: Car and Home icons in the toolbar to show/hide vehicles and safehouses independently.
- **Chunk Cleaner — Vehicle overlay**: vehicles shown as colored dots on the chunk map with fuel-level coloring.
- **Chunk Cleaner — Safehouse overlay**: safehouses shown as dashed-border rectangles with owner labels.
- **Chunk Cleaner — Vehicle removal on delete**: checkbox in the delete dialog to remove vehicles in the selected area before chunk deletion, preventing orphaned entries in vehicles.db.
- **Chunk Cleaner — Safehouse warning**: delete dialog warns when safehouses overlap the selected chunks, listing affected owners.
- **PanelBridge `removeVehicle` handler**: permanently remove a single vehicle by ID.
- **PanelBridge `removeVehiclesInArea` handler**: remove all vehicles within a coordinate bounding box.

### Fixed

- "Ekron" label on both World Map and Chunk Cleaner corrected to "Fallas Lake".
- Vehicle overlay coordinate validation in Lua now checks `nil` instead of `== 0` (0,0 is a valid PZ coordinate).
- Safehouse label deduplication — owner name no longer shown twice when it matches the safehouse title.
- Stale overlay data cleared when switching saves in Chunk Cleaner.
- Delete dialog "Remove vehicles" checkbox resets on each open (no stale state from cancelled dialogs).

### Changed

- Vehicle fuel-level colors pre-resolved to canvas color refs instead of calling `getComputedStyle()` per frame per vehicle.
- Safehouse owner list in delete dialog truncated to 5 entries with "+N more" overflow.

## [1.0.0] - 2025-04-10

### Added

- Full-featured web admin panel for Project Zomboid dedicated servers.
- Dashboard with real-time server status, player list, and quick actions.
- Interactive World Map with DZI tile rendering, player position tracking, airdrops, and landmark labels.
- RCON console with command history and autocomplete.
- Player management: kick, ban, teleport, heal, godmode, inventory, character export/import.
- Weather and climate control via PanelBridge (storms, temperature, fog, wind, snow).
- Mod tracker with Steam Workshop update detection.
- Scheduler for automated tasks (restarts, backups, messages) via cron.
- Backup and restore with zip archives.
- Chunk Cleaner for resetting map areas with visual chunk selection.
- Server config INI editor with validation.
- Multi-server support with server finder auto-detection.
- Discord bot integration for server status and player notifications.
- PanelBridge Lua mod for advanced in-game operations (B41 + B42 compatible).
- JWT authentication with rate limiting and CORS configuration.
- Standalone Windows .exe and Linux binary builds via pkg.
- Docker support with docker-compose.
- 6 color themes (Dark, Midnight, Crimson, Forest, Hacker, Vapor).
- Responsive design with mobile support.

[1.0.6]: https://github.com/fpsacha/zomboid-control-panel/compare/v1.0.1...v1.0.6
[1.0.1]: https://github.com/fpsacha/zomboid-control-panel/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/fpsacha/zomboid-control-panel/releases/tag/v1.0.0

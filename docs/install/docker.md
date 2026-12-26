# Docker Install Guide

This repo ships **three** Docker paths. They are not interchangeable — each
assumes a different starting point. Read the table below first; it takes one
read to know which walkthrough is yours.

If you get lost partway through, jump back to the table — nothing here
assumes you've read the others.

## Which path is mine?

| What you already have | Use this path |
| --- | --- |
| Nothing running yet. You want one container that installs and runs Project Zomboid **and** the panel. | [All-in-one](#path-a-all-in-one) — the flagship, most-complete path |
| Project Zomboid already running on **this same host** (systemd, screen, tmux, another container) and you want the panel to edit its config files, take local backups, or use PanelBridge. | [docker-compose.yml](#path-b-docker-composeyml-bind-mounts) — bind mounts, full file access |
| Project Zomboid running **somewhere else** (another machine, a separate container, or a hosting provider) and you just want the panel talking to it over RCON — no shared filesystem needed. | [docker-compose.install.yml](#path-c-docker-composeinstallyml-panel-only) — fastest, named volumes only |
| **Unraid**, with Project Zomboid already running in its own container/template (for example an Indifferent Broccoli or community PZ template). | [Unraid template](#path-d-unraid) — panel only, points at your existing PZ container |
| macOS | There's no native macOS binary. Use [Path C](#path-c-docker-composeinstallyml-panel-only) with Docker Desktop or OrbStack. |

Every path ends with the same web UI at `http://localhost:3001` — only how
Project Zomboid gets there differs.

---

## Path A: All-in-one

**What it is:** one container running the panel, SteamCMD, and the Project
Zomboid dedicated server together. This is what the maintainer actually runs
in production, and the most complete path — pick this if you're starting
from nothing.

### Phase 1 — Prerequisites

1. A Linux host (or a Linux VM), **amd64/x86_64**, with **Docker Engine**
   installed and running. You do **not** need the Docker Compose plugin on
   the host — the installer runs Compose inside its own controller
   container.
2. `curl` and `tar` available on the host.

The installer checks all of this itself before it does anything else —
missing command, unreachable Docker daemon, or a non-amd64 host each stop it
immediately with a plain-English message, rather than failing confusingly
partway through.

**You know it worked when:** `docker info` runs without an error. If it
prints "permission denied", your user isn't in the `docker` group yet (or you
need `sudo` in front of the commands below).

### Phase 2 — Run the installer

3. Run:
   ```sh
   curl -fsSL https://github.com/fpsacha/zomboid-control-panel/releases/latest/download/bootstrap.sh | sh
   ```
   That is the installer attached to the latest release, not whatever is on
   `main` right now. To check it before it runs, download it and the
   release's checksums first:
   ```sh
   curl -fsSLO https://github.com/fpsacha/zomboid-control-panel/releases/latest/download/bootstrap.sh
   curl -fsSLO https://github.com/fpsacha/zomboid-control-panel/releases/latest/download/checksums.txt
   sha256sum --ignore-missing -c checksums.txt && sh bootstrap.sh
   ```
   This resolves the latest release, creates its state under
   `~/.local/state/zomboid-panel/` (override with the `PANEL_HOME` or
   `BUILD_ROOT` environment variables if you want it elsewhere), generates a
   random updater token, detects the host's LAN address, and starts the
   stack.

   To install a specific version instead of the latest release, pass it as
   an argument:
   ```sh
   curl -fsSL https://github.com/fpsacha/zomboid-control-panel/releases/latest/download/bootstrap.sh | sh -s -- 2026.12.4
   ```

   For the panel and updater images, it pulls the exact release-tagged image
   from GHCR first; only if that specific tag isn't published yet does it
   fall back to building the image locally from the downloaded release
   source — so a normal run doesn't compile anything on your host.

**You know it worked when:** the script's last line is `All-in-one
installation is ready.` followed by the panel URL and a note that the PZ
ports are published automatically. If it instead prints `Could not determine
a valid release version`, the GitHub API call failed (rate-limited or
offline) — pass a version explicitly as shown above.

### Phase 3 — Wait for first boot

4. On first start, the container also downloads Project Zomboid itself
   through SteamCMD, which can take several minutes depending on your
   connection. The installer waits for this on its own — polling the
   panel's health check for up to 15 minutes — so you don't need to watch
   it, but you can:
   ```sh
   docker logs -f zomboid-panel
   ```
   Look for `[entrypoint] No PZ install found in /pz-server; installing as
   steam...` followed by SteamCMD's own output. A second start (after an
   update or restart) skips this — you'll see `[entrypoint] Existing PZ
   install found in /pz-server.` instead. If the container stops or the
   health check never turns green within 15 minutes, the installer prints
   the last 40 lines of `docker logs` itself and exits — you don't need to
   go dig for them.

**You know it worked when:** `docker ps` lists both `zomboid-panel` and
`zomboid-panel-updater` as `Up`, and `zomboid-panel` eventually shows
`(healthy)`. If it never leaves `(starting)`, check the logs from step 4 —
SteamCMD usually hasn't finished yet.

### Phase 4 — First login

5. Open `http://localhost:3001` (or whatever origin you set — see
   [CORS_ORIGINS](#cors_origins-when-accessed-from-anywhere-other-than-localhost)
   below if that's not `localhost`). You'll see a setup screen asking for a
   **Setup Token**.
6. Get that token by watching the same logs from Phase 3:
   ```sh
   docker logs zomboid-panel | grep "SETUP TOKEN"
   ```
   Copy the long string after `SETUP TOKEN required to complete first-run
   setup:` — treat it like a password; anyone who has it can create the
   admin account before you do. Paste it into the setup screen, choose a
   username and password, confirm the password, and submit.
7. Project Zomboid, RCON, and the PanelBridge mod are all local to this
   container, so the setup wizard should find them without extra
   configuration. If RCON shows disconnected, open **Settings** and confirm
   the RCON password matches your server `.ini` (see [README —
   Setup](../../README.md#setup)).

**You know it worked when:** the dashboard shows the server status card
instead of a setup prompt, and RCON shows connected.

### Updating

After the first install, apply a newer release from **Settings → Updates**.
The new image is downloaded (or built) first, while the panel and the game
server keep running. Only then does the panel save the world, stop the game
server and replace its own container, which takes a minute or two. If the
download or build fails, nothing is stopped. If the new version doesn't
start, the previous one is put back by itself.

- **The game server** starts again by itself only if **Settings →
  RCON → Start game servers when the panel starts** is on. Otherwise
  start it from the Dashboard.
- **Disk space:** the old and the new image are both kept for a moment. The
  updater stops with a message if less than about twice the image's size is
  free.
- **Installed before this was added?** The updater container isn't replaced
  by an update from Settings. Run the install command from step 3 once more
  (it keeps `.env` and your volumes, and restarts the container, so stop
  your servers first). Until then updates still work, but the panel and the
  game server are down for the whole build. Settings → Updates tells you
  when this applies.

### Notes specific to this path

- Panel state, PZ install, and PZ save data all live in **named Docker
  volumes** (`panel-data`, `panel-logs`, `pz-server`, `zomboid-data`,
  `pz-servers` for extra servers), not bind mounts. You never need to set `PUID`/`PGID` for this path — see
  [the PUID/PGID section](#puidpgid-on-bind-mounted-pz-folders) for why.
- The update controller (`zomboid-panel-updater`) mounts the host's Docker
  socket so it can rebuild and recreate the panel container — that mount is
  **host-root-equivalent access**, not just container-level access: anyone
  who can reach that container's HTTP endpoint can run arbitrary containers
  on the Docker host itself, not only affect the panel. It is protected by
  two things, both load-bearing: the token in `.env` (`PANEL_DOCKER_UPDATER_TOKEN`,
  compared with a constant-time check — there is no default, `docker compose`
  refuses to start without one), and the fact that its port is **never**
  published to the host — it is reachable only over the internal Compose
  network, by container name. Do not add a `ports:` mapping for
  `zomboid-panel-updater` to this stack; doing so would expose that
  host-root-equivalent endpoint to the network the port is bound on.
- The PZ game ports (UDP `16261-16270` by default, `PZ_GAME_PORTS` in
  `.env`) are published automatically by the stack — there's nothing to
  add to Compose by hand for this path. Each server uses two of them, so
  the default range fits five servers.
- More than one server runs in this container: create each extra one from
  **Server Setup**, which fills in a folder on the `pz-servers` volume and
  free ports. See [More than one
  server](../../docker/all-in-one/README.md#more-than-one-server) for the
  folders, ports and how an older install gets the volume.
- PanelBridge can work both ways on this path with no file editing on
  your part. **Installed by the panel** (the default) copies
  `PanelBridge.lua` into `/pz-server/media/lua/server/` before every
  start. With **Steam Workshop** delivery, chosen in **Settings →
  PanelBridge → How PanelBridge is installed**, the panel adds the two
  `.ini` entries and moves the loose file out, and PZ downloads the item into the
  `pz-server` volume when it starts, under
  `/pz-server/steamapps/workshop/content/108600/<item ID>`. The line
  `Workshop: <item ID> installed to <folder>` in `/zomboid/server-console.txt`
  names the exact folder. The README's
  [PanelBridge section](../../README.md#panelbridge-optional) compares the
  two and says which one your game version needs.
- Config lives at `<state dir>/build/ctx/.env` (`~/.local/state/zomboid-panel/build/ctx/.env`
  by default). The installer sets `CORS_ORIGINS` there itself on first run —
  `http://localhost:3001` plus your detected LAN address — so LAN access
  usually needs no extra configuration. For a reverse proxy or public
  hostname, edit `CORS_ORIGINS` (and `TRUST_PROXY`, with
  `PANEL_BIND_ADDRESS=127.0.0.1` — see
  [Behind a reverse proxy](#behind-a-reverse-proxy-panel_bind_address-with-trust_proxy))
  in that file, then
  re-run the curl command from step 3 — it reapplies the stack but never
  overwrites an `.env` that already exists, so your edit sticks.

---

## Path B: docker-compose.yml (bind mounts)

**What it is:** the panel only, with commented-out bind-mount examples for a
Project Zomboid install that already exists on this host or is reachable
over a network share. Use this when you need the panel to edit PZ's config
files, take local backups, or use PanelBridge, and PZ isn't in the same
container as the panel.

### Phase 1 — Prerequisites

1. Docker Engine **and** the Docker Compose plugin (`docker compose version`
   should print a version).
2. Project Zomboid already installed somewhere the panel can reach — on this
   host, or over RCON to another machine/container.
3. If bind-mounting PZ folders on this host: know the numeric user/group
   that owns them. Run `id -u` and `id -g` as the user PZ runs as.

**You know it worked when:** `docker compose version` prints without error.

### Phase 2 — Download the files

4. ```sh
   mkdir -p ~/zomboid-panel && cd ~/zomboid-panel
   curl -O https://raw.githubusercontent.com/fpsacha/zomboid-control-panel/main/docker-compose.yml
   curl -O https://raw.githubusercontent.com/fpsacha/zomboid-control-panel/main/.env.example
   mv .env.example .env
   ```

**You know it worked when:** `ls` in that directory shows both
`docker-compose.yml` and `.env`.

### Phase 3 — Edit before first start

5. Open `.env` and set `PUID`/`PGID` to the values from step 3 (see
   [PUID/PGID](#puidpgid-on-bind-mounted-pz-folders) below for why this
   matters).
6. Open `docker-compose.yml` and uncomment the volume lines for your
   topology (PZ on this host, or PZ reachable over NFS/SMB) — the file has
   both examples annotated inline. Point them at your real PZ install and
   `Zomboid` data folders.
7. If the panel will be reached from anywhere other than `localhost` (a
   reverse proxy, a domain name), also see
   [CORS_ORIGINS](#cors_origins-when-accessed-from-anywhere-other-than-localhost)
   below before continuing, and for a reverse proxy
   [Behind a reverse proxy](#behind-a-reverse-proxy-panel_bind_address-with-trust_proxy).

`.env` only fills in the `${...}` values in `docker-compose.yml`. For any
other variable from `.env.example` (such as `RCON_HOST`), add a line under
`environment:` in `docker-compose.yml`.

**You know it worked when:** rereading the volumes block, the left side of
each `:` is a real path on this machine, not a placeholder.

### Optional: let the panel control a PZ container

Path B can start, stop, and restart a Project Zomboid container on the same
Docker host. This is deliberately opt-in: mounting `docker.sock` gives the
panel control over every container on that host.

Before `docker compose up -d`:

1. In `.env`, set:
   ```dotenv
   PANEL_DOCKER_CONTROL_ENABLED=true
   DOCKER_GID=999
   ```
   Replace `999` with the numeric group that owns the host socket:
   `stat -c '%g' /var/run/docker.sock`.
2. In `docker-compose.yml`, uncomment the Docker socket volume and the
   `group_add` block. The supplementary group is required when the panel's
   `PUID`/`PGID` is not already allowed to read and write the socket.
3. Add the management label to the PZ container. For Compose, add this to
   the PZ service and recreate it:
   ```yaml
   labels:
     zomboid-panel.managed: "true"
   ```
   Docker can't add a label to a container that already exists. One started
   with `docker run` has to be removed and started again with
   `--label zomboid-panel.managed=true` added to the same command; check
   first that its world is on a volume or a bind mount, not inside the
   container.
4. In **Servers**, put the PZ container's name or ID in **Docker container**
   on the server profile. Use the Compose service/container name when the
   panel and PZ share a Docker network.

**You know it worked when:** the Docker page lists the labeled container,
the server profile shows its container name, and Start/Stop uses the
container lifecycle instead of sending RCON `quit` to PID 1. If the Docker
page says the daemon is unavailable, check the socket mount and the numeric
socket group before changing the PZ configuration.

### Phase 4 — Start it

8. ```sh
   docker compose up -d
   ```

**You know it worked when:** `docker compose ps` shows `zomboid-panel` as
`Up (healthy)`, and `curl -s http://localhost:3001/api/health` returns
`{"status":"ok"...}` (exact fields may vary; a 200 response is what matters).

### Phase 5 — First login

9. Open `http://localhost:3001`. You'll see a setup screen asking for a
   **Setup Token** — get it from the container's logs:
   ```sh
   docker compose logs panel | grep "SETUP TOKEN"
   ```
   Copy the long string after `SETUP TOKEN required to complete first-run
   setup:` and paste it into the setup screen, then choose a username and
   password and submit.
10. In **Settings**, set the server install path and Zomboid data path to
    the **container-side** paths from your volumes block (for example
    `/pz-server` and `/zomboid`), never the host paths on the left side of
    the `:`.
11. Configure RCON (host, port, password from your server `.ini`) — see
    [README — Setup](../../README.md#setup). If Project Zomboid runs in a
    **separate container** rather than on the host directly, don't use
    `127.0.0.1` as the RCON host — inside the panel container that address
    means the panel container itself, and the connection fails in a way
    that looks like a bad RCON password or port rather than a topology
    mistake. Put both containers on the same user-defined Docker network,
    then enter the PZ container's Compose **service name** (for example
    `pzserver`) as the RCON host instead.

**You know it worked when:** the dashboard shows the server status card and
RCON shows connected.

### Notes specific to this path

- **Updating:** `docker compose pull && docker compose up -d` fetches the
  newest release and recreates the container. `up -d` alone keeps the image
  you already have.
- **Published image vs. build from source:** `docker compose up -d` pulls
  `ghcr.io/fpsacha/zomboid-panel:latest`. The file also has a `build:`
  section, which only works inside a clone of the repository
  (`docker compose build`), not next to the two files from step 4. `:latest` is the
  newest release. Each tagged release also publishes a version-pinned image
  with a matching name (for example `ghcr.io/fpsacha/zomboid-panel:2026.12.4` —
  no `v` prefix, unlike the git tag it's built from), if you'd rather pin a
  version than track `:latest`. `:edge` (also published as `:main`)
  follows every commit on `main` before it is released: use it only to test
  a fix that isn't in a release yet.
- **PanelBridge:** with the PZ install and data folders mounted, both
  install methods can work without editing files yourself. The panel
  copies `PanelBridge.lua` into the mounted install, or, for Steam
  Workshop delivery (Settings → PanelBridge → How PanelBridge is
  installed), adds the two `.ini` entries and moves the loose file out.
  The [README](../../README.md#panelbridge-optional) says which one your
  game version needs. The panel checks this when it
  starts, when you make the server active, and right before it starts or
  restarts PZ itself. If something else starts PZ (a systemd unit, a
  container restart policy), that last check doesn't run: restart the
  panel (or switch the active server away and back) to re-run it, then
  restart PZ so it loads the change. Without a mount, the panel can't
  write PZ's files and PanelBridge goes on by hand, as in Path C.

Maintainer invariant: the root and client package manifests and both lockfiles
must carry the same version. The Docker workflows build `:main`/`:edge`
from `main` and `:latest` only from `v*` release tags, so they reject a
`main` version older than the latest GitHub release and require an exact
match for `v*` tag builds. Check the local files with:

```sh
npm run check:package-version
```

Release source-of-truth: create release tags from `main` only. Do not tag a
feature branch and then repair `main` by changing package metadata; that can
produce a correct versioned image and a different, stale `:main` image. A
tag that is not an ancestor of `main` requires reconciling the histories and
the changelog before publishing another image.

---

## Path C: docker-compose.install.yml (panel only)

**What it is:** the fastest path to a running panel — named volumes only, no
bind mounts, no `PUID`/`PGID` to figure out. Use this when Project Zomboid
runs somewhere the panel doesn't need file access to (another machine, a
separate container, a hosting provider), or you just want to look at the
panel before committing to a full setup.

### Phase 1 — Prerequisites

1. Docker Engine and the Docker Compose plugin.

### Phase 2 — Start it

2. ```sh
   curl -LO https://github.com/fpsacha/zomboid-control-panel/releases/latest/download/docker-compose.install.yml
   docker compose -f docker-compose.install.yml up -d
   ```
   `pull_policy: always` means every `up -d` you run later fetches the
   newest published image — this file has no version pinning of its own.

**You know it worked when:** `docker compose -f docker-compose.install.yml
ps` shows `zomboid-panel` as `Up`.

### Phase 3 — First login

3. Open `http://localhost:3001`. You'll see a setup screen asking for a
   **Setup Token** — get it from the container's logs:
   ```sh
   docker compose -f docker-compose.install.yml logs panel | grep "SETUP TOKEN"
   ```
   Copy the long string after `SETUP TOKEN required to complete first-run
   setup:` and paste it into the setup screen, then choose a username and
   password and submit.
4. Open **Servers** and add your Project Zomboid server as a **remote
   server** using its RCON host, port, and password — this path has no
   shared filesystem, so PanelBridge needs SFTP (Settings → PanelBridge →
   Remote connection) if you want it, rather than a shared folder. The
   panel can't write that server's files either, so PanelBridge goes on by
   hand, either way: upload `PanelBridge.lua`, or choose Steam Workshop
   delivery and add the two `.ini` entries Settings → PanelBridge lists.
   [hosted.md Phase 3](hosted.md#phase-3--put-panelbridge-on-the-server)
   has both sets of steps.

**You know it worked when:** the server shows as connected in **Servers**.

---

## Path D: Unraid

**What it is:** a Community Applications template that runs the panel
**only**, alongside a Project Zomboid container you already have (for
example from Indifferent Broccoli or a community PZ template). It does not
install or run Project Zomboid itself.

### Phase 1 — Prerequisites

1. An existing PZ container/template on the same Unraid box, with its host
   paths for the PZ install and PZ config/save data noted down.

### Phase 2 — Import and configure

2. In Unraid's **Docker** tab, add the container from template:
   `https://raw.githubusercontent.com/fpsacha/zomboid-control-panel/main/docker/unraid/zomboid-panel.xml`
   (or search "Zomboid Control Panel" if it's listed in Community
   Applications).
3. Set these four path mappings — the panel's own two are pre-filled, the
   PZ two must be changed to match your PZ container's template:

   | Field | Target | Set it to |
   | --- | --- | --- |
   | Panel data | `/app/data` | Leave as `/mnt/user/appdata/zomboid-panel/data` (or your preference) — this is the panel's own database, not PZ's |
   | Panel logs | `/app/logs` | Leave as `/mnt/user/appdata/zomboid-panel/logs` (or your preference) |
   | PZ install | `/pz-server` | The **install** path from your existing PZ container's template |
   | PZ user data | `/zomboid` | The **config/saves** path from your existing PZ container's template |

4. Set `PUID`/`PGID` to match the owner used by your PZ container (Unraid
   defaults `99`/`100` are pre-filled — change them if your PZ container
   uses different values).
5. Set `RCON host`: the PZ container's name if both are on the same
   user-defined Docker network, otherwise its fixed LAN address. **Never**
   `127.0.0.1` — inside the panel container that means the panel itself, not
   your PZ container. Set `RCON port` and `RCON password` to match your PZ
   server's `.ini`.
6. Apply.

**You know it worked when:** the container shows started (green) in the
Docker tab, and clicking its icon opens the panel WebUI on the port you
configured.

### Phase 3 — First login

7. Open the WebUI. You'll see a setup screen asking for a **Setup Token** —
   get it from the container's logs: in Unraid's **Docker** tab, click the
   panel container's icon → **Logs**, and find the line starting `SETUP
   TOKEN required to complete first-run setup:`. Copy the long string after
   it and paste it into the setup screen, then choose a username and
   password and submit.
8. In **Settings**, set the paths to the **container-side** values —
   `/pz-server` and `/zomboid` — never the `/mnt/...` host paths from step 3.
   (If you enabled the optional **Docker socket** field below, typing the
   `/mnt/...` host path here works too — the panel recognizes it and
   translates it to the container path automatically.)
9. If your PZ container doesn't expose `/zomboid` to the panel at all, use
   **Settings → PanelBridge → Remote server via SFTP** instead of a shared
   folder. With both paths mapped, the panel installs PanelBridge either
   way — it copies `PanelBridge.lua` in, or, for Steam Workshop delivery,
   adds the two `.ini` entries (the
   [README](../../README.md#panelbridge-optional) says which one your game
   version needs). Unless you let the panel control the PZ container
   ([below](#optional-let-the-panel-control-the-unraid-pz-container)),
   restart that container from Unraid afterwards so PZ loads the change.

**You know it worked when:** the dashboard shows the server status card and
RCON shows connected. By default, the panel can monitor and administer the
game through RCON, but it does not start, stop, or auto-update a PZ container
owned by Unraid.

### Optional: let the panel find your folders automatically

The template has one more field, hidden under the template editor's
**Advanced View** toggle: **Docker socket**, mapped to
`/var/run/docker.sock`. It is blank by default and nothing changes unless
you fill it in.

Filling it in with the standard Unraid path, `/var/run/docker.sock`, lets
the panel ask Docker directly which host folder each of its own mounted
folders really is. In practice this means: if you type a `/mnt/...` host
path into a Settings field (step 8 above, or when adding a server), the
panel can recognize it and use the matching container path automatically
instead of reporting it as "not found."

This is a **separate, narrower** grant than the container-control steps
below — filling in this one field does **not** let the panel start, stop,
or otherwise control any container. But the underlying access is the same
real privilege: any process that can reach Docker's socket can, in
principle, see and act on every container on the host. Leave it blank if
you would rather type the container-side paths yourself; nothing else in
this guide requires it.

### Optional: let the panel control the Unraid PZ container

Only enable this when you want the panel to own the container lifecycle
instead of Unraid. In the Unraid template editor:

1. Add a bind mount from the host `/var/run/docker.sock` to the container
   `/var/run/docker.sock` with read/write access.
2. Add the environment variable `PANEL_DOCKER_CONTROL_ENABLED=true`.
3. Add the Docker socket's numeric group to the container's **Extra
   Parameters**, for example `--group-add=281`. Find the real value on the
   Unraid host with `stat -c '%g' /var/run/docker.sock`; do not assume the
   example value.
4. Add the label `zomboid-panel.managed` with the value `true` to the PZ
   container (**Add another Path, Port, Variable, Label or Device** →
   **Label**; Unraid recreates the container when you apply it), and put
   that container's name in the panel's **Docker container** field.

The Docker socket is equivalent to host-level container control, so leave
this disabled unless the panel is trusted. If it is enabled but the Docker
page still reports the daemon as unavailable, check the socket mount and
the supplementary group first.

---

## Things that actually bite

### PUID/PGID on bind-mounted PZ folders

This applies to **Path B** and **Path D** — anywhere the panel bind-mounts a
PZ folder that already exists on the host, owned by a specific Linux
user/group. It does **not** apply to **Path A** (all-in-one uses named
volumes it owns itself, always as UID/GID `1000` internally) or **Path C**
(no PZ mounts at all).

The container image runs as root by default and re-owns exactly two
directories to a numeric UID/GID: `/app/data` and `/app/logs` (its own
state). It never touches the ownership of your PZ install or save mounts.
If `PUID`/`PGID` don't match the actual owner of those bind-mounted PZ
folders, one of two things happens:

- **The panel's own directories are wrong** (rare) — you set `PUID`/`PGID`
  to something other than the account you plan to use, and Docker-managed
  volumes come up owned by that value instead. Docker manages
  `panel-data`/`panel-logs` volumes itself, so this is usually only visible
  if you replaced them with host bind mounts.
- **PZ config edits or PanelBridge file access fail with permission
  errors** (the actual failure mode) — the panel process is running as a
  UID/GID that doesn't have write access to your real PZ folders, because
  `PUID`/`PGID` didn't match the account that owns them on the host.

Fix it:
```sh
id -u   # your PUID
id -g   # your PGID
```
Put those values in `.env`, then restart:
```sh
docker compose up -d
```
No rebuild needed — the published image applies `PUID`/`PGID` at container
start, not at build time.

One exception: if the container is launched with a UID already pinned (for
example a Kubernetes pod with `runAsUser`/`runAsGroup`/`runAsNonRoot:
true`), it has no permission to `chown` anything and skips the step
entirely — in that case `PUID`/`PGID` are ignored, and `/app/data` and
`/app/logs` must already be writable by whatever UID the pod was given.

### RCON host on a two-container setup

This applies to **Path B** and **Path D** — anywhere Project Zomboid runs in
a *different* container from the panel, rather than on the same host outside
Docker.

Symptom: the server shows up in the panel, the dashboard looks normal, but
no command ever reaches the game — start/stop, chat, and every PanelBridge
feature just sit there or time out. It's easy to mistake this for a wrong
RCON password, because nothing about it looks like a networking problem.

Cause: `127.0.0.1` means "this container," not "the other one." Set inside
the panel's own container, it points at the panel itself — the address is
only correct when PZ runs on the same host outside Docker (Path A, or a
bare-metal PZ next to a containerized panel). Put both containers on the
same user-defined Docker network, then use PZ's Compose **service name**
(Path B) or container name (Path D) as the RCON host instead — see
[Path B, Phase 5](#phase-5--first-login) or
[Path D, Phase 2, step 5](#phase-2--import-and-configure) above for exactly
where to set it for your path.

Three creation paths get this right by themselves: Quick Setup, the full
install wizard, and adding a server through Discover's confirmed match (the
plain **Add** button, not **Review & Add** — see
[below](#adding-more-servers-later)). They read the RCON host from your
`RCON_HOST` setting instead of assuming `127.0.0.1`, provided you set
`RCON_HOST` correctly *before* using them.
**A server added or edited by hand does not** — it still needs the manual
Settings fix above regardless of `RCON_HOST`.

### "Server files not found" from Quick Setup

Applies to **Quick Setup** (Path B/D's form for adopting an existing PZ
install the panel doesn't have a profile for yet) — not the full install
wizard, which downloads its own files instead of looking for existing
ones.

Symptom: you type in the path from your PZ container's own template (or
copy it from a host file browser) and Quick Setup rejects it with "Server
files not found," even though you can see the files are there.

Cause: the check runs **inside the panel's own container**, against
whatever got bind-mounted there — a path that makes sense on the host, or
inside a *different* container, doesn't exist inside this one. Use the
panel-container-side path instead (`/pz-server`, or whatever you mapped it
to — see the path-mapping table in [Path D, Phase 2](#phase-2--import-and-configure)
above, or your own `docker-compose.yml` volumes block for Path B).

If you enabled the optional **Docker socket** field
([below](#optional-let-the-panel-find-your-folders-automatically)), Quick
Setup now tries the host-side path too: it asks Docker directly what this
container can see, and if your typed path matches one of its real mounts,
it swaps in the container-side path itself and carries on — nothing to
retype. When it genuinely can't find the files either way, the same error
now names exactly which folders this container can see instead of just
"not found," so you know what to point Docker's bind mount at rather than
guessing.

### Behind a reverse proxy: PANEL_BIND_ADDRESS with TRUST_PROXY

This applies to **Path A**, **Path B** and **Path C** whenever nginx, Caddy
or another reverse proxy on this host forwards to the panel. If the proxy
runs in a container of its own (Nginx Proxy Manager, SWAG, cloudflared and
the like), read [the note below](#a-proxy-in-its-own-container) first.

Docker publishes port `3001` on every host address by default, and
Docker's published ports bypass UFW and firewalld: `ufw deny 3001` does not
close it. Once `TRUST_PROXY` is set, the panel believes the
`X-Forwarded-For` header of whatever connects to that port. Anyone who
reaches `3001` directly, without going through the proxy, can then name a
new address on every sign-in attempt and never runs into the per-address
sign-in pause or the rate limits.

Fix it — set both, in the `.env` your path reads:

```sh
PANEL_BIND_ADDRESS=127.0.0.1
TRUST_PROXY=1
```

`PANEL_BIND_ADDRESS=127.0.0.1` publishes `3001` on the host's loopback
address only: a proxy installed on the host itself still reaches the panel
at `http://127.0.0.1:3001`, and nothing outside the host can.

The panel logs a warning at startup for a hop count such as
`TRUST_PROXY=1`. It is a reminder of exactly this: with the port bound to
`127.0.0.1` it's taken care of. Naming the proxy's address instead
(`TRUST_PROXY=loopback`, the better choice for a panel installed without
Docker) doesn't help inside Docker, because the proxy reaches the container
from Docker's bridge gateway, the same address every client Docker relays
arrives from.

Where to set them:

- **Path A (all-in-one):** `<state dir>/build/ctx/.env`. The installer
  writes a blank `PANEL_BIND_ADDRESS=` line there; fill it in, then re-run
  the bootstrap command. Don't edit the `ports:` line of the copied
  `docker-compose.yml`: the installer copies that file over again on every
  run.
- **Path B (docker-compose.yml):** the `.env` next to `docker-compose.yml`,
  then `docker compose up -d`.
- **Path C (docker-compose.install.yml):** a `.env` file next to
  `docker-compose.install.yml`, then
  `docker compose -f docker-compose.install.yml up -d`.

Leave `PANEL_BIND_ADDRESS` blank (every address, IPv4 and IPv6, the
default) when browsers open the panel directly on port `3001`, with no proxy
in front. An IPv6 address goes in brackets: `PANEL_BIND_ADDRESS=[::1]`.

#### A proxy in its own container

A proxy container that forwards to the host's LAN IP,
`host.docker.internal` or `172.17.0.1` can't reach a port published on
`127.0.0.1`: once you set `PANEL_BIND_ADDRESS`, every page and every
sign-in, SSO included, gets a 502. Before setting it, put the proxy on the
panel's Docker network and point it at the panel by name:

```sh
# The panel's network (for example ctx_default for Path A)
docker inspect zomboid-panel --format '{{range $name, $net := .NetworkSettings.Networks}}{{$name}} {{end}}'
docker network connect <that network> <proxy container>
```

Then change the proxy's upstream to `http://zomboid-panel:3001` and check
that the panel still loads through it. To keep the link when the proxy's
container is recreated, add that network to the proxy's own Compose file
under `networks:` with `external: true`. A proxy on the panel's network
doesn't use the published port at all, so `127.0.0.1` is right for it too.

### CORS_ORIGINS when accessed from anywhere other than localhost

The panel auto-allows any local or LAN address (`localhost`, `127.0.0.1`,
`192.168.x.x`, `10.x.x.x`, and similar private ranges) without any
configuration. You only need `CORS_ORIGINS` when the browser reaches the
panel through something that **isn't** a private address — a public
hostname behind a reverse proxy, most commonly.

Symptom if you skip this: the page loads, but every API call in the browser
console fails and the panel logs `Origin blocked by panel CORS policy`. This
is a browser-side same-origin check — it isn't about the container being
unreachable, so `curl` from the panel host will still work fine even when a
browser is blocked.

Fix it — set the **exact** origin the browser uses (scheme, host, and port
if non-default), comma-separated if there's more than one. Once you're
logged in, you can also manage allowed origins from **Settings → Remote
Access** instead — the environment variable exists specifically to solve the
chicken-and-egg problem of not being able to reach Settings if CORS is
already blocking you. **Where you set it, and how you apply it, is different
per path:**

- **Path A (all-in-one):** already wired. It lives in a different file —
  `<state dir>/build/ctx/.env` (default:
  `~/.local/state/zomboid-panel/build/ctx/.env`) — and defaults to
  `http://localhost:3001` plus your detected LAN address when the installer
  first creates it. Edit it there, then re-run the bootstrap command to
  apply the change (see [Path A's notes](#notes-specific-to-this-path)
  above).
- **Path B (docker-compose.yml):** in the `.env` next to it, then
  `docker compose up -d`:
  ```sh
  CORS_ORIGINS=https://panel.example.com
  ```
- **Path C (docker-compose.install.yml):** the same line in a `.env` file
  next to `docker-compose.install.yml`, then
  `docker compose -f docker-compose.install.yml up -d`.
- **Paths B and C with an older Compose file:** if `docker compose config`
  doesn't show the address you set, the file has no line that reads it.
  Download the file again, or add `CORS_ORIGINS` under `environment:`.
- **Path D (Unraid):** already wired — it's the **CORS origins** field under
  the template's advanced settings (blank by default, LAN-only). Expand
  "Show more settings" if you don't see it.

Restart (or recreate, for Path B/C) the panel container for the change to
take effect.

## Adding more servers later

Two things to know when you add a second server, or come back after Quick
Setup didn't find anything the first time:

- **Discover isn't just a first-run screen.** It runs the same scan every
  time you open **Add Server**, not only on the very first, empty server
  list — so a bind mount you add after initial setup, or one you skipped
  past the first time, still gets picked up next time you go looking.
- **A partial match is shown, not hidden.** A bind mount that looks like a
  PZ install but is missing a confirmed save-data folder or a server config
  file used to be silently skipped. It now shows up labeled **"Possible PZ
  install found"**, with the panel's own plain-language reason why it isn't
  a sure thing, and an amber **Review & Add** button instead of the plain
  **Add** a confirmed match gets — clicking it opens the normal **Add
  Existing Server** form pre-filled with whatever was found, rather than
  the one-click, no-typing path a confirmed match gets (that path needs
  both a save-data folder AND a server config to read RCON settings from
  automatically). A mount the panel found but couldn't even **read**
  (a permissions problem, not a missing-files one) gets its own separate
  banner naming that instead. If you dismiss one, that specific path stays
  dismissed on later scans; a genuinely new mount still shows up.

The Dashboard's own first-run card also adapts. If Discover finds exactly
one confirmed match before you've added anything, the card skips the
generic button choice entirely: it shows "We found an existing Project
Zomboid server", the path it found, and one **Review & Connect** button
(plus a smaller "Set up differently instead" link, in case that match is
wrong). Otherwise you still get a choice, but phrased as your situation
rather than the panel's internal operations: **"I don't have a server
yet"**, **"I already have server files"**, or **"Add remote server"** —
and on a containerized panel, "I already have server files" is the
visually primary one, since a Docker/Unraid install already has PZ's files
bind-mounted in far more often than not.

One more thing "I don't have a server yet" no longer needs from you: the
SteamCMD path. Leave it blank and the panel now detects it itself instead
of refusing to continue — and in the all-in-one image the answer is
always the same fixed path that image's own installer already uses, so on
Path A specifically this is one less thing to ever think about. Typing a
path yourself, if you have one, still overrides detection.

## Automating first-run setup

Every path above has you grab the **Setup Token** by grepping it out of the
container logs after first start. If you're scripting the deployment (CI,
Ansible, a provisioning tool) and nothing is watching those logs, set
`SETUP_TOKEN` to a value you choose *before* the first start instead — the
panel uses it directly and skips generating and printing its own:

```yaml
environment:
  SETUP_TOKEN: a-value-only-your-script-knows
```

Treat it exactly like the printed token would be — whoever presents it
first creates the admin account. It only matters before that first account
exists; once setup is complete, the panel ignores it.

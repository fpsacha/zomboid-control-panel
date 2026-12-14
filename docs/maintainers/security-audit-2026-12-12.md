# Security audit, December 12, 2026

The review covered the local working tree on `fix/bridge-export-316` at `4eab259d`, including prior uncommitted fixes. The comparison baseline was the local release tag `v2026.12.2` at `fadd03bc`. Only the dependency manifests, automation files and Git history were checked for that release. This report does not certify the downloadable binaries, deployed hosts or container layers.

**Release recommendation** — Keep the changes local until the recovery, diagnostic export and folder migration cases have run on disposable data. Check the deployment items below before exposing a panel outside a private network.

## Findings and changes

Priority reflects the consequences if the affected feature is used. The application findings below come from source review. Runtime validation remains pending.

| Priority | Area | Evidence and impact | Local change |
| --- | --- | --- | --- |
| High | Password recovery | The reset route could accept the same token twice during an asynchronous password change. Deleting the token after that wait could also discard a newer token. Windows file restrictions missed the recovery file. | [Auth routes](../../server/routes/auth.js) serialize creation and redemption, reserve the file before a password change, check its identity and preserve replacements. [Windows file permissions](../../server/utils/secretFileAcl.js) are set on the empty file before the panel writes a token. Server Files protects its file identity too. |
| High | Support bundles | Nested credentials, some first-run console output, process arguments and free text in diagnostic collectors could survive export to a third party. | [Diagnostics](../../server/routes/debug.js) masks credential fields across structured results, truncates uninspected containers, removes argument values, redacts recognized headers and log formats, and matches configured secrets longest first. Review each archive before sharing. |
| High | Dependency maintenance | npm reported high-severity entries in both production dependency trees. The critical entry in each full tree was the same development dependency, `cross-spawn`. | Updated the [server lockfile](../../package-lock.json) and [client lockfile](../../client/package-lock.json) using patched resolutions from the release tag. Both local audits now report zero. |
| High | Package publishing | Both Docker workflows requested package write access for pull-request builds even when login and push steps were disabled. | The [standard](../../.github/workflows/docker-publish.yml) and [all-in-one](../../.github/workflows/docker-aio-build.yml) builds use read-only pull-request jobs. Only push and manual publishing jobs request package write access. |
| Medium | Data and log folders | A write probe could overwrite and delete an existing `.test`. Moves could include their own destination or touch linked entries. Log and file protections looked at only the first eight environment file paths. | [Folder settings](../../server/utils/paths.js) uses exclusive temporary files, checks both original and resolved paths, separates log, data and server locations, serializes changes and atomically saves the configuration. [Server Files](../../server/services/fileManagerProtectedAreas.js) shares the full environment file list. |
| Medium | Response storage | Private API responses and some early errors lacked a consistent rule against storage. | [API middleware](../../server/index.js) sets `Cache-Control: no-store` before rate limiting and authentication. Private file previews and event streams keep that rule. Public maps and thumbnails retain explicit cache policies. |
| Medium | Build context and automation | Runtime data and local key material could enter build contexts. Automatic merges had too little separation between trigger identity and the revision being queued. | Broadened Git and Docker exclusions. [Dependabot](../../.github/workflows/dependabot-automerge.yml) checks bot identity, sender, source repository and target branch, excludes Actions updates and pins the merge to the checked revision. Matrix values pass through environment variables. Duplicate release runs for a tag queue. |
| Low | Operator instructions | Startup warnings and documentation disagreed on first-run access. The Linux example encouraged overly broad access. | Corrected [setup guidance](../../README.md), [session and restore documentation](../../SECURITY.md), [Linux deployment guidance](../install/linux.md) and [service example](../../zomboid-panel.service). |

## Scan evidence

| npm audit scope | Original server | Original client | Working tree after changes | Release tag |
| --- | --- | --- | --- | --- |
| Full lockfile | 1 critical, 4 high, 1 low | 1 critical, 2 high, 1 low | 0 in each | 0 in each |
| Production dependencies | 3 high, 1 low | 2 high | 0 in each | Covered by the full scan |

Counts are affected package entries. Shared and transitive advisories can appear more than once. The results do not establish runtime reachability. Both trees flagged `cross-spawn`, `minimatch` and `ws`. Server entries also included `engine.io`, `socket.io-adapter` and `tar`. The client also flagged `engine.io-client`.

- All 995 remote lockfile resolutions used the npm registry over HTTPS and had SHA-512 integrity metadata. On disk, 509 server and 411 client package versions matched their locks after refreshing stale installation metadata. Install scripts were disabled. This check compared versions and did not independently verify every installed byte.
- Gitleaks scanned 3,451 commits reachable from the branch and tag with redacted output. The one match was a synthetic join password in [a template test](../../server/tests/templateLegacySecretsAndLinks.test.js). No live credential was confirmed. The scan excluded local runtime databases, private logs, ignored machine files and unrelated Git refs.
- The eight working workflows contained 51 pinned action references and 15 checkout steps with credential persistence disabled. Offline Zizmor reported no low, medium or high findings in auditor mode after edits. Both Docker files were also parsed and rescanned with their YAML aliases expanded. Each pair of jobs uses the same 15 steps. Eight informational naming suggestions remain. An existing documented cache-rule exception covers the pinned setup-node v4 release step, which has no cache input.
- Static checks included ESLint on 23 touched JavaScript files and Git whitespace checks. The audit did not run a new application build, Vitest suite, workflow, live login, container image scan or network assessment.

## Deployment decisions that still matter

1. **Limit who can reach the panel.** The Compose examples publish port 3001 on all host interfaces by default. A same-host proxy can use `PANEL_BIND_ADDRESS=127.0.0.1`. Configure HTTPS, the actual trusted proxy and allowed origins for the deployment. Restrict RCON to the intended private hosts. Protect console logs, which can hold the first-run setup token.
2. **Keep logins enabled.** Disabling them grants callers an administrative identity. Treat technician access, launcher configuration, file management and the all-in-one updater's Docker socket as host-level trust decisions. Keep the updater internal.
3. **Understand session lifetime.** Source review found bcrypt cost 12, throttling, rotating HttpOnly refresh cookies, in-memory browser access tokens, linked OIDC identities with PKCE, database-backed permissions and socket rechecks on role changes. Ordinary logout ends the current refresh session. An issued access token can remain valid for up to 15 minutes. Revoke all sessions to remove an account's access immediately.
4. **Protect external integrations.** Use HTTPS for Steam Sync. Remembering a password is optional and stores it in the extension's local profile. Verify a new SFTP host key with the operator at first connection. Keep backup uploads and storage trusted. Extraction limits still depend on archive metadata and available disk measurements.
5. **Plan recovery.** On Windows, automatic token creation stops if private permissions cannot be set. A failed password change attempts to restore the file without overwriting a replacement. A crash or missing hard-link support may require generating a new token. A failed directory migration can leave partial copies at the destination with the old configuration still active. Check both directories before retrying.

## Verification queue

Use temporary panel data, fake credentials and mock services. Start with the focused suites in [server/tests](../../server/tests).

1. Run `resetTokenHardening`, `resetTokenCheckWarmup`, `trustProxyLocalReset`, `secretFileAclWindows` and `fileManagerProtectedAreas`. Cover overlapping requests, failed changes, Windows permissions and a host-supplied replacement.
2. Run `supportBundleCollectors`, `supportBundleLogBufferRedaction`, `supportBundleRedaction`, `indexPreAuthLimits` and `exposureWarning`. Inspect an archive containing synthetic credentials and check public versus private cache headers.
3. Run `setDataPaths`, `debugPathsRouteDefaults` and `linuxSecretsFileModes` on Windows and Linux. Verify interrupted copies, junctions, links, folder permissions and pre-existing files.
4. Run `supplyChainWorkflows`, `dockerDeploymentDocs` and `releaseVerifyExistingRelease`. Verify read-only pull-request builds and release permissions in GitHub Actions before publishing. Check the actual images and the intended deployment's HTTPS, proxy and network settings separately.

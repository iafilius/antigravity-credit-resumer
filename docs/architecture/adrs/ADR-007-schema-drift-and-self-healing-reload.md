# ADR-007: Schema-Drift vs. API-Dark Classification & Self-Healing Reload Guard

**Status:** Accepted

- **Date**: 2026-12-27
- **Deciders**: Solution Architecture
- **Applies To**: `src/core/credit-monitor.ts`, `src/auto-resumer.ts`, `src/extension.ts`, `src/plugin/sidecar-main.ts`
- **Related ADRs**: [ADR-001](./ADR-001-local-connect-rpc-discovery.md), [ADR-003](./ADR-003-dual-window-quota-and-adaptive-polling.md)

## Context and Problem Statement

Because `antigravity-credit-resumer` integrates with Antigravity's private local Connect-RPC service ([ADR-001](./ADR-001-local-connect-rpc-discovery.md)), two operationally opposite failure modes occur in daily use:

1. **Transient Outages (`API_DARK`)**: Laptop wake-from-sleep, VPN/Wi-Fi transitions, brief DNS/WAN dropouts (where the local language server returns a valid `userStatus` envelope with an empty `clientModelConfigs: []` catalog), or a brief Antigravity language-server restart. These self-resolve within seconds to minutes and MUST NOT trigger panic alerts or discard an armed `waitingForRefill` watch.
2. **Breaking Upstream Protocol Changes (`SCHEMA_DRIFT`)**: A new Antigravity IDE or App release renames an RPC endpoint (HTTP `404`/`501`), changes request fields (HTTP `400`), alters Protobuf JSON structure (`userStatus` or `clientModelConfigs` shape), or removes discovery flags/exports. Silently treating this as a temporary disconnect hides a broken resumer until the user loses an entire overnight run.

Separately, inside **Antigravity IDE**, installing a newer `.vsix` (manually, via Open VSX, or via the built-in `developerUpdate` workflow) writes the new version directory under `~/.antigravity-ide/extensions/` while already-open IDE windows keep running the stale in-memory bundle inside their Extension Host process—leading to ghost bugs or broken compatibility until the Extension Host restarts.

## Decision Drivers

- **Zero Alert Fatigue During Transient Glitches**: Keep laptop wake, VPN transitions, and temporary empty model catalogs quietly in `API_DARK` without losing armed refill watches.
- **Fail-Loud Detection of Breaking Upstream Changes**: Surface HTTP `400`/`404`/`501`, malformed JSON, or altered `userStatus` schemas immediately as `SCHEMA_DRIFT` with deduplicated diagnostics.
- **Non-Disruptive Upgrade UX for Healthy Sessions**: Never unexpectedly restart the Extension Host while a healthy IDE window is actively monitoring or waiting for refill.
- **Hands-Free Hot-Heal for Broken Sessions**: Automatically reload into a newly installed `.vsix` at most once when the running Extension Host is already stuck in `API_DARK` or `SCHEMA_DRIFT`.

## Considered Options

1. **3-Way Classifier (`API_DARK` / Transient Empty Catalog / `SCHEMA_DRIFT`) + Context-Aware Reload Guard (Selected)** — Isolate transient empty catalogs before schema validation, differentiate transient transport failures from structural drift, and gate single-shot `workbench.action.restartExtensionHost` strictly to broken states.
2. **Treat Every Failed Poll as a Generic Error** — Collapse socket errors, timeouts, empty catalogs, and HTTP `404`/`501` responses into one warning state.
3. **Auto-Restart Extension Host Whenever a Newer Disk Version Exists** — Force an immediate Extension Host restart on every `.vsix` update regardless of current health.
4. **Silent Best-Effort Parsing Without Schema Validation** — Coerce missing fields defensively without surfacing `SCHEMA_DRIFT`.

| Option | Eliminates False WAN/Sleep Alerts | Surfaces Real Breaking IDE Updates | Safe Extension Upgrade UX | Loop Risk | Decision |
| --- | --- | --- | --- | --- | --- |
| **3-Way Classifier (`API_DARK` / Transient Empty / `SCHEMA_DRIFT`) + Context-Aware Reload Guard (Chosen)** | Yes — empty catalogs & socket drops stay `API_DARK` | Yes — HTTP 400/404/501 & schema validation trip `SCHEMA_DRIFT` | High — polite toast when healthy; single auto-restart only when broken | Zero (`hasAttemptedAutoRestart` latch + `notifiedSchemaDriftReasons` dedupe) | **Selected** |
| Treat Every Failed Poll as Generic Error | No — noisy alerts on every Wi-Fi drop or laptop sleep | Poor — indistinguishable from transient disconnects | N/A | N/A | Rejected |
| Auto-Restart Extension Host Whenever Newer Disk Version Exists | N/A | N/A | Poor — unexpectedly interrupts healthy extensions & other VS Code plugins | Medium if `.obsolete` lags | Rejected |
| Silent Best-Effort Parsing Without Schema Validation | Yes | Very Poor — silent failure while user believes auto-resume is armed | N/A | Zero | Rejected |

## Decision Outcome

Implement a **Strict Three-Way Connectivity & Schema Classifier** across both hosts, paired with a **Self-Healing Disk Version Guard** in the IDE extension:

1. **Transient Empty Catalog Isolation (`isTransientEmptyModelCatalog` in `src/core/credit-monitor.ts`)**:
   - When `GetUserStatus` returns HTTP `200` with a valid `userStatus` object whose `cascadeModelConfigData.clientModelConfigs` is `undefined`, `null`, or `[]`, `queryGetUserStatus()` returns `{ transientEmptyCatalog: true }`, which resolves `queryCreditStatusForProcess()` to `null` (`API_DARK`) rather than `SCHEMA_DRIFT`.

2. **Explicit `API_DARK` vs. `SCHEMA_DRIFT` State Classification**:
   - **`API_DARK` (Transient / Reconnecting)**:
     - Triggered on socket error, timeout, transient empty model catalog, or process-not-found during startup (`10` rapid retries at `500ms`) or mid-session (`3` rapid retries at `3000ms`), or when `GetUserStatus` fails transiently on a live PID.
     - IDE renders amber status bar `$(plug) AGY: Reconnecting...`, preserves `waitingForRefill` state, evicts dead cached PIDs, and re-runs discovery automatically. App Sidecar sets `operationalState: 'API_DARK'`, re-resolves Hub target from env/files, and retries on the next tick.
   - **`SCHEMA_DRIFT` (Structural Breaking Change)**:
     - Triggered by `queryGetUserStatus()` / `validateUserStatusSchema()` on:
       - HTTP `400`, `404`, or `501` on `GetUserStatus` (endpoint or request schema changed).
       - HTTP `200` with malformed JSON.
       - Non-object payload or missing `userStatus` root object.
       - Non-array `clientModelConfigs`, or array entries missing both `label` and `modelOrAlias.model`.
     - Also triggered in `src/extension.ts` when `hasAntigravityHostPresence()` confirms `google.google-antigravity` / `google.antigravity` is installed, yet neither Tier 1 exports nor Tier 2 OS discovery match after `3` reconnect retries.
     - IDE renders red error status bar `$(warning) AGY: IDE Changed — Update Needed`, logs once per unique `reason` (`notifiedSchemaDriftReasons`) to `<workspace>/.logs/resumer-history.md`, and raises a warning toast with `"Show Logs"`. App Sidecar sets `operationalState: 'SCHEMA_DRIFT'` in `state.json` and logs an error.

3. **Self-Healing Disk Version Guard (`detectNewerInstalledVersion` + `evaluateDiskVersionGuard` in `src/auto-resumer.ts`)**:
   - Scans the extension install directory (`path.dirname(extensionPath)` or `~/.antigravity-ide/extensions`), honors `.obsolete` exclusion flags, and compares semver (`compareSemver`) of `(?:arjan.)?antigravity-credit-resumer-X.Y.Z` directories against the running `extensionVersion`.
   - **Non-Disruptive Mode (Healthy States)**: When the running extension is healthy (`DOWNCOUNTING`, `WAITING_FOR_REFILL`, `WEEKLY_LIMIT`, etc.), it notifies once per version (`notifiedReloadVersions`) with an optional `"Restart Extension Host"` toast and displays `"Update Ready on Disk"` in the status-bar tooltip—never interrupting healthy sessions unexpectedly.
   - **Self-Healing Auto-Restart Mode (Broken States)**: When the running extension is already degraded in `API_DARK` or `SCHEMA_DRIFT` and a newer patched version is present on disk, it invokes `workbench.action.restartExtensionHost` automatically **at most once** (`hasAttemptedAutoRestart = true`) to hot-heal into the updated code without user intervention.

## Consequences

### Positive

- **Zero Alert Fatigue on Network Glitches**: Laptop sleep, VPN switches, and transient empty model catalogs smoothly show `Reconnecting...` (`API_DARK`) and recover without losing armed refill watches.
- **Immediate, Actionable Diagnostics on Upstream Drift**: When an Antigravity release changes Connect-RPC contracts, users receive a single clear diagnostic message pinpointing the exact HTTP status or missing JSON field.
- **Hands-Free Recovery After Installing a Hotfix**: Installing a patched `.vsix` while an open IDE window is stuck in `SCHEMA_DRIFT` or `API_DARK` automatically restarts the Extension Host once into the fixed version.

### Negative

- **Extension Host Restart Affects Sibling Extensions**: Calling `workbench.action.restartExtensionHost` restarts all extensions in that VS Code window—acceptable only because it is strictly gated to broken states (`API_DARK` / `SCHEMA_DRIFT`) with a newer version verified on disk.
- **App Sidecar Relies on Host Supervisor for Binary Reload**: The self-healing disk version guard is IDE-specific; in `Antigravity.app`, sidecar restarts are managed by the App's `restart_policy: "always"` (`plugin/sidecars/resumer/sidecar.json`) when the plugin updates.

### Guardrails

- `isTransientEmptyModelCatalog()` MUST be evaluated **before** `validateUserStatusSchema()` so empty catalogs during WAN outages never trigger false `SCHEMA_DRIFT`.
- `hasAttemptedAutoRestart` MUST cap automatic `workbench.action.restartExtensionHost` execution to **once per Extension Host lifetime** to prevent restart storms.
- `notifiedSchemaDriftReasons` MUST deduplicate warning toasts and `resumer-history.md` entries per unique diagnostic string.

## Re-Check / Invalidation Triggers

Revisit this decision if any of the following measurable events occur:

- **Versioned Upstream API Contract Ships**: Antigravity introduces formally versioned RPC endpoints or explicit schema-version / deprecation headers, replacing heuristic `validateUserStatusSchema()` checks.
- **Per-Extension Hot Reload Lands in IDE**: Antigravity IDE / VS Code adds isolated single-extension reload without restarting sibling extensions, allowing safe automatic upgrades even in healthy states.
- **Extension Directory Layout or Restart Command Changes**: Antigravity IDE alters `~/.antigravity-ide/extensions/` naming, `.obsolete` format, or the `workbench.action.restartExtensionHost` command identifier.
- **False-Positive `SCHEMA_DRIFT` Under Normal Boot/Offline States**: Any Antigravity release emits a new transient cold-boot payload shape that incorrectly triggers `SCHEMA_DRIFT` instead of `API_DARK`.

## Verification & Traceability

- **Source Modules**:
  - `src/core/credit-monitor.ts` (`isTransientEmptyModelCatalog`, `validateUserStatusSchema`, `queryGetUserStatus`, `queryCreditStatusForProcess`)
  - `src/auto-resumer.ts` (`compareSemver`, `detectNewerInstalledVersion`, `evaluateDiskVersionGuard`, `handleApiDark`, `handleSchemaDrift`)
  - `src/extension.ts` (`hasAntigravityHostPresence`, startup `10 x 500ms` retries, reconnect `3 x 3000ms` retries)
  - `src/plugin/sidecar-main.ts` (`API_DARK` and `SCHEMA_DRIFT` operational state overrides)
- **Automated Tests**:
  - `tests/credit-monitor.test.ts` (transient empty catalog -> `null`, HTTP `400`/`404`/`501` -> `schemaDriftReason`, malformed JSON -> `schemaDriftReason`, missing `userStatus`/`clientModelConfigs` -> `schemaDriftReason`)
  - `tests/auto-resumer.test.ts` (`API_DARK` vs. `SCHEMA_DRIFT` UI/history transitions, dedupe per reason, `detectNewerInstalledVersion` respecting `.obsolete`, healthy toast vs. broken-state single auto-restart)

# ADR-008: Atomic State & Config Store, Zero-Network File-Backed CLI, & Agent Skill

**Status:** Accepted

- **Date**: 2026-12-27 (Revised 2026-12-29)
- **Deciders**: Solution Architecture
- **Applies To**: `src/core/state-store.ts`, `src/plugin/cli.ts`, `plugin/skills/credit-resumer/SKILL.md`, `src/plugin/sidecar-main.ts`
- **Related ADRs**: [ADR-001](./ADR-001-local-connect-rpc-discovery.md), [ADR-002](./ADR-002-dual-host-shared-core.md), [ADR-005](./ADR-005-overflow-safety-fuse-and-stagger.md), [ADR-009](./ADR-009-native-sidecar-ui-protocol-and-platform-boundaries.md)

## Context and Problem Statement

In **Antigravity App (`Antigravity.app`)**, native plugins execute as background sidecar processes (`node sidecar.js`) without access to VS Code's status bar, output channels, or settings UI. Beyond the interactive Sidecar Web UI documented separately in [ADR-009](./ADR-009-native-sidecar-ui-protocol-and-platform-boundaries.md), two non-browser consumers need reliable, zero-latency, offline-safe access to live quota pools, armed interrupted chats, overflow safety-fuse alerts, and tunable settings:

1. **Terminal & Automation Users** running `agy-resumer status [--json]` (installed via Homebrew or npm bin).
2. **Antigravity AI Agents** executing the `/credit-resumer` skill (`plugin/skills/credit-resumer/SKILL.md`) inside sandboxed shells to answer user questions about current credits, armed conversations, or safety-fuse configuration.

A naive IPC design—requiring the CLI or skill to discover the sidecar's dynamic HTTP port, authenticate with sidecar UI tokens, or communicate over custom Unix domain sockets—breaks whenever `Antigravity.app` is closed, the sidecar is restarting, or a shell sandbox blocks loopback networking. At the same time, direct file writes without atomic rename risk exposing torn JSON to concurrent readers.

## Decision Drivers

- **Offline-Safe, Zero-Network Inspection**: `agy-resumer status` and the `/credit-resumer` skill must execute cleanly in milliseconds with zero sockets, zero port probing, and deterministic staleness detection even when `Antigravity.app` is closed.
- **Torn-Read Immunity Under Concurrent Access**: Concurrent readers (CLI, skill, Sidecar Dashboard) must never observe partially written JSON files.
- **Zero-Restart Configuration Hot-Reload**: Edits to `config.json` (whether via the authenticated Sidecar Web UI in [ADR-009](./ADR-009-native-sidecar-ui-protocol-and-platform-boundaries.md), manual editing, or the `/credit-resumer` skill) must validate cleanly and take effect automatically without restarting the sidecar.
- **Strict Secret Isolation**: State and configuration files persisted to disk must never store Connect-RPC CSRF tokens, UI auth tokens, OAuth credentials, or raw transcript contents.
- **Transparent v0.9.0 Schema Boundary**: Shared `ResumerConfig` schema compatibility must not mislead App users about IDE-only features (`modelSelectionMode: "auto"`).

## Considered Options

1. **Atomic Local JSON Store (`state.json` + `config.json`) + Zero-Network File-Backed CLI & Skill (Selected)** — Persist snapshots and validated config via POSIX atomic `renameSync` under `~/.gemini/antigravity-credit-resumer/`, read directly by `agy-resumer` and `/credit-resumer`, while delegating interactive Web UI transport and authentication to [ADR-009](./ADR-009-native-sidecar-ui-protocol-and-platform-boundaries.md).
2. **CLI Queries Sidecar HTTP Endpoint Directly** — Require the CLI to locate a port file and send HTTP requests to the running sidecar.
3. **Custom Unix Domain Socket / gRPC Control Plane** — Expose a local IPC socket server for CLI and skill queries.
4. **SQLite Local State Database** — Store snapshots, events, and configuration in an embedded SQLite file.

| Option | Works When Sidecar Offline | Concurrency / Read Safety | Sandbox & Zero-Dep Simplicity | Security Surface | Decision |
| --- | --- | --- | --- | --- | --- |
| **Atomic `state.json`/`config.json` + File-Backed CLI & Skill (Chosen)** | Yes — CLI reads last snapshot & flags `OFFLINE / STALE` | High — atomic `renameSync` eliminates torn JSON reads | Maximum — zero runtime deps, zero network/socket calls | Minimal — local user-home files only, zero tokens persisted | **Selected** |
| CLI Queries Sidecar HTTP Port Directly | No — fails whenever App is closed or ephemeral port changes | High | Medium — requires port-file discovery, UI token plumbing, and retry logic | Medium — exposes auth token path to CLI | Rejected |
| Custom Unix Domain Socket / gRPC Control Plane | No | High | Low — extra socket protocol & harder shell debugging | Low | Rejected |
| SQLite Local State Database | Yes | High | Poor — native C++ addon ABI issues across Node/Electron | Minimal | Rejected |

## Decision Outcome

Adopt a **file-anchored, zero-network local persistence and CLI control plane** under `~/.gemini/antigravity-credit-resumer/`, paired with the native authenticated Sidecar Web UI defined in [ADR-009](./ADR-009-native-sidecar-ui-protocol-and-platform-boundaries.md):

1. **Atomic State & Hot-Reloadable Config Store (`src/core/state-store.ts`)**:
   - Persists two JSON files under `~/.gemini/antigravity-credit-resumer/`:
     - `config.json` — User-tunable `ResumerConfig`, validated and clamped by `validateResumerConfig()`, hot-reloaded by the sidecar on **every polling tick** (`loadResumerConfig(baseDir)`) without requiring a sidecar or App restart.
     - `state.json` — Complete `PluginStateSnapshot` (operational state, `gemini`/`3p` dual-window pool telemetry, `armedConversations`, `activeOverflowAlert`, `recentEvents`, `pollIntervalSeconds`, `dashboardUrl`, `updatedAtMs`, and active `config`).
   - All writes use `writeJsonAtomic()` (write to a unique `.tmp` sibling file, then POSIX atomic `fs.renameSync()`) so concurrent readers (`agy-resumer`, `/credit-resumer` skill, or external scripts) never observe half-written or corrupted JSON.
   - Sidecar operational logs append fail-safely to `~/.gemini/antigravity-credit-resumer/logs/sidecar.log`.

2. **Zero-Network File-Backed CLI & `/credit-resumer` Skill (`src/plugin/cli.ts`, `plugin/skills/credit-resumer/SKILL.md`)**:
   - `agy-resumer status [--json]` reads `~/.gemini/antigravity-credit-resumer/state.json` directly from disk with **zero network calls, zero port probing, and zero sidecar IPC**.
   - Computes offline/staleness deterministically via `isStateStale()`: `nowMs - state.updatedAtMs > Math.max(state.pollIntervalSeconds * 2.5 * 1000, 3 * 60_000)`. When `Antigravity.app` is closed or the sidecar crashed, the CLI exits `0` cleanly and renders `[OFFLINE / STALE]` (or `online: false` in `--json`) alongside the last recorded snapshot.
   - The `/credit-resumer` skill invokes `node ~/.gemini/config/plugins/antigravity-credit-resumer/cli.js status [--json]` and edits `config.json` directly when users ask an agent to adjust safety-fuse or polling settings.

3. **Separation of Concerns with Sidecar Web UI ([ADR-009](./ADR-009-native-sidecar-ui-protocol-and-platform-boundaries.md))**:
   - Interactive dashboard rendering, Antigravity `ui_config.views` registration, `ANTIGRAVITY_SIDECAR_WEB_PORT` binding, `sidecar_sdk/preload.js` serving, and `X-Sidecar-Token` authentication for mutating HTTP routes (`POST /api/config`, `POST /api/alerts/ack`) are governed exclusively by [ADR-009](./ADR-009-native-sidecar-ui-protocol-and-platform-boundaries.md). Both surfaces converge on the same `saveResumerConfig()` and `writePluginState()` atomic persistence primitives in `src/core/state-store.ts`.

4. **Documented v0.9.0 Schema & Engine Asymmetry (`modelSelectionMode`)**:
   - Although `ResumerConfig` and `state-store.ts` validate and persist `modelSelectionMode` (`'stick' | 'auto'`) for shared schema compatibility with the IDE extension, **`HubResumerEngine` currently operates in `stick` mode in v0.9.0** (`modelSelectionMode: "auto"` cross-model switching is implemented in the IDE adapter `src/auto-resumer.ts` only; see [ADR-002](./ADR-002-dual-host-shared-core.md)).
   - Accordingly, the App Dashboard configuration form in `src/plugin/dashboard-html.ts` intentionally exposes only the 8 controls that take immediate effect in the App Sidecar (`maxConcurrentResumes`, `overflowPolicy`, `resumeStaggerSeconds`, `checkInterval`, `weeklyCheckIntervalMinutes`, `resumePrompt`, `notificationsEnabled`, `debugLogging`) and omits a misleading `modelSelectionMode` switch until Hub-level auto-switching ships.

## Consequences

### Positive

- **Instant, Offline-Safe CLI & Agent Skill**: `agy-resumer status` executes in milliseconds with zero sockets, works seamlessly inside sandboxed agent shells, and gracefully reports `OFFLINE / STALE` when `Antigravity.app` is closed.
- **Zero-Restart Configuration Hot-Reload**: Editing settings via `config.json` (manually or via `/credit-resumer`) or through the authenticated Sidecar Web UI ([ADR-009](./ADR-009-native-sidecar-ui-protocol-and-platform-boundaries.md)) takes effect automatically with strict numeric/enum clamping.
- **Clean Crash & Concurrency Resilience**: POSIX atomic `renameSync` guarantees valid JSON on every read regardless of sidecar restart timing.

### Negative

- **Up to One Tick Delay for File-Edited Config**: Direct manual or skill edits to `config.json` (outside the Sidecar HTTP API) wait until the next `runTick()` to take effect (up to `checkInterval`, or `weeklyCheckIntervalMinutes` while throttled under a weekly cap).
- **Read-Only CLI Surface in v0.9.0**: `agy-resumer` intentionally implements read-only `status [--json]` inspection; mutating live in-memory alert acknowledgements (`POST /api/alerts/ack`) requires the authenticated Sidecar Web UI ([ADR-009](./ADR-009-native-sidecar-ui-protocol-and-platform-boundaries.md)).

### Guardrails

- All writes to `state.json` and `config.json` MUST go through `writeJsonAtomic()` (`.tmp` + `fs.renameSync()`).
- `state.json` MUST NEVER include `csrfToken`, `ANTIGRAVITY_SIDECAR_UI_TOKEN`, OAuth credentials, or raw prompt/transcript contents.
- Every config read or mutation MUST pass through `validateResumerConfig()` to enforce numeric clamping and enum allowlists.
- `agy-resumer status` MUST remain strictly zero-network and exit `0` when reporting `OFFLINE / STALE` snapshots.

## Re-Check / Invalidation Triggers

Revisit this decision if any of the following measurable events occur:

- **Official Antigravity Plugin Storage API Ships**: Antigravity introduces a managed host-provided state/settings store accessible to sidecars, skills, and CLI tools, making custom `~/.gemini/antigravity-credit-resumer/*.json` persistence redundant.
- **CLI Interactive Mutations Required**: Users require CLI commands that must act immediately on live in-memory sidecar state (such as `agy-resumer ack` or `agy-resumer resume-now`) rather than waiting for the next polling tick or using the Sidecar Web UI.
- **State Snapshot Bloat or Write Contention**: `state.json` exceeds `256 KiB` or high-frequency polling causes measurable disk I/O pressure, warranting log rotation or separating `recentEvents` into an append-only JSONL stream.
- **Hub Cross-Model Auto-Switching Ships**: Implementing `modelSelectionMode: "auto"` in `HubResumerEngine` requires exposing the setting in the App Dashboard form and updating the capability-asymmetry note in this ADR and [ADR-002](./ADR-002-dual-host-shared-core.md).

## Verification & Traceability

- **Source Modules**:
  - `src/core/state-store.ts` (`validateResumerConfig`, `writeJsonAtomic`, `loadResumerConfig`, `saveResumerConfig`, `writePluginState`, `readPluginState`)
  - `src/plugin/cli.ts` (`isStateStale`, `formatStatusReport`, `runCli`)
  - `plugin/skills/credit-resumer/SKILL.md`
  - `src/plugin/sidecar-main.ts` (`persistSnapshot`, `appendSidecarLog`, `runTick` config hot-reload)
- **Automated Tests**:
  - `tests/state-store.test.ts` (atomic write/read round-trips, invalid JSON fallback, field clamping and defaults)
  - `tests/cli.test.ts` (human & `--json` output, missing `state.json`, fresh vs. `isStateStale` offline reporting, invalid command usage exit code `1`)
  - `tests/sidecar-dashboard.test.ts` (`config.json` persistence on update and `state.json` snapshot invariants)

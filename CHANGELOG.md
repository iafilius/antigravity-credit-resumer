# Changelog

All notable changes to the Antigravity Credit Auto-Resumer extension are documented in this file.

Format follows [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

## [0.8.3] — 2026-12-15

### Added
- **Dual-Window (`5-Hour` + `7-Day Weekly`) Quota Summary Tracking (`RetrieveUserQuotaSummary`)**: Selectively queries `/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary` alongside `GetUserStatus` to attach separate `fiveHourQuota` (`5h`) and `weeklyQuota` (`weekly`) buckets onto each `ModelQuotaInfo` and surface both quota windows in the status bar hover card and `npm run verify`.
- **`WEEKLY_LIMIT` (`$(calendar) AGY: Weekly Cap`) & Adaptive Early-Renewal Polling**: Added the `WEEKLY_LIMIT` operational state and `antigravityCreditResumer.weeklyCheckIntervalMinutes` setting (default `30` minutes). When blocked by an exhausted weekly quota cap, background polling throttles cleanly to 30-minute intervals to catch early Google budget renewals days before scheduled `resetTime`, while executing immediate checks on IDE window focus and reverting to fast `checkInterval` polling within 60 minutes of `resetTime`.
- **Tier-2 Environment CSRF Token Discovery (`ANTIGRAVITY_SERVER_CSRF_TOKEN`)**: Extended `src/process-detector.ts` to inspect candidate `agy --hub` process environments (`ps eww -p` on macOS and `/proc/<pid>/environ` on Linux) when `--csrf_token` is omitted from CLI arguments in Antigravity `v1.5.26+`.

### Fixed
- **Pre-Mutation Refill Delta Ordering & Weekly-Tail Partial Refill Unlocking**: Captured `prevRemainingFraction` and `prevFiveHourFraction` at the top of `processTick` before mutating `state.lastRemainingFraction`, enabling reliable refill detection and diagnostic logging when a 5-hour window reset is capped below `50%` by remaining weekly quota (e.g., `0.98% → 24.04%`, `≥ 10%` upward jump into `> 5%`), with a bounded retry cap per unchanged quota plateau.
- **Interruption-Scoped Trajectory Arming (Multi-Window Thundering-Herd Prevention)**: Added `evaluateWorkspaceResumeTarget()` so `waitingForRefill` and automatic `"continue"` dispatch arm exclusively when the workspace's root conversation terminated with `EXECUTOR_TERMINATION_REASON_ERROR` (on root or a recent child subagent) or was recently observed in `CASCADE_RUN_STATUS_RUNNING` prior to depletion—keeping idle background windows with completed (`EXECUTOR_TERMINATION_REASON_NO_TOOL_CALL`) chats quiet when shared pool quota refills.
- **Proto3 `0.0` Quota Normalization, `disabled: true` Filtering & Legacy `planStatus` Guard**: Normalized omitted Proto3 `remainingFraction` fields to `0.0` whenever metered `quotaInfo` / `resetTime` is present (preventing `0%` models from appearing as `100%` / `∞`), excluded `disabled: true` models from `auto`-switch candidates, and prevented zero legacy `planStatus` credit counters from forcing exhaustion when model `remainingFraction > 5%`.
- **WAN/DNS Outage Resilience (`API_DARK` vs `SCHEMA_DRIFT` Separation)**: Treated HTTP 200 `{ userStatus }` responses with transient empty `clientModelConfigs: []` and live-PID `GetUserStatus` port timeouts as `API_DARK` (`$(plug) AGY: Reconnecting...`) while preserving `waitingForRefill`, reserving `SCHEMA_DRIFT` alerts strictly for HTTP `400/404/501`, incompatible JSON structures, or total process-discovery misses.
- **Modern `PLANNER_RESPONSE.model` (`modelId`) Active Model Resolution**: Updated `parseModelFromSettingsChange`, `mapModelLabelToModelId`, and `resolveActiveModelId` to match `PLANNER_RESPONSE` `"model"` slugs (e.g., `"gemini-4-carbon-medium"`) against `clientModelConfigs[*].modelId` from the workspace's active root conversation transcript (preferring root conversations over child subagents), fixing status bar mismatches on Antigravity `v1.5.26+` where `<USER_SETTINGS_CHANGE>` blocks are no longer injected on every UI model selection.

## [0.8.2] — 2026-11-12

### Added
- **Generic Element-Family & `(XHigh)` Tier Short Labels (`getShortModelLabel`)**: Generalized Gemini model label formatting so `Gemini 4 Carbon (Medium/High/Low)` (`4 Carbon-M`/`-H`/`-L`), `Gemini 4 Hydrogen (XHigh/High/Medium/Low)` (`4 Hydrogen-XH`/`-H`/`-M`/`-L`), `Orchestrator`, and future element-named Gemini families render concisely in the status bar without requiring hardcoded model lists, while normalizing tier suffixes during `auto` model-switch family matching.

### Fixed
- **Cold-Start Default Model Resolution (`selectDeterministicDefaultModel`)**: Updated cold-start fallback selection to respect any `(Medium)` Gemini `defaultOverrideModelConfig` placeholder (such as `MODEL_PLACEHOLDER_M437` → `Gemini 4 Carbon (Medium)`) and prioritize modern Gemini 4+ `(Medium)` models ahead of legacy `Gemini 3.8 Flash (Medium)` when no server override is provided.

## [0.8.1] — 2026-10-30

### Added
- **Proactive Schema & Protocol Drift Detection (`SCHEMA_DRIFT` State)**: Added structural schema validation (`validateUserStatusSchema`) in `src/credit-monitor.ts` and `handleSchemaDrift(reason)` in `src/auto-resumer.ts`. When `GetUserStatus` returns HTTP 400/404/501 or HTTP 200 with a modified JSON structure (missing `userStatus` or `clientModelConfigs`), or when Antigravity IDE is active but process/port binding fails across 3 consecutive retries, the status bar transitions from `Reconnecting...` to `$(warning) AGY: IDE Changed — Update Needed` with `statusBarItem.errorBackground`, detailed tooltip diagnostics, and a one-time actionable warning toast notification.
- **On-Disk Extension Version Watcher & Self-Healing Reload Guard**: Added `detectNewerInstalledVersion()` and `evaluateDiskVersionGuard()` to compare the running in-memory extension version against installed `arjan.antigravity-credit-resumer-*` directories on disk (`~/.antigravity-ide/extensions/`). Automatically triggers `workbench.action.restartExtensionHost` when a newer version is installed on disk while stuck in `API_DARK` or `SCHEMA_DRIFT`, or offers a one-time `Restart Extension Host` notification when healthy.

## [0.8.0] — 2026-10-30

### Added
- **In-Process `google.google-antigravity` Extension Bridge (Tier 1 Discovery)**: Reads the window's active `csrfToken` and hub `port` directly from `vscode.extensions.getExtension('google.google-antigravity')?.exports` in 0ms without spawning OS subprocesses, with seamless fallback to Tier 2 OS process discovery.
- **Antigravity IDE 2.0 (`agy --hub`) Process & Multi-Root Support**: Updated `parseProcessLine` and `parseCandidateFromCommandLine` in `src/process-detector.ts` to detect both `agy --hub` (`v1.4.10+`) and legacy `language_server` processes, supporting `--key=value` and `--key value` CLI flag formats (`--csrf_token`, `--hub-port`, `--extension_server_port`, `--workspace_id`, and multiple `--add-dir` flags stored in `workspacePaths`).
- **Dual-Protocol Connect-RPC Transport (`postConnectRpc`)**: Added automatic HTTPS-to-HTTP fallback so Connect-RPC requests (`GetUserStatus`, `GetAllCascadeTrajectories`, `SendUserCascadeMessage`) succeed seamlessly on both HTTPS ephemeral ports and plain HTTP `--hub-port` endpoints.
- **Antigravity 2.0 Brain Directory & Gemini 4 Argon Support**: Added `~/.gemini/antigravity/brain` alongside `~/.gemini/antigravity-ide/brain` for on-disk transcript discovery, added `Gemini 4 Argon (High/Medium/Low)` short label formatting (`4 Argon-H`/`-M`/`-L`), and updated `selectDeterministicDefaultModel()` to respect valid `defaultOverrideModelConfig` entries.

### Fixed
- **Official `SendUserCascadeMessageRequest` Protobuf Schema & `cascadeId` Resolution**: Updated `sendCascadeMessage` in `src/auto-resumer.ts` to send the official Protobuf JSON schema (`cascadeId`, `items: [{ text }]`, `cascadeConfig: { plannerConfig: { planModel } }`, `metadata`) with automatic fallback to the legacy payload on HTTP 400, and prioritized the `trajectorySummaries` map key (`cascadeId` / `rootConversationId`) over internal `traj.trajectoryId` (which caused HTTP 404 on `agy --hub`).
- **Configuration Listener Key**: Fixed `onDidChangeConfiguration` listener in `src/extension.ts` to watch `antigravityCreditResumer.checkInterval` instead of `checkIntervalSeconds`.

## [0.7.9] — 2026-10-20

### Fixed
- **Multi-Root & `.code-workspace` Trajectory Discovery**: Enabled `findLatestWorkspaceTrajectoryOnDisk` to inspect transcript headers against `currentWorkspaceFsPath`. Resolves `.code-workspace` windows where the language server process uses an opaque SHA256 hex `--workspace_id`, ensuring active chat transcripts and manual model selections on disk are accurately discovered rather than falling back.
- **Deterministic Cold-Start Model Fallback**: Replaced non-deterministic fallback to arbitrary array index `credits.models[0]` with `selectDeterministicDefaultModel()`. When no prior transcript turn or quota delta exists, the resumer deterministically prioritizes standard IDE defaults (`Gemini 3.8 Flash (Medium)` > `Gemini 3.8 Flash (High)` > other Flash > configuration override > first model), preventing spurious startup locks onto unexpected models such as Claude Opus 5.5 or Gemini Flash High.

## [0.7.8] — 2026-09-21

### Fixed
- **Runtime `AGY: Init` Status Bar Halt**: Imported missing `findTargetWorkspaceProcess` in `src/extension.ts` and declared module-level reconnection retry state variables (`reconnectRetryCount`, `reconnectRetryTimer`) with proper teardown in `deactivate()`, preventing uncaught `ReferenceError` during background process discovery scans.
- **Model Switching Refill State Reset**: Reset refill detection baseline state when switching the active model to avoid false-positive refill notifications caused by mismatched previous quota levels.

### Changed
- **Build Pipeline Verification Gate**: Hardened `package.json` `compile` and `vscode:prepublish` scripts to execute `tsc --noEmit` before bundling with esbuild, preventing unresolved identifiers or type errors from being packaged into release `.vsix` artifacts.

## [0.7.7] — 2026-08-25

### Added
- **First-Class `SWITCHING_MODEL` Operational State**: Automatically reflects candidate model evaluation in the state machine, displaying `$(arrow-swap) AGY: Switching ({model})` with `statusBarItem.warningBackground` and detailed alternate candidate hover plan cards.
- **First-Class `DISPATCHING_RESUME` Operational State**: Explicitly surfaces active continuation requests sent to language server RPC (`SendUserCascadeMessage`), displaying `$(zap) AGY: Resuming Chat...` or `$(play) AGY: Sending /resume...`.
- **Persistent Resumption Telemetry**: Tracks `lastResumedInfo` (timestamp, target trajectory ID, target model, prompt payload, and success outcome) and displays a persistent `• Last Resumption: 🚀 Sent prompt "..." to `...` (...) at ... (Success)` telemetry row in the hover card across subsequent monitoring cycles.
- **Structured Activity & History Logging**: Emits prominent `[AutoResumer] 🚀 DISPATCH:` entries to Activity Output Channel and appends structured rows to `resumer-history.md`.
- **Early Refill Detection Heuristics**: Replaced rigid `resetTime` gate with fraction-jump heuristics (detecting ≥40pp delta jumps or ≥90% near-full quota replenishments) to support early hourly rate limit refills.

## [0.7.4] — 2026-08-23

### Changed
- **2-Decimal Quota Precision**: Updated status bar text, model list, and hover tooltip to format quota remaining percentages with 2 decimal places (e.g. `95.34%` / `95.64%`) for high-precision rate limit visibility.

## [0.7.3] — 2026-08-21

### Added
- **Active Transcript Tail Model Resolution**: Extracts dynamic `<USER_SETTINGS_CHANGE>` settings blocks directly from active conversation transcript tails (`transcript.jsonl` / `transcript_full.jsonl`) on disk, ensuring instantaneous model detection without full file re-reading.
- **6-Step Resolution Waterfall**: Formalized and documented model priority resolution (`explicitConfig` → `activeTranscript` → `stickyState` → `quotaDelta` → `defaultOverride` → `fallback`).
- **Comprehensive Documentation**: Updated `docs/model-detection.md` detailing the resolution waterfall, workspace scoping, and documented the single-message latency for UI dropdown model switching.
- **Package Optimization**: Added `.vscodeignore` to exclude development fixtures, tests, and specs from production `.vsix` packaging.

### Fixed
- **UI Model Regex Termination**: Enhanced `<USER_SETTINGS_CHANGE>` regex parser to cleanly terminate before trailing system instructions (such as `" No need to comment..."`).
- **Status Bar Tooltip Reset Formatting**: Fixed model quota tooltip formatters for relative reset countdowns.

## [0.7.1] — 2026-08-20

### Added
- **On-Disk Workspace Trajectory Discovery**: Discovers conversation transcripts directly from `~/.gemini/antigravity-ide/brain/` when language server RPC `GetAllCascadeTrajectories` returns empty or yields no workspace matches.
- **Strict `USER_INPUT` Step Filtering**: Ignores tool output steps (such as `VIEW_FILE` or diffs) when parsing `<USER_SETTINGS_CHANGE>` backwards in conversation transcripts.
- **Shared-Quota Generation Ordering**: Prioritizes modern model generations (e.g. `3.7 Flash` > `3.6 Flash` > `3.5 Flash`) during in-use fallback resolution across shared quota pools.

## [0.5.0] — 2026-08-09

### Added
- **`resetTime` Timestamp Validation**: Automated resumption now verifies that the model's `resetTime` has elapsed (`currentTime >= resetTime`) before triggering a continuation prompt, preventing premature resume attempts caused by transient local RPC cache resets.
- **Upstream Resume Failure Recovery**: If `SendUserCascadeMessage` encounters an upstream failure or HTTP 429 rate limit error, the resumer retains `waitingForRefill = true` and logs the failure, ensuring the background polling loop stays active until quota truly renews.
- **Unit Test Coverage**: Added tests in `tests/auto-resumer.test.ts` for future `resetTime` resumption inhibition and `waitingForRefill` retention on upstream failure.

### Fixed
- **Status Bar Tooltip Reset Time Formatting**: Corrected `formatResetTime` to display relative refill countdowns (e.g. `in 1h 33m`) whenever `resetTime` is in the future, preventing inaccurate `"Full Quota"` status display during transient local RPC resets.

---

## [0.4.0] — 2026-08-02

### Added
- `docs/model-detection.md`: New dedicated reference document explaining the 6-step `resolveActiveModelId()` heuristic, data sources, workspace scoping, and the known limitation for immediate UI model switches
- `CHANGELOG.md`: This file — full version history in Keep a Changelog format

### Changed
- `docs/architecture.md`: Full overhaul — fixed stale file path references (old repo name `agy_continue_when_new_credits`), updated Mermaid flow diagram to reflect event-driven triggers and refill recovery logic, added Persistent Logging section, linked to new `docs/model-detection.md`
- `README.md`: Updated version references to v0.4.0, added `persistentLogging` setting, added Model Detection section, added Documentation links section, fixed VSIX filename in install instructions
- `package.json`: Version bumped from `0.3.0` to `0.4.0`

---

## [0.3.0] — 2026-08-01

### Added
- **Visible versioning**: Extension version (`vX.Y.Z`) now displayed in the status bar tooltip header and footer, Output Channel startup banners, and persistent log headers
- **Unit test infrastructure**: `vitest` test suite with 30+ unit tests covering `resolveActiveModelId()`, `formatResetTime()`, status bar tooltip rendering, and process list parsing — with full VS Code API mocking so tests run in Node.js without booting VS Code
- **Integration test scaffold**: `@vscode/test-electron` integration test harness for VS Code API-level testing
- **Model label refinement**: Status bar short labels now preserve version numbers (e.g. `3.6`, `3.5`) and tier designations (e.g. `-H`, `-M`, `-L`) for distinct model identification (e.g. `3.6 Flash-H` vs `3.5 Flash-M`)
- **Model deduplication**: Status bar tooltip model list filters duplicate `clientModelConfigs` entries returned by the language server
- **"Full Quota" label**: Models at 100% quota display `Full Quota` instead of `Pending Refill` in the tooltip

### Changed
- **Workspace scoping for trajectory model inspection**: `resolveActiveModelId()` now filters trajectory candidates by the target process's `workspaceId`, ignoring trajectories from unrelated open workspaces
- **Model switching detection fixes**: Removed sticky "In-Use Model Fallback" logic that overrode `defaultOverrideModelConfig` when switching to fresh models at 100% quota; trajectory metadata now takes priority when it belongs to the active workspace
- **Swift manual model exhaustion detection**: Event-driven polling triggers on IDE window focus and active document changes, reducing detection latency from up to 60 seconds to near-instant; models manually switched to 0% quota are immediately detected without waiting for the next background tick
- **Refill recovery threshold**: Resumption now triggers when quota transitions from depleted or low quota (< 5%) back to ≥ 50%, capturing refill events that occurred between polling intervals
- **Process eviction protection**: Cached PIDs are now only evicted if `process.kill(pid, 0)` returns `ESRCH` (process not found); `EPERM` errors no longer falsely discard active monitored processes
- **Multi-window PID tracking**: `resumer-history.md` rows now include the monitoring process PID as a distinct column, enabling log separation across multiple open VS Code windows

---

## [0.2.0] — 2026-07-05

### Added
- **Persistent disk logging**: All activity and debug logs are mirrored to `.logs/resumer-debug.log` inside the active workspace root; high-frequency ticks are only written when `debugLogging` is enabled
- **Log rotation**: On activation, if `resumer-debug.log` exceeds 5 MB it is renamed to `resumer-debug.log.bak` before a fresh log file is started
- **Historical resumption report**: An append-only Markdown table at `.logs/resumer-history.md` records extension initialization, quota exhaustion events, model switches, and cascade resumption results
- **Makefile GitHub publish workflow**: `make push-github` safely syncs clean production files and pushes incremental commits to GitHub without history divergence; `make sync` now clones the existing repository instead of initializing a disconnected root commit

---

## [0.1.0] — Initial Release

### Added
- Background polling loop querying `/GetUserStatus` every 60 seconds
- Automated cascade resumption via `/SendUserCascadeMessage` on credit refill
- `stick` mode: wait for the active model's quota to refill before resuming
- `auto` mode: switch to any alternate model with > 5% quota remaining and resume immediately
- Process and port discovery via `ps -ax` / `wmic` and `lsof` / `netstat`
- Status bar indicator with credit quota display and hover tooltip
- Toast notifications with `[Show Logs]` action on cascade resume or model switch
- Separate `Activity` and `Debug` output channels
- Configurable resume prompt, check interval, and debug logging settings
- Sleep / suspend behavior documentation and macOS `caffeinate` workaround guidance

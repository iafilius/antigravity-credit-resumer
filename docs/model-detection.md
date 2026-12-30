# Model Detection & Pool Classification

This document explains how **Antigravity Credit Auto-Resumer (v0.9.0)** determines which AI model is currently active in **Antigravity IDE** and how it maps concurrent root conversations to independent quota pools in **Antigravity App**.

Because local Antigravity language server RPCs do not expose a live "current chat dropdown model" field, the resumer combines local Connect-RPC payloads, on-disk brain transcripts, and per-host state memory into deterministic resolution pipelines.

---

## 1. The Problem

The local language server's `GetUserStatus` RPC returns `defaultOverrideModelConfig`, which appears to represent the active model. In practice, that field is **static** (and frequently a server placeholder such as `MODEL_PLACEHOLDER_*`) and does not update when the user changes models in the chat selector dropdown.

In addition, **Antigravity 2.0** introduces two distinct runtime topologies:

- **Antigravity IDE**: Spawns workspace-scoped `agy --hub` processes (one per workspace window) where the extension must track the exact active model ID for status-bar reporting, quota exhaustion detection, and optional `auto`-mode switching.
- **Antigravity App (`Antigravity.app`)**: Runs a single global standalone Hub across all projects simultaneously, where each interrupted root conversation must be classified independently into either the **`gemini`** or **`3p`** (Claude / GPT) quota pool.

---

## 2. Data Sources

Both host adapters operate strictly over local loopback (`127.0.0.1`) and local filesystem reads, combining five data sources:

| Source | Endpoint / Location | What It Provides |
| --- | --- | --- |
| **User Status RPC** | `POST /exa.language_server_pb.LanguageServerService/GetUserStatus` | Model catalog (`clientModelConfigs`), per-model `remainingFraction` and `resetTime`, `disabled` flags, static `defaultOverrideModelConfig`, and legacy `planStatus` credit counters |
| **Dual-Window Quota Summary RPC** | `POST /exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary` | Live **5-hour (`5h`)** and **7-day (`weekly`)** quota buckets grouped by pool (`Gemini Models` vs. `Claude and GPT models`) |
| **Trajectory Metadata RPC** | `POST /exa.language_server_pb.LanguageServerService/GetAllCascadeTrajectories` | Root and child conversation summaries (`rootConversationId`, `status`, `latestExecutorTerminationReason`, timestamps, and workspace URIs) |
| **On-Disk Brain Transcripts** | `~/.gemini/antigravity-ide/brain/<id>/.system_generated/logs/transcript.jsonl` and `~/.gemini/antigravity/brain/<id>/.system_generated/logs/transcript.jsonl` (plus `transcript_full.jsonl` fallback in IDE) | Workspace metadata in step 0, `<USER_SETTINGS_CHANGE>` model-switch tags, and `PLANNER_RESPONSE` `"model"` slugs |
| **In-Memory State** | Per-PID `ResumerState` (`AutoResumer`) | `lastSelectedModel` (sticky active model) and `lastModelQuotas` (previous tick's normalized quota fractions) |

All Connect-RPC calls are sent via `POST` with `Connect-Protocol-Version: 1` and `X-Codeium-Csrf-Token: <token>` over self-signed local HTTPS with automatic HTTP fallback (`postConnectRpc()` in [`src/core/process-detector.ts`](../src/core/process-detector.ts)).

---

## 3. Resolution Architecture & Latency Overview

![Active Model Resolution Waterfall and Switch Detection Latency](./architecture/graphs/03-model-detection-latency.svg)

*Source generator: [`docs/architecture/graphs/generate_graphs.py`](./architecture/graphs/generate_graphs.py).*

---

## 4. Antigravity IDE: 5-Step Priority Waterfall (`resolveActiveModelId`)

On every monitoring tick, `resolveActiveModelId()` in [`src/auto-resumer.ts`](../src/auto-resumer.ts) evaluates five prioritized tiers. The first tier that yields a model ID wins and short-circuits all remaining steps:

```text
resolveActiveModelId() — 5-Step Priority Waterfall (src/auto-resumer.ts)
========================================================================

  STEP 1 > Explicit VS Code Configuration
  ----------------------------------------------------------------------
  - Read setting named by `antigravityCreditResumer.modelSelectionConfigKey`
    (default: `gemini.model`)
  -> RETURN immediately if non-empty (bypasses all heuristics)

  STEP 2 > Active Root Transcript Tail (16 KB head + 64 KB tail)
  ----------------------------------------------------------------------
  - Resolve newest workspace root conversation via evaluateWorkspaceResumeTarget()
    (preferring rootConversationId over child subagents), or scan
    ~/.gemini/antigravity/brain and ~/.gemini/antigravity-ide/brain on disk
  - Read entire transcript if <= 64 KB, otherwise 16 KB head + 64 KB tail
  - Reverse-scan JSONL lines for <USER_SETTINGS_CHANGE> `Model Selection`
    transitions and PLANNER_RESPONSE `model` slugs (e.g., gemini-4-carbon-medium)
  - Map labels/slugs via mapModelLabelToModelId() against GetUserStatus catalog
  -> RETURN resolved model ID if found

  STEP 3 > Sticky State Cache (`lastSelectedModel`)
  ----------------------------------------------------------------------
  - Preserve `lastActiveModelId` from the prior tick so models sharing a
    single quota pool do not bounce unpredictably between ticks
  -> RETURN lastActiveModelId if set

  STEP 4 > Quota Delta Tracking (> 0.0001)
  ----------------------------------------------------------------------
  - Compare each enabled, metered model's current normalized remainingFraction
    against `lastModelQuotas` from the prior tick
  - If remainingFraction < prev - 0.0001, that model was actively consumed
  -> RETURN the depleted model ID

  STEP 5 > Deterministic 7-Tier Cold-Start Fallback
  ----------------------------------------------------------------------
  - Execute selectDeterministicDefaultModel(credits), excluding disabled models:
      Tier 1: Enabled non-placeholder defaultOverrideModelConfig, OR a
              MODEL_PLACEHOLDER_* override whose enabled model is Gemini (Medium)
      Tier 2: When defaultOverrideModelConfig is absent, first Gemini 4+ (Medium)
      Tier 3: Gemini Flash (Medium)
      Tier 4: Gemini Flash (High)
      Tier 5: Any Gemini Flash
      Tier 6: Placeholder defaultOverrideModelConfig matching an enabled model
      Tier 7: First available enabled model in catalog
  -> RETURN deterministic default model ID
```

### Label & Slug Normalization (`mapModelLabelToModelId`)

When Step 2 extracts a human-readable display label from `<USER_SETTINGS_CHANGE>` or a raw server slug from `PLANNER_RESPONSE.model`, `mapModelLabelToModelId()` resolves it against the live `GetUserStatus` model list in strict precedence order:

1. Direct match on `model` (enum/ID).
2. Case-insensitive direct match on `modelId` slug (for example `gemini-4-carbon-medium`).
3. Case-insensitive direct match on `label`.
4. Exact alphanumeric-normalized equality (so `"Orchestrator"` never collides with `"Orchestrator (Neon)"`).
5. Substring alphanumeric-normalized match.

### Proto3 Zero-Float Normalization (`normalizeModelQuota`)

Protobuf JSON serialization omits floating-point fields whose value is `0.0`. Whenever a model entry includes a metered signal (`resetTime`, `isMetered`, `fiveHourQuota`, or `weeklyQuota`) without an explicit `remainingFraction`, `normalizeModelQuota()` normalizes it to `0.0` (exhausted) rather than treating it as unlimited (`1.0`). Disabled models (`disabled: true`) are filtered out from both quota delta tracking (Step 4), cold-start selection (Step 5), and `auto`-mode candidate switching.

---

## 5. Antigravity App Hub: Dual-Pool Resolution (`transcript-resolver.ts`)

In **Antigravity App**, `HubResumerEngine` (`src/core/hub-resumer-engine.ts`) monitors all projects through a single global Hub PID and manages two independent quota pools: **`gemini`** and **`3p`** (Claude / GPT).

Rather than tracking a single global active model, the sidecar resolves each candidate root conversation individually via [`src/core/transcript-resolver.ts`](../src/core/transcript-resolver.ts):

1. **Bounded Tail Read (`resolveRootConversationModelFromDisk`)**: Locates `~/.gemini/antigravity/brain/<cascadeId>/.system_generated/logs/transcript.jsonl` (`defaultBrainDirsForHost('app')`) and reads at most the trailing **256 KB** (`262,144` bytes).
2. **Reverse-Line Inspection**: Walks lines backwards from the end of the file, returning immediately on the most recent `PLANNER_RESPONSE.model` slug (preferred) or `Model Selection` settings-change label.
3. **Pool Classification (`inferQuotaPoolFromModel`)**:
   - Returns **`'3p'`** when the model ID or label matches `/claude|sonnet|opus|anthropic|gpt|openai|o1|o3/i`.
   - Returns **`'gemini'`** for all Gemini models and as the safe default when a transcript is absent or does not yet contain a model entry.
4. **Independent Pool Lifecycle**: `HubResumerEngine` evaluates exhaustion, weekly caps, interruption arming, and refill waves separately for `gemini` and `3p` so a Claude/3P limit never blocks Gemini resumptions (and vice versa).

> **v0.9.0 Boundary**: Cross-model switching (`modelSelectionMode: "auto"`) is implemented in the **Antigravity IDE** adapter (`AutoResumer`). In v0.9.0, `HubResumerEngine` operates in `stick` semantics, resuming each interrupted App conversation on its resolved pool and model once that pool refills.

---

## 6. Workspace Scoping & Dual-Host Isolation

Antigravity 2.0 changed how host processes are structured compared to older single-daemon VS Code extensions:

- **Antigravity IDE** spawns per-workspace `agy --hub` processes tagged with `--app_data_dir antigravity-ide` (classified as `hostKind: 'ide'`). Each IDE window binds directly to its own process via Tier 1 (`google.google-antigravity` extension exports) or Tier 2 OS process discovery.
- **Antigravity App** runs one global standalone Hub tagged with `--app_data_dir antigravity --subclient_type hub` (also advertised in `~/.gemini/antigravity/daemon/hub_<pid>.json`, classified as `hostKind: 'app'`).

### Host-Isolation & Workspace Matching Rules

1. **Strict Host Fence (`findTargetWorkspaceProcess`)**: IDE windows explicitly exclude every discovered process with `hostKind === 'app'`. Even an empty IDE window without an open workspace folder will never attach to `Antigravity.app`'s Hub.
2. **Multi-Signal Process Binding**: When multiple IDE `agy --hub` processes exist, `findTargetWorkspaceProcess()` resolves the window's process in order: (a) single-process shortcut, (b) normalized `workspaceId` or `--add-dir` `workspacePaths` match via `isCurrentWorkspaceProcess()`, (c) open file descriptor check via `lsof` (`hasProcessOpenFileInWorkspace()`), and (d) elimination fallback when every other candidate explicitly belongs to another workspace.
3. **Opaque Hash & Disk Transcript Matching**: `matchesWorkspace()` and `findLatestWorkspaceTrajectoryOnDisk()` strip `file://`, `file_`, and non-alphanumeric characters and match against both `workspaceId` and `workspaceFsPath`. When `workspaceId` is an opaque hash, inspecting the first 16 KB of the 30 newest transcripts on disk still isolates the exact workspace trajectory.

---

## 7. Known Limitation: UI Dropdown Blind Spot & Trigger Latency

Changing the model in the IDE chat dropdown does **not** update VS Code settings or emit a local RPC notification until you submit a prompt.

```text
t < 0s    User switches Gemini -> Claude Sonnet in the chat dropdown
          - No local RPC or settings key changes yet
          - Step 3 sticky cache keeps the prior model active (blind spot)

t = 0s    User sends first message on Claude Sonnet
          - Antigravity writes <USER_SETTINGS_CHANGE> / PLANNER_RESPONSE
            to transcript.jsonl on disk

t ~ 0.5s  If IDE window gains focus or active editor changes:
          - scheduleDebouncedTick() fires after 500ms
          - Step 2 reads transcript tail -> detects Claude Sonnet immediately

t = 0-60s Otherwise on next background polling tick (default checkInterval: 60s):
          - Mean detection latency: 30s; worst-case: 60s
          - Step 2 reads transcript tail -> detects Claude Sonnet
```

### Tick Triggers (`src/extension.ts`)

| Trigger | Debounce / Cadence | Behavior |
| --- | --- | --- |
| **Window Focus (`onDidChangeWindowState`)** | `500ms` debounce | Forces an interactive tick (`isForcedInteractiveTick = true`), bypassing `WEEKLY_LIMIT` throttling and refreshing quota summary immediately |
| **Active Editor Change (`onDidChangeActiveTextEditor`)** | `500ms` debounce | Schedules a standard tick to synchronize active model and status bar quickly |
| **Background Timer (`setInterval`)** | `checkInterval` (default `60s`) | Periodic monitoring loop; throttled to `weeklyCheckIntervalMinutes` (default `30m`) while in `WEEKLY_LIMIT` |

---

## 8. Test Coverage

Every step of the IDE waterfall, cold-start tiering, workspace scoping, and App Hub dual-pool classification is verified by automated Vitest suites in `tests/auto-resumer.test.ts` and `tests/hub-resumer-engine.test.ts`:

| Waterfall Step / Subsystem | Verified Test Case | Suite |
| --- | --- | --- |
| **Step 1** (Explicit VS Code config) | `should prioritize explicit VS Code configuration over transcript and static default` | `tests/auto-resumer.test.ts` |
| **Step 2** (Transcript tail & slugs) | `should prioritize active transcript tail over static default and quota deltas` | `tests/auto-resumer.test.ts` |
| **Step 2** (`<USER_SETTINGS_CHANGE>` & `PLANNER_RESPONSE`) | `should parse model from USER_SETTINGS_CHANGE block`; `should resolve PLANNER_RESPONSE modelId slug (e.g. gemini-4-carbon-medium) when USER_SETTINGS_CHANGE is absent, while respecting a newer USER_SETTINGS_CHANGE` | `tests/auto-resumer.test.ts` |
| **Step 2** (16 KB head + 64 KB tail reader) | `should read head and tail chunks of a large transcript file`; `should parse backward JSON lines correctly when transcript contains separator strings and truncated boundary lines` | `tests/auto-resumer.test.ts` |
| **Step 3** (Sticky `lastSelectedModel`) | `should use sticky model when static default is empty` | `tests/auto-resumer.test.ts` |
| **Step 4** (Quota delta `> 0.0001`) | `should use quota delta tracking when no config or sticky model exists` | `tests/auto-resumer.test.ts` |
| **Step 5** (7-Tier cold-start fallback) | `should respect server defaultOverrideModelConfig pointing to Gemini 4 Carbon (Medium) on cold startup`; `should prioritize Gemini 4 (Medium) ahead of Gemini 3.8 Flash (Medium) when defaultOverrideModelConfig is absent on cold startup`; `should deterministically prioritize Gemini Flash (Medium) over arbitrarily sorted models like Claude Opus on cold startup`; `should fallback to first model in list during initialization if no other info exists` | `tests/auto-resumer.test.ts` |
| **Workspace Scoping & Brain Paths** | `should resolve active model from disk trajectory when proc.workspaceId is an opaque hash by matching workspaceFsPath`; `should find trajectory in ~/.gemini/antigravity/brain (Antigravity 2.0 path)`; `should match multi-root process via workspacePaths (--add-dir)` | `tests/auto-resumer.test.ts` |
| **Proto3 `0.0` & Disabled Filtering** | `5. Proto3 0.0 omitted remainingFraction with resetTime is treated as 0.00% exhausted, and disabled:true models are excluded in auto mode` | `tests/auto-resumer.test.ts` |
| **App Hub Dual-Pool (`gemini` vs. `3p`)** | `2. Independent Gemini vs 3P pools (including Proto3 omitted 0.0) & weekly cap polling` | `tests/hub-resumer-engine.test.ts` |

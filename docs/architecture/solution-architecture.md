# Antigravity Credit Auto-Resumer — Solution Architecture Document

Author: Antigravity Credit Resumer Architecture | Date: 29 December 2026 | Version: v0.9.0

---

![Antigravity Credit Auto-Resumer v0.9.0 — Dual-Host Solution Architecture](./diagrams/images/hero-dual-host-architecture.jpg)

*Figure 0.1 — Executive Overview: Dual-Host Architecture uniting the Antigravity IDE Extension (`.vsix`) and the Antigravity App Native Plugin Sidecar over a Shared Pure-Node Core (`src/core/`) inside a strict Zero-Cloud Local Boundary. Editable vector companion: [hero-dual-host-architecture.svg](./diagrams/hero-dual-host-architecture.svg) ([D2 source](./diagrams/hero-dual-host-architecture.d2)).*

![Editable Vector Companion — Dual-Host Solution Architecture](./diagrams/hero-dual-host-architecture.svg)

---

## 1. Executive Context & Quality Goals

### 1.1 Business & Operational Problem

Autonomous AI coding workflows in **Antigravity IDE** and **Antigravity App (`Antigravity.app`)** frequently execute multi-hour refactors, test campaigns, and architectural syntheses that outlast a single 5-hour rolling quota window or collide with a 7-day weekly quota cap. When credits deplete mid-run, the agent halts and waits indefinitely for human intervention—stalling overnight productivity unless a developer manually monitors credit gauges and types `"continue"` after every reset.

At the same time, solving this naively introduces severe operational hazards:

- **Thundering-Herd Wakeups:** Sending `"continue"` unconditionally on refill wakes finished, canceled, or archived conversations and burns newly refilled credits.
- **Cross-Host Duplicate Dispatch:** Power users routinely run Antigravity IDE windows alongside `Antigravity.app`; without atomic cross-process coordination, both hosts send duplicate `"continue"` prompts to the same `cascadeId`.
- **Global Blast Radius:** In `Antigravity.app`, one Hub process owns every project and conversation; an anomalous multi-chat error wave could fire dozens of simultaneous agent loops unless gated by a fail-closed safety fuse and stagger wave.
- **Privacy & Cloud Exposure:** Developers running enterprise or proprietary repositories require strictly local automation with zero cloud egress, zero analytics, and zero credential persistence.

### 1.2 Architectural Quality Goals

| Priority | Quality Goal | Architectural Realization in v0.9.0 | Verification Reference |
| --- | --- | --- | --- |
| **QG-1** | **Zero-Cloud Privacy** | 100% `127.0.0.1` loopback transport and local `~/.gemini/` filesystem state; zero external HTTP/HTTPS calls, zero telemetry, zero persisted CSRF tokens in `state.json`. | [Threat Model](./threat-model-and-privacy.md), [ADR-001](./adrs/ADR-001-local-connect-rpc-discovery.md) |
| **QG-2** | **Zero-Babysitting Continuity** | Dual-window (`5h` + `weekly`) quota fusion, Proto3 `0.0` float normalization, adaptive `60s -> 30m -> T-60m` polling, and wake-from-sleep auto-recovery. | [ADR-003](./adrs/ADR-003-dual-window-quota-and-adaptive-polling.md), Graph 01 |
| **QG-3** | **Bounded Blast Radius** | Positive-proof interruption fence (root-only, no subagents/archived/clean completions), fail-closed Overflow Safety Fuse (`maxConcurrentResumes = 10`, `overflowPolicy = "halt"`), `5s` stagger, and HTTP 429 circuit breaker. | [ADR-004](./adrs/ADR-004-interruption-scoped-eligibility-fence.md), [ADR-005](./adrs/ADR-005-overflow-safety-fuse-and-stagger.md) |
| **QG-4** | **Self-Healing Resilience** | Strict `API_DARK` vs. `SCHEMA_DRIFT` classification, transient empty-catalog isolation, HTTP 400 legacy RPC fallback, and single-shot IDE Disk Version Reload Guard. | [ADR-007](./adrs/ADR-007-schema-drift-and-self-healing-reload.md) |
| **QG-5** | **Dual-Host Consistency** | Pure-Node shared core (`src/core/`) with zero `vscode` imports, strict `--app_data_dir` host isolation, and kernel-atomic `O_CREAT \| O_EXCL` (`0600`) cross-host claim locks keyed by canonical `computeRefillWindowKey()`. | [ADR-002](./adrs/ADR-002-dual-host-shared-core.md), [ADR-006](./adrs/ADR-006-cross-host-claim-ledger.md) |

---

## 2. Stakeholder & Motivation Architecture

This viewpoint aligns with the ArchiMate 3.2 Motivation Extension, tracing stakeholder concerns through drivers, operational assessments, strategic goals, concrete requirements, and binding architectural principles.

![ArchiMate 3.2 View 01 — Motivation & Value](./archimate/01-motivation-and-value.svg)

*Figure 2.1 — ArchiMate 3.2 Motivation & Value Viewpoint. Sources: [01-motivation-and-value.puml](./archimate/01-motivation-and-value.puml) | Canonical Archi XML: [model.archimate.xml](./archimate/model.archimate.xml).*

### 2.1 Stakeholder Concerns & Architectural Principles

| Stakeholder | Primary Concerns | Binding Architectural Principles |
| --- | --- | --- |
| **Developer / AI Power User** | Overnight agent runs finish without manual babysitting; works across both Antigravity IDE and `Antigravity.app`; live quota visibility in status bar, WebView Dashboard, CLI, and `/credit-resumer` skill. | **Shared Pure-Node Core (`src/core/`)** — Eliminate duplicated quota/claim logic across hosts; **Fail-Safe Degradation (`API_DARK` vs. `SCHEMA_DRIFT`)** — Never drop armed watches on Wi-Fi drops or laptop sleep. |
| **Security & Privacy Reviewer** | Zero outbound data leakage; no LAN-exposed ports; no stored authentication tokens; no runaway automated prompt storms across unrelated repositories. | **Loopback-Only `127.0.0.1` Zero-Egress Operation** — Hard-code `127.0.0.1` on all RPC clients and HTTP servers; **Fail-Closed Default (`overflowPolicy = "halt"`)** — Require human acknowledgment before dispatching anomalous bursts. |

---

## 3. Dual-Host Layered Architecture

Antigravity Credit Auto-Resumer v0.9.0 executes as a single TypeScript codebase compiled by `esbuild.js` into three isolated Node.js bundles (`dist/extension.js`, `dist/plugin/sidecar.js`, and `dist/plugin/cli.js`), all built atop a pure-Node shared engine (`src/core/`) with zero `vscode` module dependencies ([ADR-002](./adrs/ADR-002-dual-host-shared-core.md)).

![ArchiMate 3.2 View 02 — Dual-Host Layered Overview](./archimate/02-dual-host-layered-overview.svg)

*Figure 3.1 — ArchiMate 3.2 Layered Viewpoint across Business, Application (Dual-Host Adapters + Shared `src/core/`), and Local Workstation Technology layers. Source: [02-dual-host-layered-overview.puml](./archimate/02-dual-host-layered-overview.puml).*

![C4 System Context and Container Architecture](./diagrams/c4-context-and-containers.svg)

*Figure 3.2 — C4 System Context & Container Architecture detailing runtime boundaries, loopback Connect-RPC & Sidecar UI ports, and shared `~/.gemini/` filesystem state. Editable source: [c4-context-and-containers.puml](./diagrams/c4-context-and-containers.puml).*

### 3.1 Host Capability Matrix (Verified v0.9.0)

| Capability | Antigravity IDE Extension (`.vsix`) | Antigravity App Plugin Sidecar & Dashboard | `agy-resumer` CLI (`cli.ts`) | `/credit-resumer` Agent Skill |
| --- | --- | --- | --- | --- |
| **Runtime Host** | Per-window VS Code Extension Host (`src/extension.ts`) | Persistent Node sidecar supervised by `Antigravity.app` (`restart_policy: "always"`) | Ephemeral Node CLI (zero network sockets) | Markdown skill executed by Antigravity AI agents |
| **Process Discovery** | Tier 1 `google.google-antigravity` exports; Tier 2 `ps`/`lsof`/`wmic` + env CSRF (`hostKind === 'ide'`) | Env (`ANTIGRAVITY_LS_ADDRESS` + CSRF) or `~/.gemini/antigravity/daemon/hub_*.json` (`hostKind === 'app'`) | None (reads `state.json` directly from disk) | Invokes `cli.js status [--json]` & edits `config.json` |
| **Conversation Scope** | Single workspace per IDE window (root + child grouping) | Global multi-workspace Hub (all non-archived root chats) | Read-only view of Hub `armedConversations` | Read-only status + natural-language config updates |
| **Quota Pool Tracking** | Active model resolved via 5-step + 7-tier waterfall (`5h` + `weekly`) | Independent dual-pool tracking: `gemini` and `3p` (`5h` + `weekly`) | Displays both `gemini` & `3p` pools (`5h` & `weekly`) | Summarizes both pools & countdowns for user |
| **`modelSelectionMode: "auto"`** | **Supported** (cross-model fallback preferring same family > 5%) | **IDE-only in v0.9.0** (`HubResumerEngine` operates in `stick` mode; config key schema-validated for future parity) | Displays configured value | Documents setting; Dashboard omits switch in v0.9.0 |
| **Overflow Safety Fuse & Stagger** | Single-chat per window (retry plateau cap = 2) | **Full 3-layer fuse:** `maxConcurrentResumes` (10), `halt`/`cap`, `5s` stagger, HTTP 429 breaker | Reports fuse settings & active unacknowledged alerts | Views & tunes fuse parameters in `config.json` |
| **Cross-Host Claim Ledger** | Atomic `O_CREAT \| O_EXCL` (`0600`) via `computeRefillWindowKey()` | Atomic `O_CREAT \| O_EXCL` (`0600`) via `computeRefillWindowKey()` | N/A (read-only) | N/A (read-only) |
| **Observability Surface** | Status Bar HUD, Dual-Window Tooltip, Output Channels, `<workspace>/.logs/` | Native Sidecar Web UI (`SIDECAR_UI_ENTRYPOINT_AUX_PANE` toolbar + `SIDECAR_UI_ENTRYPOINT_SIDEBAR`), live `setTabTitle`, `assets/logo.svg`, `state.json`, `logs/sidecar.log`, macOS `osascript` alerts | Human table or `--json` with `isStateStale()` offline detection | Conversational Q&A inside `Antigravity.app` |
| **Self-Healing Upgrade Guard** | `evaluateDiskVersionGuard()` (single-shot host restart on fault) | Managed by `Antigravity.app` sidecar supervisor (`restart_policy: "always"`) | Symlinked / Homebrew-managed binary | Bundled in `~/.gemini/config/plugins/antigravity-credit-resumer/` |

> **v0.9.0 Architectural Honesty Note:** While `ResumerConfig` in `src/core/state-store.ts` validates both `"stick"` and `"auto"` for forward schema compatibility, automatic cross-model failover (`modelSelectionMode: "auto"`) is implemented exclusively in the IDE extension (`src/auto-resumer.ts`) in v0.9.0. `HubResumerEngine` deliberately runs in `stick` mode and hides the switch in `dashboard-html.ts` until Hub-level cross-pool failover lands in Plateau 2.

---

## 4. Application Cooperation, Runtime Topologies & Protocol Contracts

Figure 4.1 maps the exact runtime module cooperation across `src/extension.ts`, `src/plugin/`, and `src/core/`, while Figure 4.2 traces the end-to-end polling, atomic snapshot persistence, and cross-host claim lock race during a quota refill wave.

![ArchiMate 3.2 View 03 — Application Cooperation & Runtime Data Flows](./archimate/03-application-cooperation.svg)

*Figure 4.1 — ArchiMate 3.2 Application Cooperation Viewpoint. Source: [03-application-cooperation.puml](./archimate/03-application-cooperation.puml).*

![End-to-End Dual-Host Runtime & Cross-Host Atomic Claim Sequence](./diagrams/03-dual-host-sequence.svg)

*Figure 4.2 — End-to-End Dual-Host Runtime & Atomic `O_CREAT | O_EXCL` Claim Sequence. Editable source: [03-dual-host-sequence.d2](./diagrams/03-dual-host-sequence.d2).*

### 4.1 Local Connect-RPC Protocol Contract (`127.0.0.1`)

All upstream telemetry and continuation commands use **HTTP `POST`** over `127.0.0.1` via `postConnectRpc()` (`src/core/process-detector.ts`). Every request attempts HTTPS (local self-signed certificate with `rejectUnauthorized: false` strictly pinned to `hostname: '127.0.0.1'`) and falls back automatically to plain HTTP on TLS/socket error for `--hub-port` listeners.

Every Connect-RPC request sets the following mandatory headers:

- `Content-Type: application/json`
- `Connect-Protocol-Version: 1`
- `X-Codeium-Csrf-Token: <per-process-discovered-token>`

| HTTP Method & Connect-RPC Endpoint | Timeout | Request Payload | Consumer(s) | Resilience & Edge Handling |
| --- | --- | --- | --- | --- |
| `POST /exa.language_server_pb.LanguageServerService/GetUserStatus` | `2000ms` (`250ms` port probe) | `{"metadata":{"ideName":"antigravity","extensionName":"antigravity","locale":"en"}}` | IDE + App Sidecar (`credit-monitor.ts`) | Isolates transient empty `clientModelConfigs: []` as `API_DARK`; triggers `SCHEMA_DRIFT` on HTTP `400`/`404`/`501`, malformed JSON, or invalid model schema; normalizes Proto3 omitted `0.0` `remainingFraction` to `0`. |
| `POST /exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary` | `3500ms` (`forceRefresh: true`) / `2000ms` | `{"forceRefresh":true}` or `{}` | IDE (every 5m healthy, every tick `< 50%`) + App Sidecar (every tick) | Separates `5h` rolling bucket from `weekly` 7-day cap per group (`Gemini Models`, `Claude and GPT models`); fuses `effective = min(5h, weekly)`. |
| `POST /exa.language_server_pb.LanguageServerService/GetAllCascadeTrajectories` | `3000ms` | `{"metadata":{"ideName":"antigravity","extensionName":"antigravity","locale":"en"}}` | IDE (`auto-resumer.ts`) + App Sidecar (`sidecar-main.ts`) | Used for workspace/root scoping, interruption eligibility fencing, live disarming, and pre-dispatch idle re-verification inside the staggered wave. |
| `POST /exa.language_server_pb.LanguageServerService/SendUserCascadeMessage` | `3000ms` (IDE) / `4000ms` (App) | Modern: `{"cascadeId","items":[{"text":"continue"}],"cascadeConfig":{"plannerConfig":{"planModel":"<id>"}},"metadata":{...}}` | IDE + App Sidecar (after atomic claim win) | **IDE HTTP 400 Legacy Fallback:** Automatically retries with `{"message","selectedCascadeId","requestedModel":{"model":"<id>"},"metadata":{...}}` on HTTP `400`, releasing the claim lock if all ports fail. **App 429 Breaker:** HTTP `429` or `/RESOURCE_EXHAUSTED\|quota/i` aborts the remaining batch and re-arms pending chats. |

### 4.2 Sidecar Loopback HTTP API & Native Sidecar UI Bridge (`http://127.0.0.1:<port>`)

The Antigravity App Plugin Sidecar (`src/plugin/sidecar-main.ts`) implements Antigravity App's native Sidecar Web UI protocol directly on Node's built-in `http.Server` ([ADR-008](./adrs/ADR-008-local-sidecar-dashboard-and-file-cli.md), [ADR-009](./adrs/ADR-009-native-sidecar-ui-protocol-and-platform-boundaries.md)):

- **Declarative View Registration (`plugin/sidecars/resumer/sidecar.json` & `plugin/plugin.json`)**: Registers `"has_web_ui": true`, `"display_name": "Credit Auto-Resumer"`, the vector lightning-bolt mark (`"logo": "assets/logo.svg"`), and two native `ui_config.views` entrypoints:
  - `SIDECAR_UI_ENTRYPOINT_AUX_PANE` at `"path": "/"` with `"show_in_toolbar": true` (one-click toolbar access inside conversations).
  - `SIDECAR_UI_ENTRYPOINT_SIDEBAR` at `"path": "/?view=sidebar"` (persistent left-sidebar panel).
- **Port Binding & Hub PID Enrichment**: `resolveSidecarWebPort()` binds strictly to `127.0.0.1` on `ANTIGRAVITY_SIDECAR_WEB_PORT` when injected by Antigravity App, falling back to `SIDECAR_PORT || 0` (ephemeral port) in standalone/test launches. When `ANTIGRAVITY_LS_ADDRESS` and `ANTIGRAVITY_CSRF_TOKEN` are injected without `ANTIGRAVITY_LS_PID`, `resolveHubTargetFromEnvOrFiles()` enriches `hubPid` by matching the active port against `~/.gemini/antigravity/daemon/hub_<port>.json`.
- **Authenticated Mutating Routes (`X-Sidecar-Token`)**: Whenever `ANTIGRAVITY_SIDECAR_UI_TOKEN` is set, `isAuthorizedSidecarRequest()` validates every non-`GET` request (`POST /api/config`, `POST /api/alerts/ack`) against the `X-Sidecar-Token` header or `?token=` query parameter, rejecting missing or invalid tokens with `HTTP 401` (`{"error":"unauthorized"}`).
- **Preload Bridge, Theme Sync & Live `setTabTitle`**: The single-file Dashboard SPA (`src/plugin/dashboard-html.ts`) loads `<script src="/preload.js"></script>`, routes API calls through `window.sidecar?.fetch ?? fetch`, binds Antigravity host CSS theme tokens (`--background`, `--card`, `--card-border`, `--foreground`, `--muted-foreground`, `--border`, `--primary`, `--primary-foreground`, `--error`, `--font-family`, `--editor-font-family`), HTML-escapes all dynamic values via `esc()`, and updates the panel tab header live via `window.sidecar.ui.setTabTitle(...)` (`⚠ N halted · Resumer`, `⏳ N armed · Resumer`, or `<minPct>% · Resumer`). Because Antigravity App v2.43.1 renders `assets/logo.svg` statically without closed-panel icon/badge mutation APIs, `setTabTitle`, macOS alerts, and `agy-resumer status` complement the open panel ([ADR-009](./adrs/ADR-009-native-sidecar-ui-protocol-and-platform-boundaries.md)).

![Native Sidecar UI & Control Plane Architecture](./diagrams/images/sidecar-ui-control-plane.jpg)

*Figure 4.3 — Executive Visual: Native Antigravity App Sidecar UI & Authenticated Control Plane spanning Aux Pane / Sidebar registration, `ANTIGRAVITY_SIDECAR_WEB_PORT`, `/preload.js`, `X-Sidecar-Token` `401` enforcement, host CSS theme sync, and `setTabTitle`. Editable vector companion: [sidecar-ui-control-plane.svg](./diagrams/sidecar-ui-control-plane.svg) ([D2 source](./diagrams/sidecar-ui-control-plane.d2)).*

![Editable Vector Companion — Native Sidecar UI & Control Plane](./diagrams/sidecar-ui-control-plane.svg)

| Method & Path | Response Content-Type | Auth & Request Guardrails | Behavior |
| --- | --- | --- | --- |
| `GET /` (or `GET /index.html`, `/?view=sidebar`) | `text/html; charset=utf-8` | Read-only (open on `127.0.0.1`) | Serves zero-dependency, single-file Dashboard SPA (`renderDashboardHtml()`) with `<script src="/preload.js"></script>`, host CSS theme bindings, 4s `/api/state` polling, live `setTabTitle`, and full HTML escaping (`esc()`). |
| `GET /preload.js` | `application/javascript; charset=utf-8` | Read-only (open on `127.0.0.1`) | Serves `~/.gemini/antigravity/lib/node_modules/sidecar_sdk/preload.js` via `loadSidecarPreloadJs()` (falling back to a benign comment stub in standalone/test mode) to expose `window.sidecar.fetch` and `window.sidecar.ui.setTabTitle`. |
| `GET /healthz` | `application/json` | Read-only | Liveness probe returning `{"ok":true,"version":"0.9.0"}`. |
| `GET /api/state` | `application/json` | Read-only; never includes CSRF tokens, `ANTIGRAVITY_SIDECAR_UI_TOKEN`, or raw transcripts | Returns live in-memory `PluginStateSnapshot` (pools, operational state, `hubPid`, `armedConversations`, `activeOverflowAlert`, `recentEvents`, `config`). |
| `POST /api/config` | `application/json` | **`X-Sidecar-Token` / `?token=` required (`401` on mismatch)** when `ANTIGRAVITY_SIDECAR_UI_TOKEN` is set; **hard `64 KiB` body cap** (`req.destroy()` on overflow); schema-clamped via `validateResumerConfig()` | Merges partial `ResumerConfig`, atomically writes `~/.gemini/antigravity-credit-resumer/config.json`, persists updated `state.json`, and returns HTTP `200` (or `400` on invalid JSON). |
| `POST /api/alerts/ack` | `application/json` | **`X-Sidecar-Token` / `?token=` required (`401` on mismatch)** when `ANTIGRAVITY_SIDECAR_UI_TOKEN` is set; idempotent action | Clears/acknowledges active `OverflowAlert` in `HubResumerEngine`, exits `OVERFLOW_HALTED`, persists `state.json`, and returns `{"ok":true}`. |

---

## 5. Behavioral State Machines & Quantitative Dynamics

### 5.1 Antigravity IDE 12-State Machine & Self-Healing Reload Guard

Each IDE window operates an isolated 12-state `AutoResumer` FSM (`ResumerOperationalState` in `src/auto-resumer.ts`) covering normal downcounting, degradation (`<= 5%`), `auto` cross-model switching, `5h` exhaustion (`<= 0.1%`), adaptive `WEEKLY_LIMIT` backoff, refill dispatch (capped at 2 retries per unchanged plateau), transient `API_DARK` recovery, structural `SCHEMA_DRIFT` alerts, and the **Disk Version Reload Guard** (`evaluateDiskVersionGuard()`).

![Antigravity IDE Auto-Resumer 12-State Machine](./diagrams/01-ide-state-machine.svg)

*Figure 5.1 — Antigravity IDE 12-State Machine & Self-Healing Disk Version Reload Guard. Editable source: [01-ide-state-machine.d2](./diagrams/01-ide-state-machine.d2).*

### 5.2 Antigravity App Hub 9-State Machine & Dual-Pool Engine

The persistent `HubResumerEngine` (`src/core/hub-resumer-engine.ts`) maintains independent `gemini` and `3p` pool trackers behind a 9-state operational machine (`INITIALIZING`, `MONITORING`, `LOW_QUOTA`, `WAITING_FOR_REFILL`, `WEEKLY_LIMIT`, `DISPATCHING_BATCH`, `OVERFLOW_HALTED`, `API_DARK`, `SCHEMA_DRIFT`), enforcing the interruption eligibility fence, Overflow Safety Fuse, 5s staggered dispatch wave, and HTTP 429 circuit breaker.

![Antigravity App Hub Sidecar 9-State Machine](./diagrams/02-hub-state-machine.svg)

*Figure 5.2 — Antigravity App Hub Sidecar 9-State Machine & Independent Dual-Pool (`gemini`/`3p`) Tracker. Editable source: [02-hub-state-machine.d2](./diagrams/02-hub-state-machine.d2).*

### 5.3 Quantitative Dynamics: Dual-Window Quota & Adaptive Polling

Antigravity enforces nested `5h` rolling and `7d` weekly quota buckets (`effective = min(5h, 7d)`). Figure 5.3 illustrates the exact v0.9.0 quantitative thresholds ([ADR-003](./adrs/ADR-003-dual-window-quota-and-adaptive-polling.md)):

- **Exhaustion Arming:** Effective quota `<= 5%` arms eligible interrupted conversations while suppressing finished idle chats.
- **Weekly-Tail Partial Refill (`+10pp` Jump):** When the `5h` bucket resets to `100%` while constrained by a `24.04%` weekly tail (`0.98% -> 24.04%`), the pre-mutation delta (`+23.06pp >= +10pp`) immediately unlocks resumption instead of waiting for `>= 50%`.
- **Adaptive `WEEKLY_LIMIT` Backoff:** When `weekly <= 0.1%`, the `5h` bucket is disabled, or `resetTime > 6h` away, background polling throttles from `60s` to `30m` (`weeklyCheckIntervalMinutes`), while window focus triggers an immediate `500ms` check and entering `T-60m` before reset automatically reverts to `60s` polling.

![Dual-Window Quota Dynamics and Adaptive Polling Cadence](./graphs/01-dual-window-quota-polling.svg)

*Figure 5.3 — Dual-Window Quota Dynamics (5h vs. 7d) & Adaptive Polling Cadence. Pure-vector SVG generated by [generate_graphs.py](./graphs/generate_graphs.py).*

### 5.4 Day-2 State-Transition Matrices

To make operational behavior unambiguous for reviewers and maintainers, the three tables below codify the critical Day-2 state transitions across the App Hub engine, cross-host claim ledger, and authenticated sidecar control plane, linked directly to automated Vitest verification.

#### 5.4.1 Hub Quota & Interruption Arming (`HubResumerEngine`)

| Current State | Trigger / Event | Expected Wire / FS Action | Resulting State | Test Evidence |
| --- | --- | --- | --- | --- |
| `MONITORING` / `LOW_QUOTA` | Pool effective quota `<= 5%` with root trajectories containing recent `ERROR` or `notFullyIdle`/`hasRunningSubagents`, plus old zombie `ERROR`s (`> 15m`), subagents, and archived chats | `GetAllCascadeTrajectories` + bounded `256 KiB` tail `transcript.jsonl` lookup; zombie/subagent/archived trajectories excluded; only eligible roots armed in `state.json` | `WAITING_FOR_REFILL` (only eligible roots armed) | `tests/hub-resumer-engine.test.ts` (Case 3: 205-trajectory Hub snapshot) |
| `WAITING_FOR_REFILL` | User manually resumes Project A (status `RUNNING`) while Project B finishes cleanly (`NO_TOOL_CALL`) | Project A disarmed on `RUNNING` observation; unrelated Project B `NO_TOOL_CALL` never disarms other armed projects | Project A disarmed; remaining armed roots preserved | `tests/hub-resumer-engine.test.ts` (Case 1: Multi-project independence) |
| `WAITING_FOR_REFILL` | Pool hits 7-day weekly cap (`weekly <= 0.1%`, `5h` disabled, or reset `> 6h`) and no other pool is waiting on `5h` | `shouldUseWeeklyPolling()` throttles next poll to `weeklyCheckIntervalMinutes * 60` (`30m` default); persists `WEEKLY_LIMIT` to `state.json` | `WEEKLY_LIMIT` (adaptive backoff until `T-2*checkInterval`) | `tests/hub-resumer-engine.test.ts` (Case 2: Independent pools & weekly cap) |
| `WAITING_FOR_REFILL` | Pool refills with `N > maxConcurrentResumes` (`10`) under default `overflowPolicy: "halt"` | **0** `SendUserCascadeMessage` RPCs; records `activeOverflowAlert` in `state.json`; logs `[WARN] [OVERFLOW ALERT]`; fires macOS `osascript` alert | `OVERFLOW_HALTED` (until `POST /api/alerts/ack`) | `tests/hub-resumer-engine.test.ts` (Case 4a: Overflow fuse `halt`) |
| `DISPATCHING_BATCH` | Mid-stagger `SendUserCascadeMessage` returns HTTP `429` or `/RESOURCE_EXHAUSTED\|quota/i` on chat `#k` | Immediately aborts remaining chats `#k..#N` (**0** further RPCs); re-arms `#k..#N` for the next refill cycle; updates `state.json` | `WAITING_FOR_REFILL` (unresumed tail re-armed) | `tests/hub-resumer-engine.test.ts` (Case 5b: Mid-batch quota re-exhaustion) |

#### 5.4.2 Cross-Host Atomic Claim Ledger (`src/core/claim-ledger.ts`)

| Current State | Trigger / Event | Expected Wire / FS Action | Resulting State | Test Evidence |
| --- | --- | --- | --- | --- |
| No lock for `<cascadeId>--<windowKey>` | First host (IDE or App Sidecar) calls `acquireResumeClaim()` on refill | Runs opportunistic expired-lock cleanup; executes atomic `O_CREAT \| O_EXCL` (`flag: 'wx'`, mode `0600`) writing JSON owner metadata | `{ acquired: true }`; winning host dispatches single `SendUserCascadeMessage` | `tests/claim-ledger.test.ts` & `tests/hub-resumer-engine.test.ts` (Cases 6a, 6b) |
| Valid lock exists in same refill window | Second concurrent host calls `acquireResumeClaim()` with identical `computeRefillWindowKey()` | Kernel returns `EEXIST`; second host reads existing owner metadata and emits **0** `SendUserCascadeMessage` RPCs | `{ acquired: false, existingOwner }`; duplicate dispatch suppressed | `tests/claim-ledger.test.ts` & `tests/hub-resumer-engine.test.ts` (Cases 6a, 6b) |
| Stale lock older than `24h` (`DEFAULT_CLAIM_TTL_MS`) | Subsequent `acquireResumeClaim()` or `cleanupExpiredClaims()` runs | `statSync().mtimeMs` exceeds `ttlMs`; stale `.lock` unlinked safely (ignoring concurrent delete races) | Disk space reclaimed; future refill windows unaffected | `tests/claim-ledger.test.ts` (`cleans up stale lock files older than ttlMs`) |
| Claims directory unwritable / read-only FS | `fs.mkdirSync(claimsDir, { recursive: true })` throws permission or read-only FS error | Catches FS error cleanly without throwing or crashing the polling loop | `{ acquired: true }` (fail-open so legitimate resumes are not deadlocked) | `src/core/claim-ledger.ts` (`acquireResumeClaim` fail-open guard) |

#### 5.4.3 Sidecar Config Hot-Reload, UI Auth & Offline CLI (`src/plugin/`)

| Current State | Trigger / Event | Expected Wire / FS Action | Resulting State | Test Evidence |
| --- | --- | --- | --- | --- |
| Sidecar running with `ANTIGRAVITY_SIDECAR_UI_TOKEN` | `POST /api/config` with matching `X-Sidecar-Token` header or `?token=` query and valid JSON | Merges partial config, clamps via `validateResumerConfig()`, atomically writes `config.json` & `state.json` (`.tmp` + `renameSync`) | HTTP `200` with effective `ResumerConfig`; applied immediately on next tick | `tests/sidecar-dashboard.test.ts` (`X-Sidecar-Token` & `POST /api/config`) |
| Sidecar running with `ANTIGRAVITY_SIDECAR_UI_TOKEN` | `POST /api/config` or `POST /api/alerts/ack` with missing or wrong `X-Sidecar-Token` | `isAuthorizedSidecarRequest()` rejects before reading body or mutating state (**0** FS writes) | HTTP `401` `{"error":"unauthorized"}`; config and alerts unchanged | `tests/sidecar-dashboard.test.ts` (`enforces X-Sidecar-Token on non-GET endpoints`) |
| Sidecar running | `POST /api/config` with malformed JSON (or payload `> 64 KiB`) | Malformed JSON caught without mutating `config.json`; payloads `> 64 KiB` trigger immediate `req.destroy()` | HTTP `400` `{"error":"Invalid JSON config payload"}` (or socket reset on overflow) | `tests/sidecar-dashboard.test.ts` (`rejects invalid JSON payloads with HTTP 400`) |
| Sidecar running / `config.json` edited externally | Out-of-range fields (e.g. `maxConcurrentResumes: 0`, `checkInterval: 1`) or direct user/Skill edit to `config.json` | `loadResumerConfig()` runs on every tick; `validateResumerConfig()` clamps bounds (`checkInterval >= 5`, `maxConcurrentResumes >= 1`, `resumeStaggerSeconds >= 0`) and falls back to defaults on corrupt JSON | Validated hot-reloaded `ResumerConfig` active with zero sidecar restart | `tests/state-store.test.ts` (bounds clamping, atomic hot-reload, corrupt fallback) |
| `Antigravity.app` closed or sidecar stalled | User or agent runs `agy-resumer status [--json]` | Zero network sockets; reads `state.json` directly from disk and evaluates `isStateStale()` (`age > max(pollInterval * 2.5, 180s)`) | Prints `OFFLINE / STALE` (`"online": false` in `--json`) or graceful missing-state banner | `tests/cli.test.ts` (`handles missing state.json` & live/stale rendering) |

### 5.5 Quantitative Dynamics: Overflow Safety Fuse & Staggered Wave

Figure 5.4 quantifies the App Hub blast-radius envelope ([ADR-005](./adrs/ADR-005-overflow-safety-fuse-and-stagger.md)):

- **Panel A (`halt` vs. `cap`):** Up to `N <= 10` (`maxConcurrentResumes`), both policies dispatch 1:1. At `N = 11..20`, the fail-closed default `overflowPolicy: "halt"` drops sharply to **0 RPCs dispatched** (`OVERFLOW_HALTED`), whereas opt-in `overflowPolicy: "cap"` plateaus at the top `10` newest root chats and records `N - 10` as `skipped_capped`.
- **Panel B (Staggered Wave & HTTP 429 Breaker):** Within an approved wave, each chat acquires its `O_CREAT | O_EXCL` claim lock and dispatches with a `5s` stagger (`resumeStaggerSeconds`). If Chat `#4` encounters HTTP `429` or `RESOURCE_EXHAUSTED`, the circuit breaker trips immediately—aborting Chats `#5..#8` (0 RPCs sent) and re-arming `#4..#8` for the next refill cycle.

![Multi-Chat Hub Overflow Safety Fuse and Staggered Dispatch Wave](./graphs/02-overflow-fuse-and-stagger.svg)

*Figure 5.4 — Overflow Safety Fuse (`halt` vs. `cap`) & Staggered 5s Dispatch Wave with Mid-Batch HTTP 429 Breaker. Pure-vector SVG generated by [generate_graphs.py](./graphs/generate_graphs.py).*

### 5.6 Quantitative Dynamics: Model Resolution Waterfall & Detection Latency

Because Antigravity's local RPCs do not expose transient UI dropdown changes before a prompt is sent, model resolution uses two complementary deterministic pipelines (see [docs/model-detection.md](../model-detection.md)):

- **IDE (`resolveActiveModelId()`):** Evaluates a 5-step priority waterfall (`P1` explicit VS Code config -> `P2` active transcript 16 KB head + 64 KB tail -> `P3` sticky anti-bounce cache -> `P4` quota drop `> 0.0001` -> `P5` 7-tier deterministic cold start skipping disabled models).
- **App Hub (`transcript-resolver.ts`):** Seeks the final `256 KiB` tail of `~/.gemini/antigravity/brain/<cascadeId>/.system_generated/logs/transcript.jsonl`, reverse-scans for `PLANNER_RESPONSE.model` (or `<USER_SETTINGS_CHANGE>`), and maps each root chat to the `"gemini"` or `"3p"` quota pool.
- **Latency Envelope:** Once the first message flushes the transcript to disk (`t = 0s`), event-driven window focus or editor switches synchronize in `~0.5s` (`500ms` debounce), whereas passive background polling synchronizes uniformly within `0-60s` (mean `30s`).

![Active Model Resolution Waterfall and Switch Detection Latency](./graphs/03-model-detection-latency.svg)

*Figure 5.5 — Active Model Resolution Waterfall, App Hub 256 KB Tail Pool Mapping, & Switch Detection Latency. Pure-vector SVG generated by [generate_graphs.py](./graphs/generate_graphs.py).*

### 5.7 Five-Ring Safety & Resilience Control Plane

Figure 5.6 synthesizes how all five defense rings compose around the protected `SendUserCascadeMessage` execution core so that every automated continuation is isolated, justified, bounded, paced, and at-most-once across both hosts.

![Safety & Resilience Control Plane — Five Layered Defense Rings](./diagrams/images/safety-resilience-control-plane.jpg)

*Figure 5.6 — Executive Visual: Five-Ring Safety & Resilience Control Plane protecting at-most-once continuation dispatch. Editable vector companion: [safety-resilience-control-plane.svg](./diagrams/safety-resilience-control-plane.svg) ([D2 source](./diagrams/safety-resilience-control-plane.d2)).*

![Editable Vector Companion — Safety & Resilience Control Plane](./diagrams/safety-resilience-control-plane.svg)

- **Ring 1 (Host Isolation):** `--app_data_dir` process tagging (`antigravity-ide` vs. `antigravity`) and live-PID `hub_*.json` validation keep IDE and App completely isolated.
- **Ring 2 (Interruption Fence):** Excludes subagents, archived chats, clean completions (`NO_TOOL_CALL`, `USER_CANCELED`), and historical zombie `ERROR`s outside the `15m` recency window.
- **Ring 3 (Overflow Safety Fuse):** Fails closed by default (`overflowPolicy: "halt"`, `maxConcurrentResumes: 10`) on anomalous waves, with opt-in `"cap"` truncation.
- **Ring 4 (Stagger & 429 Breaker):** Spaces resumes by `5s` (`resumeStaggerSeconds`) with pre-dispatch idle re-verification and immediate wave abort/re-arm on HTTP `429` / `RESOURCE_EXHAUSTED`.
- **Ring 5 (Atomic Claim Ledger):** Kernel-atomic `O_CREAT | O_EXCL` (`0600`) locks keyed by canonical `computeRefillWindowKey()` guarantee at-most-once dispatch across concurrent IDE + App hosts.

---

## 6. Technology, Deployment & Local Filesystem Topology

All components execute strictly within the developer's local workstation trust boundary on macOS, Linux, or Windows (with macOS `osascript` desktop notifications enabled conditionally when `process.platform === 'darwin'`).

![ArchiMate 3.2 View 04 — Technology & Trust Boundaries](./archimate/04-technology-and-trust-boundaries.svg)

*Figure 6.1 — ArchiMate 3.2 Technology & Trust Boundaries Viewpoint across OS Process Isolation, `127.0.0.1` Loopback, Local Filesystem, and Zero-Egress Perimeter. Source: [04-technology-and-trust-boundaries.puml](./archimate/04-technology-and-trust-boundaries.puml).*

### 6.1 Local Filesystem Contract

| Path | Owner / Access Pattern | Mode / Atomicity | Contents & Operational Role |
| --- | --- | --- | --- |
| `~/.gemini/antigravity-credit-resumer/config.json` | App Sidecar (R/W via Dashboard `POST /api/config`), `/credit-resumer` Skill (R/W), User (R/W) | Atomic `.tmp` + `renameSync` (`writeJsonAtomic`); schema-clamped on every read/write | Tunable `ResumerConfig` (`maxConcurrentResumes`, `overflowPolicy`, `resumeStaggerSeconds`, `checkInterval`, `weeklyCheckIntervalMinutes`, `resumePrompt`, `notificationsEnabled`, `debugLogging`, `modelSelectionMode`). Hot-reloaded every tick. |
| `~/.gemini/antigravity-credit-resumer/state.json` | App Sidecar (W every tick), `agy-resumer` CLI (R), `/credit-resumer` Skill (R) | Atomic `.tmp` + `renameSync` | Live `PluginStateSnapshot` (`version`, `pid`, `hubPid`, `hubPort`, `dashboardUrl`, `operationalState`, `pools`, `armedConversations`, `activeOverflowAlert`, `recentEvents`, `updatedAtMs`). Zero CSRF tokens or secrets. |
| `~/.gemini/antigravity-credit-resumer/claims/<cascadeId>--<windowKey>.lock` | IDE Extension (R/W) + App Sidecar (R/W) | Kernel-atomic `O_CREAT \| O_EXCL` (`flag: 'wx'`), **POSIX `0600`**, `24h` TTL auto-prune | Cross-host deduplication lock JSON (`cascadeId`, `windowKey`, `pid`, `claimedAt`, `claimedAtMs`, `host`). Sanitized filename (`[a-zA-Z0-9._-]`, max 120 chars/segment). |
| `~/.gemini/antigravity-credit-resumer/logs/sidecar.log` | App Sidecar (Append) | Fail-safe append (errors caught) | Timestamped `[INFO]` / `[WARN]` / `[ERROR]` / `[DEBUG]` operational log for the App Sidecar. |
| `~/.gemini/antigravity/daemon/hub_*.json` | `Antigravity.app` Hub (W), App Sidecar (R-only) | Read-only discovery validated with `kill(pid, 0)` | Live Hub PID, `httpPort`, `httpsPort`, and per-session `csrfToken` for zero-shell App Hub discovery. |
| `~/.gemini/antigravity/brain/<cascadeId>/.system_generated/logs/transcript.jsonl` | Antigravity Host (W), IDE & App Core (R-only) | Bounded tail reads (`16 KB + 64 KB` IDE / `256 KB` App) | Root conversation JSONL log used strictly for active model and quota-pool (`gemini`/`3p`) inference. |
| `~/.gemini/config/plugins/antigravity-credit-resumer/` | `make install-app` / Homebrew formula (W), `Antigravity.app` (R/Exec) | Plugin bundle (`plugin.json`, `sidecars/resumer/`, `skills/credit-resumer/`, `cli.js`) | Native `Antigravity.app` plugin installation root supervised via `restart_policy: "always"`. |
| `~/.antigravity-ide/extensions/` | Antigravity IDE / `make install-ide` (W), IDE Reload Guard (R-only) | Respects `.obsolete` exclusion map | Inspected by `detectNewerInstalledVersion()` to surface `"Update Ready on Disk"` or trigger single-shot self-healing restart on fault. |
| `<workspace>/.logs/resumer-debug.log` & `.bak` | IDE Extension (Append + `5 MB` activation rotation) | Fail-safe append (`persistentLogging: true`) | Mirrored IDE Activity & Debug channel logs; auto-rotates to `resumer-debug.log.bak` on activation when `> 5 MB`. |
| `<workspace>/.logs/resumer-history.md` | IDE Extension (Append) | Fail-safe Markdown table with PID column | Persistent multi-window audit trail of initialization, exhaustion, model switches, schema drift, and resumptions. |

---

## 7. Security, Privacy & Cross-Cutting Resilience

Security and privacy are enforced structurally by trust boundaries rather than policy promises. A full STRIDE analysis, trust-boundary breakdown, and cryptographic/permission audit are documented in [Threat Model & Privacy Architecture](./threat-model-and-privacy.md).

Key cross-cutting security invariants verified in v0.9.0:

- **Zero External Network Egress:** Neither the IDE extension, App Sidecar, Dashboard SPA, nor `agy-resumer` CLI imports or dials any external URL, CDN, analytics endpoint, or cloud API.
- **Strict Loopback Pinning (`127.0.0.1`):** Both `postConnectRpc()` and `createDashboardServer()` hard-bind to `127.0.0.1` (never `0.0.0.0` or `::`), eliminating LAN exposure.
- **Scoped Self-Signed TLS Acceptance:** `rejectUnauthorized: false` is confined strictly to loopback `127.0.0.1` Connect-RPC calls against the local Antigravity language server certificate.
- **Minimal Privilege & Input Hardening:** Claim locks use `0600` (`O_CREAT | O_EXCL`); non-`GET` sidecar routes enforce `X-Sidecar-Token` / `?token=` against `ANTIGRAVITY_SIDECAR_UI_TOKEN` (`HTTP 401` on mismatch); `POST /api/config` enforces a hard `64 KiB` body cap and strict type/range clamping; `dashboard-html.ts` HTML-escapes every dynamic field; `sendMacNotification()` strips quotes/backslashes and truncates strings before invoking `execFile('osascript', ...)` (zero shell interpolation).

### 7.1 Architecture Decision Record (ADR) Summary Matrix

| ADR | Decision | Key Quantitative / Structural Invariant |
| --- | --- | --- |
| [ADR-001](./adrs/ADR-001-local-connect-rpc-discovery.md) | Local Connect-RPC Discovery & Host Discrimination | `--app_data_dir` (`antigravity-ide` vs. `antigravity`) + `hub_*.json` + `kill(pid, 0)` liveness + `127.0.0.1` HTTPS->HTTP fallback |
| [ADR-002](./adrs/ADR-002-dual-host-shared-core.md) | Dual-Host Architecture & Shared Pure-Node Core | Pure-Node `src/core/` (zero `vscode` imports) compiled to 3 isolated `esbuild` bundles; `auto` mode IDE-only in v0.9.0 |
| [ADR-003](./adrs/ADR-003-dual-window-quota-and-adaptive-polling.md) | Dual-Window Quota Fusion & Adaptive Polling | `min(5h, weekly)`, Proto3 `0.0` normalization, `+10pp` partial-refill trigger, `60s -> 30m -> T-60m` adaptive cadence |
| [ADR-004](./adrs/ADR-004-interruption-scoped-eligibility-fence.md) | Interruption-Scoped Eligibility Fence | Root-only (no subagents/archived), explicit `NO_TOOL_CALL`/`USER_CANCELED`/`STOPPED` block, `15m` error recency fence, pre-dispatch idle recheck |
| [ADR-005](./adrs/ADR-005-overflow-safety-fuse-and-stagger.md) | Overflow Safety Fuse & Staggered Batch Dispatch | `maxConcurrentResumes = 10`, fail-closed `overflowPolicy = "halt"` (or `"cap"`), `5s` stagger, mid-batch HTTP 429 abort & re-arm |
| [ADR-006](./adrs/ADR-006-cross-host-claim-ledger.md) | Cross-Host Atomic Claim Ledger & Unified Window Key | Single `computeRefillWindowKey(fiveHourResetTime, nowMs)` across IDE & App Hub + `O_CREAT \| O_EXCL` (`0600`) + `24h` TTL |
| [ADR-007](./adrs/ADR-007-schema-drift-and-self-healing-reload.md) | Schema-Drift vs. API-Dark & Self-Healing Reload Guard | Transient empty catalog -> `API_DARK`; HTTP `400`/`404`/`501` or schema break -> `SCHEMA_DRIFT`; single-shot IDE host auto-restart on fault |
| [ADR-008](./adrs/ADR-008-local-sidecar-dashboard-and-file-cli.md) | Local Sidecar Dashboard, Atomic State Store & File CLI | Loopback single-file SPA, `64 KiB` `POST /api/config` cap, atomic `tmp + rename`, zero-socket `agy-resumer` CLI with `isStateStale()` |
| [ADR-009](./adrs/ADR-009-native-sidecar-ui-protocol-and-platform-boundaries.md) | Native Antigravity App Sidecar UI Protocol & Platform Boundaries | `ui_config.views` (`AUX_PANE` toolbar + `SIDEBAR`), `ANTIGRAVITY_SIDECAR_WEB_PORT`, `/preload.js`, `X-Sidecar-Token` `401`, live `setTabTitle`, static `assets/logo.svg` boundary |

### 7.2 Layer 5 Executable Contracts & Architecture Fitness Functions

To guarantee zero architecture-to-code drift across releases, key runtime boundaries are codified as machine-checked contracts and automated fitness functions:

- **Executable JSON Schema Contracts ([`docs/architecture/contracts/`](./contracts/))**:
  - [`config.schema.json`](./contracts/config.schema.json) — Validates `ResumerConfig` bounds and enum invariants (`overflowPolicy`, `maxConcurrentResumes >= 1`, `checkInterval >= 5`, `weeklyCheckIntervalMinutes >= 1`, `resumeStaggerSeconds >= 0`).
  - [`state.schema.json`](./contracts/state.schema.json) — Validates `PluginStateSnapshot` (`state.json`) structure, operational states, dual pools, armed queue, overflow alerts, and secret-free output guarantees.
  - [`sidecar.schema.json`](./contracts/sidecar.schema.json) — Validates `plugin/sidecars/resumer/sidecar.json` (`has_web_ui`, `restart_policy`, `ui_config.views` entrypoints).
- **Automated Drift & Parity Fitness Gates**:
  - [`scripts/verify_architecture_drift.py`](../../scripts/verify_architecture_drift.py) (tested by `tests/test_architecture_drift.py` and executed via `make docs-check`) enforces MADR 4.0 ADR sections (`Re-Check / Invalidation Triggers`), ArchiMate 3.2 XML integrity & code-path traceability, JSON Schema contract alignment, SVG `<foreignObject>` absence, relative-link validity, zero `U+2194` arrows, zero workstation path or RFC 1918 leaks, and live status-summary parity.
  - [`scripts/generate_status_summary.py`](../../scripts/generate_status_summary.py) deterministically generates and verifies [`docs/architecture/status-summary.md`](./status-summary.md) (`--check` fails CI if module, ADR, contract, diagram, or test counts drift).
  - `tests/architecture-contracts.test.ts` validates live TypeScript outputs (`loadResumerConfig`, `HubResumerEngine.getStateSnapshot`, `sidecar.json`) directly against the Layer 5 JSON Schemas inside Vitest.

---

## 8. Implementation, Distribution & Roadmap (Plateau 1 -> Plateau 2)

Figure 8.1 documents the ArchiMate 3.2 Implementation & Migration trajectory from **Plateau 1 (Verified v0.9.0)** through the identified capability gap to **Plateau 2 (Target v1.0+)**.

![ArchiMate 3.2 View 05 — Implementation & Migration Roadmap](./archimate/05-implementation-and-migration.svg)

*Figure 8.1 — ArchiMate 3.2 Implementation & Migration Viewpoint (Plateau 1 v0.9.0 -> Transition Gap -> Plateau 2 Target). Source: [05-implementation-and-migration.puml](./archimate/05-implementation-and-migration.puml).*

### 8.1 Plateau 1 — Verified v0.9.0 Distribution & Publishing Channels

| Channel | Artifact / Command | Target Audience & Scope |
| --- | --- | --- |
| **IDE `.vsix` Package & Open VSX** | `make package` / `make publish TOKEN=<ovsx>` | Antigravity IDE / VS Code extension (`antigravity-credit-resumer-0.9.0.vsix`); `.vscodeignore` excludes `docs/architecture/**`, `docs/dist/**`, `plugin/**`, and `dist/plugin/**` to keep the `.vsix` minimal. |
| **Native Antigravity App Plugin** | `make build-plugin` / `make install-app` | Installs `plugin.json`, `sidecars/resumer/`, `skills/credit-resumer/SKILL.md`, and `cli.js` into `~/.gemini/config/plugins/antigravity-credit-resumer/`. |
| **Dual-Host Release Tarball & Homebrew Tap** | `make package-bundle` / `scripts/generate-brew-formula.js` | Bundles both `.vsix` and `antigravity-plugin/` into `dist/antigravity-credit-resumer-0.9.0.tar.gz` for one-command Homebrew dual-host installation. |
| **Git Airlock Public Mirror (`./publish/`)** | `make sync` / `make push-github` | Mirrors clean production `src/`, `plugin/`, `scripts/`, and `docs/` into `./publish/`, gated by an automated fail-closed privacy scan and clean `npm run compile` verification before public push. |

### 8.2 Plateau 2 — Planned Target Architecture (v1.0+)

Two explicit capability gaps separate Plateau 1 (`v0.9.0`) from Plateau 2 (`v1.0+`):

1. **WP2 — Credit Exhaustion Watchdog Flight Recorder (`add-credit-exhaustion-watchdog`):** A local ring-buffer flight recorder capturing pre-depletion quota burn slope, anonymized RPC timing metadata, and interruption snapshots for offline root-cause diagnostics without breaking zero-egress compliance.
2. **WP3 — App-Hub Cross-Pool Auto-Model Failover:** Extending `HubResumerEngine` to support `modelSelectionMode: "auto"` with cross-pool fallback (`gemini` <-> `3p`), full Overflow Safety Fuse parity, and Dashboard UI control—eliminating the current v0.9.0 IDE-vs-App feature asymmetry.

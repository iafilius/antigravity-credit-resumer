# Architecture Overview

**Antigravity Credit Auto-Resumer (v0.9.0)** is a zero-cloud, local-first automation system built from a single shared pure-Node core (`src/core/`) that powers both the **Antigravity IDE / VS Code Extension (`.vsix`)** and the native **Antigravity App Plugin** (persistent Sidecar, loopback HTML Dashboard, read-only `agy-resumer` CLI, and `/credit-resumer` Skill).

> This document is the concise executive bridge to the full Principal-Architect documentation suite under [`docs/architecture/`](./architecture/README.md).

![Dual-Host System Architecture](./architecture/diagrams/images/hero-dual-host-architecture.jpg)

*Editable vector blueprint: [`hero-dual-host-architecture.svg`](./architecture/diagrams/hero-dual-host-architecture.svg) | Source: [`hero-dual-host-architecture.d2`](./architecture/diagrams/hero-dual-host-architecture.d2).*

---

## v0.9.0 Dual-Host Architecture Summary

### 1. Shared Core & Strict Host Isolation (`src/core/`)

All local Connect-RPC discovery, dual-window quota monitoring, transcript inspection, Hub multi-chat orchestration, atomic state persistence, and cross-host claim locking live in VS Code-free TypeScript modules under `src/core/`:

- **Antigravity IDE Adapter (`src/extension.ts`, `src/auto-resumer.ts`)**: Binds per-window `agy --hub` processes via Tier 1 (`google.google-antigravity` in-process exports) or Tier 2 OS discovery (`ps`/`wmic`, CLI `--csrf_token` or `ANTIGRAVITY_SERVER_CSRF_TOKEN` environment inspection, `lsof`/`netstat`), strictly excluding `hostKind === 'app'` processes. Cached processes are survival-checked via `process.kill(pid, 0)` (evicting only on `ESRCH`, never `EPERM`), and full OS process rescans run only on cache miss or every **10th tick** (`tickCount % 10 === 0`).
- **Antigravity App Native Plugin (`src/plugin/sidecar-main.ts`, `src/plugin/dashboard-html.ts`, `src/core/hub-resumer-engine.ts`)**: Runs as a managed Node.js sidecar (`restart_policy: "always"`) discovering `Antigravity.app`'s single global Hub via injected env vars (enriching `hubPid` from `~/.gemini/antigravity/daemon/hub_<port>.json`) or `hub_<pid>.json` files. Tracks multiple concurrent projects independently across the **`gemini`** and **`3p`** quota pools, registers native `ui_config.views` (`SIDECAR_UI_ENTRYPOINT_AUX_PANE` with `show_in_toolbar: true` at `/` + `SIDECAR_UI_ENTRYPOINT_SIDEBAR` at `/?view=sidebar`), binds strictly to `127.0.0.1` on `ANTIGRAVITY_SIDECAR_WEB_PORT`, serves `/preload.js` for host CSS theme sync and live `window.sidecar.ui.setTabTitle(...)` updates, enforces `X-Sidecar-Token` (`HTTP 401`) on mutating `POST` routes, and persists snapshots to `~/.gemini/antigravity-credit-resumer/state.json` for offline `agy-resumer status` queries ([ADR-009](./architecture/adrs/ADR-009-native-sidecar-ui-protocol-and-platform-boundaries.md)).

### 2. Dual-Window Quota Fusion & Adaptive Polling

- Queries `POST /exa.language_server_pb.LanguageServerService/GetUserStatus` and selectively fuses `POST /exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary` to separate **5-hour (`5h`)** rolling buckets from **7-day (`weekly`)** caps.
- Normalizes Proto3 omitted `0.0` floats on metered quotas (`normalizeModelQuota()`) so exhausted buckets never read as unlimited (`100%`).
- Transitions to `WEEKLY_LIMIT` under 7-day caps, throttling background checks to `weeklyCheckIntervalMinutes` (default `30m`) while unthrottling automatically on window focus (IDE) and inside the final reset window to catch early budget renewals.
- Evaluates pre-mutation tick deltas (`+10%` jump, `5h` bucket refill with `weekly > 5%`, or `>= 90%`) so partial refills bounded by a lower weekly tail still trigger resumption cleanly.

### 3. Safety Controls & Cross-Host Deduplication

- **Interruption-Scoped Eligibility Fence**: Arms and resumes only conversations interrupted by depletion (`EXECUTOR_TERMINATION_REASON_ERROR` or recently `RUNNING` / `notFullyIdle` / `hasRunningSubagents`), suppressing finished idle chats (`NO_TOOL_CALL`, `USER_CANCELED`, `STOPPED`) and historical zombie errors via a recency fence.
- **Overflow Safety Fuse & Staggered Dispatch (App Hub)**: Enforces `maxConcurrentResumes` (default `10`), fail-closed `overflowPolicy: "halt"` (default) or `"cap"`, and `resumeStaggerSeconds` (default `5s`), aborting and re-arming remaining candidates immediately if HTTP `429` / `RESOURCE_EXHAUSTED` occurs mid-batch.
- **Cross-Host Atomic Claim Ledger (`src/core/claim-ledger.ts`)**: Both IDE and App Sidecar acquire `O_CREAT | O_EXCL` (`0600`) locks in `~/.gemini/antigravity-credit-resumer/claims/` using the unified `computeRefillWindowKey(fiveHourResetTime, nowMs)` invariant, guaranteeing at-most-once resumption even when both hosts observe the same workspace simultaneously.
- **Schema-Drift Guard & Self-Healing Reload**: Separates transient outages (`API_DARK`) from genuine upstream RPC contract changes (`SCHEMA_DRIFT`), and automatically restarts the IDE Extension Host once if a newer version is installed on disk while stuck in `API_DARK` or `SCHEMA_DRIFT`.

---

## Solution Architecture Suite Navigation

| Document / Artifact | Description |
| --- | --- |
| **[Solution Architecture (arc42 / ISO 42010)](./architecture/solution-architecture.md)** | Complete Tier-L v0.9.0 Solution Architecture embedding ArchiMate views, C4 Context & Containers, Native Sidecar UI protocol, Day-2 state-transition matrices, behavioral state machines, sequence flows, quantitative graphs, and hero visuals |
| **[Architecture Hub (`docs/architecture/README.md`)](./architecture/README.md)** | Index of viewpoints, C4/D2 diagrams, graphs, ADRs (`ADR-001`..`ADR-009`), executable contracts, `make docs-check` / `verify_architecture_drift.py` gates, and reproducible `make docs` A4 PDF generation |
| **[Live Status Summary (`docs/architecture/status-summary.md`)](./architecture/status-summary.md)** | Deterministically generated repository inventory verified by `scripts/generate_status_summary.py --check` |
| **[Executable Contracts (`docs/architecture/contracts/`)](./architecture/contracts/)** | JSON Schema Draft 2020-12 contracts (`config.schema.json`, `state.schema.json`, `sidecar.schema.json`) enforced by Vitest and `scripts/verify_architecture_drift.py` |
| **[ArchiMate 3.2 Model (`model.archimate.xml`)](./architecture/archimate/model.archimate.xml)** | Single-source ArchiMate 3.2 Open Exchange Format model plus five rendered viewpoints: [01 Motivation](./architecture/archimate/01-motivation-and-value.svg), [02 Dual-Host Layered](./architecture/archimate/02-dual-host-layered-overview.svg), [03 Application Cooperation](./architecture/archimate/03-application-cooperation.svg), [04 Technology & Trust](./architecture/archimate/04-technology-and-trust-boundaries.svg), [05 Implementation & Migration](./architecture/archimate/05-implementation-and-migration.svg) |
| **[Architecture Decision Records (`docs/architecture/adrs/`)](./architecture/adrs/README.md)** | Nine traceable MADR 4.0 ADRs (`ADR-001` through `ADR-009`) linking design rationale and invalidation triggers directly to `src/`, `plugin/`, and Vitest suites |
| **[Threat Model & Privacy](./architecture/threat-model-and-privacy.md)** | Local trust boundaries, STRIDE threat analysis, loopback/CSRF security posture, and zero-cloud data inventory |
| **[Model Detection & Pool Classification](./model-detection.md)** | Deep dive into the IDE 5-step `resolveActiveModelId()` waterfall (plus 7-tier cold start), App Hub 256 KB transcript dual-pool resolver, and test coverage |
| **[Operations & Troubleshooting Runbook](./operations-and-troubleshooting.md)** | Dual-host installation, loopback HTTP API, `agy-resumer` CLI, exact log/state contracts, incident triage (`API_DARK`, `SCHEMA_DRIFT`, `OVERFLOW_HALTED`, `WEEKLY_LIMIT`), and sleep/wake guidance |

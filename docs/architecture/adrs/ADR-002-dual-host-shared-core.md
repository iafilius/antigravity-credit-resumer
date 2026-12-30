# ADR-002: Dual-Host Architecture & Shared Pure-Node Core

**Status:** Accepted

- **Date**: 2026-12-27
- **Deciders**: Solution Architecture
- **Applies To**: Entire Repository (`src/core/`, `src/extension.ts`, `src/auto-resumer.ts`, `src/plugin/`, `plugin/`, `esbuild.js`)
- **Related ADRs**: [ADR-001](./ADR-001-local-connect-rpc-discovery.md), [ADR-005](./ADR-005-overflow-safety-fuse-and-stagger.md), [ADR-006](./ADR-006-cross-host-claim-ledger.md), [ADR-008](./ADR-008-local-sidecar-dashboard-and-file-cli.md), [ADR-009](./ADR-009-native-sidecar-ui-protocol-and-platform-boundaries.md)

## Context and Problem Statement

Originally built as a VS Code / Antigravity IDE extension (`antigravity-credit-resumer` v0.1-v0.8), the project needed to support **Antigravity App (`Antigravity.app`)**, which runs as a standalone Electron desktop application with a native plugin system (`plugin.json`, persistent background `sidecars`, `skills`, and an embedded WebView pane) and does **not** load VS Code extensions or provide the `vscode` runtime API.

Maintaining two separate repositories or duplicating process discovery, dual-window quota parsing, schema-drift validation, and cross-host deduplication logic would inevitably lead to behavioral drift and regressions whenever upstream Antigravity protocols evolve. At the same time, the two hosts have genuinely different operational topologies:

- **Antigravity IDE** is window-scoped: each open IDE window activates its own Extension Host instance targeting one workspace, with a rich VS Code status bar, markdown tooltips, Output Channels, and `.logs/` workspace files.
- **Antigravity App** is hub-scoped: one persistent Node.js sidecar oversees all workspaces and conversations inside the Antigravity Hub simultaneously, serving an embedded HTTP Dashboard UI, writing `state.json` for the `agy-resumer` CLI and `/credit-resumer` skill, and requiring multi-chat safety controls.

## Decision Drivers

- **Single Source of Truth for Protocol & Safety Invariants**: Share Connect-RPC discovery, dual-window quota fusion, schema-drift validation, atomic storage, and claim locking across both hosts with zero copy-paste drift.
- **Strict Zero-`vscode` Core Boundary**: Ensure sidecar and CLI bundles run cleanly on stock Node.js 18+ with zero VS Code runtime coupling and zero external runtime npm dependencies.
- **Fast, Deterministic Automated Testing**: Keep core state machines and protocol parsers unit-testable in milliseconds under Vitest without booting Electron or VS Code Extension Host.
- **Native Host UX Fidelity**: Deliver idiomatic UX in each host (VS Code StatusBar & Output Channels in IDE; native Sidecar WebView, CLI, and Agent Skill in Antigravity App).
- **Transparent Capability Boundaries**: Document host-specific feature differences (such as IDE-only `modelSelectionMode: "auto"` in v0.9.0) explicitly rather than simulating incomplete behavior.

## Considered Options

1. **Single Monorepo + Pure-Node `src/core/` + Dual Host Adapters (Selected)** — Enforce a Hexagonal / Ports-and-Adapters boundary compiling three standalone bundles (`dist/extension.js`, `dist/plugin/sidecar.js`, `dist/plugin/cli.js`) via `esbuild.js`.
2. **Separate Repositories (`ide-resumer` + `app-resumer`)** — Maintain independent codebases and release pipelines per host.
3. **Always-On Standalone OS Daemon (`launchd`/`systemd`) Serving Both Hosts** — Run a single user-installed background daemon queried by both IDE and App.
4. **Shim `vscode` API Inside Sidecar** — Reuse the VS Code extension entry point in `Antigravity.app` by polyfilling `vscode.workspace` and `vscode.window`.

| Option | Code Reuse | Runtime Coupling | Packaging Simplicity | Host UX Fidelity | Decision |
| --- | --- | --- | --- | --- | --- |
| **Single Monorepo + Pure-Node `src/core/` + Dual Adapters (Chosen)** | High — discovery, quota fusion, claim ledger, and types shared 100% | Zero `vscode` leakage into sidecar/CLI | High — single `esbuild.js` produces 3 self-contained bundles | High — native StatusBar in IDE; native Sidecar WebView + CLI + Skill in App | **Selected** |
| Separate Repositories (`ide-resumer` + `app-resumer`) | Low — copy-paste drift on RPC schemas and quota math | None | Medium — double CI, double release cadence | High | Rejected |
| Always-On Standalone OS Daemon (`launchd`/`systemd`) Serving Both Hosts | High | Low | Low — requires user daemon install, lacks native VS Code StatusBar & App WebView lifecycle management | Medium | Rejected |
| Shim `vscode` API inside Sidecar | Medium | High — brittle mocks of `vscode.workspace` / `vscode.window` in production | Medium | Low | Rejected |

## Decision Outcome

Establish a **Dual-Host Hexagonal / Ports-and-Adapters Architecture** inside a single TypeScript monorepo with a strict dependency boundary between a zero-`vscode` shared core (`src/core/`) and two thin host adapters compiled into three standalone bundles by `esbuild.js`:

1. **Shared Pure-Node Core (`src/core/`)**:
   - Contains strictly platform-standard Node.js modules (`fs`, `path`, `os`, `http`, `https`, `child_process`) with **zero `vscode` imports** and **zero runtime npm dependencies**:
     - `src/core/types.ts` — Shared contracts (`DetectedProcess`, `UserCreditsStatus`, `ResumerConfig`, `PluginStateSnapshot`, `OverflowAlert`, `HubResumeEvent`).
     - `src/core/process-detector.ts` — Local Connect-RPC transport, OS process/port discovery, `hub_*.json` discovery, and host discrimination.
     - `src/core/credit-monitor.ts` — `GetUserStatus` + `RetrieveUserQuotaSummary` fusion, Proto3 zero-float handling, and schema-drift validation.
     - `src/core/claim-ledger.ts` — Cross-host atomic `wx` claim locks and canonical `computeRefillWindowKey`.
     - `src/core/state-store.ts` — Atomic `config.json` / `state.json` persistence and strict validation.
     - `src/core/transcript-resolver.ts` — Disk-based root conversation model and quota-pool (`gemini` / `3p`) resolution from `transcript.jsonl`.
     - `src/core/hub-resumer-engine.ts` — Deterministic, dependency-injected multi-chat state machine for Hub quota pools, eligibility fencing, overflow safety fuse, and staggered dispatch.

2. **Host Adapter 1 — Antigravity IDE / VS Code Extension**:
   - Modules: `src/extension.ts`, `src/auto-resumer.ts`, `src/file-logger.ts`, `src/developer-updater.ts`, plus thin compatibility re-exports (`src/process-detector.ts`, `src/credit-monitor.ts`).
   - Artifact: `dist/extension.js` (`external: ["vscode"]`), packaged as `.vsix` for Antigravity IDE / Open VSX.

3. **Host Adapter 2 — Antigravity App Native Plugin & CLI**:
   - Modules: `src/plugin/sidecar-main.ts`, `src/plugin/dashboard-html.ts`, `src/plugin/cli.ts`, plus manifests under `plugin/` (`plugin/plugin.json`, `plugin/sidecars/resumer/sidecar.json`, `plugin/skills/credit-resumer/SKILL.md`).
   - Artifacts: `dist/plugin/sidecar.js` and `dist/plugin/cli.js` (Node 18 CJS bundles, zero external runtime modules), distributed via Homebrew tap and plugin directory installation (`~/.gemini/config/plugins/antigravity-credit-resumer/`).

4. **Documented v0.9.0 Capability Asymmetry (Model Selection Mode)**:
   - `modelSelectionMode: "auto"` (automatic fallback to an alternate model with remaining quota, preferring same-family candidates then highest remaining fraction) is **implemented in the IDE adapter (`src/auto-resumer.ts`)** in v0.9.0.
   - `HubResumerEngine` (`src/core/hub-resumer-engine.ts`) **operates exclusively in `stick` mode in v0.9.0**: it tracks the two upstream quota pools (`gemini` and `3p`), arms interrupted root conversations per pool, and resumes each conversation using its own resolved `modelId` when that pool refills. Cross-model switching inside `HubResumerEngine` is explicitly deferred as a tracked future enhancement rather than partially simulated.

## Consequences

### Positive

- **Single Source of Truth for Protocol & Safety Logic**: Fixes to Connect-RPC transport, Proto3 `0.0` normalization, schema-drift validation, and cross-host claim locks propagate automatically to both IDE and App Hub builds.
- **Fast, Deterministic Testing**: Pure-Node core modules (especially `HubResumerEngine` via `HubResumerDeps`) run under Vitest in milliseconds without launching Electron or VS Code Extension Host.
- **Zero Runtime Dependencies**: All three `esbuild` bundles (`dist/extension.js`, `dist/plugin/sidecar.js`, `dist/plugin/cli.js`) require only Node.js 18+ builtins, simplifying Homebrew, VSIX, and native plugin distribution.

### Negative

- **Dual State-Machine Maintenance**: `AutoResumer` (`src/auto-resumer.ts`, single-workspace IDE state machine) and `HubResumerEngine` (`src/core/hub-resumer-engine.ts`, multi-chat Hub pool state machine) remain distinct engines whose shared invariants (thresholds, refill detection, claim keys) must be kept aligned through unit tests and ADRs.
- **Feature Asymmetry in v0.9.0**: Users expecting `modelSelectionMode: "auto"` automatic model switching inside `Antigravity.app` will observe `stick` behavior until Hub-level auto-model switching is implemented in a future release.

### Guardrails

- Files inside `src/core/` and `src/plugin/` MUST NEVER import `vscode` (enforced structurally by `esbuild.js`, where only `dist/extension.js` declares `external: ["vscode"]`).
- `.vscodeignore` MUST exclude `plugin/**`, `dist/plugin/**`, `docs/architecture/**`, and `docs/dist/**` so the IDE `.vsix` bundle stays lean while `./publish/` mirrors the complete dual-host distribution.
- Documentation (`README.md`, `solution-architecture.md`, `ADR-002`, `ADR-008`) MUST state the `modelSelectionMode: "auto"` IDE-only boundary transparently until Hub support ships.

## Re-Check / Invalidation Triggers

Revisit this decision if any of the following measurable events occur:

- **Host Convergence**: Antigravity deprecates either the VS Code Extension Host surface or the standalone App Sidecar plugin model in favor of a single unified plugin runtime.
- **Hub Cross-Model Auto-Switching Implementation**: Adding `modelSelectionMode: "auto"` to `HubResumerEngine` requires extracting the model-selection fallback policy from `src/auto-resumer.ts` into `src/core/` and updating this ADR plus [ADR-008](./ADR-008-local-sidecar-dashboard-and-file-cli.md).
- **State-Machine Drift Regressions**: Behavioral divergence between `AutoResumer` and `HubResumerEngine` causes >1 bug across releases, signaling that refill/eligibility state logic should be consolidated into a single shared state machine in `src/core/`.
- **Zero-Dependency Constraint Exceeded**: A future requirement (such as official SDK adoption or encrypted local storage) necessitates runtime npm or native dependencies incompatible with self-contained zero-dependency CJS bundles.

## Verification & Traceability

- **Source Modules & Build**:
  - `esbuild.js` (3-target bundle configuration: `dist/extension.js`, `dist/plugin/sidecar.js`, `dist/plugin/cli.js`)
  - `src/core/` (`types.ts`, `process-detector.ts`, `credit-monitor.ts`, `claim-ledger.ts`, `state-store.ts`, `transcript-resolver.ts`, `hub-resumer-engine.ts`)
  - `src/extension.ts`, `src/auto-resumer.ts` (IDE adapter + `modelSelectionMode: "auto"` implementation)
  - `src/plugin/sidecar-main.ts`, `src/plugin/dashboard-html.ts`, `src/plugin/cli.ts`, `plugin/plugin.json`, `plugin/sidecars/resumer/sidecar.json`
- **Automated Tests**:
  - `npm run compile` (`tsc --noEmit && node esbuild.js` verifies zero `vscode` imports in `sidecar.js` and `cli.js`)
  - `tests/auto-resumer.test.ts` (IDE adapter including `modelSelectionMode: "auto"` switching)
  - `tests/hub-resumer-engine.test.ts` (App Hub engine in `stick` mode across `gemini` and `3p` pools)

# Architecture Decision Records (ADRs)

This directory captures the foundational architectural decisions behind **Antigravity Credit Auto-Resumer (v0.9.0)**—covering both the per-window **Antigravity IDE / VS Code Extension** and the persistent **Antigravity App Native Plugin** (Sidecar, Native Sidecar Web UI, Atomic State Store, File-Backed CLI, and `/credit-resumer` Skill).

Each record follows strict **MADR 4.0** structure documenting Status, Context and Problem Statement, Decision Drivers, Considered Options, Decision Outcome, Consequences (Positive, Negative, and Guardrails), Re-Check / Invalidation Triggers, and Verification & Traceability back to real source modules and automated test suites.

## ADR Index

| ID | Title | Status | Scope | Primary Modules |
| --- | --- | --- | --- | --- |
| [ADR-001](./ADR-001-local-connect-rpc-discovery.md) | Local Connect-RPC Discovery & Host Discrimination | Accepted | IDE + App Hub | `src/core/process-detector.ts`, `src/extension.ts`, `src/plugin/sidecar-main.ts` |
| [ADR-002](./ADR-002-dual-host-shared-core.md) | Dual-Host Architecture & Shared Pure-Node Core | Accepted | IDE + App Hub | `src/core/`, `src/extension.ts`, `src/plugin/`, `plugin/`, `esbuild.js` |
| [ADR-003](./ADR-003-dual-window-quota-and-adaptive-polling.md) | Dual-Window Quota Fusion & Adaptive Polling | Accepted | IDE + App Hub | `src/core/credit-monitor.ts`, `src/core/hub-resumer-engine.ts`, `src/auto-resumer.ts` |
| [ADR-004](./ADR-004-interruption-scoped-eligibility-fence.md) | Interruption-Scoped Eligibility Fence & Thundering-Herd Blocker | Accepted | IDE + App Hub | `src/auto-resumer.ts`, `src/core/hub-resumer-engine.ts`, `src/core/transcript-resolver.ts` |
| [ADR-005](./ADR-005-overflow-safety-fuse-and-stagger.md) | Overflow Safety Fuse & Staggered Batch Dispatch | Accepted | App Hub | `src/core/hub-resumer-engine.ts`, `src/core/state-store.ts`, `src/plugin/sidecar-main.ts` |
| [ADR-006](./ADR-006-cross-host-claim-ledger.md) | Cross-Host Atomic Claim Ledger & Unified Refill Window Key | Accepted | IDE + App Hub | `src/core/claim-ledger.ts`, `src/auto-resumer.ts`, `src/core/hub-resumer-engine.ts` |
| [ADR-007](./ADR-007-schema-drift-and-self-healing-reload.md) | Schema-Drift vs. API-Dark Classification & Self-Healing Reload Guard | Accepted | IDE + App Hub | `src/core/credit-monitor.ts`, `src/auto-resumer.ts`, `src/extension.ts`, `src/plugin/sidecar-main.ts` |
| [ADR-008](./ADR-008-local-sidecar-dashboard-and-file-cli.md) | Atomic State & Config Store, Zero-Network File-Backed CLI, & Agent Skill | Accepted | App Hub + CLI | `src/core/state-store.ts`, `src/plugin/cli.ts`, `plugin/skills/credit-resumer/SKILL.md` |
| [ADR-009](./ADR-009-native-sidecar-ui-protocol-and-platform-boundaries.md) | Native Antigravity App Sidecar UI Protocol & Platform Boundaries | Accepted | App Sidecar UI | `plugin/plugin.json`, `plugin/sidecars/resumer/sidecar.json`, `src/plugin/sidecar-main.ts`, `src/plugin/dashboard-html.ts` |

## Cross-Cutting Architectural Themes

- **Zero-Cloud Privacy & Authenticated Local-Only Transport**: [ADR-001](./ADR-001-local-connect-rpc-discovery.md), [ADR-008](./ADR-008-local-sidecar-dashboard-and-file-cli.md), and [ADR-009](./ADR-009-native-sidecar-ui-protocol-and-platform-boundaries.md) enforce strict `127.0.0.1` loopback communication, `X-Sidecar-Token` authentication on mutating sidecar UI routes, and atomic local filesystem persistence under `~/.gemini/antigravity-credit-resumer/`, with zero external network egress.
- **Dual-Host Safety & Deduplication**: [ADR-002](./ADR-002-dual-host-shared-core.md) and [ADR-006](./ADR-006-cross-host-claim-ledger.md) allow `Antigravity IDE` and `Antigravity.app` to run side-by-side without duplicating resume prompts, using a unified `computeRefillWindowKey(fiveHourResetTime, nowMs)` lock-key invariant.
- **Blast-Radius Control**: [ADR-004](./ADR-004-interruption-scoped-eligibility-fence.md) and [ADR-005](./ADR-005-overflow-safety-fuse-and-stagger.md) prevent thundering-herd resumes of finished chats and bound multi-chat bursts via a configurable fail-closed circuit breaker (`overflowPolicy: "halt"` / `"cap"`) and staggered dispatch.
- **Resilience Under Upstream Evolution**: [ADR-003](./ADR-003-dual-window-quota-and-adaptive-polling.md) and [ADR-007](./ADR-007-schema-drift-and-self-healing-reload.md) handle dual-window (`5h` + `weekly`) quota limits, Proto3 zero-float omission, transient WAN outages, upstream RPC schema changes, and stale Extension Host memory images.
- **Transparent Platform & Capability Boundaries**: [ADR-002](./ADR-002-dual-host-shared-core.md) and [ADR-008](./ADR-008-local-sidecar-dashboard-and-file-cli.md) explicitly document that `modelSelectionMode: "auto"` cross-model switching is currently implemented in the IDE extension adapter while `HubResumerEngine` operates in `stick` mode in v0.9.0; [ADR-009](./ADR-009-native-sidecar-ui-protocol-and-platform-boundaries.md) documents Antigravity v2.43.1's static SVG icon boundary and live `setTabTitle` mitigation.

## Lifecycle & Governance

- **Superseding Decisions & Re-Check Triggers**: Existing accepted ADRs are immutable once published unless refined for format or factual drift. Every ADR declares explicit `Re-Check / Invalidation Triggers` specifying measurable events that warrant revisiting or superseding the decision with a new ADR (`Supersedes: ADR-XXX`).
- **Documentation Sync**: Every ADR is validated against the live TypeScript implementation in `src/` and unit/integration tests in `tests/`. See the parent [Solution Architecture Documentation](../README.md) for ArchiMate 3.2 viewpoints, behavioral diagrams, quantitative graphs, and the Threat Model.

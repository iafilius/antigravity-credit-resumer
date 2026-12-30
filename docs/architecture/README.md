![Antigravity Credit Auto-Resumer](./assets/hero_banner.svg)

# Antigravity Credit Auto-Resumer — Solution Architecture Hub

**Version:** v0.9.0 | **Methodology:** ISO/IEC/IEEE 42010, arc42, C4, ArchiMate 3.2, MADR 4.0, STRIDE | **Architecture Style:** Local-First Dual-Host Shared Core

This hub indexes the complete, offline-reproducible Tier-L Docs-as-Code architecture suite for **Antigravity Credit Auto-Resumer (`v0.9.0`)**. Every viewpoint, C4 container diagram, behavioral state machine, quantitative engineering graph, executable JSON Schema contract, and Architecture Decision Record (`ADR-001` through `ADR-009`) is continuously verified against the live TypeScript implementation in `src/` and `plugin/` by [`scripts/verify_architecture_drift.py`](../../scripts/verify_architecture_drift.py) and [`scripts/generate_status_summary.py --check`](../../scripts/generate_status_summary.py).

---

## Core Architecture Documents & Executable Contracts

| Artifact | Audience | Purpose |
| --- | --- | --- |
| [Solution Architecture Document](./solution-architecture.md) | Principal Architects, Engineering Leads, Maintainers | Full 8-chapter arc42 / ISO 42010 specification covering quality goals, ArchiMate 3.2 viewpoints, C4 Context & Containers, Native Sidecar UI & Control Plane, Day-2 state-transition matrices, Connect-RPC & HTTP contracts, state machines, quantitative charts, filesystem contracts, ADRs, executable contracts, and Plateau 2 roadmap |
| [Live Architecture Status Summary](./status-summary.md) | Maintainers, Release Engineers, Auditors | Deterministic repository inventory (core/plugin/IDE modules, ADRs, contracts, diagrams, ArchiMate elements, test suites) verified via `python3 scripts/generate_status_summary.py --check` |
| [Executive Solution Architecture PDF](../dist/antigravity-credit-resumer-solution-architecture.pdf) | Leadership, Security Reviewers, Offline Readers | Print-ready A4 executive edition compiled via `pandoc` + `weasyprint` from the Markdown and pure-vector / high-DPI diagram suite (rebuild with `make docs`) |
| [Threat Model & Privacy Architecture](./threat-model-and-privacy.md) | Security Engineers, Enterprise Reviewers | STRIDE-informed analysis of the local trust boundaries (`127.0.0.1` loopback, `X-Sidecar-Token` UI auth, OS process/CSRF discovery, `~/.gemini/` `0600` filesystem, and zero-cloud egress) plus cryptographic and permission hygiene |
| [Executable Contracts (`contracts/`)](./contracts/) | Runtime Developers, CI / Fitness Gates | Layer 5 JSON Schema Draft 2020-12 contracts validated by Vitest and `scripts/verify_architecture_drift.py`: [`config.schema.json`](./contracts/config.schema.json), [`state.schema.json`](./contracts/state.schema.json), and [`sidecar.schema.json`](./contracts/sidecar.schema.json) |

> **Rebuilding & Verifying the Architecture Suite:** Run `make docs` from the repository root to validate `model.archimate.xml`, re-render all ArchiMate, C4, D2, and Python vector graphs, compile `docs/dist/antigravity-credit-resumer-solution-architecture.pdf`, and execute the relative-link, print-hygiene, privacy, and architecture-drift fitness gates (`make docs-check`, `python3 scripts/verify_architecture_drift.py`, and `python3 scripts/generate_status_summary.py --check`).

---

## ArchiMate 3.2 Model & Official Viewpoints

The canonical architecture model is maintained in ArchiMate 3.2 Open Exchange Format at [`./archimate/model.archimate.xml`](./archimate/model.archimate.xml) and can be imported directly into [Archi](https://www.archimatetool.com/) or any compliant EA tool. Five synchronized PlantUML viewpoints render directly to pure-vector SVGs:

| View | Official Viewpoint | Rendered SVG | Editable Source | Scope |
| --- | --- | --- | --- | --- |
| **View 01** | Motivation & Value | [01-motivation-and-value.svg](./archimate/01-motivation-and-value.svg) | [01-motivation-and-value.puml](./archimate/01-motivation-and-value.puml) | Stakeholders, drivers, assessments, strategic goals, requirements, and architectural principles |
| **View 02** | Dual-Host Layered Overview | [02-dual-host-layered-overview.svg](./archimate/02-dual-host-layered-overview.svg) | [02-dual-host-layered-overview.puml](./archimate/02-dual-host-layered-overview.puml) | Business -> Application (IDE `.vsix`, App Sidecar, Dashboard, CLI, Skill, Shared `src/core/`) -> Technology layers |
| **View 03** | Application Cooperation | [03-application-cooperation.svg](./archimate/03-application-cooperation.svg) | [03-application-cooperation.puml](./archimate/03-application-cooperation.puml) | Component interactions, Connect-RPC endpoints, atomic claim ledger, and local state/config flows |
| **View 04** | Technology & Trust Boundaries | [04-technology-and-trust-boundaries.svg](./archimate/04-technology-and-trust-boundaries.svg) | [04-technology-and-trust-boundaries.puml](./archimate/04-technology-and-trust-boundaries.puml) | Process isolation (`--app_data_dir`), `127.0.0.1` loopback boundary, `~/.gemini/` `0600` filesystem boundary, and zero-egress perimeter |
| **View 05** | Implementation & Migration | [05-implementation-and-migration.svg](./archimate/05-implementation-and-migration.svg) | [05-implementation-and-migration.puml](./archimate/05-implementation-and-migration.puml) | Plateau 1 (`v0.9.0` Dual-Host & Distribution Channels) -> Transition Gap -> Plateau 2 (Credit Exhaustion Watchdog & App Auto-Model Switch) |

---

## C4 Context & Containers, Behavioral State Machines & Executive Hero Drawings

All C4 and behavioral diagrams are authored in editable PlantUML (`.puml`) or D2 (`.d2`) and pre-rendered to pure-vector `.svg`. Three executive hero illustrations (`.jpg`) are paired with editable vector `.d2` / `.svg` companions so architecture visuals never rot into uneditable bitmaps.

| Diagram | Type | Rendered Vector / Visual | Editable Source | Architectural Coverage |
| --- | --- | --- | --- | --- |
| **C4 Context & Containers** | C4 L1/L2 Pure-Vector | [c4-context-and-containers.svg](./diagrams/c4-context-and-containers.svg) | [c4-context-and-containers.puml](./diagrams/c4-context-and-containers.puml) | Developer persona, Antigravity IDE Extension, Antigravity App Sidecar & WebView Dashboard, `agy-resumer` CLI, `/credit-resumer` Skill, Shared `src/core/`, local Connect-RPC hosts, and `~/.gemini/` filesystem |
| **Hero 1: Dual-Host Solution Architecture** | Executive Visual + Companion | [hero-dual-host-architecture.jpg](./diagrams/images/hero-dual-host-architecture.jpg) / [Companion SVG](./diagrams/hero-dual-host-architecture.svg) | [hero-dual-host-architecture.d2](./diagrams/hero-dual-host-architecture.d2) | Presentation tier (IDE `.vsix` & App Plugin), Shared Pure-Node Core (`src/core/`), and Zero-Egress Local Boundary |
| **Hero 2: Safety & Resilience Control Plane** | Executive Visual + Companion | [safety-resilience-control-plane.jpg](./diagrams/images/safety-resilience-control-plane.jpg) / [Companion SVG](./diagrams/safety-resilience-control-plane.svg) | [safety-resilience-control-plane.d2](./diagrams/safety-resilience-control-plane.d2) | Five layered defense rings protecting at-most-once `SendUserCascadeMessage` dispatch |
| **Hero 3: Native Sidecar UI & Control Plane** | Executive Visual + Companion | [sidecar-ui-control-plane.jpg](./diagrams/images/sidecar-ui-control-plane.jpg) / [Companion SVG](./diagrams/sidecar-ui-control-plane.svg) | [sidecar-ui-control-plane.d2](./diagrams/sidecar-ui-control-plane.d2) | Native `Antigravity.app` Aux Pane & Sidebar entrypoints, `ANTIGRAVITY_SIDECAR_WEB_PORT`, `/preload.js`, `X-Sidecar-Token` `401` gate, host CSS theme sync, and live `setTabTitle` bridge |
| **IDE State Machine (12 States)** | Behavioral FSM | [01-ide-state-machine.svg](./diagrams/01-ide-state-machine.svg) | [01-ide-state-machine.d2](./diagrams/01-ide-state-machine.d2) | Full `ResumerOperationalState` lifecycle, `API_DARK` vs. `SCHEMA_DRIFT`, and Disk Version Reload Guard |
| **App Hub Sidecar State Machine (9 States)** | Behavioral FSM | [02-hub-state-machine.svg](./diagrams/02-hub-state-machine.svg) | [02-hub-state-machine.d2](./diagrams/02-hub-state-machine.d2) | Independent `gemini`/`3p` dual-pool tracker, Overflow Safety Fuse (`halt`/`cap`), 5s stagger, and HTTP 429 breaker |
| **Dual-Host Runtime & Claim Sequence** | Sequence Diagram | [03-dual-host-sequence.svg](./diagrams/03-dual-host-sequence.svg) | [03-dual-host-sequence.d2](./diagrams/03-dual-host-sequence.d2) | End-to-end polling, atomic `state.json` snapshot persistence, and cross-host `O_CREAT \| O_EXCL` (`0600`) claim race |

---

## Quantitative Engineering Graphs

Deterministic, zero-dependency pure-vector SVGs (zero `<foreignObject>` elements for crisp browser and WeasyPrint PDF output) generated by [`./graphs/generate_graphs.py`](./graphs/generate_graphs.py):

| Graph | Rendered Pure-Vector SVG | Generator | Quantitative Model |
| --- | --- | --- | --- |
| **Graph 01** | [01-dual-window-quota-polling.svg](./graphs/01-dual-window-quota-polling.svg) | [generate_graphs.py](./graphs/generate_graphs.py) | Dual-window `min(5h, 7d)` effective quota, partial refill `+10pp` trigger, `WEEKLY_LIMIT` backoff (`60s -> 30m -> T-60m`), and 500ms focus spike |
| **Graph 02** | [02-overflow-fuse-and-stagger.svg](./graphs/02-overflow-fuse-and-stagger.svg) | [generate_graphs.py](./graphs/generate_graphs.py) | Overflow Safety Fuse `halt` vs. `cap` curves (`maxConcurrentResumes = 10`) and staggered 5s dispatch wave with mid-batch HTTP 429 circuit breaker |
| **Graph 03** | [03-model-detection-latency.svg](./graphs/03-model-detection-latency.svg) | [generate_graphs.py](./graphs/generate_graphs.py) | IDE 5-step + 7-tier cold-start waterfall, App Hub 256 KB transcript tail pool mapping, and dropdown blind-spot vs. ~0.5s focus / 0-60s poll latency |

---

## Architecture Decision Records (ADRs)

All foundational design decisions, evaluated alternatives, trade-offs, and verification links are cataloged in [`./adrs/README.md`](./adrs/README.md):

| ID | Decision Title | Status | Scope |
| --- | --- | --- | --- |
| [ADR-001](./adrs/ADR-001-local-connect-rpc-discovery.md) | Local Connect-RPC Discovery & Host Discrimination | Accepted | IDE + App Hub |
| [ADR-002](./adrs/ADR-002-dual-host-shared-core.md) | Dual-Host Architecture & Shared Pure-Node Core | Accepted | IDE + App Hub |
| [ADR-003](./adrs/ADR-003-dual-window-quota-and-adaptive-polling.md) | Dual-Window Quota Fusion & Adaptive Polling | Accepted | IDE + App Hub |
| [ADR-004](./adrs/ADR-004-interruption-scoped-eligibility-fence.md) | Interruption-Scoped Eligibility Fence & Thundering-Herd Blocker | Accepted | IDE + App Hub |
| [ADR-005](./adrs/ADR-005-overflow-safety-fuse-and-stagger.md) | Overflow Safety Fuse & Staggered Batch Dispatch | Accepted | App Hub |
| [ADR-006](./adrs/ADR-006-cross-host-claim-ledger.md) | Cross-Host Atomic Claim Ledger & Unified Refill Window Key | Accepted | IDE + App Hub |
| [ADR-007](./adrs/ADR-007-schema-drift-and-self-healing-reload.md) | Schema-Drift vs. API-Dark Classification & Self-Healing Reload Guard | Accepted | IDE + App Hub |
| [ADR-008](./adrs/ADR-008-local-sidecar-dashboard-and-file-cli.md) | Local Loopback Sidecar Dashboard, Atomic State Store, & File-Backed CLI | Accepted | App Hub + CLI |
| [ADR-009](./adrs/ADR-009-native-sidecar-ui-protocol-and-platform-boundaries.md) | Native Antigravity App Sidecar UI Protocol & Platform Boundaries | Accepted | App Plugin + Sidecar UI |

---

## Related Technical Guides

- [Model Detection Deep-Dive](../model-detection.md) — Exact Connect-RPC `POST` signals, 5-step IDE resolution waterfall, 7-tier cold-start order, and App Hub `transcript-resolver.ts` dual-pool classification.
- [Operations & Troubleshooting Runbook](../operations-and-troubleshooting.md) — Installation, overnight sleep/power management, safety-fuse recovery, `API_DARK` / `SCHEMA_DRIFT` triage, and log inspection.
- [Legacy Architecture Overview Bridge](../architecture.md) — Quick-start summary and backwards-compatible entry point linking into this architecture suite.

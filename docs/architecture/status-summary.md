# Architecture & Codebase Status Summary

<!-- Generated deterministically by scripts/generate_status_summary.py --write. Do not hand-edit. -->

## Live Repository Inventory

| Dimension | Source Pattern | Count |
| --- | --- | ---: |
| Shared Pure-Node Core Modules | `src/core/*.ts` | 7 |
| Native App Plugin Modules | `src/plugin/*.ts` | 3 |
| IDE Extension Adapter Modules | `src/*.ts` | 6 |
| Architecture Decision Records | `docs/architecture/adrs/ADR-*.md` | 9 |
| Executable JSON Schema Contracts | `docs/architecture/contracts/*.schema.json` | 3 |
| ArchiMate PlantUML Views | `docs/architecture/archimate/*.puml` | 5 |
| Architecture D2 Diagrams | `docs/architecture/diagrams/*.d2` | 6 |
| Architecture PlantUML Diagrams | `docs/architecture/diagrams/*.puml` | 1 |
| Quantitative SVG Graphs | `docs/architecture/graphs/*.svg` | 3 |
| ArchiMate 3.2 XML Elements | `docs/architecture/archimate/model.archimate.xml` | 60 |
| ArchiMate 3.2 XML Relationships | `docs/architecture/archimate/model.archimate.xml` | 85 |
| ArchiMate 3.2 XML Views | `docs/architecture/archimate/model.archimate.xml` | 5 |
| OpenSpec Durable Capabilities | `openspec/specs/*/spec.md` | 6 |
| TypeScript Unit Test Suites | `tests/*.test.ts` | 9 |
| Python Architecture Drift Tests | `tests/test_*.py` | 1 |

## Source Module Breakdown

- **Shared Core (`src/core/`)**: `claim-ledger.ts`, `credit-monitor.ts`, `hub-resumer-engine.ts`, `process-detector.ts`, `state-store.ts`, `transcript-resolver.ts`, `types.ts`
- **Native App Plugin (`src/plugin/`)**: `cli.ts`, `dashboard-html.ts`, `sidecar-main.ts`
- **IDE Adapter (`src/`)**: `auto-resumer.ts`, `credit-monitor.ts`, `developer-updater.ts`, `extension.ts`, `file-logger.ts`, `process-detector.ts`
- **Executable Contracts (`docs/architecture/contracts/`)**: `config.schema.json`, `sidecar.schema.json`, `state.schema.json`

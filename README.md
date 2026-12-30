![Antigravity Credit Auto-Resumer](docs/architecture/assets/hero_banner.svg)

# Antigravity Credit Auto-Resumer

**Zero-cloud, dual-host quota monitoring and automated Cascade resumption for Antigravity IDE and Antigravity App (v0.9.0).**

Antigravity Credit Auto-Resumer eliminates manual AI babysitting during long-running autonomous jobs. Built on a single shared pure-Node core (`src/core/`), it monitors local 5-hour (`5h`) and 7-day (`weekly`) quota pools over loopback (`127.0.0.1`) and automatically resumes quota-interrupted conversations as soon as credits refill — or switches to an alternate model with available quota in Antigravity IDE.

![Dual-Host System Architecture](docs/architecture/diagrams/images/hero-dual-host-architecture.jpg)

*Editable vector blueprint: [`hero-dual-host-architecture.svg`](docs/architecture/diagrams/hero-dual-host-architecture.svg) | Source: [`hero-dual-host-architecture.d2`](docs/architecture/diagrams/hero-dual-host-architecture.d2).*

---

## 1. Dual-Host Capability Matrix (v0.9.0)

| Capability | Antigravity IDE Extension (`.vsix`) | Antigravity App Native Plugin (Sidecar + Dashboard) | `agy-resumer` CLI | `/credit-resumer` Skill |
| --- | --- | --- | --- | --- |
| **Distribution** | `.vsix` (Homebrew, `make install-ide`, Open VSX) | Native plugin bundle (Homebrew, `make install-app`) | Binary on `PATH` (Homebrew, `make install-cli`) | Bundled inside App Plugin (`skills/credit-resumer/`) |
| **Scope** | Per-window workspace (`agy --hub`, `hostKind: 'ide'`) | Global single Hub across all App projects (`hostKind: 'app'`) | Offline read-only snapshot reader (`state.json`) | In-chat agent operational interface |
| **Discovery & Transport** | Tier 1 `google.google-antigravity` bridge + Tier 2 `ps`/`lsof` -> `127.0.0.1` Connect-RPC (`POST`) | `ANTIGRAVITY_LS_ADDRESS` env or `hub_<pid>.json` (`hub_<port>.json` PID enrichment) -> `127.0.0.1` Connect-RPC (`POST`) | Direct disk read (zero network calls) | Executes local `cli.js` / edits `config.json` |
| **Dual-Window Quotas (`5h` + `weekly`)** | Status bar + dual-window tooltip + adaptive `WEEKLY_LIMIT` polling | Independent **`gemini`** and **`3p`** pools + adaptive weekly polling | Displays both pools, fractions, and reset countdowns (`--json` supported) | Reports live pools, queue, and alerts in chat |
| **Model / Pool Resolution** | 5-step `resolveActiveModelId()` waterfall + 7-tier cold start | 256 KB tail `transcript-resolver.ts` -> `gemini` vs. `3p` pool | Displays resolved pool and model label per armed chat | Inspects resolved pool/model per armed chat |
| **Cross-Model Auto-Switch (`mode: "auto"`)** | **Supported** (selects non-disabled alternate with `> 5%` quota) | **IDE-only in v0.9.0** (`HubResumerEngine` runs `stick` per pool) | N/A | N/A |
| **Multi-Chat Safety Fuse & Stagger** | Single active root conversation per window (thundering-herd blocked) | `maxConcurrentResumes` (`10`), `overflowPolicy` (`halt` \| `cap`), `resumeStaggerSeconds` (`5s`) | Displays fuse settings and active overflow alerts | Tunes fuse settings and inspects overflow alerts |
| **Cross-Host Deduplication** | Atomic `0600` claim lock (`~/.gemini/antigravity-credit-resumer/claims/`) | Atomic `0600` claim lock (shared `computeRefillWindowKey`) | Read-only | Read-only |
| **UI & Observability** | Status Bar, Dual Output Channels, `<workspace>/.logs/` | Native Sidecar Web UI (`SIDECAR_UI_ENTRYPOINT_AUX_PANE` with `show_in_toolbar: true` at `/` + `SIDECAR_UI_ENTRYPOINT_SIDEBAR` at `/?view=sidebar`), `ANTIGRAVITY_SIDECAR_WEB_PORT`, `/preload.js`, `X-Sidecar-Token` (`401` guard), live `setTabTitle`, `assets/logo.svg` lightning-bolt icon, macOS alerts, `sidecar.log` | Terminal summary & JSON output | Conversational summaries inside Antigravity App |

---

## 2. Key Capabilities & Local Footprint

- **Local-Only Loopback Architecture**: All Connect-RPC calls (`POST /GetUserStatus`, `/RetrieveUserQuotaSummary`, `/GetAllCascadeTrajectories`, `/SendUserCascadeMessage`) and the App Dashboard HTTP server bind strictly to `127.0.0.1` with zero external cloud telemetry or network egress.
- **Dual-Window Quota Fusion & Proto3 `0.0` Safety**: Separates rolling 5-hour windows from 7-day weekly caps, normalizes Proto3-omitted `0.0` floats on exhausted buckets, and detects partial 5-hour refills constrained by a lower weekly tail (`>= +10%` jump).
- **Interruption-Scoped Auto-Resume**: Arms and resumes only conversations interrupted by depletion (`EXECUTOR_TERMINATION_REASON_ERROR` or recently `RUNNING` / `notFullyIdle` / `hasRunningSubagents`), preventing idle background windows or finished chats (`NO_TOOL_CALL`, `USER_CANCELED`, `STOPPED`) from waking up.
- **Schema-Drift Guard & Self-Healing Reload**: Separates transient WAN/DNS drops (`API_DARK`) from upstream RPC contract changes (`SCHEMA_DRIFT`), and automatically restarts the IDE Extension Host once if a newer version is already installed on disk while stuck in `API_DARK` or `SCHEMA_DRIFT`.
- **Transparent Local Disk Footprint**:
  - **Shared cross-host state & locks** under `~/.gemini/antigravity-credit-resumer/`: `config.json`, `state.json`, `claims/*.lock` (created atomically with `0600` permissions and pruned after 24h), and `logs/sidecar.log`.
  - **Per-workspace IDE logs** (when `persistentLogging: true`) under `<workspace>/.logs/`: `resumer-debug.log` (rotated at 5 MB to `.bak` on activation) and `resumer-history.md`.

---

## 3. Installation via Homebrew (Recommended)

Homebrew distributes a single dual-host release package that provisions **Antigravity IDE**, **Antigravity App**, and the **`agy-resumer` CLI** together:

```bash
# Add dedicated tap
brew tap iafilius/tap

# Install dual-host package (IDE .vsix + App Native Plugin + CLI)
brew install antigravity-credit-resumer

# Upgrade both hosts anytime
brew upgrade antigravity-credit-resumer
```

### Dual-Host Wrapper & CLI Commands

```bash
# Provisioning & inspection wrapper
antigravity-credit-resumer install       # Install into both Antigravity IDE and Antigravity App
antigravity-credit-resumer install-ide   # Install packaged .vsix into Antigravity IDE / VS Code
antigravity-credit-resumer install-app   # Install native plugin into ~/.gemini/config/plugins/antigravity-credit-resumer/
antigravity-credit-resumer status        # Show live Antigravity App quota & armed queue status
antigravity-credit-resumer path          # Print path to packaged .vsix
antigravity-credit-resumer plugin-path   # Print path to packaged App plugin directory
antigravity-credit-resumer version       # Print installed version

# Standalone read-only status CLI
agy-resumer status
agy-resumer status --json
```

---

## 4. Local Source Build & Open VSX Publishing

```bash
# Antigravity IDE (.vsix)
make package
make install-ide

# Antigravity App Native Plugin + Sidecar + Dashboard + CLI
make install-app   # Syncs dist/antigravity-plugin/ -> ~/.gemini/config/plugins/antigravity-credit-resumer/
make install-cli   # Symlinks dist/plugin/cli.js -> ~/.local/bin/agy-resumer

# Local dual-host Homebrew verification build
make install-brew-local

# Open VSX Registry publishing (namespace must match package.json "publisher")
make publish TOKEN=<YOUR_OPEN_VSX_TOKEN>
```

---

## 5. Antigravity IDE Configuration Settings

Configure these settings in the IDE Settings editor (`settings.json`):

- **`antigravityCreditResumer.modelSelectionMode`** (`"stick"` | `"auto"`, default: `"stick"`):
  - `stick`: Wait for the currently selected model's quota to refresh and resume on the same model.
  - `auto`: Automatically switch to the best enabled alternate model with `> 5%` remaining quota and resume immediately *(IDE-only in v0.9.0)*.
- **`antigravityCreditResumer.resumePrompt`** (`string`, default: `"continue"`): Prompt submitted to the active cascade when resuming.
- **`antigravityCreditResumer.checkInterval`** (`integer`, default: `60`): Background quota polling interval in seconds.
- **`antigravityCreditResumer.weeklyCheckIntervalMinutes`** (`integer`, default: `30`, minimum: `1`): Adaptive early-renewal polling cadence in minutes while blocked by a multi-day weekly quota cap (automatically runs immediately on window focus and reverts to fast polling within 60 minutes of scheduled reset).
- **`antigravityCreditResumer.debugLogging`** (`boolean`, default: `false`): Enable verbose tick diagnostics. Logs appear in two separated Output Channels (**View -> Output**): **`"Antigravity Credit Resumer Activity"`** (lifecycle & resumption events) and **`"Antigravity Credit Resumer (Debug)"`** (detailed heuristic traces).
- **`antigravityCreditResumer.showStatusBar`** (`boolean`, default: `true`): Show credit status indicator and interactive tooltip in the bottom status bar.
- **`antigravityCreditResumer.showNotifications`** (`boolean`, default: `true`): Show toast notifications on auto-resume, model switching, schema drift, and on-disk updates.
- **`antigravityCreditResumer.persistentLogging`** (`boolean`, default: `true`): Mirror logs to `<workspace>/.logs/resumer-debug.log` (rotated at 5 MB) and `<workspace>/.logs/resumer-history.md`.
- **`antigravityCreditResumer.modelSelectionConfigKey`** (`string`, default: `"gemini.model"`): VS Code configuration key inspected as Step 1 of `resolveActiveModelId()` to override heuristics when explicitly configured.

---

## 6. Safety Fuse & Multi-Chat Control Plane (Antigravity App)

Because `Antigravity.app` runs all projects on a single global Hub, the native sidecar registers both a toolbar-pinned Aux Pane (`SIDECAR_UI_ENTRYPOINT_AUX_PANE`, `show_in_toolbar: true`, path `/`) and a Sidebar view (`SIDECAR_UI_ENTRYPOINT_SIDEBAR`, path `/?view=sidebar`) with the `assets/logo.svg` lightning-bolt icon. It binds strictly to `127.0.0.1` on `ANTIGRAVITY_SIDECAR_WEB_PORT`, serves `/preload.js` so the UI inherits host CSS themes and live `window.sidecar.ui.setTabTitle(...)` telemetry, and validates `X-Sidecar-Token` (returning HTTP `401` on unauthorized `POST` mutations) while protecting against accidental burst resumptions with a configurable safety fuse stored in `~/.gemini/antigravity-credit-resumer/config.json` (hot-reloaded every tick and editable live in the in-App Dashboard):

- **`maxConcurrentResumes`** (`integer`, default: `10`, minimum: `1`): Maximum interrupted root conversations resumed in a single refill wave.
- **`overflowPolicy`** (`"halt"` | `"cap"`, default: `"halt"`):
  - `halt`: Fail-closed circuit breaker — dispatches **0** resumes, transitions to `OVERFLOW_HALTED`, and raises an alert in the Dashboard, macOS notification, CLI, and `sidecar.log` whenever candidates exceed `maxConcurrentResumes`.
  - `cap`: Steady-state safeguard — resumes the top `maxConcurrentResumes` most recently interrupted conversations staggered, skips the rest, and emits an overflow alert listing every resumed and skipped chat.
- **`resumeStaggerSeconds`** (`integer`, default: `5`, minimum: `0`): Delay between consecutive resumes in a batch (with mid-stagger liveness re-checks and immediate HTTP `429` abort/re-arm).
- **`notificationsEnabled`** (`boolean`, default: `true`) and **`debugLogging`** (`boolean`, default: `false`): Control macOS notifications and verbose `sidecar.log` diagnostics.

![Safety and Resilience Control Plane](docs/architecture/diagrams/images/safety-resilience-control-plane.jpg)

*Editable vector diagram: [`safety-resilience-control-plane.svg`](docs/architecture/diagrams/safety-resilience-control-plane.svg) | Source: [`safety-resilience-control-plane.d2`](docs/architecture/diagrams/safety-resilience-control-plane.d2).*

---

## 7. Architecture & Documentation Suite

| Document | Scope |
| --- | --- |
| **[Solution Architecture (`docs/architecture/solution-architecture.md`)](docs/architecture/solution-architecture.md)** | Complete Tier-L arc42 / ISO 42010 v0.9.0 Solution Architecture with embedded ArchiMate 3.2 views, C4 Context & Containers, Native Sidecar UI protocol, Day-2 state-transition matrices, behavioral FSMs, and quantitative graphs |
| **[Architecture Documentation Hub (`docs/architecture/README.md`)](docs/architecture/README.md)** | Full index of viewpoints, C4 & D2 diagrams, Hero visuals, graphs, ADRs (`ADR-001`..`ADR-009`), executable contracts, drift gates, and PDF build workflow |
| **[Live Architecture Status Summary (`docs/architecture/status-summary.md`)](docs/architecture/status-summary.md)** | Deterministically generated live repository inventory (modules, ADRs, schemas, ArchiMate elements, test suites) verified by `scripts/generate_status_summary.py --check` |
| **[Executable JSON Schema Contracts (`docs/architecture/contracts/`)](docs/architecture/contracts/)** | Machine-validated Layer 5 contracts for `config.schema.json`, `state.schema.json`, and `sidecar.schema.json` enforced by Vitest and `scripts/verify_architecture_drift.py` |
| **[Architecture Overview (`docs/architecture.md`)](docs/architecture.md)** | Concise executive bridge summarizing the dual-host design and native Sidecar UI protocol |
| **[ArchiMate 3.2 Model & Views (`docs/architecture/archimate/`)](docs/architecture/archimate/model.archimate.xml)** | Single-source ArchiMate 3.2 XML model and five rendered SVG viewpoints (`01` Motivation through `05` Implementation & Migration) |
| **[Architecture Decision Records (`docs/architecture/adrs/README.md`)](docs/architecture/adrs/README.md)** | Nine traceable MADR 4.0 ADRs (`ADR-001` through `ADR-009`, including native Sidecar UI protocol & platform boundaries) grounded in `src/`, `plugin/`, and `tests/` |
| **[Threat Model & Privacy (`docs/architecture/threat-model-and-privacy.md`)](docs/architecture/threat-model-and-privacy.md)** | Loopback trust boundaries, STRIDE analysis, CSRF & `X-Sidecar-Token` auth, `0600` claim-lock posture, and data inventory |
| **[Model Detection & Pool Classification (`docs/model-detection.md`)](docs/model-detection.md)** | IDE 5-step `resolveActiveModelId()` waterfall, 7-tier cold start, App Hub 256 KB transcript pool classifier, and test matrix |
| **[Operations & Troubleshooting Runbook (`docs/operations-and-troubleshooting.md`)](docs/operations-and-troubleshooting.md)** | Dual-host install, authenticated loopback HTTP API, `agy-resumer` CLI, log/state contracts, incident triage (`API_DARK`, `SCHEMA_DRIFT`, `OVERFLOW_HALTED`, `WEEKLY_LIMIT`), drift gates (`make docs-check`), and sleep/wake playbooks |
| **[Changelog (`CHANGELOG.md`)](CHANGELOG.md)** | Release history |

To rebuild all architecture diagrams, quantitative SVG graphs, and the print-ready **Executive A4 PDF** (`docs/dist/antigravity-credit-resumer-solution-architecture.pdf`) locally via Pandoc + WeasyPrint:

```bash
make docs
```

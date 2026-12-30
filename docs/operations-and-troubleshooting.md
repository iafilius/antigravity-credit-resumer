# Operations & Troubleshooting Runbook

This runbook is the day-2 operational reference for installing, configuring, monitoring, troubleshooting, and releasing **Antigravity Credit Auto-Resumer (v0.9.0)** across **Antigravity IDE**, **Antigravity App**, and the **`agy-resumer` CLI**.

---

## 1. Dual-Host Installation & Lifecycle

### 1.1 Homebrew Dual-Host Release (Recommended on macOS)

The Homebrew formula (`iafilius/tap/antigravity-credit-resumer`) ships a single versioned dual-host tarball containing both `antigravity-credit-resumer-<version>.vsix` and the compiled `antigravity-plugin/` bundle.

```bash
# Add tap and install both IDE extension and Antigravity App plugin
brew tap iafilius/tap
brew install antigravity-credit-resumer

# Upgrade both hosts to the latest release
brew upgrade antigravity-credit-resumer
```

During `post_install`, Homebrew automatically provisions:

- **Antigravity IDE / VS Code**: Installs the packaged `.vsix` via `antigravity-ide --install-extension ... --force` (and `code` if present).
- **Antigravity App**: Syncs the native plugin into `~/.gemini/config/plugins/antigravity-credit-resumer/` if `~/.gemini` exists.
- **CLI Wrappers**: Installs `agy-resumer` and `antigravity-credit-resumer` on `PATH`.

Use the `antigravity-credit-resumer` wrapper at any time to re-provision or inspect paths:

| Command | Action |
| --- | --- |
| `antigravity-credit-resumer install` | Re-install both Antigravity IDE `.vsix` and Antigravity App native plugin |
| `antigravity-credit-resumer install-ide` | Install packaged `.vsix` into Antigravity IDE / VS Code |
| `antigravity-credit-resumer install-app` | Rsync packaged plugin into `~/.gemini/config/plugins/antigravity-credit-resumer/` |
| `antigravity-credit-resumer status [--json]` | Run `agy-resumer status` against local `state.json` |
| `antigravity-credit-resumer path` | Print absolute path to the packaged `.vsix` |
| `antigravity-credit-resumer plugin-path` | Print absolute path to the packaged `antigravity-plugin/` directory |
| `antigravity-credit-resumer version` | Print installed wrapper version (`antigravity-credit-resumer v0.9.0`) |

### 1.2 Local Source Installation (`Makefile`)

For local development or source builds:

```bash
# Build & install Antigravity IDE extension (.vsix)
make install-ide

# Build & install Antigravity App native plugin into ~/.gemini/config/plugins/antigravity-credit-resumer/
make install-app

# Symlink agy-resumer CLI into ~/.local/bin/agy-resumer
make install-cli
```

### 1.3 Open VSX Registry Publishing

To publish the IDE `.vsix` extension to [open-vsx.org](https://open-vsx.org/) (ensure the registered namespace matches `"publisher"` in `package.json`):

```bash
make publish TOKEN=<OPEN_VSX_ACCESS_TOKEN>
```

### 1.4 Antigravity App Sidecar Lifecycle

The native plugin manifests (`plugin/plugin.json` and `plugin/sidecars/resumer/sidecar.json`) register the `credit-resumer` sidecar with `"command": "node"`, `"args": ["sidecar.js"]`, `"restart_policy": "always"`, `"has_web_ui": true`, `"logo": "assets/logo.svg"`, and two native `ui_config.views` entrypoints: `SIDECAR_UI_ENTRYPOINT_AUX_PANE` (`"path": "/"`, `"show_in_toolbar": true`) and `SIDECAR_UI_ENTRYPOINT_SIDEBAR` (`"path": "/?view=sidebar"`) ([ADR-009](./architecture/adrs/ADR-009-native-sidecar-ui-protocol-and-platform-boundaries.md)).

- **Startup**: `Antigravity.app` launches the sidecar automatically when sidecars are enabled and injects `ANTIGRAVITY_SIDECAR_WEB_PORT` and `ANTIGRAVITY_SIDECAR_UI_TOKEN`. The sidecar binds strictly to `127.0.0.1` on `ANTIGRAVITY_SIDECAR_WEB_PORT` (falling back to `SIDECAR_PORT || 0` in standalone/test runs), logs `[sidecar] listening on 127.0.0.1:<port>`, writes `~/.gemini/antigravity-credit-resumer/state.json`, and starts its polling loop.
- **Native UI Bridge**: Serves `/preload.js` from `~/.gemini/antigravity/lib/node_modules/sidecar_sdk/preload.js` (with a standalone comment fallback) so the Dashboard inherits host CSS theme variables, automatically attaches `X-Sidecar-Token` via `window.sidecar.fetch`, and updates the live panel tab title via `window.sidecar.ui.setTabTitle(...)`.
- **Hub Discovery**: Resolves the App Hub via `ANTIGRAVITY_LS_ADDRESS` + `ANTIGRAVITY_CSRF_TOKEN` (or `ANTIGRAVITY_SERVER_CSRF_TOKEN`) environment variables first, enriching `hubPid` from `~/.gemini/antigravity/daemon/hub_<port>.json` when `ANTIGRAVITY_LS_PID` is unset, and falling back to live-PID discovery files in `~/.gemini/antigravity/daemon/hub_<pid>.json`.
- **Shutdown**: Handles `SIGTERM` and `SIGINT` gracefully by clearing timers, closing the loopback HTTP server, and appending `Sidecar stopped cleanly.` to `sidecar.log`.

---

## 2. Sidecar Loopback HTTP API, CLI, & `/credit-resumer` Skill

### 2.1 Loopback HTTP API (`127.0.0.1`)

The sidecar HTTP server (`src/plugin/sidecar-main.ts`) binds strictly to `127.0.0.1` on `ANTIGRAVITY_SIDECAR_WEB_PORT` (standalone fallback `SIDECAR_PORT || 0`) and never listens on external network interfaces. When `ANTIGRAVITY_SIDECAR_UI_TOKEN` is injected by `Antigravity.app`, all non-`GET` routes (`POST /api/config`, `POST /api/alerts/ack`) require a matching `X-Sidecar-Token` header or `?token=` query parameter and return `401 {"error":"unauthorized"}` on mismatch. Obtain the active URL from `agy-resumer status` or the `dashboardUrl` field in `~/.gemini/antigravity-credit-resumer/state.json`.

| Method & Path | Auth & Request Body | Response | Purpose |
| --- | --- | --- | --- |
| `GET /` (or `GET /index.html`, `/?view=sidebar`) | Read-only (no body) | `200 text/html` | Renders the interactive local Dashboard UI with `/preload.js`, host CSS theme sync, live `setTabTitle`, quota pool bars, armed queue, overflow alert banner, live config form, and recent events |
| `GET /preload.js` | Read-only (no body) | `200 application/javascript` | Serves Antigravity's `sidecar_sdk/preload.js` bridge (or a benign standalone stub) powering `window.sidecar.fetch` and `window.sidecar.ui.setTabTitle` |
| `GET /healthz` | Read-only (no body) | `200 application/json` `{"ok":true,"version":"0.9.0"}` | Liveness and version probe |
| `GET /api/state` | Read-only (no body) | `200 application/json` (`PluginStateSnapshot`) | Full live snapshot of pools, armed conversations, active overflow alert, recent events, Hub PID/port, and effective config (zero secrets) |
| `POST /api/config` | `X-Sidecar-Token` / `?token=` when `ANTIGRAVITY_SIDECAR_UI_TOKEN` is set; partial or full `ResumerConfig` JSON (**64 KiB max payload**; oversized connections are destroyed) | `200 application/json` (validated `ResumerConfig`), `400` on invalid JSON, or `401` on missing/invalid token | Validates, clamps bounds, atomically persists `config.json`, updates `state.json`, and hot-applies on the sidecar |
| `POST /api/alerts/ack` | `X-Sidecar-Token` / `?token=` when `ANTIGRAVITY_SIDECAR_UI_TOKEN` is set (no body) | `200 application/json` `{"ok":true}` or `401` on missing/invalid token | Acknowledges the active `OverflowAlert`, clearing `OVERFLOW_HALTED` and persisting updated `state.json` |

Any unrecognized route returns `404 {"error":"Not found"}`.

### 2.2 Read-Only CLI (`agy-resumer`)

`agy-resumer` (`src/plugin/cli.ts`) reads `~/.gemini/antigravity-credit-resumer/state.json` directly from disk with zero network calls, so it works even while `Antigravity.app` is closed:

```bash
# Human-readable pool bars, armed queue, safety-fuse settings, and active alerts
agy-resumer status

# Machine-readable JSON (adds computed boolean `"online"`)
agy-resumer status --json
```

### 2.3 Antigravity App Agent Skill (`/credit-resumer`)

Installed at `~/.gemini/config/plugins/antigravity-credit-resumer/skills/credit-resumer/SKILL.md`, the `/credit-resumer` skill allows Antigravity App agents to query live quota pools, inspect the armed conversation queue, review overflow safety-fuse alerts, or update `~/.gemini/antigravity-credit-resumer/config.json` on your behalf.

---

## 3. Logging & State File Contracts

### 3.1 Antigravity IDE Output Channels & Workspace `.logs/`

The IDE extension writes to two dedicated VS Code Output Channels (viewable via **View -> Output** dropdown):

- **`Antigravity Credit Resumer Activity`**: Initialization banners, credit pool deltas, model switches, quota exhaustion/refill transitions, resume dispatch outcomes, reload-guard notices, and schema-drift warnings.
- **`Antigravity Credit Resumer (Debug)`**: High-frequency tick diagnostics, process discovery traces, transcript resolution outcomes, and refill-signal calculations (active only when `antigravityCreditResumer.debugLogging` is `true`).

When `antigravityCreditResumer.persistentLogging` is `true` (default), logs are mirrored into `<workspace>/.logs/` via `src/file-logger.ts`:

| File | Contract & Rotation |
| --- | --- |
| `<workspace>/.logs/resumer-debug.log` | Appends polling startup lines, unhandled tick errors, and high-frequency debug traces (when `debugLogging: true`). On extension activation, if file size exceeds **5 MB** (`5,242,880` bytes), it is rotated to `<workspace>/.logs/resumer-debug.log.bak` (replacing any prior `.bak`). |
| `<workspace>/.logs/resumer-history.md` | Append-only Markdown audit log recording `Resumer Init`, `Quota Exhausted`, `Model Switch`, `Quota Refilled`, `Resume Dispatched`, and `Schema/Protocol Drift` (exact column schema shown below). |

Exact header row initialized in `<workspace>/.logs/resumer-history.md`:

```markdown
| PID | Local Timestamp | Event Type | Details | Status |
```

All file writes are fail-safe: permission or disk-space failures emit a `[FileLogger Warning]` to the Activity channel without crashing the polling loop.

### 3.2 Antigravity App Sidecar & Shared Cross-Host State

Both hosts share `~/.gemini/antigravity-credit-resumer/` for cross-host claim deduplication, and the App Sidecar persists configuration, snapshots, and logs in the same directory:

| Path | Writer(s) | Atomicity / Permissions | Purpose |
| --- | --- | --- | --- |
| `~/.gemini/antigravity-credit-resumer/config.json` | Sidecar (`POST /api/config`), User / Skill | Atomic write (`.tmp` + `renameSync`) | User-tunable `ResumerConfig` hot-reloaded on every tick |
| `~/.gemini/antigravity-credit-resumer/state.json` | Sidecar | Atomic write (`.tmp` + `renameSync`) | Latest `PluginStateSnapshot` read by `agy-resumer status` |
| `~/.gemini/antigravity-credit-resumer/claims/*.lock` | IDE Extension & App Sidecar | Atomic exclusive create (`O_CREAT` + `O_EXCL`, `flag: 'wx'`), mode `0600` | Cross-host deduplication locks keyed by `<cascadeId>--<windowKey>.lock` (`computeRefillWindowKey(fiveHourResetTime, nowMs)`); auto-pruned after 24h TTL |
| `~/.gemini/antigravity-credit-resumer/logs/sidecar.log` | Sidecar | Append-only UTF-8 | ISO-8601 structured logs (`[INFO]`, `[WARN]`, `[ERROR]`, and `[DEBUG]` when `debugLogging: true`) |

#### `config.json` Schema & Validation Bounds (`src/core/state-store.ts`)

| Key | Type | Default | Bounds / Values |
| --- | --- | --- | --- |
| `modelSelectionMode` | `string` | `"stick"` | `"stick"` \| `"auto"` *(App Hub operates in `stick` mode in v0.9.0)* |
| `resumePrompt` | `string` | `"continue"` | Non-empty trimmed string |
| `checkInterval` | `integer` | `60` | Minimum `5` seconds |
| `weeklyCheckIntervalMinutes` | `integer` | `30` | Minimum `1` minute |
| `maxConcurrentResumes` | `integer` | `10` | Minimum `1` conversation per refill wave |
| `overflowPolicy` | `string` | `"halt"` | `"halt"` (0 dispatches + alert) \| `"cap"` (top `N` most recent + alert) |
| `resumeStaggerSeconds` | `integer` | `5` | Minimum `0` seconds between consecutive dispatches |
| `notificationsEnabled` | `boolean` | `true` | Enables macOS `osascript` notifications on refill batches and overflow alerts |
| `debugLogging` | `boolean` | `false` | Enables `[DEBUG]` lines in `sidecar.log` |

---

## 4. Incident Triage Playbook

### 4.1 `API_DARK` vs. `SCHEMA_DRIFT`

| Symptom | Operational State | Root Cause | Preserves `waitingForRefill`? | Action |
| --- | --- | --- | --- | --- |
| Status bar `$(plug) AGY: Reconnecting...` or Sidecar `API_DARK` | `API_DARK` | Transient local port timeout, Hub restart, Wi-Fi/DNS dropout, or HTTP 200 `{ userStatus }` with temporarily empty `clientModelConfigs: []` | **Yes** | Wait for automatic reconnection (IDE runs 10 x 500ms startup retries and 3 x 3000ms mid-session retries before holding on `checkInterval`). Verify local network/VPN and that Antigravity is running. |
| Status bar `$(warning) AGY: IDE Changed — Update Needed` + one-time toast + `resumer-history.md` entry | `SCHEMA_DRIFT` | Upstream Antigravity contract change: HTTP `400`/`404`/`501`, malformed JSON on HTTP 200, missing `userStatus`, invalid non-empty `clientModelConfigs`, or 3 consecutive discovery misses while `google.google-antigravity` is active | N/A (pauses dispatch) | Open **`Antigravity Credit Resumer Activity`** (or `sidecar.log`) to read the exact diagnostic reason. Upgrade to the latest release (`brew upgrade antigravity-credit-resumer` or click **Rebuild & Update** in the IDE tooltip). |

### 4.2 `WEEKLY_LIMIT` Adaptive Polling

When a model or pool hits its 7-day weekly cap (`weekly <= 0.1%`, `5h` bucket marked `disabled: true`, or reset time `> 6h` away):

- **IDE Behavior**: Displays `$(calendar) AGY: Weekly Cap` and throttles background polls to `weeklyCheckIntervalMinutes` (default `30m`). Two automatic unthrottle hooks keep early renewals fast:
  1. Focusing the IDE window triggers an immediate forced interactive tick (`isForcedInteractiveTick = true`).
  2. Within the final **60 minutes** before `weeklyResetTimeMs`, polling automatically reverts to `checkInterval` (`60s`).
- **App Hub Behavior**: `shouldUseWeeklyPolling()` switches the sidecar timer to `weeklyCheckIntervalMinutes * 60` only when at least one pool is weekly-capped and no other pool is waiting on a 5-hour refill; it reverts to `checkInterval` within `max(2 * checkInterval, 120s)` of `weeklyResetTime`.
- **Tuning**: Lower `weeklyCheckIntervalMinutes` (minimum `1`) if you want faster unattended detection of mid-week budget adjustments.

### 4.3 `OVERFLOW_HALTED` Recovery (Safety Fuse Tripped)

When a refilled pool in Antigravity App has more armed interrupted root conversations than `maxConcurrentResumes` (default `10`) and `overflowPolicy` is `"halt"`:

1. The sidecar dispatches **zero** `"continue"` prompts, sets `operationalState` to `OVERFLOW_HALTED`, records every candidate in `activeOverflowAlert.candidates`, logs a `[WARN] [OVERFLOW ALERT]` line, and fires a macOS notification.
2. **Inspect the candidates** via the in-App Dashboard or terminal:
   ```bash
   agy-resumer status --json
   ```
3. **Decide your recovery action**:
   - Raise `maxConcurrentResumes` or switch `overflowPolicy` to `"cap"` (which resumes the top `N` most recently interrupted conversations staggered and skips the rest) via the Dashboard UI, `~/.gemini/antigravity-credit-resumer/config.json`, or loopback API (include `-H 'X-Sidecar-Token: <token>'` whenever `ANTIGRAVITY_SIDECAR_UI_TOKEN` is active; otherwise prefer editing `config.json` or using the in-App Dashboard which injects the token via `/preload.js`):
     ```bash
     curl -sS -X POST http://127.0.0.1:<port>/api/config \
       -H 'Content-Type: application/json' \
       -H 'X-Sidecar-Token: <ANTIGRAVITY_SIDECAR_UI_TOKEN>' \
       -d '{"maxConcurrentResumes": 15, "overflowPolicy": "cap"}'
     ```
   - Or manually resume only the conversations you want inside `Antigravity.app` (the engine automatically disarms conversations once they transition to `RUNNING` or `NO_TOOL_CALL`).
4. **Clear the alert**: Click **Acknowledge** in the Dashboard UI or call:
   ```bash
   curl -sS -X POST http://127.0.0.1:<port>/api/alerts/ack \
     -H 'X-Sidecar-Token: <ANTIGRAVITY_SIDECAR_UI_TOKEN>'
   ```

### 4.4 Disk Reload Guard Self-Heal (IDE Extension)

After upgrading via `brew upgrade` or `make install-ide`, already-open Antigravity IDE windows continue running the older extension code in memory until the Extension Host restarts.

- `evaluateDiskVersionGuard()` (`src/auto-resumer.ts`) inspects `~/.antigravity-ide/extensions/` (ignoring entries marked in `.obsolete`) for a newer semver folder.
- **If the window is healthy** (`DOWNCOUNTING`, etc.): Displays a one-time information toast with a **Restart Extension Host** button and adds an `Update Ready on Disk` notice in the status-bar tooltip.
- **If the window is stuck in `API_DARK` or `SCHEMA_DRIFT`**: Automatically invokes `workbench.action.restartExtensionHost` once (`hasAttemptedAutoRestart`) so broken windows self-heal without manual intervention.

### 4.5 Stale `state.json` Warning (`OFFLINE / STALE`) in `agy-resumer status`

`isStateStale()` (`src/plugin/cli.ts`) marks the snapshot stale when `now - state.updatedAtMs > max(pollIntervalSeconds * 2.5, 180s)`.

Triage checklist:

1. Confirm `Antigravity.app` is open (the sidecar only runs while `Antigravity.app` is active).
2. Verify the plugin bundle is installed:
   ```bash
   ls -la ~/.gemini/config/plugins/antigravity-credit-resumer/sidecars/resumer/sidecar.js
   ```
3. Check the sidecar log for startup or Hub discovery errors:
   ```bash
   tail -n 50 ~/.gemini/antigravity-credit-resumer/logs/sidecar.log
   ```
4. Probe the sidecar health endpoint using the `dashboardUrl` printed by `agy-resumer status`:
   ```bash
   curl -sS http://127.0.0.1:<port>/healthz
   ```
5. Re-sync the plugin if files are missing or outdated: `antigravity-credit-resumer install-app` (or `make install-app`) and restart `Antigravity.app`.

### 4.6 Sleep / Wake & Overnight Execution

When the host OS enters sleep or standby, the Node.js event loop freezes and background timers pause. Because the resumer runs strictly in user-space, it cannot program hardware RTC wake alarms.

- **On manual wake**: The event loop immediately executes a `pollIntervalTick()`. If Wi-Fi or VPN is still re-associating, the tick transitions safely to `API_DARK` while preserving `waitingForRefill`, then auto-recovers and dispatches resumes on the next successful poll.
- **Preventing standby for unattended overnight runs**:
  - **macOS**: Run `caffeinate -i` (or `caffeinate -u -t 7200` for a 2-hour window) in a terminal.
  - **Windows**: Enable **PowerToys Awake** in the system tray.
  - **OS Power Settings**: Set plugged-in sleep to *Never* (the display may still turn off safely).

---

## 5. Docs Build & Public Airlock Operations

The repository follows a private-workspace to clean-public-repo ("Git Airlock") release workflow managed via the root [`Makefile`](../Makefile):

| Target | Purpose |
| --- | --- |
| `make docs` | Validates `docs/architecture/archimate/model.archimate.xml`, regenerates ArchiMate & C4 SVGs (PlantUML), behavioral/control-plane diagrams (D2), and quantitative graphs (`generate_graphs.py`), compiles the Executive A4 PDF (`docs/dist/antigravity-credit-resumer-solution-architecture.pdf`) via Pandoc + WeasyPrint, and runs `make docs-check` |
| `make docs-check` | Runs relative-link, print-hygiene, privacy, and architecture-drift fitness gates (`scripts/verify_architecture_drift.py` and `scripts/generate_status_summary.py --check`) across `README.md`, `docs/`, `plugin/`, and `src/` |
| `make sync` | Compiles sources, mirrors allowlisted public files (`src/`, `plugin/`, `scripts/generate-brew-formula.js`, `README.md`, `CHANGELOG.md`, `Makefile`, and `docs/` excluding PDF staging) into the git-ignored `./publish/` repository, enforces a fail-closed privacy leak check, and runs a sanity `npm run compile` inside `publish/` |
| `make push-github` | Executes `make sync`, commits clean deltas in `./publish/`, and pushes to GitHub `origin main` |
| `make install-brew-local` | Packages the dual-host tarball (`dist/antigravity-credit-resumer-<version>.tar.gz`), computes SHA-256, updates the local Homebrew tap formula via `scripts/generate-brew-formula.js`, runs `brew upgrade` / `brew reinstall`, and refreshes `~/.gemini/config/plugins/antigravity-credit-resumer/` |

---

## Related Documentation

- [Solution Architecture (`docs/architecture/solution-architecture.md`)](./architecture/solution-architecture.md)
- [Architecture Hub (`docs/architecture/README.md`)](./architecture/README.md) & [Live Status Summary (`docs/architecture/status-summary.md`)](./architecture/status-summary.md)
- [Architecture Decision Records (`docs/architecture/adrs/README.md`)](./architecture/adrs/README.md) (`ADR-001` through `ADR-009`)
- [Threat Model & Privacy (`docs/architecture/threat-model-and-privacy.md`)](./architecture/threat-model-and-privacy.md)
- [Model Detection & Pool Classification (`docs/model-detection.md`)](./model-detection.md)

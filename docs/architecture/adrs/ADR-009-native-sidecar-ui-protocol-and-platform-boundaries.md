# ADR-009: Native Antigravity App Sidecar UI Protocol & Platform Boundaries

**Status:** Accepted

- **Date**: 2026-12-29
- **Deciders**: Solution Architecture
- **Applies To**: `plugin/plugin.json`, `plugin/sidecars/resumer/sidecar.json`, `plugin/assets/logo.svg`, `src/plugin/sidecar-main.ts`, `src/plugin/dashboard-html.ts`
- **Related ADRs**: [ADR-001](./ADR-001-local-connect-rpc-discovery.md), [ADR-002](./ADR-002-dual-host-shared-core.md), [ADR-005](./ADR-005-overflow-safety-fuse-and-stagger.md), [ADR-008](./ADR-008-local-sidecar-dashboard-and-file-cli.md)

## Context and Problem Statement

In **Antigravity App (`Antigravity.app` v2.43.1)**, native plugin sidecars run as persistent background Node.js processes (`node sidecar.js`) managed by the host supervisor. To appear natively inside the Antigravity App UI (both in the conversation toolbar Aux Pane and in the left Sidebar) rather than remaining an invisible headless process, a plugin must satisfy Antigravity's native Sidecar Web UI protocol:

1. **Manifest View Registration**: The host only mounts sidecar WebViews when `sidecar.json` declares `has_web_ui: true`, `display_name`, and explicit `ui_config.views` entrypoints (`SIDECAR_UI_ENTRYPOINT_AUX_PANE` and `SIDECAR_UI_ENTRYPOINT_SIDEBAR`), while `plugin.json` supplies the plugin brand mark (`logo: "assets/logo.svg"`) and starter `suggestedPrompts`.
2. **Host-Assigned Port, Preload Bridge, & Loopback Authentication**: Antigravity injects `ANTIGRAVITY_SIDECAR_WEB_PORT` (the exact loopback port the WebView iframe targets) and `ANTIGRAVITY_SIDECAR_UI_TOKEN` (a per-session secret token expected on mutating requests), and expects the sidecar HTTP server to serve `/preload.js` from Antigravity's local `sidecar_sdk/preload.js` so `window.sidecar.fetch` and `window.sidecar.ui.setTabTitle` work seamlessly inside the WebView.
3. **Host PID Enrichment**: When Antigravity launches the sidecar with `ANTIGRAVITY_LS_ADDRESS` and `ANTIGRAVITY_CSRF_TOKEN` but leaves `ANTIGRAVITY_LS_PID` unset, the sidecar must still resolve an accurate `hubPid` for diagnostics and dashboard metadata.
4. **Antigravity v2.43.1 Platform Boundaries**: Unlike VS Code's extensible StatusBar API in Antigravity IDE, Antigravity App v2.43.1 renders a static SVG plugin icon (`assets/logo.svg`) and does **not** expose a host API to mutate icon colors, draw numeric badges, or update hover tooltips while the Aux Pane / Sidebar panel is closed.

An earlier prototype that bound an arbitrary ephemeral port (`SIDECAR_PORT || 0`), emitted an ad-hoc stdout JSON handshake, and left loopback `POST` routes unauthenticated could not render inside Antigravity App's native panes and left local mutating endpoints open to any same-user process. We need a protocol-compliant, zero-dependency, authenticated Sidecar Web UI architecture that integrates cleanly with Antigravity App while transparently documenting v2.43.1 platform boundaries.

## Decision Drivers

- **Native Antigravity App Integration**: Appear directly in Antigravity App's Aux Pane toolbar (`show_in_toolbar: true`) and Sidebar with matching host light/dark theme variables and live tab-title telemetry.
- **Authenticated Mutating Loopback Routes**: Protect `POST /api/config` and `POST /api/alerts/ack` against unauthorized local callers via `ANTIGRAVITY_SIDECAR_UI_TOKEN` (`X-Sidecar-Token` / `?token=`).
- **Zero-Dependency CJS Bundle & Vitest Ergonomics**: Keep `dist/plugin/sidecar.js` a self-contained pure-Node CJS bundle with zero external npm dependencies and fast, deterministic `http.Server` testing under Vitest.
- **Autonomous Persistent Background Execution**: Maintain a continuous 24/7 polling and refill-dispatch daemon independent of active chat tool calls.
- **Graceful Standalone & Test Fallback**: Allow the dashboard server to boot outside Antigravity App (automated tests and local browser inspection) without crashing when `ANTIGRAVITY_SIDECAR_WEB_PORT`, `ANTIGRAVITY_SIDECAR_UI_TOKEN`, or `sidecar_sdk/preload.js` are absent.

## Considered Options

1. **Protocol-Compliant Node `http.Server` + `sidecar_sdk/preload.js` + Single-File HTML/CSS/JS Dashboard (Selected)** — Implement Antigravity's native sidecar HTTP, `/preload.js`, `X-Sidecar-Token`, CSS variable, and `setTabTitle` protocol directly on Node's built-in `http.Server`, paired with declarative `sidecar.json` / `plugin.json` manifests.
2. **ESM-Only `SidecarApp` Wrapper SDK** — Import Antigravity's internal ESM `sidecar_sdk` `SidecarApp` wrapper directly inside the sidecar entry point.
3. **MCP Apps UI** — Package the dashboard as an MCP server tool UI rendered inline or in a sidecar when invoked by an agent.
4. **Standalone macOS Menu-Bar / Electron Companion App** — Ship a separate desktop application outside Antigravity App to display live status and settings.
5. **Unauthenticated Ephemeral Port + Stdout JSON Handshake** — Bind an ephemeral port (`SIDECAR_PORT || 0`), print a custom ready event to stdout, and serve unauthenticated loopback routes.

| Option | Native Antigravity UI Integration | Persistent Background Daemon | Bundle & Test Simplicity | Loopback Mutation Security | Decision |
| --- | --- | --- | --- | --- | --- |
| **Protocol-Compliant Node `http.Server` + `/preload.js` + Single-File HTML (Chosen)** | Full — Aux Pane toolbar + Sidebar + host CSS variables + live `setTabTitle` | Yes (`restart_policy: "always"`) | High — pure-Node CJS, zero external deps, instant Vitest `http.Server` tests | High — enforces `X-Sidecar-Token` / `?token=` (`401` on mismatch) | **Selected** |
| ESM-Only `SidecarApp` Wrapper SDK | Full | Yes | Poor — CJS/ESM bundling friction with `esbuild.js` & Vitest, tight coupling to internal host SDK path | High | Rejected |
| MCP Apps UI | Partial — agent-invoked only | No — no persistent background daemon for unattended polling/refill | Medium | Host-managed | Rejected |
| Standalone macOS / Electron Companion App | None — extra app-switching overhead & separate theme | Requires separate OS daemon / Login Item | Poor — code signing, notarization, multi-MB binary bloat | High | Rejected |
| Unauthenticated Ephemeral Port + Stdout JSON | Broken — invisible to Antigravity `ui_config.views` host loader | Yes | High | Poor — unauthenticated `POST` mutations on loopback | Rejected |

## Decision Outcome

Adopt a **protocol-compliant, zero-dependency Node `http.Server` Sidecar Web UI architecture** aligned with Antigravity App's native sidecar contract:

1. **Declarative Plugin & Sidecar Manifests (`plugin/plugin.json`, `plugin/sidecars/resumer/sidecar.json`)**:
   - `plugin/plugin.json` declares `"logo": "assets/logo.svg"` (vector mark at `plugin/assets/logo.svg`) and three `suggestedPrompts` guiding users to query quota pools, inspect armed chats/alerts, or tune `overflowPolicy`.
   - `plugin/sidecars/resumer/sidecar.json` declares `"restart_policy": "always"`, `"display_name": "Credit Auto-Resumer"`, `"has_web_ui": true`, and `"ui_config.views"` with two views:
     - `SIDECAR_UI_ENTRYPOINT_AUX_PANE` at `"path": "/"` with `"title": "Credit Auto-Resumer"` and `"show_in_toolbar": true`.
     - `SIDECAR_UI_ENTRYPOINT_SIDEBAR` at `"path": "/?view=sidebar"` with `"title": "Credit Auto-Resumer"`.

2. **Protocol-Compliant Loopback HTTP Server (`src/plugin/sidecar-main.ts`)**:
   - **Port Binding (`resolveSidecarWebPort`)**: Binds strictly to `127.0.0.1` on `ANTIGRAVITY_SIDECAR_WEB_PORT` when injected by Antigravity App, falling back to `SIDECAR_PORT` for standalone launches and `0` (ephemeral port) for automated Vitest runs or explicit `dashboardPort` overrides.
   - **Preload Bridge Endpoint (`GET /preload.js`)**: `loadSidecarPreloadJs()` reads Antigravity's `~/.gemini/antigravity/lib/node_modules/sidecar_sdk/preload.js` (or an injected test override) and serves it as `application/javascript; charset=utf-8`, falling back to a benign comment stub in standalone mode.
   - **Authenticated Mutating Routes (`isAuthorizedSidecarRequest`)**: When `ANTIGRAVITY_SIDECAR_UI_TOKEN` is present (`options.uiToken`), every non-`GET` request (`POST /api/config`, `POST /api/alerts/ack`) MUST present a matching token via the `X-Sidecar-Token` request header or `?token=` query parameter; missing or mismatched tokens are rejected immediately with HTTP `401` (`{"error":"unauthorized"}`). `POST /api/config` also enforces a `64 KiB` body cap and validates payloads via `validateResumerConfig()` ([ADR-008](./ADR-008-local-sidecar-dashboard-and-file-cli.md)).
   - **Read & Liveness Routes**: Serves `GET /` and `GET /index.html` (including query variants such as `/?view=sidebar`), `GET /healthz` (`{ ok: true, version }`), and `GET /api/state` (live `PluginStateSnapshot`).
   - **Hub PID Resolution (`resolveHubTargetFromEnvOrFiles`)**: When `ANTIGRAVITY_LS_ADDRESS` and `ANTIGRAVITY_CSRF_TOKEN` are injected by Antigravity App without `ANTIGRAVITY_LS_PID`, falls back to `discoverHubProcessesFromFiles()` matching the active port in `~/.gemini/antigravity/daemon/hub_<port>.json` so `hubPid` is populated accurately in `state.json` and the Dashboard header.

3. **Native Theme & Tab-Title Frontend Bridge (`src/plugin/dashboard-html.ts`)**:
   - Single-file, zero-dependency HTML/CSS/JS view (`renderDashboardHtml()`) compiled directly into `dist/plugin/sidecar.js` with zero external CDN requests.
   - Loads `<script src="/preload.js"></script>` in `<head>` and routes all requests through `apiFetch()` (`window.sidecar?.fetch ?? fetch`) so Antigravity's preload bridge automatically attaches `X-Sidecar-Token` on `POST` mutations while standalone browsers fall back cleanly to native `fetch()`.
   - Binds Antigravity host CSS theme variables (`--background`, `--card`, `--card-border`, `--foreground`, `--muted-foreground`, `--border`, `--primary`, `--primary-foreground`, `--error`, `--font-family`, `--editor-font-family`) with `prefers-color-scheme` light/dark fallbacks.
   - Polls `GET /api/state` every `4s`, escapes all untrusted dynamic text via `esc()` before DOM insertion, and updates the live Antigravity tab title via `window.sidecar.ui.setTabTitle(...)`:
     - Active unacknowledged overflow alert: `⚠ N halted · Resumer` (or `⚠ N overflow · Resumer` under `cap` policy).
     - Armed conversations waiting for refill: `⏳ N armed · Resumer`.
     - Healthy monitoring: `<minPct>% · Resumer` (e.g., `82% · Resumer`).

4. **Documented Antigravity v2.43.1 Platform Boundaries**:
   - Antigravity App v2.43.1 renders `plugin/assets/logo.svg` statically in the toolbar and sidebar and exposes **no host API** to dynamically change icon color, overlay badge counts, or mutate hover tooltips while the panel is closed.
   - Consequently, live at-a-glance status inside Antigravity App is delivered via `window.sidecar.ui.setTabTitle(...)` while a panel tab is open, supplemented by macOS desktop notifications (`osascript`) for overflow/resume events and by the offline-safe `agy-resumer status` CLI & `/credit-resumer` skill ([ADR-008](./ADR-008-local-sidecar-dashboard-and-file-cli.md)) when panels are closed.

## Consequences

### Positive

- **First-Class Native App UX**: Users open the live quota dashboard with one click from either the Aux Pane toolbar or the Sidebar, styled seamlessly in Antigravity's active theme with live percentage/armed/halted status in the tab header.
- **Hardened Loopback Mutation Boundary**: Validating `ANTIGRAVITY_SIDECAR_UI_TOKEN` via `X-Sidecar-Token` / `?token=` closes unauthorized same-user loopback `POST` tampering whenever running inside Antigravity App.
- **Tiny, Fast-Testing, Zero-Dependency Bundle**: Avoiding an ESM-only wrapper SDK or SPA framework keeps `dist/plugin/sidecar.js` lean, eliminates CJS/ESM interop failures in `esbuild.js`, and lets Vitest exercise the full HTTP + auth + HTML contract in milliseconds.
- **Accurate Diagnostics**: Resolving `hubPid` from `hub_<port>.json` eliminates `?` placeholder PIDs in the Dashboard header and `state.json`.

### Negative

- **Closed-Panel Status Blind Spot (Host Platform Limitation)**: Until Antigravity App exposes dynamic toolbar icon, badge, or closed-panel tooltip APIs, users who close the Aux Pane and Sidebar tabs cannot see live quota percentages in the toolbar icon itself.
- **Direct Coupling to Internal Preload Path**: Serving `~/.gemini/antigravity/lib/node_modules/sidecar_sdk/preload.js` directly depends on Antigravity's local SDK path and `window.sidecar` browser bridge staying backward-compatible.
- **Read-Only `GET` Routes Remain Open on Loopback**: `GET /`, `GET /healthz`, `GET /preload.js`, and `GET /api/state` do not require `X-Sidecar-Token` so Antigravity's initial iframe load and health probes succeed without custom headers; blast radius is bounded because `GET /api/state` contains zero secrets or transcript contents.

### Guardrails

- `server.listen()` MUST bind explicitly to `'127.0.0.1'` (never `0.0.0.0` or `::`).
- Every non-`GET` route MUST check `isAuthorizedSidecarRequest()` against `options.uiToken` (`ANTIGRAVITY_SIDECAR_UI_TOKEN`) and return HTTP `401` on mismatch.
- `renderDashboardHtml()` MUST load `<script src="/preload.js"></script>`, route requests through `window.sidecar?.fetch ?? fetch`, and HTML-escape (`esc()`) every dynamic field before DOM insertion to prevent stored XSS.
- `POST /api/config` MUST retain its `64 KiB` body limit and route every payload through `validateResumerConfig()`.
- `GET /api/state` MUST NEVER expose `csrfToken`, `ANTIGRAVITY_SIDECAR_UI_TOKEN`, OAuth tokens, or raw transcript bodies.

## Re-Check / Invalidation Triggers

Revisit this decision if any of the following measurable events occur:

- **Dynamic Closed-Panel UI APIs Added to Antigravity App**: Antigravity releases host APIs such as `setIcon`, `setBadge`, `setTooltip`, or native status-bar items for sidecar plugins—revisit immediately to provide closed-panel live quota percentage, color-coded warnings, and armed/halted badges.
- **`sidecar_sdk/preload.js` or `window.sidecar` Contract Changes**: Antigravity relocates or deprecates `~/.gemini/antigravity/lib/node_modules/sidecar_sdk/preload.js`, renames `window.sidecar.fetch` / `window.sidecar.ui.setTabTitle`, or alters host CSS theme variable names.
- **Sidecar WebView Auth or Transport Changes**: Antigravity changes `ANTIGRAVITY_SIDECAR_WEB_PORT` / `ANTIGRAVITY_SIDECAR_UI_TOKEN` injection, requires token verification on `GET` routes, or migrates sidecar WebViews from loopback TCP to Unix sockets or custom Electron IPC channels.
- **Official Dual CJS/ESM Sidecar SDK Published**: Antigravity publishes a versioned, CJS/ESM-compatible `@antigravity/sidecar-sdk` package with stable semver guarantees, reducing the maintenance advantage of a raw `http.Server`.
- **`sidecar.json` View Entrypoint Enum Changes**: Antigravity renames or deprecates `SIDECAR_UI_ENTRYPOINT_AUX_PANE`, `SIDECAR_UI_ENTRYPOINT_SIDEBAR`, or `show_in_toolbar`.

## Verification & Traceability

- **Source Modules & Manifests**:
  - `plugin/plugin.json` (`logo: "assets/logo.svg"`, `suggestedPrompts`)
  - `plugin/assets/logo.svg` (static plugin SVG icon)
  - `plugin/sidecars/resumer/sidecar.json` (`display_name`, `has_web_ui: true`, `ui_config.views` with `SIDECAR_UI_ENTRYPOINT_AUX_PANE` + `show_in_toolbar: true` and `SIDECAR_UI_ENTRYPOINT_SIDEBAR`)
  - `src/plugin/sidecar-main.ts` (`resolveSidecarWebPort`, `loadSidecarPreloadJs`, `isAuthorizedSidecarRequest`, `createDashboardServer`, `resolveHubTargetFromEnvOrFiles`, `startSidecar`)
  - `src/plugin/dashboard-html.ts` (`renderDashboardHtml`, `/preload.js` script tag, `apiFetch`, host CSS theme variables, `window.sidecar.ui.setTabTitle`, `esc()`)
- **Automated Tests**:
  - `tests/sidecar-dashboard.test.ts` (`ANTIGRAVITY_SIDECAR_WEB_PORT` precedence over `SIDECAR_PORT` and `0` fallback, `hub_<port>.json` `hubPid` resolution, `GET /preload.js`, `GET /?view=sidebar`, HTTP `401` rejection on missing/wrong `X-Sidecar-Token`, HTTP `200` acceptance via `X-Sidecar-Token` header and `?token=` query param, `window.sidecar` & `setTabTitle` rendering, `POST /api/config` validation, and `POST /api/alerts/ack`)

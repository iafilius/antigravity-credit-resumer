# ADR-001: Local Connect-RPC Discovery & Host Discrimination

**Status:** Accepted

- **Date**: 2026-12-27
- **Deciders**: Solution Architecture
- **Applies To**: Antigravity IDE Extension (`src/extension.ts`, `src/core/process-detector.ts`) and Antigravity App Sidecar (`src/plugin/sidecar-main.ts`, `src/core/process-detector.ts`)
- **Related ADRs**: [ADR-002](./ADR-002-dual-host-shared-core.md), [ADR-007](./ADR-007-schema-drift-and-self-healing-reload.md), [ADR-008](./ADR-008-local-sidecar-dashboard-and-file-cli.md), [ADR-009](./ADR-009-native-sidecar-ui-protocol-and-platform-boundaries.md)

## Context and Problem Statement

`antigravity-credit-resumer` must inspect live quota telemetry (`5h` and `weekly` buckets, per-model remaining fractions), enumerate Cascade trajectories, and dispatch continuation messages to interrupted agent sessions. Antigravity does not publish a public cloud REST API for personal quota management, and scraping browser cookies or OAuth bearer tokens to query remote Google backends directly would introduce severe credential-handling risk, violate local-only privacy expectations, and break whenever cloud auth flows rotate.

At the same time, Antigravity runs across multiple distinct local runtime topologies on macOS, Linux, and Windows:

- **Antigravity IDE** spawns per-window `language_server_*` processes (with `--app_data_dir=antigravity-ide` or `--extension_server_port`) alongside the built-in `google.google-antigravity` / `google.antigravity` extension.
- **Antigravity App (`Antigravity.app`)** runs a persistent standalone Hub language server (`--app_data_dir=antigravity`, `--subclient_type=hub` or `--standalone`) that writes a JSON discovery manifest to `~/.gemini/antigravity/daemon/hub_<pid>.json` (or `hub_<port>.json`) and injects `ANTIGRAVITY_LS_ADDRESS` and `ANTIGRAVITY_CSRF_TOKEN` into native plugin sidecars.
- **Antigravity CLI (`agy`)** can launch headless hub instances (`--hub`, `--hub-port`).
- Some builds pass the Connect-RPC CSRF token via `--csrf_token`, whereas newer hardened builds pass `ANTIGRAVITY_SERVER_CSRF_TOKEN` in the process environment instead of argv, and listen on either self-signed HTTPS or plaintext HTTP loopback ports.

We need a deterministic, cross-platform, local-only discovery and transport strategy that discriminates between hosts accurately and never sends traffic off-machine.

## Decision Drivers

- **Zero-Cloud Privacy & Credential Isolation**: Never read Google OAuth tokens or browser cookies and never emit off-machine network traffic.
- **Cross-Platform Determinism**: Discover local language servers reliably across macOS, Linux, and Windows without native binary addons.
- **Accurate Host Discrimination**: Distinguish `ide`, `app`, and `cli` processes cleanly so IDE windows bind to their workspace process and App sidecars target the Hub.
- **Resilience to Packaging Evolution**: Survive shifts between `--csrf_token` argv flags, `ANTIGRAVITY_SERVER_CSRF_TOKEN` environment variables, daemon JSON manifests, and self-signed HTTPS vs. plaintext HTTP loopback listeners.
- **Minimal Steady-State CPU Overhead**: Avoid spawning `ps`/`lsof` subprocesses on every polling tick.

## Considered Options

1. **Tiered Loopback Connect-RPC Discovery (Selected)** — Combine in-process extension exports (IDE Tier 1), OS process/port/env discovery (IDE Tier 2), injected sidecar env vars + `hub_*.json` manifests (App Hub), and strict `127.0.0.1` HTTPS-to-HTTP Connect-RPC transport.
2. **Direct Cloud API Calls (OAuth / Cookie Extraction)** — Read Google auth tokens locally and call remote backend endpoints directly.
3. **VS Code Public Extension API Only** — Rely solely on exports from the built-in Antigravity VS Code extension.
4. **UI Automation / AppleScript Keystrokes** — Automate the desktop GUI to inspect status and type continuation prompts.

| Option | Local Privacy | Cross-Platform | Dual-Host Accuracy | Maintenance Risk | Decision |
| --- | --- | --- | --- | --- | --- |
| **Tiered Loopback Connect-RPC Discovery (Chosen)** | Zero cloud egress; reuses local CSRF-authenticated RPC | macOS, Linux, Windows (`ps`/`lsof`, `/proc`, `wmic`/`netstat`, `hub_*.json`) | High — explicit `ide`/`app`/`cli` classification + workspace binding | Medium — private local RPC contract mitigated by ADR-007 schema-drift guard | **Selected** |
| Direct Cloud API Calls (OAuth / Cookie Extraction) | Poor — reads Google auth tokens and makes external HTTPS calls | High | Low — cannot inspect live local Cascade trajectories cleanly | Very High — auth rotation, ToS risk, security audit failure | Rejected |
| VS Code Public Extension API Only | High | High | Low — fails completely in standalone `Antigravity.app` and breaks if built-in extension exports change | Low | Rejected (used only as IDE Tier 1) |
| UI Automation / AppleScript Keystrokes | High | Poor — macOS-only Accessibility permissions, breaks when minimized/locked | Very Low — cannot read quota fractions or run headless | High — fragile against UI layout changes | Rejected |

## Decision Outcome

Adopt a **tiered, loopback-only (`127.0.0.1`) Connect-RPC discovery and transport layer** centered in `src/core/process-detector.ts`, with host-specific entry points in `src/extension.ts` and `src/plugin/sidecar-main.ts`:

1. **Strict Loopback Connect-RPC Transport (`postConnectRpc`)**:
   - All RPC calls target `127.0.0.1` exclusively via `POST` with headers `Content-Type: application/json`, `Connect-Protocol-Version: 1`, and `X-Codeium-Csrf-Token: <csrfToken>`.
   - Requests attempt HTTPS first (`rejectUnauthorized: false`, `agent: false` for local self-signed certs and fresh sockets) and automatically fall back to HTTP on connection error.
   - Core endpoints consumed:
     - `POST /exa.language_server_pb.LanguageServerService/GetUserStatus`
     - `POST /exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary`
     - `POST /exa.language_server_pb.LanguageServerService/GetAllCascadeTrajectories`
     - `POST /exa.language_server_pb.LanguageServerService/SendUserCascadeMessage`

2. **Host-Tailored Tiered Discovery**:
   - **IDE Extension Tier 1 (Zero-Shell In-Process Bridge)**: `resolveWindowProcessFromAgyExtension()` in `src/extension.ts` inspects exports of the built-in `google.google-antigravity` or `google.antigravity` extension for `csrfToken` and `port` / `client.serverUrl`.
   - **IDE Extension Tier 2 (OS Process & Port Discovery Fallback)**: When Tier 1 is unavailable or fails transiently, `detectProcesses()` runs `ps -ax -o pid,command` (macOS/Linux) or `wmic` (Windows), extracts `--csrf_token` or falls back to `fetchProcessEnvCsrfTokens()` (`/proc/<pid>/environ` on Linux, `ps eww -p <pids> -o pid=,command=` on macOS/Linux) for `ANTIGRAVITY_SERVER_CSRF_TOKEN`, maps listening TCP ports via `lsof -nP -iTCP -sTCP:LISTEN` / `netstat -ano -p tcp`, and falls back to `resolvePortsForCandidate()` probing `base`, `[+1..+10, -5..-1]`, and `[+11..+120]` (chunks of 25, `250ms` timeout) with `GetUserStatus`.
   - **App Sidecar Discovery (`resolveHubTargetFromEnvOrFiles`)**: Reads `ANTIGRAVITY_LS_ADDRESS` + `ANTIGRAVITY_CSRF_TOKEN` / `ANTIGRAVITY_SERVER_CSRF_TOKEN` injected by `Antigravity.app` first (enriching missing `ANTIGRAVITY_LS_PID` from daemon manifests per [ADR-009](./ADR-009-native-sidecar-ui-protocol-and-platform-boundaries.md)); falls back to `discoverHubProcessesFromFiles()` scanning `~/.gemini/antigravity/daemon/hub_*.json` and validating PID liveness via `process.kill(pid, 0)` (treating `EPERM` as alive).

3. **Explicit Host Discrimination (`inferHostKindFromCommandLine`)**:
   - Classifies every discovered process into `'ide' | 'app' | 'cli' | 'unknown'` using `--app_data_dir`, `--subclient_type`, binary path (`Antigravity IDE.app` vs. `Antigravity.app`), and CLI flags (`--hub`, `--hub-port`, `--extension_server_port`).
   - IDE windows bind to their specific workspace process using `findTargetWorkspaceProcess()` and `hasProcessOpenFileInWorkspace()` (`lsof -p <pid> -Fn`), caching resolved processes in `cachedProcesses` and refreshing the OS shell scan only on cache miss, dead PID (`ESRCH`), or every 10th polling tick (`tickCount % 10 === 0`).

## Consequences

### Positive

- **Strict Zero-Egress Privacy**: All network traffic stays inside `127.0.0.1`; no Google OAuth tokens, cookies, or prompt contents ever leave the local host.
- **Resilient Across Antigravity Builds**: Combining built-in extension exports, `hub_*.json` manifests, CLI flags, environment-variable CSRF tokens, and tiered HTTPS-to-HTTP port probing survives packaging shifts across IDE and App releases.
- **Low Steady-State CPU Overhead**: IDE Tier 1 avoids spawning OS subprocesses entirely when available; Tier 2 caches discovered PIDs/ports and runs full `ps`/`lsof` scans at most once every 10 ticks (~10 minutes at default 60s cadence).

### Negative

- **Private Local Contract Dependency**: Connect-RPC paths and Protobuf JSON shapes are internal to Antigravity and may evolve between releases without advance notice.
- **Platform Asymmetry on Env-Var CSRF Extraction**: Reading `ANTIGRAVITY_SERVER_CSRF_TOKEN` from another process's environment works on Linux (`/proc/<pid>/environ`) and macOS (`ps eww`), whereas Windows relies on `--csrf_token` or `hub_*.json` manifests.
- **Self-Signed Loopback TLS Bypass**: `rejectUnauthorized: false` is required on `127.0.0.1` because Antigravity generates ephemeral local certificates; scope must remain strictly pinned to `127.0.0.1`.

### Guardrails

- `postConnectRpc()` MUST hardcode `hostname: '127.0.0.1'` and MUST NEVER accept arbitrary remote hostnames or URLs.
- CSRF tokens extracted during discovery MUST stay in-memory only and MUST NEVER be written to `state.json`, `config.json`, `sidecar.log`, or `<workspace>/.logs/`.
- Discovery failures when the Antigravity host is present MUST escalate to `SCHEMA_DRIFT` after retry exhaustion rather than failing silently (see [ADR-007](./ADR-007-schema-drift-and-self-healing-reload.md)).

## Re-Check / Invalidation Triggers

Revisit this decision if any of the following measurable events occur:

- **Official Local SDK / Plugin Quota API Ships**: Antigravity publishes a stable, documented local API or SDK method for querying dual-window quota and resuming trajectories across both IDE and App, making private Connect-RPC discovery unnecessary.
- **Daemon Manifest or Env-Var Contract Changes**: Antigravity stops writing `~/.gemini/antigravity/daemon/hub_*.json` or renames `ANTIGRAVITY_LS_ADDRESS` / `ANTIGRAVITY_CSRF_TOKEN` / `ANTIGRAVITY_SERVER_CSRF_TOKEN`.
- **OS Hardening Blocks Same-User Process Inspection**: A macOS, Linux, or Windows security update blocks `ps eww`, `/proc/<pid>/environ`, `lsof`, or `wmic` (e.g., `wmic` removal on newer Windows 11 builds) without a manifest fallback.
- **Repeated Upstream Discovery Breakage**: `SCHEMA_DRIFT` or discovery failure occurs across 2 or more consecutive Antigravity releases due to port-binding or Connect-RPC transport changes (e.g., migration from TCP loopback to Unix domain sockets).

## Verification & Traceability

- **Source Modules**:
  - `src/core/process-detector.ts` (`inferHostKindFromCommandLine`, `discoverHubProcessesFromFiles`, `fetchProcessEnvCsrfTokens`, `detectProcesses`, `resolvePortsForCandidate`, `postConnectRpc`, `probeHttpsPort`, `hasProcessOpenFileInWorkspace`)
  - `src/extension.ts` (`resolveWindowProcessFromAgyExtension`, `pollIntervalTick`)
  - `src/plugin/sidecar-main.ts` (`resolveHubTargetFromEnvOrFiles`)
- **Automated Tests**:
  - `tests/process-detector.test.ts` (command-line parsing, `lsof`/`netstat` parsers, env CSRF extraction, `hub_*.json` discovery, host-kind discrimination, HTTPS/HTTP Connect-RPC fallback)
  - `tests/sidecar-dashboard.test.ts` (`resolveHubTargetFromEnvOrFiles` env-var precedence and daemon manifest fallback)
  - `tests/integration/extension.test.ts` (end-to-end extension activation and mocked Connect-RPC handshake)

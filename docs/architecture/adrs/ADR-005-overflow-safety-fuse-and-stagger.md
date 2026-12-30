# ADR-005: Overflow Safety Fuse & Staggered Batch Dispatch

**Status:** Accepted

- **Date**: 2026-12-27
- **Deciders**: Solution Architecture
- **Applies To**: `src/core/hub-resumer-engine.ts`, `src/core/state-store.ts`, `src/plugin/sidecar-main.ts`, `src/plugin/dashboard-html.ts`
- **Related ADRs**: [ADR-002](./ADR-002-dual-host-shared-core.md), [ADR-004](./ADR-004-interruption-scoped-eligibility-fence.md), [ADR-006](./ADR-006-cross-host-claim-ledger.md), [ADR-008](./ADR-008-local-sidecar-dashboard-and-file-cli.md), [ADR-009](./ADR-009-native-sidecar-ui-protocol-and-platform-boundaries.md)

## Context and Problem Statement

In the per-window Antigravity IDE extension, each Extension Host instance manages at most one active workspace conversation. By contrast, the persistent **Antigravity App Sidecar** (`HubResumerEngine`) has global authority over **every workspace and root conversation** registered in the local Antigravity Hub.

That global reach introduces a severe **blast-radius hazard**: if an account runs many parallel agent sessions, or if a subtle upstream API anomaly marks dozens of trajectories with `EXECUTOR_TERMINATION_REASON_ERROR` simultaneously during a depletion event, dispatching all of them in a single simultaneous burst on quota refill could:

1. Immediately re-exhaust the newly refilled `5h` quota pool in seconds via parallel LLM tool loops.
2. Trigger upstream `429` / `RESOURCE_EXHAUSTED` throttling or local workstation CPU/memory saturation across spawned terminal tools.
3. Cause unexpected concurrent edits across unrelated workspaces without human awareness.

We need a configurable, fail-safe blast-radius control layer built directly into the Hub batch dispatcher.

## Decision Drivers

- **Fail-Closed Blast-Radius Protection**: Prevent anomalous mass-error waves from silently firing dozens of autonomous agent sessions.
- **Deterministic Recency Prioritization**: Always prioritize the user's most recently active conversations when bounded dispatch is enabled.
- **Smooth Quota & Workstation Pacing**: Stagger multi-chat dispatches to avoid instantaneous `429` / `RESOURCE_EXHAUSTED` bursts and CPU spikes.
- **Mid-Batch Self-Preservation**: Abort and re-arm undispatched conversations cleanly if the pool re-exhausts mid-wave.
- **Full Operational Auditability**: Surface halted and skipped candidates clearly in `state.json`, the Sidecar Dashboard, CLI output, and desktop notifications.

## Considered Options

1. **Dual-Policy Safety Fuse (`halt` default / `cap` opt-in) + Staggered Dispatch + Mid-Batch Abort (Selected)** — Enforce `maxConcurrentResumes` fail-closed by default, support opt-in recency-sorted `cap`, stagger dispatches by `resumeStaggerSeconds`, and abort/re-arm on HTTP `429` / `RESOURCE_EXHAUSTED`.
2. **Unlimited Parallel `Promise.all` Dispatch** — Resume every armed conversation simultaneously as soon as quota returns.
3. **Silent Hard Cap Without Alerting** — Drop candidates beyond a fixed ceiling without emitting an `OverflowAlert`.
4. **Interactive Confirmation Before Every Single Resume** — Require explicit user approval before sending any automated `"continue"`.

| Option | Prevents Runaway Blast Radius | Preserves Recent Work Under Overload | Rate-Limit Smoothness | Operational Visibility | Decision |
| --- | --- | --- | --- | --- | --- |
| **Dual-Policy Fuse (`halt` default / `cap` opt-in) + Stagger + Mid-Batch Abort (Chosen)** | Maximum (`halt` sends 0 messages on anomaly) | High (`cap` resumes top-N most recent; `halt` preserves queue) | High (`5s` default stagger + 429 abort) | High — `OverflowAlert` in `state.json`, Dashboard banner, CLI, macOS notification | **Selected** |
| Unlimited Parallel `Promise.all` Dispatch | None — severe runaway spend and local saturation risk | N/A | Poor — instantaneous burst | Low | Rejected |
| Silent Hard Cap Without Alerting | Medium | Medium | Medium | Poor — user never learns chats were dropped | Rejected |
| Interactive Confirmation Before Every Single Resume | Maximum | Low — breaks unattended overnight execution | High | High | Rejected (defeats core unattended-resume value proposition) |

## Decision Outcome

Implement a **three-layer Overflow Safety Fuse, Recency-Prioritized Staggered Dispatch, and Mid-Batch Re-Exhaustion Circuit Breaker** inside `HubResumerEngine.dispatchPoolRefill()` (`src/core/hub-resumer-engine.ts`), parameterized via `~/.gemini/antigravity-credit-resumer/config.json`:

1. **Deterministic Recency Prioritization**:
   - All armed candidates in the refilled pool (`gemini` or `3p`) are sorted descending by `lastModifiedTimeMs` (with deterministic lexical `cascadeId` tie-breaker) so the most recently active user work is always prioritized first.

2. **Configurable Overflow Safety Fuse (`maxConcurrentResumes` + `overflowPolicy`)**:
   - Tunables validated in `src/core/state-store.ts`:
     - `maxConcurrentResumes`: default `10`, clamped integer `>= 1`.
     - `overflowPolicy`: `'halt'` (default, fail-closed) or `'cap'`.
   - When `sorted.length > config.maxConcurrentResumes`:
     - **`overflowPolicy: 'halt'` (Fail-Closed Default)**: Dispatches **zero** messages, transitions `operationalState` to `'OVERFLOW_HALTED'`, emits `halted_overflow` events for every candidate, persists an unacknowledged `OverflowAlert` (including full candidate list with `action: 'halted'`), and fires a macOS desktop notification via `sendMacNotification()` (`osascript`). The alert remains active in the Dashboard UI and `agy-resumer status` until the user explicitly acknowledges it (`POST /api/alerts/ack`).
     - **`overflowPolicy: 'cap'` (Bounded Progression)**: Dispatches only the top `maxConcurrentResumes` most recently modified conversations (`action: 'resumed'`), disarms and records the remaining tail as `skipped_capped` (`action: 'skipped'`), and still raises a full `OverflowAlert` listing both resumed and skipped candidates for auditability.

3. **Staggered Batch Dispatch (`resumeStaggerSeconds`)**:
   - Tunable validated in `src/core/state-store.ts`: default `5` seconds, clamped integer `>= 0`.
   - For each candidate `i > 0` in the approved batch, the engine awaits `sleep(resumeStaggerSeconds * 1000)` before performing pre-dispatch trajectory re-verification ([ADR-004](./ADR-004-interruption-scoped-eligibility-fence.md)), atomic claim acquisition ([ADR-006](./ADR-006-cross-host-claim-ledger.md)), and `SendUserCascadeMessage`.

4. **Mid-Batch Quota Re-Exhaustion Abort**:
   - If `SendUserCascadeMessage` returns HTTP `429` or a body matching `/RESOURCE_EXHAUSTED|quota/i` (`quotaExhausted: true`) mid-wave, the loop immediately `break`s, logs a warning, **re-arms** the failed candidate and every remaining undispatched candidate (`j = i..toDispatch.length - 1`), sets `pools[poolKey].waitingForRefill = true`, and updates `depletionDetectedAtMs[poolKey]` so the remainder resumes cleanly on the next refill cycle.

## Consequences

### Positive

- **Fail-Closed Default Protection**: Shipping with `overflowPolicy: 'halt'` and `maxConcurrentResumes: 10` ensures an anomalous mass-error wave can never silently fire dozens of autonomous agent sessions.
- **Smooth Resource & Quota Utilization**: `5-second` staggered pacing prevents burst spikes on the local Hub server and lets live trajectory re-checks cancel dispatches if the user manually intervenes mid-wave.
- **Self-Preserving Under Mid-Wave Exhaustion**: Re-arming undispatched items on HTTP `429` / `RESOURCE_EXHAUSTED` ensures remaining conversations are neither lost nor spammed against an empty pool.

### Negative

- **Requires Human Intervention When `halt` Trips**: If a legitimate burst exceeds `maxConcurrentResumes` while `overflowPolicy === 'halt'`, those chats stay paused until the user reviews the alert, raises the threshold or switches to `'cap'`, and acknowledges it.
- **Extended Batch Duration Under Large Staggers**: Resuming 10 chats at a 5-second stagger spans ~45 seconds (`(N - 1) * resumeStaggerSeconds`), during which the sidecar stays in `DISPATCHING_BATCH`.

### Guardrails

- `DEFAULT_RESUMER_CONFIG.overflowPolicy` MUST remain `'halt'` (fail-closed) unless explicitly changed by the user in `config.json` or Dashboard UI.
- `maxConcurrentResumes` MUST be clamped to `>= 1` and `resumeStaggerSeconds` to `>= 0` inside `validateResumerConfig()`.
- Both `'halt'` and `'cap'` policies MUST populate `OverflowAlert.candidates` with per-conversation `cascadeId`, `summary`, and `action` so every halted or skipped chat is auditable.

## Re-Check / Invalidation Triggers

Revisit this decision if any of the following measurable events occur:

- **Native Hub Concurrency Governance**: Antigravity Hub introduces built-in server-side concurrency queues or native quota-resumption orchestration that supersedes client-side staggering.
- **Default Threshold Mismatch**: Typical power-user workloads routinely exceed `10` concurrent interrupted chats, causing recurring false-positive `OVERFLOW_HALTED` trips at the default `maxConcurrentResumes: 10`.
- **Persistent Mid-Batch Rate Limiting**: Mid-batch HTTP `429` / `RESOURCE_EXHAUSTED` aborts occur on >10% of refill waves at the default `resumeStaggerSeconds: 5`, indicating a need for adaptive backoff or dynamic quota checks between dispatches.
- **Cross-Platform Desktop Notifications**: Linux or Windows Antigravity App adoption requires adding native notification transports beyond macOS `osascript` (or adopting an Antigravity host notification API if introduced).

## Verification & Traceability

- **Source Modules**:
  - `src/core/hub-resumer-engine.ts` (`dispatchPoolRefill`, `acknowledgeOverflowAlert`, `computeOperationalState`)
  - `src/core/state-store.ts` (`validateResumerConfig`, `DEFAULT_RESUMER_CONFIG`)
  - `src/plugin/sidecar-main.ts` (`onOverflowAlert`, `sendMacNotification`, `POST /api/alerts/ack`, `quotaExhausted` detection on HTTP `429` / `RESOURCE_EXHAUSTED`)
  - `src/plugin/dashboard-html.ts` (Safety Fuse Alert banner + `Acknowledge` action + live config form)
- **Automated Tests**:
  - `tests/hub-resumer-engine.test.ts` (`halt` policy zero-dispatch + alert, `cap` policy top-N recency selection + `skipped_capped`, staggered sleep invocation order, mid-batch `quotaExhausted` abort and re-arming, alert acknowledgment state transition)
  - `tests/state-store.test.ts` (config clamping for `maxConcurrentResumes`, `overflowPolicy`, `resumeStaggerSeconds`)
  - `tests/sidecar-dashboard.test.ts` (`POST /api/alerts/ack` and `POST /api/config` hot-reload)

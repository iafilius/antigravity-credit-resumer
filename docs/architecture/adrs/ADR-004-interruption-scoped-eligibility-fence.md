# ADR-004: Interruption-Scoped Eligibility Fence & Thundering-Herd Blocker

**Status:** Accepted

- **Date**: 2026-12-27
- **Deciders**: Solution Architecture
- **Applies To**: `src/auto-resumer.ts`, `src/core/hub-resumer-engine.ts`, `src/core/transcript-resolver.ts`
- **Related ADRs**: [ADR-003](./ADR-003-dual-window-quota-and-adaptive-polling.md), [ADR-005](./ADR-005-overflow-safety-fuse-and-stagger.md), [ADR-006](./ADR-006-cross-host-claim-ledger.md)

## Context and Problem Statement

An early naive auto-resumer strategy—sending `"continue"` to the most recent workspace trajectory (or every idle conversation in the Hub) whenever quota transitions from `0%` to positive—creates a dangerous **thundering-herd failure mode**:

- Finished conversations that completed cleanly hours or days ago (`EXECUTOR_TERMINATION_REASON_NO_TOOL_CALL`, `USER_CANCELED`, or `STOPPED`) get unexpectedly reawakened with `"continue"`, wasting newly refilled credits and potentially executing unwanted edits or shell commands.
- Subagent child trajectories (`trajectoryMetadata.parentConversationId`) and archived chats (`annotations.archived === true`) pollute `GetAllCascadeTrajectories` responses; resuming a subagent directly breaks parent orchestration.
- Conversations the user manually resumed or finished before the refill arrives must not receive a stray automated `"continue"` after the fact.

We need an **interruption-scoped eligibility fence** proving that a conversation was actually interrupted by the quota depletion event before it can be armed or resumed.

## Decision Drivers

- **Zero Unintended Resumes of Finished Chats**: Strictly suppress completed, canceled, stopped, archived, and stale idle conversations.
- **Root-Conversation Scoping**: Never arm or message subagent child trajectories directly.
- **Inter-Poll & Pre-Startup Crash Capture**: Detect conversations that crashed due to quota exhaustion between polling ticks or shortly before startup without pulling in stale historical errors.
- **Respect for Manual User Intervention**: Disarm immediately if the user resumes or finishes a conversation before or during a staggered refill wave.

## Considered Options

1. **Positive-Proof Interruption Fence + Recency Fence + Pre-Dispatch Recheck (Selected)** — Require live observation or bounded `termination_error` recency proof, suppress clean terminations/subagents/archived chats, and re-verify state right before sending each message.
2. **Resume Latest Workspace/Hub Chat Unconditionally** — Dispatch `"continue"` to the newest trajectory whenever quota refills.
3. **Live-Observed-Only (No `termination_error` Fallback)** — Only arm conversations observed in `RUNNING` state on a prior poll.
4. **Parse Chat Transcript Text for "Quota Exceeded" Strings** — Match human-readable UI error prose inside transcript logs.

| Option | Prevents Waking Finished Chats | Catches Crash-Before-Poll Interruptions | Implementation Complexity | Risk of False Skips | Decision |
| --- | --- | --- | --- | --- | --- |
| **Positive-Proof Interruption Fence + Recency Fence + Pre-Dispatch Recheck (Chosen)** | Yes — explicit `NO_TOOL_CALL` / `USER_CANCELED` / `STOPPED` block + recency fence | Yes — `termination_error` within 15m of depletion/start catches fast crashes | Medium | Very Low — combines live observation and error signals | **Selected** |
| Resume Latest Workspace/Hub Chat Unconditionally | No — severe thundering herd on finished chats | Yes | Very Low | None (causes false resumes instead) | Rejected |
| Live-Observed-Only (No `termination_error` Fallback) | Yes | No — misses chats that crashed between 60s polls or just before sidecar startup | Low | High — misses short bursts | Rejected |
| Parse Chat Transcript Text for "Quota Exceeded" Strings | Medium — brittle against localized/changed UI error phrasing | Medium | High | High — upstream phrasing churn | Rejected |

## Decision Outcome

Enforce a **positive-proof, interruption-scoped eligibility fence** across both hosts, paired with root-conversation scoping, clean-completion suppression, and live disarming:

1. **Root-Only & Non-Archived Scoping**:
   - **App Hub (`isExcludedTrajectory` in `src/core/hub-resumer-engine.ts`)**: Strictly ignores any trajectory carrying `trajectoryMetadata.parentConversationId` (subagent child) or `annotations.archived === true`.
   - **IDE (`evaluateWorkspaceResumeTarget` in `src/auto-resumer.ts`)**: Filters trajectories to the current workspace (`matchesWorkspace`), groups child subagents under their `rootConversationId`, selects the newest root group, and dispatches exclusively to the root conversation ID.

2. **Clean-Completion Suppression (Thundering-Herd Blocker)**:
   - Conversations that are not currently live and ended with a clean termination reason—`EXECUTOR_TERMINATION_REASON_NO_TOOL_CALL` in both hosts, plus `EXECUTOR_TERMINATION_REASON_USER_CANCELED` and `EXECUTOR_TERMINATION_REASON_STOPPED` in IDE—are **never armed** and **never resumed**.
   - In IDE, unannotated `CASCADE_RUN_STATUS_IDLE` trajectories (for legacy server builds omitting `latestExecutorTerminationReason`) are suppressed as `stale_idle_conversation` if unmodified for more than `15 minutes`.

3. **Positive Interruption Proof to Arm**:
   - **IDE (`evaluateWorkspaceResumeTarget`)**: A workspace root conversation is eligible only when at least one of the following holds:
     - `currently_running`: Root or any grouped child is `CASCADE_RUN_STATUS_RUNNING`.
     - `terminated_with_error`: Root ended with `EXECUTOR_TERMINATION_REASON_ERROR`, or a grouped child ended with `ERROR` within `5 minutes` of root `lastModifiedTime`.
     - `recently_running_before_depletion`: Root was observed `RUNNING` in `lastObservedRunningByRoot` within `2 * pollIntervalMs + 30_000`.
     - `legacy_or_recent_unannotated` / `rpc_unavailable_or_disk_fallback`: Narrow fallback when termination annotations or RPC trajectory payloads are absent.
   - **App Hub (`armEligibleConversationsForPool`)**: Tracks live root trajectories every tick (`CASCADE_RUN_STATUS_RUNNING`, `notFullyIdle === true`, or `hasRunningSubagents === true`). When a pool (`gemini` or `3p`) is exhausted, a root conversation in that pool (mapped via `resolveRootConversationModelFromDisk()` scanning the last `256 KiB` of `~/.gemini/antigravity/brain/<cascadeId>/.system_generated/logs/transcript.jsonl` for `PLANNER_RESPONSE.model` or `<USER_SETTINGS_CHANGE>` tags) is armed **only if**:
     - `recently_live_before_depletion`: Observed live within `max(2 * checkInterval * 1000, 180_000)`, OR
     - `termination_error`: Ended with `EXECUTOR_TERMINATION_REASON_ERROR` and `lastModifiedTimeMs >= max(engineStartedAtMs - 15m, depletionDetectedAtMs - 15m)` (`DEFAULT_RECENCY_LOOKBACK_MS = 15 * 60_000`).

4. **Dynamic Disarming & Pre-Dispatch Re-Verification**:
   - On every tick, `HubResumerEngine` automatically disarms any armed conversation that transitions to `RUNNING` (manual user resume) or completes cleanly (`NO_TOOL_CALL` with `lastModifiedTimeMs > armedAtMs`).
   - Immediately before calling `SendUserCascadeMessage` (after any stagger delay), App Hub re-fetches `GetAllCascadeTrajectories` and skips with outcome `skipped_not_idle` if the conversation became live or finished cleanly in the meantime.
   - IDE enforces a retry cap (`failedResumeAttemptsAtPlateau >= 2`) at unchanged quota plateaus (`< 1%` movement) to prevent infinite retry loops if a conversation cannot accept input.

## Consequences

### Positive

- **Zero Unintended Resumes of Finished Work**: Idle, completed, canceled, archived, and subagent conversations are strictly protected from stray `"continue"` prompts.
- **Survives Inter-Poll Failures & Sidecar Restarts**: The `15-minute` `errorFenceMs` window catches conversations that errored out between polling ticks or shortly before the sidecar booted, without dredging up old errors from prior days.
- **Respects Manual User Intervention**: Manually resuming or finishing an armed conversation disarms it cleanly before the refill wave fires.

### Negative

- **Transcript Tail Dependency for Hub Pool Routing**: App Hub relies on `transcript.jsonl` tail inspection (`256 KiB`) to infer a conversation's `modelId` and `quotaPool`, defaulting to `'gemini'` if the transcript is missing or lacks `PLANNER_RESPONSE` entries.
- **Narrow Window for Unannotated Legacy Builds**: On older Antigravity builds omitting `latestExecutorTerminationReason`, IDE relies on the `15-minute` recency cutoff, which could theoretically skip a chat paused for >15 minutes before the IDE extension started.

### Guardrails

- Subagent trajectories (`parentConversationId`) and archived conversations (`annotations.archived === true`) MUST NEVER be armed or dispatched directly.
- Pre-dispatch trajectory re-verification MUST remain inside the staggered dispatch loop (not hoisted outside the stagger sleep) so concurrent user actions during a multi-chat wave are respected.
- `DEFAULT_RECENCY_LOOKBACK_MS` (`15m`) MUST remain bounded by `Math.max(engineStartedAtMs - lookback, depletionMs - lookback)` so restarting the sidecar never arms stale errors from earlier sessions.

## Re-Check / Invalidation Triggers

Revisit this decision if any of the following measurable events occur:

- **Dedicated Quota-Exhaustion Termination Enum Ships**: Antigravity adds an explicit `EXECUTOR_TERMINATION_REASON_QUOTA_EXCEEDED` (or equivalent) enum to `GetAllCascadeTrajectories`, allowing exact quota-interruption matching instead of generic `ERROR` + `15m` recency fencing.
- **Trajectory RPC Exposes Model & Pool Directly**: `GetAllCascadeTrajectories` starts returning active `modelId` / `quotaPool` metadata directly, removing the need for `transcript.jsonl` tail scanning in `src/core/transcript-resolver.ts`.
- **Transcript Storage Layout Changes**: Antigravity relocates or alters the JSONL schema of `~/.gemini/antigravity/brain/<cascadeId>/.system_generated/logs/transcript.jsonl` (causing pool resolution to silently fall back to `'gemini'`).
- **False-Positive or Missed-Resume Field Incidents**: Any confirmed false resume of a non-quota-errored chat or systematic missed resume of a legitimately interrupted chat occurs under the `15m` lookback window.

## Verification & Traceability

- **Source Modules**:
  - `src/auto-resumer.ts` (`evaluateWorkspaceResumeTarget`, `resumeActiveCascade`, `failedResumeAttemptsAtPlateau`)
  - `src/core/hub-resumer-engine.ts` (`isExcludedTrajectory`, `isTrajectoryLive`, `armEligibleConversationsForPool`, `processTick` disarm loop, `dispatchPoolRefill` pre-dispatch recheck)
  - `src/core/transcript-resolver.ts` (`resolveRootConversationModelFromDisk`, `inferQuotaPoolFromModel`)
- **Automated Tests**:
  - `tests/auto-resumer.test.ts` (clean `NO_TOOL_CALL`/`USER_CANCELED`/`STOPPED` suppression, child error within 5m, recently running before depletion, 15m stale idle blocker, 2-attempt plateau retry cap)
  - `tests/hub-resumer-engine.test.ts` (subagent/archived exclusion, `recently_live_before_depletion`, `termination_error` recency fence, manual resume disarm, `NO_TOOL_CALL` disarm, `skipped_not_idle` pre-dispatch recheck)

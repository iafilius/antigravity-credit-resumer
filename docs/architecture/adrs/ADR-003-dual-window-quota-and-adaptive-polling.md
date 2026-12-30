# ADR-003: Dual-Window Quota Fusion & Adaptive Polling

**Status:** Accepted

- **Date**: 2026-12-27
- **Deciders**: Solution Architecture
- **Applies To**: `src/core/credit-monitor.ts`, `src/core/hub-resumer-engine.ts`, `src/auto-resumer.ts`, `src/extension.ts`, `src/plugin/sidecar-main.ts`
- **Related ADRs**: [ADR-001](./ADR-001-local-connect-rpc-discovery.md), [ADR-004](./ADR-004-interruption-scoped-eligibility-fence.md), [ADR-007](./ADR-007-schema-drift-and-self-healing-reload.md)

## Context and Problem Statement

Antigravity enforces usage limits across **two overlapping time windows** per model pool (`Gemini` and `Claude / GPT / 3P`):

- A short rolling **5-hour (`5h`) window** that replenishes several times per day.
- A **7-day (`weekly`) window** that caps cumulative weekly usage and disables the 5-hour bucket (`fiveHourQuota.disabled === true`) once exhausted.

Several real-world protocol quirks make naive quota polling unreliable:

1. **Proto3 Zero-Float Omission**: Antigravity's Connect-RPC JSON serializer omits default scalar values (`0.0`). When a model or bucket hits `0%`, `remainingFraction` disappears from JSON while `resetTime`, `disabled`, or `quotaInfo` remains present. Treating missing `remainingFraction` as `1.0` ("unlimited") completely blinds exhaustion detection.
2. **Stale `GetUserStatus` Projections**: `GetUserStatus` returns per-model `clientModelConfigs`, which can lag behind live backend bucket transitions or omit the `5h` vs. `weekly` split. `RetrieveUserQuotaSummary` (`{ "forceRefresh": true }`) exposes authoritative dual-window buckets (`5h` and `weekly`) grouped by pool.
3. **Polling Waste vs. Early Renewal Detection Under Weekly Caps**: Polling every `60s` during a 5-day weekly lockout generates >7,000 unnecessary RPC calls, yet sleeping rigidly until the nominal `weeklyResetTime` misses unannounced early budget renewals granted by Google.
4. **In-Place Mutation Bug Risk**: Overwriting cached previous-tick quota values before computing the upward jump delta (`curr - prev`) silently zeroes out refill detection.

## Decision Drivers

- **Accurate Dual-Window Fusion**: Prevent premature resumes when the `5h` signal is stale or re-enabled while the `weekly` cap remains exhausted.
- **Immunity to Proto3 Zero-Float Omission**: Reliably detect `0%` depletion even when `remainingFraction` is omitted from serialized JSON.
- **Deterministic Refill Transition Detection**: Preserve pre-mutation previous-tick fractions so jump deltas and bucket transitions never silently zero out.
- **Low RPC Load Without Missing Early Renewals**: Drastically cut polling frequency during multi-day weekly lockouts while still detecting early renewals and accelerating cleanly before reset.

## Considered Options

1. **Dual-Endpoint Fusion + Proto3 `0.0` Normalization + Adaptive 60s/30m Polling (Selected)** — Combine `GetUserStatus` and `RetrieveUserQuotaSummary`, normalize omitted metered fractions to `0.0`, capture pre-mutation deltas, and throttle to `weeklyCheckIntervalMinutes` under weekly lockouts with imminent-reset acceleration.
2. **`GetUserStatus` Only with Fixed 60s Polling** — Rely solely on `clientModelConfigs` at a constant polling interval.
3. **Sleep Until Nominal `resetTime` Timestamp** — Suspend polling completely until the reported `weeklyResetTime` arrives.
4. **Push / Streaming Quota Subscription** — Subscribe to a server-pushed quota event stream.

| Option | Accuracy on Dual Windows | RPC / CPU Efficiency | Early Renewal Detection | Proto3 Resilience | Decision |
| --- | --- | --- | --- | --- | --- |
| **Dual-Endpoint Fusion + Adaptive 60s/30m Polling (Chosen)** | High — authoritative `5h` + `weekly` split | High — 30x lower RPC volume during multi-day weekly caps | Yes — within `weeklyCheckIntervalMinutes` or instantly on IDE focus | High — explicit Proto3 `0.0` normalization | **Selected** |
| `GetUserStatus` Only (Fixed 60s Polling) | Medium — misses `5h` vs. `weekly` distinction and can lag on refill | Low — wastes thousands of calls during weekly lockouts | Yes | Vulnerable unless paired with zero-float guard | Rejected |
| Sleep Until `resetTime` Timestamp | High if timestamps never move | Maximum | No — misses early Google renewals and clock skew | N/A | Rejected |
| Push / Streaming Quota Subscription | High | Maximum | Immediate | Dependent on undocumented streaming RPC | Rejected (no stable push endpoint exists) |

## Decision Outcome

Implement **Dual-Window Quota Fusion**, **Proto3 Zero-Float Normalization**, **Pre-Mutation Refill Detection**, and **Adaptive Weekly Polling** across the shared core and both host engines:

1. **Dual-Endpoint Quota Fusion (`src/core/credit-monitor.ts`)**:
   - `queryCreditStatusForProcess()` fetches `GetUserStatus` (2000ms timeout) and pairs it with `RetrieveUserQuotaSummary` (`{ "forceRefresh": true }`, 3500ms timeout) whenever `includeQuotaSummary` is enabled or any model drops below `50%`.
   - `parseQuotaSummaryGroups()` extracts `5h` and `weekly` buckets (matching explicit `window` / `refreshWindowLabel` or inferring from `bucketId` / `displayName`).
   - `attachQuotaSummaryToModels()` maps groups back onto `ModelQuotaInfo` entries (`fiveHourQuota`, `weeklyQuota`) and computes the effective remaining fraction as `Math.min(activeFiveHourFrac ?? 1, activeWeeklyFrac ?? 1)`.
   - In IDE (`shouldFetchQuotaSummary`), `RetrieveUserQuotaSummary` is fetched on tick 0, every tick while in `LOW_QUOTA` / `WAITING_FOR_REFILL` / `WEEKLY_LIMIT` or below `50%`, and throttled to every `5m` while healthy. In App Hub (`sidecar-main.ts`), `includeQuotaSummary: true` and `forceRefreshQuotaSummary: true` run on every active tick.

2. **Proto3 Zero-Float Normalization**:
   - In `parseModelQuotas()`, `normalizeBucketFraction()`, and `normalizeModelQuota()`: if `remainingFraction` is omitted (`undefined`) **and** a metered signal is present (`resetTime`, `disabled`, `isMetered`, `fiveHourQuota`, or `weeklyQuota`), the fraction normalizes to `0.0` (exhausted). Only genuinely unmetered models without a `quotaInfo` object or bucket metadata are treated as unlimited.
   - Legacy integer `availablePromptCredits` / `availableFlowCredits` counters trigger `hardZero` in the IDE **only** when the active model lacks `remainingFraction` telemetry and `hasLegacyPlanCredits !== false`.

3. **Pre-Mutation Refill Detection**:
   - Both `AutoResumer` (`src/auto-resumer.ts`) and `HubResumerEngine` (`src/core/hub-resumer-engine.ts`) capture `prevRemainingFraction` / `prevFiveHourFraction` / `prevPools` **before** updating state.
   - A pool or model enters exhaustion at `<= 0.05` (`EXHAUSTED_THRESHOLD`; IDE distinguishes `LOW_QUOTA <= 0.05`, `isExhausted <= 0.001`, and `WEEKLY_LIMIT` when `weeklyFraction <= 0.001`, `fiveHourQuota.disabled === true`, or multi-day `resetTime > 6h`).
   - While armed (`waitingForRefill === true`) and weekly quota is healthy (`> 0.05` and not `weeklyCapped`), a refill triggers on **any** of three conditions:
     - **5h Bucket Refill**: `5h` bucket rises from exhausted (`<= 0.05` in Hub; `<= 0.10` rising to `>= 0.50` in IDE) into healthy quota.
     - **Upward Delta Jump**: `curr - prev >= 0.10` (`REFILL_JUMP_DELTA`) with `curr > 0.05`.
     - **High Watermark**: `curr >= 0.90` (`REFILL_HIGH_WATERMARK`).

4. **Adaptive Polling Under `WEEKLY_LIMIT`**:
   - Standard cadence: `checkInterval` (default `60s`, minimum `5s`).
   - Under `WEEKLY_LIMIT`: cadence throttles to `weeklyCheckIntervalMinutes` (default `30m`, minimum `1m`) so early Google budget renewals are still detected within 30 minutes at 1/30th the RPC load.
   - **Imminent-Reset Acceleration**:
     - IDE (`isWeeklyCapThrottled`) resumes `60s` polling inside the final `60 minutes` before `weeklyResetTimeMs`, and executes an immediate forced tick on window focus gain (`onDidChangeWindowState`, debounced `500ms`) while keeping the status-bar countdown live from `cachedTickArgs`.
     - App Hub (`shouldUseWeeklyPolling`) drops back to fast `checkInterval` polling whenever the *other* quota pool is in 5h refill wait, or within `max(2 * checkInterval * 1000, 120_000)` of any capped pool's `weeklyResetTime`.

## Consequences

### Positive

- **Eliminates False-Unlimited Blinds**: Proto3 `0.0` normalization guarantees that `0%` depleted models trigger refill arming (or IDE auto-switch) reliably.
- **Zero Premature Resumes During Weekly Caps**: Fusing `min(5h, weekly)` prevents a stale or re-enabled `5h` signal from firing resumes while the `weekly` bucket remains at `0%`.
- **~97% RPC Reduction During Multi-Day Lockouts**: Adaptive `30m` polling dramatically reduces background overhead while still catching early renewals and accelerating cleanly before the scheduled reset.

### Negative

- **Extra RPC Round-Trip When Low/Forced**: Calling `RetrieveUserQuotaSummary` with `forceRefresh: true` adds up to `3.5s` of latency on ticks where it is invoked.
- **Minor Threshold Divergence Between Hosts**: IDE distinguishes `LOW_QUOTA` (`<= 5%`) from hard exhaustion (`<= 0.1%`) and accelerates `60m` before weekly reset, whereas Hub treats `<= 5%` as pool exhaustion and accelerates `max(2 * checkInterval, 120s)` before weekly reset.

### Guardrails

- Previous quota snapshots (`prevRemainingFraction`, `prevFiveHourFraction`, `prevPools`) MUST always be captured prior to any state mutation inside `processTick()`.
- `RetrieveUserQuotaSummary` failures MUST degrade gracefully to `GetUserStatus` telemetry rather than dropping the entire tick into `API_DARK`.
- `weeklyCheckIntervalMinutes` MUST be clamped to `>= 1` minute (`state-store.ts` and `package.json`).

## Re-Check / Invalidation Triggers

Revisit this decision if any of the following measurable events occur:

- **Streaming Quota Events Available**: Antigravity exposes a stable push or server-streaming RPC for quota state transitions, eliminating the need for periodic polling and adaptive throttling.
- **New Quota Window Dimensions**: Antigravity introduces a third quota tier (e.g., daily, monthly, or token-tier bucket) or splits model pools beyond `gemini` and `3p`, requiring generalization of `attachQuotaSummaryToModels()` and `HubResumerEngine`.
- **`RetrieveUserQuotaSummary` Endpoint Deprecation or Timeout Spike**: `RetrieveUserQuotaSummary` is removed, merged into `GetUserStatus`, or exceeds its `3500ms` timeout on >5% of healthy ticks.
- **Proto3 Serialization Semantics Change**: Upstream switches to emitting explicit `0.0` defaults or introduces a dedicated `isExhausted` boolean flag, or begins omitting `remainingFraction` on newly added unmetered models with `quotaInfo` present.

## Verification & Traceability

- **Source Modules**:
  - `src/core/credit-monitor.ts` (`parseQuotaSummaryGroups`, `attachQuotaSummaryToModels`, `parseModelQuotas`, `queryCreditStatusForProcess`)
  - `src/core/hub-resumer-engine.ts` (`extractRawPoolMetrics`, `normalizeBucketFraction`, `isPoolExhausted`, `detectPoolRefill`, `shouldUseWeeklyPolling`)
  - `src/auto-resumer.ts` (`normalizeModelQuota`, `isWeeklyCapThrottled`, `shouldFetchQuotaSummary`, `processTick`)
  - `src/extension.ts` (`scheduleDebouncedTick`, `onDidChangeWindowState`)
- **Automated Tests**:
  - `tests/credit-monitor.test.ts` (Proto3 `0.0` normalization, `RetrieveUserQuotaSummary` dual-window fusion, group-to-model matching)
  - `tests/hub-resumer-engine.test.ts` (5h vs. weekly exhaustion, pre-overwrite refill triggers, adaptive weekly polling switchover)
  - `tests/auto-resumer.test.ts` (weekly throttle, 60m imminent-reset acceleration, window-focus override, delta/watermark refill triggers)

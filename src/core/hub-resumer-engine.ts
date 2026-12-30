import { computeRefillWindowKey } from './claim-ledger';
import {
  DEFAULT_RESUMER_CONFIG,
  HostKind,
  HubOperationalState,
  HubResumeEvent,
  HubTrackedConversation,
  ModelQuotaInfo,
  OverflowAlert,
  OverflowAlertCandidate,
  PluginStateSnapshot,
  PoolSnapshot,
  QuotaBucketWindowInfo,
  QuotaPoolKey,
  QuotaSummaryGroupInfo,
  ResumerConfig,
  UserCreditsStatus,
} from './types';

export interface HubResumerDeps {
  fetchTrajectories: () => Promise<Record<string, any> | null>;
  sendCascadeMessage: (
    cascadeId: string,
    prompt: string,
    modelId?: string
  ) => Promise<{ ok: boolean; quotaExhausted?: boolean; error?: string }>;
  resolveConversationModel: (
    cascadeId: string
  ) => { modelId?: string; label?: string; quotaPool: QuotaPoolKey } | undefined;
  acquireClaim: (
    cascadeId: string,
    windowKey: string
  ) => { acquired: boolean; existingOwner?: any };
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  onLog?: (level: 'info' | 'warn' | 'error' | 'debug', msg: string) => void;
  onOverflowAlert?: (alert: OverflowAlert) => void;
  onResumeBatchComplete?: (events: HubResumeEvent[]) => void;
}

export interface HubResumerOptions {
  recencyLookbackMs?: number;
  maxRecentEvents?: number;
  engineStartedAtMs?: number;
}

export interface StateSnapshotMeta {
  version: string;
  pid: number;
  hostKind: HostKind;
  hubPid?: number;
  hubPort?: number;
  dashboardUrl?: string;
  nextPollAt?: string;
  pollIntervalSeconds?: number;
  operationalStateOverride?: HubOperationalState;
}

const DEFAULT_RECENCY_LOOKBACK_MS = 15 * 60_000;
const DEFAULT_MAX_RECENT_EVENTS = 50;
const EXHAUSTED_THRESHOLD = 0.05;
const WEEKLY_CAPPED_THRESHOLD = 0.001;
const REFILL_JUMP_DELTA = 0.1;
const REFILL_HIGH_WATERMARK = 0.9;
const LOW_QUOTA_THRESHOLD = 0.2;

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isFiveHourBucket(bucket: QuotaBucketWindowInfo): boolean {
  const w = (bucket.window || '').trim().toLowerCase();
  if (w === '5h' || /5[-_ ]?h(?:our)?s?|five[-_ ]?hours?/i.test(w)) {
    return true;
  }
  return /5[-_ ]?h(?:our)?s?|five[-_ ]?hours?/i.test(
    `${bucket.bucketId || ''} ${bucket.displayName || ''}`
  );
}

function isWeeklyBucket(bucket: QuotaBucketWindowInfo): boolean {
  const w = (bucket.window || '').trim().toLowerCase();
  if (w === 'weekly' || /week|7[-_ ]?d(?:ay)?s?/i.test(w)) {
    return true;
  }
  return /week|7[-_ ]?d(?:ay)?s?/i.test(
    `${bucket.bucketId || ''} ${bucket.displayName || ''}`
  );
}

function normalizeBucketFraction(bucket?: QuotaBucketWindowInfo): number | undefined {
  if (!bucket) {
    return undefined;
  }
  if (typeof bucket.remainingFraction === 'number' && Number.isFinite(bucket.remainingFraction)) {
    return bucket.remainingFraction;
  }
  // Proto3 omits 0.0 floats; presence of resetTime or disabled indicates a metered 0.0 bucket
  if (bucket.resetTime || bucket.disabled) {
    return 0;
  }
  return undefined;
}

function normalizeModelFraction(model: ModelQuotaInfo): { metered: boolean; fraction?: number } {
  if (typeof model.remainingFraction === 'number' && Number.isFinite(model.remainingFraction)) {
    return { metered: true, fraction: model.remainingFraction };
  }
  if (model.resetTime || model.isMetered || model.fiveHourQuota || model.weeklyQuota) {
    return { metered: true, fraction: 0 };
  }
  return { metered: false, fraction: undefined };
}

export function inferPoolKeyForModel(model: ModelQuotaInfo): QuotaPoolKey {
  const identity = `${model.label || ''} ${model.model || ''} ${model.modelId || ''}`;
  if (/claude|sonnet|opus|haiku|gpt|openai|anthropic|3p|third/i.test(identity)) {
    return '3p';
  }
  return 'gemini';
}

function matchQuotaGroupForPool(
  groups: QuotaSummaryGroupInfo[] | undefined,
  pool: QuotaPoolKey
): QuotaSummaryGroupInfo | undefined {
  if (!Array.isArray(groups) || groups.length === 0) {
    return undefined;
  }
  if (pool === 'gemini') {
    return groups.find((g) => /gemini/i.test(`${g.displayName || ''} ${g.description || ''}`));
  }
  return groups.find((g) =>
    /claude|gpt|3p|third|anthropic|openai/i.test(`${g.displayName || ''} ${g.description || ''}`)
  );
}

function extractRawPoolMetrics(
  status: UserCreditsStatus,
  pool: QuotaPoolKey
): Omit<PoolSnapshot, 'waitingForRefill'> {
  const defaultDisplayName = pool === 'gemini' ? 'Gemini' : 'Claude / 3P';
  const group = matchQuotaGroupForPool(status.quotaGroups, pool);
  const displayName = group?.displayName?.trim() || defaultDisplayName;

  let fiveHourFraction: number | undefined;
  let fiveHourResetTime: string | undefined;
  let fiveHourDisabled: boolean | undefined;
  let weeklyFraction: number | undefined;
  let weeklyResetTime: string | undefined;

  if (group && Array.isArray(group.buckets)) {
    const fiveHourBucket = group.buckets.find(isFiveHourBucket);
    const weeklyBucket = group.buckets.find(isWeeklyBucket);

    if (fiveHourBucket) {
      fiveHourFraction = normalizeBucketFraction(fiveHourBucket);
      fiveHourResetTime = fiveHourBucket.resetTime;
      fiveHourDisabled = fiveHourBucket.disabled;
    }
    if (weeklyBucket) {
      weeklyFraction = normalizeBucketFraction(weeklyBucket);
      weeklyResetTime = weeklyBucket.resetTime;
    }
  }

  const poolModels = (status.models || []).filter((m) => inferPoolKeyForModel(m) === pool);
  const meteredModelFractions: number[] = [];

  for (const m of poolModels) {
    if (fiveHourFraction === undefined && m.fiveHourQuota) {
      fiveHourFraction = normalizeBucketFraction(m.fiveHourQuota);
      fiveHourResetTime = fiveHourResetTime ?? m.fiveHourQuota.resetTime;
      fiveHourDisabled = fiveHourDisabled ?? m.fiveHourQuota.disabled;
    }
    if (weeklyFraction === undefined && m.weeklyQuota) {
      weeklyFraction = normalizeBucketFraction(m.weeklyQuota);
      weeklyResetTime = weeklyResetTime ?? m.weeklyQuota.resetTime;
    }
    const norm = normalizeModelFraction(m);
    if (norm.metered && norm.fraction !== undefined) {
      meteredModelFractions.push(norm.fraction);
    }
  }

  let effectiveFraction: number | undefined;
  if (fiveHourFraction !== undefined && weeklyFraction !== undefined) {
    effectiveFraction = Math.min(fiveHourFraction, weeklyFraction);
  } else if (fiveHourFraction !== undefined) {
    effectiveFraction = fiveHourFraction;
  } else if (weeklyFraction !== undefined) {
    effectiveFraction = weeklyFraction;
  } else if (meteredModelFractions.length > 0) {
    effectiveFraction = Math.min(...meteredModelFractions);
  }

  const weeklyCapped =
    (weeklyFraction !== undefined && weeklyFraction <= WEEKLY_CAPPED_THRESHOLD) ||
    Boolean(fiveHourDisabled && weeklyFraction !== undefined && weeklyFraction <= EXHAUSTED_THRESHOLD);

  return {
    pool,
    displayName,
    ...(effectiveFraction !== undefined ? { effectiveFraction } : {}),
    ...(fiveHourFraction !== undefined ? { fiveHourFraction } : {}),
    ...(fiveHourResetTime !== undefined ? { fiveHourResetTime } : {}),
    ...(fiveHourDisabled !== undefined ? { fiveHourDisabled } : {}),
    ...(weeklyFraction !== undefined ? { weeklyFraction } : {}),
    ...(weeklyResetTime !== undefined ? { weeklyResetTime } : {}),
    weeklyCapped,
  };
}

function getTrajectoryTimestampMs(traj: any): number {
  const raw =
    traj?.lastModifiedTime ||
    traj?.lastUserInputTime ||
    traj?.trajectoryMetadata?.createdAt ||
    traj?.createdAt;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw;
  }
  if (typeof raw === 'string' && raw.length > 0) {
    const parsed = Date.parse(raw);
    if (!Number.isNaN(parsed)) {
      return parsed;
    }
  }
  return 0;
}

function getTrajectoryWorkspaceUri(traj: any): string | undefined {
  const workspaces = traj?.workspaces;
  if (Array.isArray(workspaces) && workspaces.length > 0) {
    const first = workspaces[0];
    if (typeof first === 'string') {
      return first;
    }
    if (first && typeof first === 'object') {
      return first.workspaceFolderAbsoluteUri || first.uri || first.path;
    }
  }
  if (typeof traj?.workspaceUri === 'string') {
    return traj.workspaceUri;
  }
  return undefined;
}

function isTrajectoryLive(traj: any): boolean {
  return (
    traj?.status === 'CASCADE_RUN_STATUS_RUNNING' ||
    traj?.notFullyIdle === true ||
    traj?.hasRunningSubagents === true
  );
}

function isExcludedTrajectory(traj: any): boolean {
  if (!traj || typeof traj !== 'object') {
    return true;
  }
  if (traj.trajectoryMetadata?.parentConversationId) {
    return true;
  }
  if (traj.annotations?.archived === true) {
    return true;
  }
  return false;
}

function createInitialPoolSnapshot(pool: QuotaPoolKey): PoolSnapshot {
  return {
    pool,
    displayName: pool === 'gemini' ? 'Gemini' : 'Claude / 3P',
    waitingForRefill: false,
    weeklyCapped: false,
  };
}

export class HubResumerEngine {
  private readonly deps: HubResumerDeps;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly nowFn: () => number;
  private readonly recencyLookbackMs: number;
  private readonly maxRecentEvents: number;
  private readonly engineStartedAtMs: number;

  private config: ResumerConfig = { ...DEFAULT_RESUMER_CONFIG };
  private operationalState: HubOperationalState = 'INITIALIZING';
  private pools: Record<QuotaPoolKey, PoolSnapshot> = {
    gemini: createInitialPoolSnapshot('gemini'),
    '3p': createInitialPoolSnapshot('3p'),
  };
  private depletionDetectedAtMs: Partial<Record<QuotaPoolKey, number>> = {};
  private lastObservedLiveAt: Map<string, number> = new Map();
  private armedConversations: Map<string, HubTrackedConversation> = new Map();
  private activeOverflowAlert?: OverflowAlert;
  private recentEvents: HubResumeEvent[] = [];

  constructor(deps: HubResumerDeps, options?: HubResumerOptions) {
    this.deps = deps;
    this.sleepFn = deps.sleep ?? defaultSleep;
    this.nowFn = deps.now ?? (() => Date.now());
    this.recencyLookbackMs = options?.recencyLookbackMs ?? DEFAULT_RECENCY_LOOKBACK_MS;
    this.maxRecentEvents = options?.maxRecentEvents ?? DEFAULT_MAX_RECENT_EVENTS;
    this.engineStartedAtMs = options?.engineStartedAtMs ?? this.nowFn();
  }

  private log(level: 'info' | 'warn' | 'error' | 'debug', msg: string): void {
    this.deps.onLog?.(level, msg);
  }

  private isPoolExhausted(metrics: Omit<PoolSnapshot, 'waitingForRefill'>): boolean {
    if (metrics.weeklyCapped) {
      return true;
    }
    if (metrics.fiveHourFraction !== undefined && metrics.fiveHourFraction <= EXHAUSTED_THRESHOLD) {
      return true;
    }
    if (metrics.effectiveFraction !== undefined && metrics.effectiveFraction <= EXHAUSTED_THRESHOLD) {
      return true;
    }
    return false;
  }

  private detectPoolRefill(
    prev: PoolSnapshot,
    curr: Omit<PoolSnapshot, 'waitingForRefill'>
  ): boolean {
    if (!prev.waitingForRefill) {
      return false;
    }
    if (curr.weeklyCapped) {
      return false;
    }
    const weeklyHealthy =
      curr.weeklyFraction === undefined || curr.weeklyFraction > EXHAUSTED_THRESHOLD;
    if (!weeklyHealthy) {
      return false;
    }

    // Condition 1: 5h bucket refilled while weekly > 5%
    if (
      prev.fiveHourFraction !== undefined &&
      prev.fiveHourFraction <= EXHAUSTED_THRESHOLD &&
      curr.fiveHourFraction !== undefined &&
      curr.fiveHourFraction > EXHAUSTED_THRESHOLD
    ) {
      return true;
    }

    // Condition 2: Upward jump >= 10% into > 5%
    if (
      prev.effectiveFraction !== undefined &&
      curr.effectiveFraction !== undefined &&
      curr.effectiveFraction - prev.effectiveFraction >= REFILL_JUMP_DELTA &&
      curr.effectiveFraction > EXHAUSTED_THRESHOLD
    ) {
      return true;
    }

    // Condition 3: Effective fraction >= 90%
    if (curr.effectiveFraction !== undefined && curr.effectiveFraction >= REFILL_HIGH_WATERMARK) {
      return true;
    }

    return false;
  }

  public async processTick(
    status: UserCreditsStatus,
    config: ResumerConfig
  ): Promise<void> {
    this.config = { ...config };
    const nowMs = this.nowFn();

    // Snapshot previous pools BEFORE overwriting (pre-overwrite delta)
    const prevPools: Record<QuotaPoolKey, PoolSnapshot> = {
      gemini: { ...this.pools.gemini },
      '3p': { ...this.pools['3p'] },
    };

    const rawMetrics: Record<QuotaPoolKey, Omit<PoolSnapshot, 'waitingForRefill'>> = {
      gemini: extractRawPoolMetrics(status, 'gemini'),
      '3p': extractRawPoolMetrics(status, '3p'),
    };

    const trajectories = await this.deps.fetchTrajectories();

    // Step 1: Observe live conversations & disarm manually resumed/finished ones
    const disarmedThisTick = new Set<string>();
    if (trajectories && typeof trajectories === 'object') {
      for (const [cascadeId, traj] of Object.entries(trajectories)) {
        if (isExcludedTrajectory(traj)) {
          continue;
        }
        const live = isTrajectoryLive(traj);
        const lastModMs = getTrajectoryTimestampMs(traj);

        const existingArmed = this.armedConversations.get(cascadeId);
        if (existingArmed) {
          const isRunningNow = traj.status === 'CASCADE_RUN_STATUS_RUNNING';
          const isFinishedNow =
            traj.latestExecutorTerminationReason === 'EXECUTOR_TERMINATION_REASON_NO_TOOL_CALL';

          // Disarm if an idle armed conversation started running again (manual resume)
          if (isRunningNow && existingArmed.status !== 'CASCADE_RUN_STATUS_RUNNING') {
            this.armedConversations.delete(cascadeId);
            this.lastObservedLiveAt.delete(cascadeId);
            disarmedThisTick.add(cascadeId);
            this.log(
              'info',
              `Disarmed conversation ${cascadeId} (${existingArmed.summary}): user manually resumed (RUNNING).`
            );
            continue;
          }

          // Disarm if it completed cleanly with NO_TOOL_CALL after being armed
          if (isFinishedNow && lastModMs > (existingArmed.armedAtMs ?? 0)) {
            this.armedConversations.delete(cascadeId);
            this.lastObservedLiveAt.delete(cascadeId);
            disarmedThisTick.add(cascadeId);
            this.log(
              'info',
              `Disarmed conversation ${cascadeId} (${existingArmed.summary}): completed cleanly (NO_TOOL_CALL).`
            );
            continue;
          }

          // Refresh observed metadata while remaining armed
          existingArmed.status = String(traj.status || existingArmed.status);
          existingArmed.terminationReason = traj.latestExecutorTerminationReason;
          if (lastModMs > existingArmed.lastModifiedTimeMs) {
            existingArmed.lastModifiedTimeMs = lastModMs;
          }
        }

        if (live) {
          this.lastObservedLiveAt.set(cascadeId, nowMs);
        }
      }
    }

    // Step 2: Process each pool independently
    const poolsToDispatch: Array<{
      poolKey: QuotaPoolKey;
      candidates: HubTrackedConversation[];
      snapshot: PoolSnapshot;
    }> = [];

    for (const poolKey of ['gemini', '3p'] as QuotaPoolKey[]) {
      const prev = prevPools[poolKey];
      const curr = rawMetrics[poolKey];
      const exhausted = this.isPoolExhausted(curr);
      const refilled = !exhausted && this.detectPoolRefill(prev, curr);

      if (exhausted) {
        if (!prev.waitingForRefill) {
          this.depletionDetectedAtMs[poolKey] = nowMs;
          this.log(
            'info',
            `Pool [${poolKey}] entered exhaustion (effective=${curr.effectiveFraction}, weeklyCapped=${curr.weeklyCapped}).`
          );
        }
        this.pools[poolKey] = {
          ...curr,
          waitingForRefill: true,
        };
        if (trajectories && typeof trajectories === 'object') {
          this.armEligibleConversationsForPool(poolKey, trajectories, nowMs, disarmedThisTick);
        }
      } else if (refilled) {
        this.pools[poolKey] = {
          ...curr,
          waitingForRefill: false,
        };
        delete this.depletionDetectedAtMs[poolKey];
        this.log(
          'info',
          `Pool [${poolKey}] refilled (effective=${curr.effectiveFraction}, 5h=${curr.fiveHourFraction}).`
        );

        const candidates = Array.from(this.armedConversations.values()).filter(
          (c) => c.quotaPool === poolKey
        );
        if (candidates.length > 0) {
          poolsToDispatch.push({
            poolKey,
            candidates,
            snapshot: { ...this.pools[poolKey] },
          });
        }
      } else {
        this.pools[poolKey] = {
          ...curr,
          waitingForRefill: prev.waitingForRefill,
        };
      }
    }

    // Step 3: Dispatch refills for any pool that transitioned out of exhaustion
    for (const item of poolsToDispatch) {
      await this.dispatchPoolRefill(item.poolKey, item.candidates, item.snapshot, this.config);
    }

    // Step 4: Update operational state
    this.operationalState = this.computeOperationalState();
  }

  private armEligibleConversationsForPool(
    poolKey: QuotaPoolKey,
    trajectories: Record<string, any>,
    nowMs: number,
    disarmedThisTick: Set<string>
  ): void {
    const liveLookbackMs = Math.max(2 * this.config.checkInterval * 1000, 180_000);
    const depletionMs = this.depletionDetectedAtMs[poolKey] ?? nowMs;
    const errorFenceMs = Math.max(
      this.engineStartedAtMs - this.recencyLookbackMs,
      depletionMs - this.recencyLookbackMs
    );

    for (const [cascadeId, traj] of Object.entries(trajectories)) {
      if (isExcludedTrajectory(traj)) {
        continue;
      }
      if (this.armedConversations.has(cascadeId) || disarmedThisTick.has(cascadeId)) {
        continue;
      }

      const resolved = this.deps.resolveConversationModel(cascadeId);
      const convPool: QuotaPoolKey = resolved?.quotaPool ?? 'gemini';
      if (convPool !== poolKey) {
        continue;
      }

      const live = isTrajectoryLive(traj);
      const terminationReason: string | undefined = traj.latestExecutorTerminationReason;
      const lastModMs = getTrajectoryTimestampMs(traj);

      // Never arm a conversation that cleanly finished and is not live
      if (!live && terminationReason === 'EXECUTOR_TERMINATION_REASON_NO_TOOL_CALL') {
        continue;
      }

      const lastLiveAt = this.lastObservedLiveAt.get(cascadeId);
      const recentlyLive =
        lastLiveAt !== undefined && nowMs - lastLiveAt <= liveLookbackMs;
      const recentError =
        terminationReason === 'EXECUTOR_TERMINATION_REASON_ERROR' &&
        lastModMs >= errorFenceMs;

      let armedReason: HubTrackedConversation['armedReason'];
      if (recentlyLive) {
        armedReason = 'recently_live_before_depletion';
      } else if (recentError) {
        armedReason = 'termination_error';
      } else {
        continue;
      }

      const tracked: HubTrackedConversation = {
        cascadeId,
        summary: String(traj.summary || traj.title || cascadeId),
        ...(getTrajectoryWorkspaceUri(traj) ? { workspaceUri: getTrajectoryWorkspaceUri(traj) } : {}),
        quotaPool: convPool,
        ...(resolved?.modelId ? { modelId: resolved.modelId } : {}),
        ...(resolved?.label ? { modelLabel: resolved.label } : {}),
        status: String(traj.status || 'CASCADE_RUN_STATUS_IDLE'),
        ...(terminationReason ? { terminationReason } : {}),
        lastModifiedTimeMs: lastModMs,
        armedAtMs: nowMs,
        armedReason,
      };

      this.armedConversations.set(cascadeId, tracked);
      this.log(
        'info',
        `Armed conversation ${cascadeId} ("${tracked.summary}") in [${poolKey}] pool (reason=${armedReason}).`
      );
    }
  }

  private async dispatchPoolRefill(
    poolKey: QuotaPoolKey,
    rawCandidates: HubTrackedConversation[],
    poolSnapshot: PoolSnapshot,
    config: ResumerConfig
  ): Promise<void> {
    // Sort descending by lastModifiedTimeMs (most recently interrupted first)
    const sorted = [...rawCandidates].sort((a, b) => {
      if (b.lastModifiedTimeMs !== a.lastModifiedTimeMs) {
        return b.lastModifiedTimeMs - a.lastModifiedTimeMs;
      }
      return a.cascadeId.localeCompare(b.cascadeId);
    });

    const nowMs = this.nowFn();
    const nowIso = new Date(nowMs).toISOString();
    const batchEvents: HubResumeEvent[] = [];
    let toDispatch = sorted;

    if (sorted.length > config.maxConcurrentResumes) {
      if (config.overflowPolicy === 'halt') {
        const alertCandidates: OverflowAlertCandidate[] = sorted.map((c) => ({
          cascadeId: c.cascadeId,
          summary: c.summary,
          ...(c.workspaceUri ? { workspaceUri: c.workspaceUri } : {}),
          lastModifiedTimeMs: c.lastModifiedTimeMs,
          ...(c.armedReason ? { armedReason: c.armedReason } : {}),
          action: 'halted',
        }));

        const alert: OverflowAlert = {
          id: `overflow-${poolKey}-${nowMs}`,
          timestamp: nowIso,
          quotaPool: poolKey,
          policy: 'halt',
          maxConcurrentResumes: config.maxConcurrentResumes,
          totalCandidates: sorted.length,
          resumedCount: 0,
          skippedCount: sorted.length,
          acknowledged: false,
          message: `Overflow safety fuse HALTED batch: ${sorted.length} eligible conversations in [${poolKey}] pool exceed maxConcurrentResumes (${config.maxConcurrentResumes}). Zero messages dispatched.`,
          candidates: alertCandidates,
        };

        this.activeOverflowAlert = alert;
        this.operationalState = 'OVERFLOW_HALTED';
        this.log(
          'warn',
          `${alert.message} Candidates: ${sorted
            .map((c) => `${c.cascadeId}("${c.summary}")`)
            .join(', ')}`
        );

        for (const c of sorted) {
          batchEvents.push({
            timestamp: nowIso,
            cascadeId: c.cascadeId,
            summary: c.summary,
            quotaPool: poolKey,
            ...(c.modelLabel ? { modelLabel: c.modelLabel } : {}),
            prompt: config.resumePrompt,
            outcome: 'halted_overflow',
            detail: `Halted by overflowPolicy=halt (${sorted.length} > ${config.maxConcurrentResumes})`,
          });
        }

        this.recordEvents(batchEvents);
        this.deps.onOverflowAlert?.(alert);
        this.deps.onResumeBatchComplete?.(batchEvents);
        return;
      }

      // overflowPolicy === 'cap'
      toDispatch = sorted.slice(0, config.maxConcurrentResumes);
      const skipped = sorted.slice(config.maxConcurrentResumes);

      const alertCandidates: OverflowAlertCandidate[] = [
        ...toDispatch.map((c) => ({
          cascadeId: c.cascadeId,
          summary: c.summary,
          ...(c.workspaceUri ? { workspaceUri: c.workspaceUri } : {}),
          lastModifiedTimeMs: c.lastModifiedTimeMs,
          ...(c.armedReason ? { armedReason: c.armedReason } : {}),
          action: 'resumed' as const,
        })),
        ...skipped.map((c) => ({
          cascadeId: c.cascadeId,
          summary: c.summary,
          ...(c.workspaceUri ? { workspaceUri: c.workspaceUri } : {}),
          lastModifiedTimeMs: c.lastModifiedTimeMs,
          ...(c.armedReason ? { armedReason: c.armedReason } : {}),
          action: 'skipped' as const,
        })),
      ];

      const alert: OverflowAlert = {
        id: `overflow-${poolKey}-${nowMs}`,
        timestamp: nowIso,
        quotaPool: poolKey,
        policy: 'cap',
        maxConcurrentResumes: config.maxConcurrentResumes,
        totalCandidates: sorted.length,
        resumedCount: toDispatch.length,
        skippedCount: skipped.length,
        acknowledged: false,
        message: `Overflow safety fuse CAPPED batch: resuming top ${toDispatch.length} of ${sorted.length} conversations in [${poolKey}] pool (${skipped.length} skipped).`,
        candidates: alertCandidates,
      };

      this.activeOverflowAlert = alert;
      this.log(
        'warn',
        `${alert.message} Skipped: ${skipped.map((c) => `${c.cascadeId}("${c.summary}")`).join(', ')}`
      );
      this.deps.onOverflowAlert?.(alert);

      for (const s of skipped) {
        this.armedConversations.delete(s.cascadeId);
        batchEvents.push({
          timestamp: nowIso,
          cascadeId: s.cascadeId,
          summary: s.summary,
          quotaPool: poolKey,
          ...(s.modelLabel ? { modelLabel: s.modelLabel } : {}),
          prompt: config.resumePrompt,
          outcome: 'skipped_capped',
          detail: `Skipped by overflowPolicy=cap (limit ${config.maxConcurrentResumes})`,
        });
      }
    }

    this.operationalState = 'DISPATCHING_BATCH';
    const windowKey = computeRefillWindowKey(poolSnapshot.fiveHourResetTime, nowMs);

    for (let i = 0; i < toDispatch.length; i++) {
      if (i > 0 && config.resumeStaggerSeconds > 0) {
        await this.sleepFn(config.resumeStaggerSeconds * 1000);
      }

      const item = toDispatch[i];
      this.armedConversations.delete(item.cascadeId);
      const eventTs = new Date(this.nowFn()).toISOString();

      // Re-fetch latest trajectory status right before dispatch
      const latestTrajs = await this.deps.fetchTrajectories();
      const latestTraj = latestTrajs ? latestTrajs[item.cascadeId] : undefined;
      if (latestTraj) {
        const isNowLive = isTrajectoryLive(latestTraj);
        const isNowFinished =
          latestTraj.latestExecutorTerminationReason ===
          'EXECUTOR_TERMINATION_REASON_NO_TOOL_CALL';
        if (isNowLive || isNowFinished) {
          const reason = isNowLive ? 'already running/live' : 'already completed (NO_TOOL_CALL)';
          this.log(
            'info',
            `Skipping dispatch for ${item.cascadeId} ("${item.summary}"): ${reason}.`
          );
          batchEvents.push({
            timestamp: eventTs,
            cascadeId: item.cascadeId,
            summary: item.summary,
            quotaPool: poolKey,
            ...(item.modelLabel ? { modelLabel: item.modelLabel } : {}),
            prompt: config.resumePrompt,
            outcome: 'skipped_not_idle',
            detail: reason,
          });
          continue;
        }
      }

      // Acquire atomic claim lock
      const claim = this.deps.acquireClaim(item.cascadeId, windowKey);
      if (!claim.acquired) {
        this.log(
          'info',
          `Skipping dispatch for ${item.cascadeId} ("${item.summary}"): claim already held.`
        );
        batchEvents.push({
          timestamp: eventTs,
          cascadeId: item.cascadeId,
          summary: item.summary,
          quotaPool: poolKey,
          ...(item.modelLabel ? { modelLabel: item.modelLabel } : {}),
          prompt: config.resumePrompt,
          outcome: 'skipped_claimed',
          detail: 'Claim lock already held by another host/window',
        });
        continue;
      }

      // Dispatch resume prompt
      const result = await this.deps.sendCascadeMessage(
        item.cascadeId,
        config.resumePrompt,
        item.modelId
      );

      if (result.ok) {
        this.log(
          'info',
          `Resumed conversation ${item.cascadeId} ("${item.summary}") in [${poolKey}] pool.`
        );
        batchEvents.push({
          timestamp: eventTs,
          cascadeId: item.cascadeId,
          summary: item.summary,
          quotaPool: poolKey,
          ...(item.modelLabel ? { modelLabel: item.modelLabel } : {}),
          prompt: config.resumePrompt,
          outcome: 'success',
        });
      } else if (result.quotaExhausted) {
        this.log(
          'warn',
          `Quota re-exhausted mid-batch on ${item.cascadeId}; halting remaining ${
            toDispatch.length - i - 1
          } dispatches and re-arming.`
        );
        batchEvents.push({
          timestamp: eventTs,
          cascadeId: item.cascadeId,
          summary: item.summary,
          quotaPool: poolKey,
          ...(item.modelLabel ? { modelLabel: item.modelLabel } : {}),
          prompt: config.resumePrompt,
          outcome: 'failed',
          detail: result.error || 'Quota re-exhausted mid-batch',
        });

        // Re-arm failed item and all remaining pending items in this batch
        for (let j = i; j < toDispatch.length; j++) {
          const pending = toDispatch[j];
          this.armedConversations.set(pending.cascadeId, pending);
        }
        this.pools[poolKey].waitingForRefill = true;
        this.depletionDetectedAtMs[poolKey] = this.nowFn();
        break;
      } else {
        this.log(
          'error',
          `Failed to resume ${item.cascadeId} ("${item.summary}"): ${result.error || 'unknown error'}`
        );
        batchEvents.push({
          timestamp: eventTs,
          cascadeId: item.cascadeId,
          summary: item.summary,
          quotaPool: poolKey,
          ...(item.modelLabel ? { modelLabel: item.modelLabel } : {}),
          prompt: config.resumePrompt,
          outcome: 'failed',
          detail: result.error || 'Dispatch failed',
        });
      }
    }

    this.recordEvents(batchEvents);
    this.deps.onResumeBatchComplete?.(batchEvents);
  }

  private recordEvents(events: HubResumeEvent[]): void {
    if (events.length === 0) {
      return;
    }
    this.recentEvents.push(...events);
    if (this.recentEvents.length > this.maxRecentEvents) {
      this.recentEvents = this.recentEvents.slice(-this.maxRecentEvents);
    }
  }

  private computeOperationalState(): HubOperationalState {
    if (
      this.activeOverflowAlert &&
      !this.activeOverflowAlert.acknowledged &&
      this.activeOverflowAlert.policy === 'halt'
    ) {
      return 'OVERFLOW_HALTED';
    }

    const gemini = this.pools.gemini;
    const thirdParty = this.pools['3p'];
    const anyWeeklyCapped = gemini.weeklyCapped || thirdParty.weeklyCapped;
    const anyNonWeeklyWaiting =
      (gemini.waitingForRefill && !gemini.weeklyCapped) ||
      (thirdParty.waitingForRefill && !thirdParty.weeklyCapped);

    if (anyWeeklyCapped && !anyNonWeeklyWaiting) {
      return 'WEEKLY_LIMIT';
    }
    if (gemini.waitingForRefill || thirdParty.waitingForRefill) {
      return 'WAITING_FOR_REFILL';
    }
    if (
      (gemini.effectiveFraction !== undefined && gemini.effectiveFraction <= LOW_QUOTA_THRESHOLD) ||
      (thirdParty.effectiveFraction !== undefined &&
        thirdParty.effectiveFraction <= LOW_QUOTA_THRESHOLD)
    ) {
      return 'LOW_QUOTA';
    }
    return 'MONITORING';
  }

  public acknowledgeOverflowAlert(): void {
    if (this.activeOverflowAlert) {
      this.activeOverflowAlert = {
        ...this.activeOverflowAlert,
        acknowledged: true,
      };
    }
    this.operationalState = this.computeOperationalState();
  }

  public shouldUseWeeklyPolling(nowMs?: number): boolean {
    const gemini = this.pools.gemini;
    const thirdParty = this.pools['3p'];
    const anyWeeklyCapped = gemini.weeklyCapped || thirdParty.weeklyCapped;
    if (!anyWeeklyCapped) {
      return false;
    }
    const anyFiveHourWaiting =
      (gemini.waitingForRefill && !gemini.weeklyCapped) ||
      (thirdParty.waitingForRefill && !thirdParty.weeklyCapped);
    if (anyFiveHourWaiting) {
      return false;
    }

    const now = nowMs ?? this.nowFn();
    const imminentBufferMs = Math.max(2 * this.config.checkInterval * 1000, 120_000);
    for (const pool of [gemini, thirdParty]) {
      if (pool.weeklyCapped && pool.weeklyResetTime) {
        const resetMs = Date.parse(pool.weeklyResetTime);
        if (!Number.isNaN(resetMs) && resetMs - now <= imminentBufferMs) {
          return false;
        }
      }
    }
    return true;
  }

  public getArmedConversations(): HubTrackedConversation[] {
    return Array.from(this.armedConversations.values()).sort(
      (a, b) => b.lastModifiedTimeMs - a.lastModifiedTimeMs
    );
  }

  public getActiveOverflowAlert(): OverflowAlert | undefined {
    return this.activeOverflowAlert ? { ...this.activeOverflowAlert } : undefined;
  }

  public getStateSnapshot(meta: StateSnapshotMeta): PluginStateSnapshot {
    const nowMs = this.nowFn();
    const pollIntervalSeconds =
      meta.pollIntervalSeconds ??
      (this.shouldUseWeeklyPolling(nowMs)
        ? this.config.weeklyCheckIntervalMinutes * 60
        : this.config.checkInterval);

    return {
      version: meta.version,
      pid: meta.pid,
      hostKind: meta.hostKind,
      ...(meta.hubPid !== undefined ? { hubPid: meta.hubPid } : {}),
      ...(meta.hubPort !== undefined ? { hubPort: meta.hubPort } : {}),
      ...(meta.dashboardUrl !== undefined ? { dashboardUrl: meta.dashboardUrl } : {}),
      operationalState: meta.operationalStateOverride ?? this.operationalState,
      updatedAt: new Date(nowMs).toISOString(),
      updatedAtMs: nowMs,
      ...(meta.nextPollAt !== undefined ? { nextPollAt: meta.nextPollAt } : {}),
      pollIntervalSeconds,
      pools: {
        gemini: { ...this.pools.gemini },
        '3p': { ...this.pools['3p'] },
      },
      armedConversations: this.getArmedConversations(),
      ...(this.activeOverflowAlert ? { activeOverflowAlert: { ...this.activeOverflowAlert } } : {}),
      recentEvents: [...this.recentEvents],
      config: { ...this.config },
    };
  }
}

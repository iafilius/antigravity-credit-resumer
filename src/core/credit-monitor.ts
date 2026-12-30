import { postConnectRpc } from './process-detector';
import {
  DetectedProcess,
  QuotaBucketWindowInfo,
  ModelQuotaInfo,
  QuotaSummaryGroupInfo,
  UserCreditsStatus,
} from './types';

export {
  QuotaBucketWindowInfo,
  ModelQuotaInfo,
  QuotaSummaryGroupInfo,
  UserCreditsStatus,
};

export interface QueryCreditStatusOptions {
  includeQuotaSummary?: boolean;
  forceRefreshQuotaSummary?: boolean;
}

/**
 * Returns true when GetUserStatus returned a valid userStatus envelope whose clientModelConfigs
 * catalog is missing or temporarily empty (e.g. during a local DNS/WAN outage).
 */
export function isTransientEmptyModelCatalog(raw: any): boolean {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return false;
  }
  if (!raw.userStatus || typeof raw.userStatus !== 'object' || Array.isArray(raw.userStatus)) {
    return false;
  }
  const configs = raw.userStatus?.cascadeModelConfigData?.clientModelConfigs;
  if (configs === undefined || configs === null) {
    return true;
  }
  return Array.isArray(configs) && configs.length === 0;
}

/**
 * Validates that a parsed GetUserStatus JSON response conforms to the expected Protobuf structure.
 * Returns undefined if valid (including transient empty catalogs), or a human-readable diagnostic
 * reason if the schema drifted.
 */
export function validateUserStatusSchema(raw: any): string | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return 'GetUserStatus returned empty or non-object JSON payload';
  }
  if (!raw.userStatus || typeof raw.userStatus !== 'object' || Array.isArray(raw.userStatus)) {
    return 'GetUserStatus payload missing "userStatus" root object';
  }
  if (isTransientEmptyModelCatalog(raw)) {
    return undefined;
  }
  const configs = raw.userStatus?.cascadeModelConfigData?.clientModelConfigs;
  if (!Array.isArray(configs)) {
    return 'GetUserStatus payload "userStatus.cascadeModelConfigData.clientModelConfigs" is not an array';
  }
  const hasValidModelEntry = configs.some(
    (c: any) => c && typeof c === 'object' && (Boolean(c.label) || Boolean(c.modelOrAlias?.model))
  );
  if (!hasValidModelEntry) {
    return 'GetUserStatus "clientModelConfigs" items missing "label" and "modelOrAlias.model" fields';
  }
  return undefined;
}

function inferWindowFromMetadata(bucketId?: string, displayName?: string): string {
  const combined = `${bucketId || ''} ${displayName || ''}`.trim();
  if (!combined) {
    return '';
  }
  if (/5[-_ ]?h(?:our)?s?|five[-_ ]?hours?/i.test(combined)) {
    return '5h';
  }
  if (/week|7[-_ ]?d(?:ay)?s?/i.test(combined)) {
    return 'weekly';
  }
  return '';
}

export function parseQuotaSummaryGroups(rawSummary: any): QuotaSummaryGroupInfo[] {
  if (!rawSummary || typeof rawSummary !== 'object') {
    return [];
  }

  const rawGroups =
    rawSummary?.response?.groups ??
    rawSummary?.summary?.groups ??
    rawSummary?.groups ??
    [];

  if (!Array.isArray(rawGroups)) {
    return [];
  }

  const groups: QuotaSummaryGroupInfo[] = [];

  for (const rawGroup of rawGroups) {
    if (!rawGroup || typeof rawGroup !== 'object') {
      continue;
    }

    const displayName = String(
      rawGroup.displayName ?? rawGroup.display_name ?? rawGroup.name ?? rawGroup.label ?? ''
    ).trim();
    const description =
      typeof rawGroup.description === 'string' ? rawGroup.description : undefined;

    const rawBuckets =
      rawGroup.buckets ??
      rawGroup.quotaBuckets ??
      rawGroup.quota_buckets ??
      rawGroup.windows ??
      [];

    const buckets: QuotaBucketWindowInfo[] = [];
    if (Array.isArray(rawBuckets)) {
      for (const b of rawBuckets) {
        if (!b || typeof b !== 'object') {
          continue;
        }
        const bucketId =
          typeof (b.bucketId ?? b.bucket_id ?? b.id) === 'string'
            ? (b.bucketId ?? b.bucket_id ?? b.id)
            : undefined;
        const bucketDisplayName =
          typeof (b.displayName ?? b.display_name ?? b.name) === 'string'
            ? (b.displayName ?? b.display_name ?? b.name)
            : undefined;
        const rawWindow =
          b.window ??
          b.refreshWindowLabel ??
          b.refresh_window_label ??
          inferWindowFromMetadata(bucketId, bucketDisplayName);
        const window = String(rawWindow ?? '').trim();

        const rawRemaining =
          typeof b.remainingFraction === 'number'
            ? b.remainingFraction
            : typeof b.remaining_fraction === 'number'
              ? b.remaining_fraction
              : undefined;
        const resetTime =
          typeof (b.resetTime ?? b.reset_time) === 'string'
            ? (b.resetTime ?? b.reset_time)
            : undefined;
        const disabled = typeof b.disabled === 'boolean' ? b.disabled : undefined;
        const bucketDescription =
          typeof b.description === 'string' ? b.description : undefined;

        const hasMeteredSignal = Boolean(resetTime || disabled);
        const remainingFraction =
          rawRemaining !== undefined ? rawRemaining : (hasMeteredSignal ? 0 : undefined);

        const bucket: QuotaBucketWindowInfo = {
          window,
        };
        if (bucketId !== undefined) {
          bucket.bucketId = bucketId;
        }
        if (bucketDisplayName !== undefined) {
          bucket.displayName = bucketDisplayName;
        }
        if (remainingFraction !== undefined) {
          bucket.remainingFraction = remainingFraction;
        }
        if (resetTime !== undefined) {
          bucket.resetTime = resetTime;
        }
        if (disabled !== undefined) {
          bucket.disabled = disabled;
        }
        if (bucketDescription !== undefined) {
          bucket.description = bucketDescription;
        }

        buckets.push(bucket);
      }
    }

    groups.push({
      displayName,
      ...(description !== undefined ? { description } : {}),
      buckets,
    });
  }

  return groups;
}

function findMatchingQuotaGroup(
  model: ModelQuotaInfo,
  groups: QuotaSummaryGroupInfo[]
): QuotaSummaryGroupInfo | undefined {
  if (groups.length === 0) {
    return undefined;
  }

  const rawLabel = (model.label || '').trim().toLowerCase();
  const baseLabel = (model.label || '')
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

  for (const group of groups) {
    const groupText = `${group.displayName || ''} ${group.description || ''}`.toLowerCase();
    if (rawLabel.length >= 3 && groupText.includes(rawLabel)) {
      return group;
    }
    if (baseLabel.length >= 3 && groupText.includes(baseLabel)) {
      return group;
    }
    if (baseLabel.length >= 3 && group.description) {
      const colonIdx = group.description.indexOf(':');
      const membersPart = colonIdx >= 0 ? group.description.slice(colonIdx + 1) : group.description;
      const members = membersPart
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter((s) => s.length >= 3);
      if (members.some((member) => baseLabel.includes(member) || member.includes(baseLabel))) {
        return group;
      }
    }
  }

  const modelIdentity = `${model.label || ''} ${model.model || ''} ${model.modelId || ''}`;
  if (/gemini|orchestrator/i.test(modelIdentity)) {
    return groups.find((g) => /gemini/i.test(`${g.displayName} ${g.description || ''}`));
  }
  if (/claude|sonnet|opus|gpt/i.test(modelIdentity)) {
    return groups.find((g) => /claude|gpt|third/i.test(`${g.displayName} ${g.description || ''}`));
  }

  return undefined;
}

function isFiveHourWindow(bucket: QuotaBucketWindowInfo): boolean {
  const w = (bucket.window || '').trim();
  if (w.toLowerCase() === '5h' || /5[- ]?hour|five hour/i.test(w)) {
    return true;
  }
  if (!w) {
    return /5[-_ ]?h(?:our)?s?|five[-_ ]?hours?/i.test(
      `${bucket.bucketId || ''} ${bucket.displayName || ''}`
    );
  }
  return false;
}

function isWeeklyWindow(bucket: QuotaBucketWindowInfo): boolean {
  const w = (bucket.window || '').trim();
  if (w.toLowerCase() === 'weekly' || /week/i.test(w)) {
    return true;
  }
  if (!w) {
    return /week/i.test(`${bucket.bucketId || ''} ${bucket.displayName || ''}`);
  }
  return false;
}

export function attachQuotaSummaryToModels(
  models: ModelQuotaInfo[],
  groups: QuotaSummaryGroupInfo[],
  preferLiveSummary: boolean = false
): ModelQuotaInfo[] {
  if (!Array.isArray(models) || models.length === 0 || !Array.isArray(groups) || groups.length === 0) {
    return models;
  }

  return models.map((model) => {
    const group = findMatchingQuotaGroup(model, groups);
    if (!group) {
      return model;
    }

    const fiveHourQuota = group.buckets.find(isFiveHourWindow);
    const weeklyQuota = group.buckets.find(isWeeklyWindow);

    if (!fiveHourQuota && !weeklyQuota) {
      return model;
    }

    const updated: ModelQuotaInfo = { ...model };
    if (fiveHourQuota) {
      updated.fiveHourQuota = { ...fiveHourQuota };
    }
    if (weeklyQuota) {
      updated.weeklyQuota = { ...weeklyQuota };
    }

    const activeFiveHourFrac = fiveHourQuota?.disabled ? undefined : fiveHourQuota?.remainingFraction;
    const activeWeeklyFrac = weeklyQuota?.remainingFraction;
    const hasMeteredBucketFraction =
      activeFiveHourFrac !== undefined ||
      activeWeeklyFrac !== undefined ||
      weeklyQuota?.remainingFraction !== undefined ||
      fiveHourQuota?.remainingFraction !== undefined;

    if (hasMeteredBucketFraction) {
      updated.isMetered = true;
      const summaryEffectiveFraction = Math.min(
        activeFiveHourFrac ?? 1,
        activeWeeklyFrac ?? 1
      );
      if (updated.remainingFraction === undefined || preferLiveSummary) {
        updated.remainingFraction = summaryEffectiveFraction;
        if (
          activeWeeklyFrac !== undefined &&
          (activeFiveHourFrac === undefined || activeWeeklyFrac <= activeFiveHourFrac)
        ) {
          updated.resetTime = weeklyQuota?.resetTime ?? updated.resetTime;
        } else if (activeFiveHourFrac !== undefined) {
          updated.resetTime = fiveHourQuota?.resetTime ?? updated.resetTime;
        }
      }
    }

    return updated;
  });
}

interface GetUserStatusQueryResult {
  status?: any;
  schemaDriftReason?: string;
  transientEmptyCatalog?: boolean;
}

async function queryRetrieveUserQuotaSummary(
  port: number,
  csrfToken: string,
  forceRefresh: boolean = true
): Promise<QuotaSummaryGroupInfo[] | undefined> {
  const payload = forceRefresh ? JSON.stringify({ forceRefresh: true }) : '{}';
  const res = await postConnectRpc(
    port,
    csrfToken,
    '/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary',
    payload,
    forceRefresh ? 3500 : 2000
  );

  if (!res || res.statusCode !== 200 || !res.body) {
    return undefined;
  }

  try {
    const parsed = JSON.parse(res.body);
    return parseQuotaSummaryGroups(parsed);
  } catch {
    return undefined;
  }
}

export function queryCreditStatusForProcess(
  proc: DetectedProcess,
  options?: QueryCreditStatusOptions
): Promise<UserCreditsStatus | null> {
  return new Promise(async (resolve) => {
    let firstDriftResult: { port: number; reason: string; raw?: any } | undefined;
    let sawTransientEmptyCatalog = false;

    for (const port of proc.ports) {
      const result = await queryGetUserStatus(port, proc.csrfToken);
      if (!result) {
        continue;
      }
      if (result.transientEmptyCatalog) {
        sawTransientEmptyCatalog = true;
        continue;
      }
      if (result.status && !result.schemaDriftReason) {
        const planStatus = result.status?.userStatus?.planStatus;
        const hasLegacyPlanCredits =
          typeof planStatus?.availablePromptCredits === 'number' ||
          typeof planStatus?.availableFlowCredits === 'number';

        let models = parseModelQuotas(result.status);
        let quotaGroups: QuotaSummaryGroupInfo[] | undefined;

        const shouldQuerySummary =
          options?.includeQuotaSummary === true ||
          (options?.includeQuotaSummary === undefined &&
            models.some((m) => m.remainingFraction !== undefined && m.remainingFraction < 0.5));

        if (shouldQuerySummary) {
          const forceRefresh = options?.forceRefreshQuotaSummary !== false;
          quotaGroups = await queryRetrieveUserQuotaSummary(port, proc.csrfToken, forceRefresh);
          if (quotaGroups && quotaGroups.length > 0) {
            models = attachQuotaSummaryToModels(models, quotaGroups, forceRefresh);
          }
        }

        resolve({
          port,
          availablePromptCredits: planStatus?.availablePromptCredits ?? 0,
          availableFlowCredits: planStatus?.availableFlowCredits ?? 0,
          hasLegacyPlanCredits,
          monthlyPromptCredits: planStatus?.planInfo?.monthlyPromptCredits,
          monthlyFlowCredits: planStatus?.planInfo?.monthlyFlowCredits,
          models,
          ...(quotaGroups !== undefined ? { quotaGroups } : {}),
          rawResponse: result.status,
        });
        return;
      }
      if (result.schemaDriftReason && !firstDriftResult) {
        firstDriftResult = { port: firstDriftResult ? 0 : port, reason: result.schemaDriftReason, raw: result.status };
      }
    }

    if (sawTransientEmptyCatalog) {
      resolve(null);
      return;
    }

    if (firstDriftResult) {
      resolve({
        port: firstDriftResult.port,
        availablePromptCredits: 0,
        availableFlowCredits: 0,
        models: [],
        rawResponse: firstDriftResult.raw ?? {},
        schemaDriftReason: firstDriftResult.reason,
      });
      return;
    }

    resolve(null);
  });
}

async function queryGetUserStatus(port: number, csrfToken: string): Promise<GetUserStatusQueryResult | null> {
  const payload = JSON.stringify({
    metadata: {
      ideName: 'antigravity',
      extensionName: 'antigravity',
      locale: 'en',
    },
  });

  const res = await postConnectRpc(
    port,
    csrfToken,
    '/exa.language_server_pb.LanguageServerService/GetUserStatus',
    payload,
    2000
  );

  if (!res) {
    return null;
  }

  if (res.statusCode === 400 || res.statusCode === 404 || res.statusCode === 501) {
    return {
      schemaDriftReason: `GetUserStatus returned HTTP ${res.statusCode} on port ${port} (RPC endpoint or request schema changed)`,
    };
  }

  if (res.statusCode === 200 && res.body) {
    try {
      const parsed = JSON.parse(res.body);
      if (isTransientEmptyModelCatalog(parsed)) {
        return { transientEmptyCatalog: true };
      }
      const driftReason = validateUserStatusSchema(parsed);
      return {
        status: parsed,
        schemaDriftReason: driftReason,
      };
    } catch {
      return {
        schemaDriftReason: `GetUserStatus returned malformed JSON on HTTP 200 (port ${port})`,
      };
    }
  }
  return null;
}

export function parseModelQuotas(status: any): ModelQuotaInfo[] {
  const models: ModelQuotaInfo[] = [];
  const seenKeys = new Set<string>();
  const configs = status?.userStatus?.cascadeModelConfigData?.clientModelConfigs || [];

  if (!Array.isArray(configs)) {
    return models;
  }

  for (const config of configs) {
    if (!config || typeof config !== 'object') {
      continue;
    }
    if (config.disabled === true) {
      continue;
    }

    const label = config.label || '';
    const model = config.modelOrAlias?.model || '';
    const quotaInfo = config.quotaInfo;

    const dedupeKey = (label || model).trim();
    if (!dedupeKey || seenKeys.has(dedupeKey)) {
      continue;
    }
    seenKeys.add(dedupeKey);

    const hasQuotaInfoObject = Boolean(
      quotaInfo && typeof quotaInfo === 'object' && !Array.isArray(quotaInfo)
    );
    const remainingFraction = hasQuotaInfoObject
      ? (typeof quotaInfo.remainingFraction === 'number' ? quotaInfo.remainingFraction : 0)
      : undefined;

    models.push({
      label,
      model,
      modelId: config.modelId || undefined,
      remainingFraction,
      resetTime: hasQuotaInfoObject ? quotaInfo.resetTime : undefined,
      ...(typeof config.disabled === 'boolean' ? { disabled: config.disabled } : {}),
      isMetered: hasQuotaInfoObject,
    });
  }

  return models;
}

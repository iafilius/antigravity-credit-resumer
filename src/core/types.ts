export type HostKind = 'ide' | 'app' | 'cli' | 'unknown';

export interface DetectedProcess {
  pid: number;
  csrfToken: string;
  extensionServerPort: number;
  extensionServerCsrfToken: string;
  workspaceId?: string;
  workspacePaths?: string[];
  ports: number[];
  hostKind?: HostKind;
  appDataDir?: string;
  subclientType?: string;
}

export interface QuotaBucketWindowInfo {
  bucketId?: string;
  displayName?: string;
  window: string; // e.g. '5h' | 'weekly'
  remainingFraction?: number;
  resetTime?: string;
  disabled?: boolean;
  description?: string;
}

export interface ModelQuotaInfo {
  label: string;
  model: string;
  modelId?: string;
  remainingFraction?: number;
  resetTime?: string;
  disabled?: boolean;
  isMetered?: boolean;
  fiveHourQuota?: QuotaBucketWindowInfo;
  weeklyQuota?: QuotaBucketWindowInfo;
}

export interface QuotaSummaryGroupInfo {
  displayName: string;
  description?: string;
  buckets: QuotaBucketWindowInfo[];
}

export interface UserCreditsStatus {
  port: number;
  availablePromptCredits: number;
  availableFlowCredits: number;
  hasLegacyPlanCredits?: boolean;
  monthlyPromptCredits?: number;
  monthlyFlowCredits?: number;
  models: ModelQuotaInfo[];
  quotaGroups?: QuotaSummaryGroupInfo[];
  rawResponse: any;
  schemaDriftReason?: string;
}

export type QuotaPoolKey = 'gemini' | '3p';

export type OverflowPolicy = 'halt' | 'cap';

export type ModelSelectionMode = 'stick' | 'auto';

export interface ResumerConfig {
  modelSelectionMode: ModelSelectionMode;
  resumePrompt: string;
  checkInterval: number; // seconds
  weeklyCheckIntervalMinutes: number; // minutes
  maxConcurrentResumes: number; // default 10, min 1
  overflowPolicy: OverflowPolicy; // default 'halt'
  resumeStaggerSeconds: number; // default 5, min 0
  notificationsEnabled: boolean; // default true
  debugLogging: boolean; // default false
}

export const DEFAULT_RESUMER_CONFIG: ResumerConfig = {
  modelSelectionMode: 'stick',
  resumePrompt: 'continue',
  checkInterval: 60,
  weeklyCheckIntervalMinutes: 30,
  maxConcurrentResumes: 10,
  overflowPolicy: 'halt',
  resumeStaggerSeconds: 5,
  notificationsEnabled: true,
  debugLogging: false,
};

export interface HubTrackedConversation {
  cascadeId: string;
  summary: string;
  workspaceUri?: string;
  quotaPool: QuotaPoolKey;
  modelId?: string;
  modelLabel?: string;
  status: string;
  terminationReason?: string;
  lastModifiedTimeMs: number;
  armedAtMs?: number;
  armedReason?: 'termination_error' | 'recently_live_before_depletion';
}

export interface OverflowAlertCandidate {
  cascadeId: string;
  summary: string;
  workspaceUri?: string;
  lastModifiedTimeMs: number;
  armedReason?: string;
  action: 'halted' | 'resumed' | 'skipped';
}

export interface OverflowAlert {
  id: string;
  timestamp: string;
  quotaPool: QuotaPoolKey;
  policy: OverflowPolicy;
  maxConcurrentResumes: number;
  totalCandidates: number;
  resumedCount: number;
  skippedCount: number;
  acknowledged: boolean;
  message: string;
  candidates: OverflowAlertCandidate[];
}

export interface HubResumeEvent {
  timestamp: string;
  cascadeId: string;
  summary?: string;
  quotaPool: QuotaPoolKey;
  modelLabel?: string;
  prompt: string;
  outcome: 'success' | 'failed' | 'skipped_claimed' | 'skipped_not_idle' | 'halted_overflow' | 'skipped_capped';
  detail?: string;
}

export type HubOperationalState =
  | 'INITIALIZING'
  | 'MONITORING'
  | 'LOW_QUOTA'
  | 'WAITING_FOR_REFILL'
  | 'WEEKLY_LIMIT'
  | 'DISPATCHING_BATCH'
  | 'OVERFLOW_HALTED'
  | 'API_DARK'
  | 'SCHEMA_DRIFT';

export interface PoolSnapshot {
  pool: QuotaPoolKey;
  displayName: string;
  effectiveFraction?: number;
  fiveHourFraction?: number;
  fiveHourResetTime?: string;
  fiveHourDisabled?: boolean;
  weeklyFraction?: number;
  weeklyResetTime?: string;
  waitingForRefill: boolean;
  weeklyCapped: boolean;
}

export interface PluginStateSnapshot {
  version: string;
  pid: number;
  hostKind: HostKind;
  hubPid?: number;
  hubPort?: number;
  dashboardUrl?: string;
  operationalState: HubOperationalState;
  updatedAt: string;
  updatedAtMs: number;
  nextPollAt?: string;
  pollIntervalSeconds: number;
  pools: Record<QuotaPoolKey, PoolSnapshot>;
  armedConversations: HubTrackedConversation[];
  activeOverflowAlert?: OverflowAlert;
  recentEvents: HubResumeEvent[];
  config: ResumerConfig;
}

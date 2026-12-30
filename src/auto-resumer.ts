import * as vscode from 'vscode';
import { DetectedProcess, hasProcessOpenFileInWorkspace, postConnectRpc } from './process-detector';
import { UserCreditsStatus, ModelQuotaInfo } from './credit-monitor';
import { acquireResumeClaim, computeRefillWindowKey, releaseResumeClaim } from './core/claim-ledger';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { appendToLogFile } from './file-logger';

export type ResumerOperationalState =
  | 'INITIALIZING'
  | 'DOWNCOUNTING'
  | 'LOW_QUOTA'
  | 'SWITCHING_MODEL'
  | 'WAITING_FOR_REFILL'
  | 'WEEKLY_LIMIT'
  | 'REFILL_DETECTED'
  | 'DISPATCHING_RESUME'
  | 'RESUMING'
  | 'API_DARK'
  | 'SCHEMA_DRIFT'
  | 'RELOAD_REQUIRED';

interface EnrichedQuotaWindow {
  bucketId?: string;
  displayName?: string;
  window: string;
  remainingFraction?: number;
  resetTime?: string;
  disabled?: boolean;
  description?: string;
}

interface EnrichedModelQuotaInfo extends ModelQuotaInfo {
  disabled?: boolean;
  isMetered?: boolean;
  fiveHourQuota?: EnrichedQuotaWindow;
  weeklyQuota?: EnrichedQuotaWindow;
}

interface EnrichedUserCreditsStatus extends UserCreditsStatus {
  hasLegacyPlanCredits?: boolean;
  quotaGroups?: Array<{ displayName: string; description?: string; buckets: any[] }>;
}

export function normalizeModelQuota(m?: ModelQuotaInfo): {
  hasRemainingFraction: boolean;
  remainingFraction: number;
  isDisabled: boolean;
} {
  if (!m) {
    return { hasRemainingFraction: false, remainingFraction: 1.0, isDisabled: false };
  }
  const enriched = m as EnrichedModelQuotaInfo;
  const isDisabled = Boolean(enriched.disabled);
  if (m.remainingFraction !== undefined) {
    return {
      hasRemainingFraction: true,
      remainingFraction: m.remainingFraction,
      isDisabled,
    };
  }
  // Proto3 JSON serialization omits 0.0 float values: if resetTime, isMetered, weeklyQuota,
  // or fiveHourQuota is present, an omitted remainingFraction means 0.0 (exhausted), NOT ∞ (1.0).
  const hasMeteredSignal = Boolean(
    m.resetTime ||
    enriched.isMetered ||
    enriched.weeklyQuota ||
    enriched.fiveHourQuota
  );
  if (hasMeteredSignal) {
    return {
      hasRemainingFraction: true,
      remainingFraction: 0,
      isDisabled,
    };
  }
  return {
    hasRemainingFraction: false,
    remainingFraction: 1.0,
    isDisabled,
  };
}

export function compareSemver(v1: string, v2: string): number {
  const parts1 = v1.replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const parts2 = v2.replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(parts1.length, parts2.length); i++) {
    const a = parts1[i] || 0;
    const b = parts2[i] || 0;
    if (a > b) return 1;
    if (a < b) return -1;
  }
  return 0;
}

export function detectNewerInstalledVersion(
  currentVersion: string,
  extensionPath?: string,
  customExtensionsDir?: string
): string | null {
  try {
    const extDir = customExtensionsDir
      || (extensionPath ? path.dirname(extensionPath) : path.join(os.homedir(), '.antigravity-ide', 'extensions'));
    if (!fs.existsSync(extDir)) return null;

    let obsoleteMap: Record<string, boolean> = {};
    const obsoletePath = path.join(extDir, '.obsolete');
    if (fs.existsSync(obsoletePath)) {
      try {
        obsoleteMap = JSON.parse(fs.readFileSync(obsoletePath, 'utf8')) || {};
      } catch {}
    }

    let highestVersion = currentVersion;
    const entries = fs.readdirSync(extDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (obsoleteMap[entry.name]) continue;
      const match = entry.name.match(/^(?:arjan\.)?antigravity-credit-resumer-(\d+\.\d+\.\d+)/i);
      if (match && match[1]) {
        if (compareSemver(match[1], highestVersion) > 0) {
          highestVersion = match[1];
        }
      }
    }

    return compareSemver(highestVersion, currentVersion) > 0 ? highestVersion : null;
  } catch {
    return null;
  }
}

export interface ResumptionEventInfo {
  timestamp: string;
  trajectoryId: string;
  modelId: string;
  prompt: string;
  success: boolean;
}

export interface WorkspaceResumeTargetEvaluation {
  rootId?: string;
  eligible: boolean;
  reason:
    | 'rpc_unavailable_or_disk_fallback'
    | 'currently_running'
    | 'terminated_with_error'
    | 'recently_running_before_depletion'
    | 'idle_finished_conversation'
    | 'legacy_or_recent_unannotated'
    | 'stale_idle_conversation'
    | 'no_trajectory_found';
}

function getTrajectoryTimestampMs(traj: any): number {
  const raw =
    traj?.lastModifiedTime ||
    traj?.lastUserInputTime ||
    traj?.trajectoryMetadata?.createdAt ||
    traj?.createdAt ||
    '';
  if (!raw) return 0;
  const ms = new Date(raw).getTime();
  return isNaN(ms) ? 0 : ms;
}

export function evaluateWorkspaceResumeTarget(
  rawTrajectories: any | null,
  workspaceId?: string,
  currentWorkspaceFsPath?: string,
  lastObservedRunningByRoot?: Map<string, number>,
  nowMs: number = Date.now(),
  pollIntervalMs: number = 60000,
  diskFallbackId?: string
): WorkspaceResumeTargetEvaluation {
  if (rawTrajectories === null || rawTrajectories === undefined) {
    return {
      rootId: diskFallbackId,
      eligible: true,
      reason: 'rpc_unavailable_or_disk_fallback',
    };
  }

  const map = extractTrajectoryMap(rawTrajectories);
  const allIds = Object.keys(map);
  if (allIds.length === 0) {
    return {
      rootId: diskFallbackId,
      eligible: true,
      reason: 'rpc_unavailable_or_disk_fallback',
    };
  }

  const matchedEntries = allIds
    .map(id => ({ id, traj: map[id] }))
    .filter(({ traj }) => matchesWorkspace(workspaceId, traj, currentWorkspaceFsPath));

  if (matchedEntries.length === 0) {
    if (diskFallbackId) {
      return {
        rootId: diskFallbackId,
        eligible: true,
        reason: 'rpc_unavailable_or_disk_fallback',
      };
    }
    // RPC responded with trajectories for other workspaces, and none exist for this workspace
    return {
      rootId: undefined,
      eligible: false,
      reason: 'no_trajectory_found',
    };
  }

  const groups = new Map<string, Array<{ id: string; traj: any; modMs: number }>>();
  for (const { id, traj } of matchedEntries) {
    const rootId: string =
      traj?.trajectoryMetadata?.rootConversationId ||
      traj?.cascadeId ||
      id ||
      traj?.trajectoryId;
    if (!rootId) continue;

    if (traj?.status === 'CASCADE_RUN_STATUS_RUNNING') {
      lastObservedRunningByRoot?.set(rootId, nowMs);
    }

    const modMs = getTrajectoryTimestampMs(traj);
    const list = groups.get(rootId) || [];
    list.push({ id, traj, modMs });
    groups.set(rootId, list);
  }

  if (groups.size === 0) {
    return {
      rootId: diskFallbackId,
      eligible: true,
      reason: 'rpc_unavailable_or_disk_fallback',
    };
  }

  // Pick the newest workspace root conversation by max timestamp across root and its grouped children
  let newestRootId = '';
  let newestGroupMaxMs = -1;
  for (const [rootId, members] of groups.entries()) {
    const groupMax = members.reduce((acc, m) => Math.max(acc, m.modMs), 0);
    if (newestRootId === '' || groupMax > newestGroupMaxMs) {
      newestRootId = rootId;
      newestGroupMaxMs = groupMax;
    }
  }

  const groupMembers = groups.get(newestRootId)!;
  const rootEntry =
    groupMembers.find(
      m =>
        m.id === newestRootId ||
        m.traj?.cascadeId === newestRootId ||
        m.traj?.trajectoryId === newestRootId
    ) ?? groupMembers.find(m => !m.traj?.trajectoryMetadata?.rootConversationId);
  const rootTraj = rootEntry?.traj;
  const rootModMs = rootEntry ? rootEntry.modMs : newestGroupMaxMs;

  // 3. Currently running (root or any child subagent)
  if (groupMembers.some(m => m.traj?.status === 'CASCADE_RUN_STATUS_RUNNING')) {
    lastObservedRunningByRoot?.set(newestRootId, nowMs);
    return {
      rootId: newestRootId,
      eligible: true,
      reason: 'currently_running',
    };
  }

  // 4. Root terminated with error, OR child subagent modified within 5 minutes of root terminated with error
  if (rootTraj?.latestExecutorTerminationReason === 'EXECUTOR_TERMINATION_REASON_ERROR') {
    return {
      rootId: newestRootId,
      eligible: true,
      reason: 'terminated_with_error',
    };
  }
  const hasRecentChildError = groupMembers.some(m => {
    if (m.traj?.latestExecutorTerminationReason !== 'EXECUTOR_TERMINATION_REASON_ERROR') {
      return false;
    }
    if (rootModMs <= 0 || m.modMs <= 0) {
      return true;
    }
    return Math.abs(rootModMs - m.modMs) <= 5 * 60 * 1000;
  });
  if (hasRecentChildError) {
    return {
      rootId: newestRootId,
      eligible: true,
      reason: 'terminated_with_error',
    };
  }

  // 5. Observed running shortly before depletion (within 2 * pollIntervalMs + 30s)
  const lastRunningMs = lastObservedRunningByRoot?.get(newestRootId);
  const recentRunningWindowMs = 2 * pollIntervalMs + 30_000;
  if (
    lastRunningMs !== undefined &&
    nowMs - lastRunningMs >= 0 &&
    nowMs - lastRunningMs <= recentRunningWindowMs
  ) {
    return {
      rootId: newestRootId,
      eligible: true,
      reason: 'recently_running_before_depletion',
    };
  }

  // 6. Idle suppression (Thundering-Herd Blocker): root explicitly finished cleanly
  const cleanIdleTerminationReasons = new Set([
    'EXECUTOR_TERMINATION_REASON_NO_TOOL_CALL',
    'EXECUTOR_TERMINATION_REASON_USER_CANCELED',
    'EXECUTOR_TERMINATION_REASON_STOPPED',
  ]);
  const rootTermReason: string | undefined = rootTraj?.latestExecutorTerminationReason;
  if (rootTermReason && cleanIdleTerminationReasons.has(rootTermReason)) {
    return {
      rootId: newestRootId,
      eligible: false,
      reason: 'idle_finished_conversation',
    };
  }

  // 7. Legacy / minimal mock compatibility when latestExecutorTerminationReason is omitted
  const rootStatus: string | undefined = rootTraj?.status;
  if (
    rootStatus === 'CASCADE_RUN_STATUS_IDLE' &&
    newestGroupMaxMs > 0 &&
    nowMs - newestGroupMaxMs > 15 * 60 * 1000
  ) {
    return {
      rootId: newestRootId,
      eligible: false,
      reason: 'stale_idle_conversation',
    };
  }

  return {
    rootId: newestRootId,
    eligible: true,
    reason: 'legacy_or_recent_unannotated',
  };
}

interface CachedTickTooltipArgs {
  proc: DetectedProcess;
  credits: UserCreditsStatus;
  currentModelId: string;
  currentModelQuota?: ModelQuotaInfo;
  remainingFraction: number;
  hasRemainingFraction: boolean;
}

interface ResumerState {
  modelExhausted: boolean;
  waitingForRefill: boolean;
  lastSelectedModel: string;
  currentState: ResumerOperationalState;
  activeTrajectoryId?: string;
  activeTrajectoryEligible?: boolean;
  lastPromptCredits?: number;
  lastFlowCredits?: number;
  lastRemainingFraction?: number;
  lastFiveHourFraction?: number;
  lastModelQuotas?: Map<string, number>;
  lastResumedInfo?: ResumptionEventInfo;
  lastObservedRunningByRoot: Map<string, number>;
  skippedIdleDepletionLogged?: boolean;
  failedResumeAttemptsAtPlateau: number;
  lastFailedResumeFraction?: number;
  hasUnresolvedRefill?: boolean;
  lastWeeklyPollTime?: number;
  weeklyResetTimeMs?: number;
  lastQuotaSummaryFetchTime?: number;
  cachedTickArgs?: CachedTickTooltipArgs;
}

export class AutoResumer {
  private activityChannel: vscode.OutputChannel;
  private debugChannel: vscode.OutputChannel;
  private statusBarItem?: vscode.StatusBarItem;
  private extensionVersion: string;
  private states = new Map<number, ResumerState>();
  private lastPollTime: number = Date.now();
  private pollIntervalMs: number = 60000;
  private weeklyPollIntervalMs: number = 30 * 60 * 1000;
  private lastWeeklyPollTime: number = 0;
  private weeklyResetTimeMs?: number;
  private lastQuotaSummaryFetchTime: number = 0;
  private lastActivePid?: number;
  private currentOperationalState: ResumerOperationalState = 'INITIALIZING';
  private notifiedSchemaDriftReasons = new Set<string>();
  private notifiedReloadVersions = new Set<string>();
  private hasAttemptedAutoRestart = false;
  private pendingDiskVersion: string | null = null;

  constructor(activityChannel: vscode.OutputChannel, debugChannel: vscode.OutputChannel, statusBarItem?: vscode.StatusBarItem, extensionVersion: string = '0.7.7') {
    this.activityChannel = activityChannel;
    this.debugChannel = debugChannel;
    this.statusBarItem = statusBarItem;
    this.extensionVersion = extensionVersion;
  }

  public recordPoll(intervalSeconds?: number, weeklyIntervalMinutes?: number) {
    this.lastPollTime = Date.now();
    this.pollIntervalMs = (intervalSeconds ?? 60) * 1000;
    const configuredWeeklyMins = vscode.workspace
      .getConfiguration('antigravityCreditResumer')
      .get<number>('weeklyCheckIntervalMinutes', 30);
    if (weeklyIntervalMinutes && weeklyIntervalMinutes > 0) {
      this.weeklyPollIntervalMs = weeklyIntervalMinutes * 60 * 1000;
    } else if (configuredWeeklyMins && configuredWeeklyMins > 0) {
      this.weeklyPollIntervalMs = configuredWeeklyMins * 60 * 1000;
    }
  }

  private getEffectiveWeeklyPollIntervalMs(): number {
    const cfgOverride = vscode.workspace
      .getConfiguration('antigravityCreditResumer')
      .get<number>('weeklyCheckIntervalMinutes');
    if (typeof cfgOverride === 'number' && cfgOverride > 0) {
      return cfgOverride * 60 * 1000;
    }
    return this.weeklyPollIntervalMs > 0 ? this.weeklyPollIntervalMs : 30 * 60 * 1000;
  }

  public isWeeklyCapThrottled(nowMs: number = Date.now(), pid?: number): boolean {
    const activeState = pid !== undefined ? this.getOperationalState(pid) : this.currentOperationalState;
    if (activeState !== 'WEEKLY_LIMIT') {
      return false;
    }

    const targetPid = pid !== undefined ? pid : this.lastActivePid;
    const targetState = targetPid !== undefined ? this.states.get(targetPid) : undefined;
    const lastWeeklyPoll = targetState?.lastWeeklyPollTime ?? this.lastWeeklyPollTime;
    const weeklyResetMs = targetState?.weeklyResetTimeMs ?? this.weeklyResetTimeMs;
    const effectiveWeeklyIntervalMs = this.getEffectiveWeeklyPollIntervalMs();

    if (lastWeeklyPoll <= 0 || nowMs - lastWeeklyPoll >= effectiveWeeklyIntervalMs) {
      return false;
    }

    // Resume standard 60s polling inside the final 60 minutes before a known future resetTime
    if (
      weeklyResetMs !== undefined &&
      weeklyResetMs > lastWeeklyPoll &&
      weeklyResetMs - nowMs <= 60 * 60 * 1000
    ) {
      return false;
    }

    if (targetState?.cachedTickArgs) {
      const args = targetState.cachedTickArgs;
      this.updateStatusBarAndTooltip(
        args.proc,
        args.credits,
        targetState,
        args.currentModelId,
        args.currentModelQuota,
        args.remainingFraction,
        args.hasRemainingFraction,
        nowMs
      );
    }

    return true;
  }

  public shouldFetchQuotaSummary(nowMs: number = Date.now(), pid?: number): boolean {
    if (this.isWeeklyCapThrottled(nowMs, pid)) {
      return false;
    }

    const targetPid = pid !== undefined ? pid : this.lastActivePid;
    const targetState = targetPid !== undefined ? this.states.get(targetPid) : undefined;
    const lastFetch = targetState?.lastQuotaSummaryFetchTime ?? this.lastQuotaSummaryFetchTime;

    if (lastFetch === 0) {
      return true;
    }

    const activeState = pid !== undefined ? this.getOperationalState(pid) : this.currentOperationalState;
    if (
      activeState === 'LOW_QUOTA' ||
      activeState === 'WAITING_FOR_REFILL' ||
      activeState === 'WEEKLY_LIMIT'
    ) {
      return true;
    }

    if (targetState?.lastRemainingFraction !== undefined && targetState.lastRemainingFraction < 0.50) {
      return true;
    }

    if (nowMs - lastFetch >= 5 * 60 * 1000) {
      return true;
    }

    return false;
  }

  public getOperationalState(pid?: number): ResumerOperationalState {
    if (pid && this.states.has(pid)) {
      return this.states.get(pid)!.currentState;
    }
    return this.currentOperationalState;
  }

  public setOperationalState(state: ResumerOperationalState, proc?: DetectedProcess) {
    this.currentOperationalState = state;
    if (proc) {
      const pState = this.states.get(proc.pid);
      if (pState) {
        pState.currentState = state;
      }
    }
  }

  public handleApiDark(proc?: DetectedProcess) {
    const isWaiting = proc ? this.isWaitingForRefill(proc.pid) : false;
    this.setOperationalState('API_DARK', proc);
    if (this.statusBarItem) {
      const showStatusBar = vscode.workspace.getConfiguration('antigravityCreditResumer').get<boolean>('showStatusBar', true);
      if (showStatusBar) {
        this.statusBarItem.text = `$(plug) AGY: Reconnecting...`;
        this.statusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
        const nextPollMs = Math.max(0, (this.lastPollTime + this.pollIntervalMs) - Date.now());
        const nextPollSec = Math.ceil(nextPollMs / 1000);

        const tooltip = new vscode.MarkdownString(
          `**Antigravity Credit Auto-Resumer (v${this.extensionVersion})**\n\n` +
          `### ⏱ Auto-Resumer Plan: [API_DARK / RECONNECTING]\n` +
          `• **Current State**: 🟡 Disconnected / API Dark — Port query failed\n` +
          `• **Refill Watch**: ${isWaiting ? '🔴 Armed (Waiting for Refill)' : '⚪ Inactive'}\n` +
          `• **Next Reconnection Attempt**: in ~${nextPollSec}s (interval: ${this.pollIntervalMs / 1000}s)\n` +
          `• **Action Plan**: Retrying language server process & port discovery on next tick.\n\n` +
          `---\n\n` +
          `👉 [Open Activity Logs](command:antigravityCreditResumer.showActivity) | [🔄 Rebuild & Update](command:antigravityCreditResumer.developerUpdate) | *v${this.extensionVersion}*`
        );
        tooltip.isTrusted = true;
        this.statusBarItem.tooltip = tooltip;
        this.statusBarItem.show();
      }
    }
  }

  public handleSchemaDrift(reason: string, proc?: DetectedProcess) {
    this.setOperationalState('SCHEMA_DRIFT', proc);
    this.log(`Schema/protocol drift detected: ${reason}`);
    this.activityChannel.appendLine(`[AutoResumer] ⚠️ SCHEMA/PROTOCOL DRIFT: ${reason}`);

    if (!this.notifiedSchemaDriftReasons.has(reason)) {
      this.notifiedSchemaDriftReasons.add(reason);
      const now = new Date().toLocaleString();
      appendToLogFile(
        'resumer-history.md',
        `| \`${proc?.pid ?? process.pid}\` | \`${now}\` | **Schema/Protocol Drift** | ${reason} | Update Needed |\n`
      );
      const showNotifications = vscode.workspace.getConfiguration('antigravityCreditResumer').get<boolean>('showNotifications', true);
      if (showNotifications && typeof vscode.window.showWarningMessage === 'function') {
        vscode.window.showWarningMessage(
          `[AGY Resumer] Antigravity IDE structure or protocol changed: ${reason}. A new antigravity-credit-resumer release may be required.`,
          'Show Logs'
        ).then((selection) => {
          if (selection === 'Show Logs') {
            vscode.commands.executeCommand('antigravityCreditResumer.showActivity');
          }
        });
      }
    }

    if (this.statusBarItem) {
      const showStatusBar = vscode.workspace.getConfiguration('antigravityCreditResumer').get<boolean>('showStatusBar', true);
      if (showStatusBar) {
        this.statusBarItem.text = `$(warning) AGY: IDE Changed — Update Needed`;
        this.statusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.errorBackground');
        const nextPollMs = Math.max(0, (this.lastPollTime + this.pollIntervalMs) - Date.now());
        const nextPollSec = Math.ceil(nextPollMs / 1000);

        const tooltip = new vscode.MarkdownString(
          `**Antigravity Credit Auto-Resumer (v${this.extensionVersion})**\n\n` +
          `### ⚠️ Auto-Resumer Alert: [SCHEMA_DRIFT / UPDATE_NEEDED]\n` +
          `• **Current State**: 🔴 Incompatible IDE Data Structure or Protocol Detected\n` +
          `• **Diagnostic Reason**: ${reason}\n` +
          `• **Next Check**: in ~${nextPollSec}s (interval: ${this.pollIntervalMs / 1000}s)\n` +
          `• **Action Plan**: Update or rebuild \`antigravity-credit-resumer\` to match the new Antigravity IDE release.\n\n` +
          `---\n\n` +
          `👉 [Open Activity Logs](command:antigravityCreditResumer.showActivity) | [🔄 Rebuild & Update](command:antigravityCreditResumer.developerUpdate) | *v${this.extensionVersion}*`
        );
        tooltip.isTrusted = true;
        this.statusBarItem.tooltip = tooltip;
        this.statusBarItem.show();
      }
    }
  }

  public evaluateDiskVersionGuard(extensionPath?: string, customExtensionsDir?: string): string | null {
    const newerVersion = detectNewerInstalledVersion(this.extensionVersion, extensionPath, customExtensionsDir);
    this.pendingDiskVersion = newerVersion;
    if (!newerVersion) {
      return null;
    }

    const state = this.currentOperationalState;
    if (state === 'API_DARK' || state === 'SCHEMA_DRIFT') {
      if (!this.hasAttemptedAutoRestart) {
        this.hasAttemptedAutoRestart = true;
        const msg = `[AutoResumer] 🔄 Newer version v${newerVersion} detected on disk while in ${state} (running v${this.extensionVersion}). Auto-restarting Extension Host...`;
        this.activityChannel.appendLine(msg);
        this.log(msg);
        try {
          vscode.commands.executeCommand('workbench.action.restartExtensionHost');
        } catch {}
      }
      return newerVersion;
    }

    if (!this.notifiedReloadVersions.has(newerVersion)) {
      this.notifiedReloadVersions.add(newerVersion);
      this.activityChannel.appendLine(
        `[AutoResumer] 🔄 Newer version v${newerVersion} is installed on disk (running v${this.extensionVersion} in memory).`
      );
      const showNotifications = vscode.workspace.getConfiguration('antigravityCreditResumer').get<boolean>('showNotifications', true);
      if (showNotifications) {
        vscode.window.showInformationMessage(
          `[AGY Resumer] Version v${newerVersion} is installed on disk (running v${this.extensionVersion} in memory). Restart Extension Host to activate.`,
          'Restart Extension Host'
        )?.then(selection => {
          if (selection === 'Restart Extension Host') {
            vscode.commands.executeCommand('workbench.action.restartExtensionHost');
          }
        });
      }
    }

    return newerVersion;
  }

  public log(msg: string) {
    const debug = vscode.workspace.getConfiguration('antigravityCreditResumer').get<boolean>('debugLogging', false);
    if (debug) {
      const logStr = `[${new Date().toLocaleString()}] [AutoResumer Debug] ${msg}\n`;
      this.debugChannel.appendLine(`[AutoResumer Debug] ${msg}`);
      appendToLogFile('resumer-debug.log', logStr);
    }
  }

  /** Returns true when the given PID is currently armed and waiting for a quota refill. */
  public isWaitingForRefill(pid: number): boolean {
    return this.states.get(pid)?.waitingForRefill ?? false;
  }

  public async processTick(proc: DetectedProcess, credits: UserCreditsStatus, currentWorkspaceFsPath?: string) {
    const nowMs = Date.now();
    this.lastActivePid = proc.pid;

    if (credits.schemaDriftReason) {
      this.handleSchemaDrift(credits.schemaDriftReason, proc);
      return;
    }

    const config = vscode.workspace.getConfiguration('antigravityCreditResumer');
    const mode = config.get<string>('modelSelectionMode', 'stick');
    const resumePrompt = config.get<string>('resumePrompt', 'continue');

    // Get current state or initialize
    let state = this.states.get(proc.pid);
    if (!state) {
      state = {
        modelExhausted: false,
        waitingForRefill: false,
        lastSelectedModel: '',
        currentState: 'INITIALIZING',
        lastObservedRunningByRoot: new Map<string, number>(),
        failedResumeAttemptsAtPlateau: 0,
      };
      this.states.set(proc.pid, state);
    }

    const enrichedCredits = credits as EnrichedUserCreditsStatus;
    const hasQuotaSummaryData =
      Boolean(enrichedCredits.quotaGroups && enrichedCredits.quotaGroups.length > 0) ||
      credits.models.some(m => {
        const em = m as EnrichedModelQuotaInfo;
        return Boolean(em.fiveHourQuota || em.weeklyQuota);
      });
    if (hasQuotaSummaryData) {
      this.lastQuotaSummaryFetchTime = nowMs;
      state.lastQuotaSummaryFetchTime = nowMs;
    }

    // Print credit changes if any pool changes
    if (
      state.lastPromptCredits !== credits.availablePromptCredits ||
      state.lastFlowCredits !== credits.availableFlowCredits
    ) {
      this.activityChannel.appendLine(
        `[AutoResumer] Pid ${proc.pid} (${proc.workspaceId || 'global'}): Prompt Credits = ${credits.availablePromptCredits}, Flow Credits = ${credits.availableFlowCredits}`
      );
      state.lastPromptCredits = credits.availablePromptCredits;
      state.lastFlowCredits = credits.availableFlowCredits;
    }

    // 1. Identify currently active/selected model & evaluate workspace trajectory resume eligibility
    const configKey = config.get<string>('modelSelectionConfigKey', 'gemini.model');
    const explicitConfigModelId = vscode.workspace.getConfiguration().get<string>(configKey);

    const rawTrajectories = await this.getAllTrajectories(proc);
    const map = extractTrajectoryMap(rawTrajectories);
    const hasRpcWorkspaceMatch =
      rawTrajectories !== null &&
      Object.keys(map).some(id => matchesWorkspace(proc.workspaceId, map[id], currentWorkspaceFsPath));
    const diskFallbackId = !hasRpcWorkspaceMatch
      ? findLatestWorkspaceTrajectoryOnDisk(proc.workspaceId, undefined, currentWorkspaceFsPath)?.id
      : undefined;

    const resumeTarget = evaluateWorkspaceResumeTarget(
      rawTrajectories,
      proc.workspaceId,
      currentWorkspaceFsPath,
      state.lastObservedRunningByRoot,
      nowMs,
      this.pollIntervalMs,
      diskFallbackId
    );
    state.activeTrajectoryId = resumeTarget.rootId;
    state.activeTrajectoryEligible = resumeTarget.eligible;

    const currentModelId = resolveActiveModelId(
      credits,
      state.lastModelQuotas,
      state.lastSelectedModel,
      rawTrajectories,
      proc.workspaceId,
      explicitConfigModelId,
      undefined,
      currentWorkspaceFsPath
    );
    if (!currentModelId) {
      // Cannot resolve model yet — still update status bar with credit counts so it doesn't stay stuck on 'Init'
      if (this.statusBarItem) {
        const showStatusBar = vscode.workspace.getConfiguration('antigravityCreditResumer').get<boolean>('showStatusBar', true);
        if (showStatusBar) {
          this.statusBarItem.text = `$(credit-card) AGY: ${credits.availablePromptCredits}p/${credits.availableFlowCredits}a cr`;
          this.statusBarItem.backgroundColor = undefined;
          this.statusBarItem.show();
        }
      }
      return;
    }

    const isDebugEnabled = vscode.workspace.getConfiguration('antigravityCreditResumer').get<boolean>('debugLogging', false);
    if (isDebugEnabled) {
      this.log(`Pid ${proc.pid}: Active Model resolved as ${currentModelId}`);
    }

    // Record current model quotas for delta tracking on subsequent ticks
    const currentQuotas = new Map<string, number>();
    for (const m of credits.models) {
      const norm = normalizeModelQuota(m);
      if (m.model && !norm.isDisabled && norm.hasRemainingFraction) {
        currentQuotas.set(m.model, norm.remainingFraction);
      }
    }
    state.lastModelQuotas = currentQuotas;

    // Find current model's quota info (with Proto3 0.0 normalization)
    const currentModelQuota = credits.models.find(m => m.model === currentModelId);
    const { hasRemainingFraction, remainingFraction } = normalizeModelQuota(currentModelQuota);
    const enrichedModelQuota = currentModelQuota as EnrichedModelQuotaInfo | undefined;
    const fiveHourQuota = enrichedModelQuota?.fiveHourQuota;
    const weeklyQuota = enrichedModelQuota?.weeklyQuota;
    const currentFiveHourFraction = fiveHourQuota?.remainingFraction;

    // Legacy hard-zero guard: ONLY apply integer planStatus credit counters when the active model
    // lacks remainingFraction telemetry and legacy plan credits are actually active.
    // Never force hardZero when the active model explicitly reports remainingFraction > 0.05.
    const hardZero =
      !hasRemainingFraction &&
      (credits.availablePromptCredits === 0 || credits.availableFlowCredits === 0) &&
      enrichedCredits.hasLegacyPlanCredits !== false;
    const isExhausted = (hasRemainingFraction && remainingFraction <= 0.001) || hardZero;
    const isLowQuota = (hasRemainingFraction && remainingFraction <= 0.05) || hardZero;

    if (state.lastSelectedModel !== currentModelId) {
      const prevModel = state.lastSelectedModel;
      this.activityChannel.appendLine(`[AutoResumer] Pid ${proc.pid}: Selected model changed from ${prevModel || 'none'} to ${currentModelId}`);
      state.lastSelectedModel = currentModelId;
      state.failedResumeAttemptsAtPlateau = 0;
      state.lastFailedResumeFraction = undefined;
      state.hasUnresolvedRefill = false;

      // If the newly selected model has available credits (> 5%), disarm refill watch
      if (!isLowQuota) {
        if (state.waitingForRefill) {
          const pct = hasRemainingFraction ? `${(remainingFraction * 100).toFixed(2)}%` : '100.00%';
          this.log(`Pid ${proc.pid}: Model switched to ${currentModelId} with ${pct} credits. Disarming refill watch.`);
          this.activityChannel.appendLine(`[AutoResumer] Pid ${proc.pid}: Model switched to ${currentModelId} with available quota (${pct}). Disarming refill watch.`);
          state.waitingForRefill = false;
        }
        state.modelExhausted = false;
        state.lastRemainingFraction = remainingFraction;
        state.lastFiveHourFraction = currentFiveHourFraction;
      } else if (prevModel !== '') {
        state.lastRemainingFraction = undefined;
        state.lastFiveHourFraction = undefined;
      }
    }

    // Capture pre-mutation quota snapshots BEFORE any tick logging or refill detection
    const prevRemainingFraction = state.lastRemainingFraction;
    const prevFiveHourFraction = state.lastFiveHourFraction;
    const fractionDiff =
      prevRemainingFraction !== undefined ? Math.abs(remainingFraction - prevRemainingFraction) : 1.0;
    const exhaustionStateChanged = state.modelExhausted !== isExhausted;

    if (fractionDiff >= 0.01 || exhaustionStateChanged) {
      this.log(
        `Pid ${proc.pid} (${currentModelId}): remainingFraction=${remainingFraction.toFixed(4)}, exhausted=${isExhausted}, state.waiting=${state.waitingForRefill}`
      );
    }

    if (isLowQuota) {
      state.modelExhausted = true;
      state.hasUnresolvedRefill = false;
      state.failedResumeAttemptsAtPlateau = 0;
      state.lastFailedResumeFraction = undefined;

      const shouldArmOrSwitch = resumeTarget.eligible || state.waitingForRefill;

      if (shouldArmOrSwitch) {
        if (!state.waitingForRefill) {
          this.log(`Pid ${proc.pid}: Model ${currentModelId} reached low quota (${(remainingFraction * 100).toFixed(2)}%)! Flagged waiting for refill.`);
          state.waitingForRefill = true;
          const now = new Date().toLocaleString();
          appendToLogFile(
            'resumer-history.md',
            `| \`${proc.pid}\` | \`${now}\` | **Quota Exhausted** | Model \`${currentModelId}\` reached ${(remainingFraction * 100).toFixed(2)}% | Suspended |\n`
          );
        }
      } else {
        // Idle workspace conversation finished cleanly — do NOT arm waitingForRefill or fire "continue"
        state.waitingForRefill = false;
        if (!state.skippedIdleDepletionLogged) {
          state.skippedIdleDepletionLogged = true;
          this.log(
            `Pid ${proc.pid}: Skipping refill arming — latest workspace conversation (${resumeTarget.rootId || 'none'}) finished cleanly (${resumeTarget.reason}).`
          );
        }
      }

      if (mode === 'auto' && shouldArmOrSwitch) {
        // Find candidate models with remaining credits (> 5%), excluding disabled or Proto3-0.0 exhausted models
        const candidateModels = credits.models.filter(m => {
          if (m.model === currentModelId) return false;
          const norm = normalizeModelQuota(m);
          if (norm.isDisabled) return false;
          if (!norm.hasRemainingFraction) return true; // Genuinely unlimited / un-metered model
          return norm.remainingFraction > 0.05;
        });

        const extractModelFamily = (rawLabel: string): string => {
          const short = getShortModelLabel(rawLabel).replace(/-(?:XH|H|M|L)$/, '');
          if (short.startsWith('Sonnet')) return 'Sonnet';
          if (short.startsWith('Opus')) return 'Opus';
          return short.split(' ').pop() || '';
        };
        const currentFamily = extractModelFamily(currentModelQuota?.label || currentModelId);
        candidateModels.sort((a, b) => {
          const aFamily = extractModelFamily(a.label || a.model);
          const bFamily = extractModelFamily(b.label || b.model);
          const aMatch = aFamily && currentFamily && aFamily === currentFamily ? 1 : 0;
          const bMatch = bFamily && currentFamily && bFamily === currentFamily ? 1 : 0;
          if (aMatch !== bMatch) return bMatch - aMatch;

          const aNorm = normalizeModelQuota(a);
          const bNorm = normalizeModelQuota(b);
          const aQuota = aNorm.hasRemainingFraction ? aNorm.remainingFraction : 1.0;
          const bQuota = bNorm.hasRemainingFraction ? bNorm.remainingFraction : 1.0;
          return bQuota - aQuota;
        });

        const alternateModel = candidateModels[0];

        if (alternateModel) {
          state.currentState = 'SWITCHING_MODEL';
          this.currentOperationalState = 'SWITCHING_MODEL';
          if (this.statusBarItem) {
            const shortAltName = getShortModelLabel(alternateModel.label || alternateModel.model);
            this.statusBarItem.text = `$(arrow-swap) AGY: Switching (${shortAltName})`;
            this.statusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
          }

          this.log(`Pid ${proc.pid}: Found alternate model ${alternateModel.label} (${alternateModel.model}) with remaining credits. Switching model...`);
          const now = new Date().toLocaleString();
          appendToLogFile(
            'resumer-history.md',
            `| \`${proc.pid}\` | \`${now}\` | **Model Switch** | Switched from \`${currentModelId}\` to \`${alternateModel.model}\` | Switching |\n`
          );
          const showNotifications = vscode.workspace.getConfiguration('antigravityCreditResumer').get<boolean>('showNotifications', true);
          if (showNotifications) {
            vscode.window.showInformationMessage(
              `[AGY Resumer] Exhausted ${currentModelId}. Switched active cascade model to ${alternateModel.label}.`,
              'Show Logs'
            ).then(selection => {
              if (selection === 'Show Logs') {
                vscode.commands.executeCommand('antigravityCreditResumer.showActivity');
              }
            });
          }
          const altResetTime =
            (alternateModel as EnrichedModelQuotaInfo).fiveHourQuota?.resetTime ??
            alternateModel.resetTime;
          const success = await this.resumeActiveCascade(proc, alternateModel.model, resumePrompt, currentWorkspaceFsPath, altResetTime);
          const altNorm = normalizeModelQuota(alternateModel);
          if (success) {
            state.waitingForRefill = false;
            state.modelExhausted = false;
            state.skippedIdleDepletionLogged = false;
            state.currentState = 'DOWNCOUNTING';
            this.currentOperationalState = 'DOWNCOUNTING';
            this.lastWeeklyPollTime = 0;
            state.lastWeeklyPollTime = 0;
            this.weeklyResetTimeMs = undefined;
            state.weeklyResetTimeMs = undefined;
            this.updateStatusBarAndTooltip(
              proc,
              credits,
              state,
              alternateModel.model,
              alternateModel,
              altNorm.remainingFraction,
              altNorm.hasRemainingFraction,
              nowMs
            );
            state.lastRemainingFraction = altNorm.remainingFraction;
            state.lastFiveHourFraction = (alternateModel as EnrichedModelQuotaInfo).fiveHourQuota?.remainingFraction;
            return;
          } else {
            state.waitingForRefill = true;
          }
        } else {
          this.log(`Pid ${proc.pid}: No alternate models with available credits found. Waiting for refill...`);
          state.waitingForRefill = true;
        }
      }

      // Determine whether this depletion is a weekly quota cap or a short 5-hour / low-quota window
      const weeklyIsDepletedOrUnknown =
        weeklyQuota === undefined ||
        weeklyQuota.remainingFraction === undefined ||
        weeklyQuota.remainingFraction <= 0.05;
      const resetTimeStr =
        (weeklyIsDepletedOrUnknown ? weeklyQuota?.resetTime : fiveHourQuota?.resetTime) ||
        currentModelQuota?.resetTime;
      const resetMs = resetTimeStr ? new Date(resetTimeStr).getTime() : NaN;
      const isMultiDayOrLongReset = !isNaN(resetMs) && resetMs - nowMs > 6 * 60 * 60 * 1000;
      const isWeeklyExhausted =
        (weeklyQuota?.remainingFraction !== undefined && weeklyQuota.remainingFraction <= 0.001) ||
        Boolean(fiveHourQuota?.disabled) ||
        ((isExhausted || isLowQuota) && isMultiDayOrLongReset && weeklyIsDepletedOrUnknown);

      if (isWeeklyExhausted) {
        state.currentState = 'WEEKLY_LIMIT';
        this.lastWeeklyPollTime = nowMs;
        state.lastWeeklyPollTime = nowMs;
        this.weeklyResetTimeMs = !isNaN(resetMs) ? resetMs : undefined;
        state.weeklyResetTimeMs = this.weeklyResetTimeMs;
      } else if (isExhausted || (mode === 'auto' && shouldArmOrSwitch)) {
        state.currentState = 'WAITING_FOR_REFILL';
        this.lastWeeklyPollTime = 0;
        state.lastWeeklyPollTime = 0;
        this.weeklyResetTimeMs = undefined;
        state.weeklyResetTimeMs = undefined;
      } else {
        state.currentState = 'LOW_QUOTA';
        this.lastWeeklyPollTime = 0;
        state.lastWeeklyPollTime = 0;
        this.weeklyResetTimeMs = undefined;
        state.weeklyResetTimeMs = undefined;
      }
      this.currentOperationalState = state.currentState;

      this.updateStatusBarAndTooltip(
        proc,
        credits,
        state,
        currentModelId,
        currentModelQuota,
        remainingFraction,
        hasRemainingFraction,
        nowMs
      );
      state.lastRemainingFraction = remainingFraction;
      state.lastFiveHourFraction = currentFiveHourFraction;
    } else {
      // Current model has available credits (> 5%).
      state.skippedIdleDepletionLogged = false;
      this.lastWeeklyPollTime = 0;
      state.lastWeeklyPollTime = 0;
      this.weeklyResetTimeMs = undefined;
      state.weeklyResetTimeMs = undefined;

      if (
        state.lastFailedResumeFraction !== undefined &&
        Math.abs(remainingFraction - state.lastFailedResumeFraction) >= 0.01
      ) {
        state.failedResumeAttemptsAtPlateau = 0;
        state.lastFailedResumeFraction = undefined;
      }

      const delta =
        prevRemainingFraction !== undefined ? remainingFraction - prevRemainingFraction : undefined;
      const fiveHourFrac = fiveHourQuota?.remainingFraction;
      const fiveHourDisabled = Boolean(fiveHourQuota?.disabled);
      const weeklyFrac = weeklyQuota?.remainingFraction;
      const fiveHourRefilled =
        fiveHourFrac !== undefined &&
        !fiveHourDisabled &&
        fiveHourFrac >= 0.50 &&
        (weeklyFrac === undefined || weeklyFrac > 0.05) &&
        (prevFiveHourFraction === undefined ||
          prevFiveHourFraction <= 0.10 ||
          fiveHourFrac - prevFiveHourFraction >= 0.10);
      const fractionJumped =
        hasRemainingFraction && remainingFraction > 0.05 && delta !== undefined && delta >= 0.10;
      const nearFull = hasRemainingFraction && remainingFraction >= 0.90;
      const isRefilled =
        state.waitingForRefill &&
        hasRemainingFraction &&
        remainingFraction > 0.05 &&
        (fiveHourRefilled || fractionJumped || nearFull);

      // Refill-signal diagnostic using true pre-mutation prevRemainingFraction and delta
      if (state.waitingForRefill && fractionDiff >= 0.01) {
        const lastStr = prevRemainingFraction !== undefined ? prevRemainingFraction.toFixed(4) : 'n/a';
        const deltaStr = delta !== undefined ? delta.toFixed(4) : 'n/a';
        this.log(
          `Pid ${proc.pid}: Refill check — ` +
          `fraction=${remainingFraction.toFixed(4)}, last=${lastStr}, delta=${deltaStr}, ` +
          `fiveHourRefilled=${fiveHourRefilled}, jumped=${fractionJumped}, nearFull=${nearFull} → isRefilled=${isRefilled}`
        );
      }

      if (isRefilled) {
        state.hasUnresolvedRefill = true;
      }

      const shouldAttemptResume =
        state.waitingForRefill &&
        hasRemainingFraction &&
        remainingFraction > 0.05 &&
        (isRefilled || Boolean(state.hasUnresolvedRefill));

      if (shouldAttemptResume) {
        const isCappedAtPlateau =
          state.failedResumeAttemptsAtPlateau >= 2 &&
          state.lastFailedResumeFraction !== undefined &&
          Math.abs(remainingFraction - state.lastFailedResumeFraction) < 0.01;

        if (isCappedAtPlateau) {
          this.log(
            `Pid ${proc.pid}: Skipping resume retry for model ${currentModelId} — retry cap (${state.failedResumeAttemptsAtPlateau}) reached at unchanged quota ${(remainingFraction * 100).toFixed(2)}%.`
          );
          state.waitingForRefill = true;
          state.currentState = 'WAITING_FOR_REFILL';
          this.currentOperationalState = 'WAITING_FOR_REFILL';
        } else {
          state.currentState = 'REFILL_DETECTED';
          this.currentOperationalState = 'REFILL_DETECTED';
          if (this.statusBarItem) {
            const quotaPercentageText = hasRemainingFraction ? `${(remainingFraction * 100).toFixed(2)}%` : '100.00%';
            this.statusBarItem.text = `$(check) AGY: Refilled (${quotaPercentageText})`;
            this.statusBarItem.backgroundColor = undefined;
          }

          if (state.failedResumeAttemptsAtPlateau === 0) {
            this.log(`Pid ${proc.pid}: Model ${currentModelId} has been refilled (remainingFraction=${remainingFraction.toFixed(4)})!`);
            const now = new Date().toLocaleString();
            appendToLogFile(
              'resumer-history.md',
              `| \`${proc.pid}\` | \`${now}\` | **Quota Refilled** | Model \`${currentModelId}\` refilled to ${(remainingFraction * 100).toFixed(2)}% | Refilled |\n`
            );
          }

          state.currentState = 'DISPATCHING_RESUME';
          this.currentOperationalState = 'DISPATCHING_RESUME';
          if (this.statusBarItem) {
            this.statusBarItem.text = `$(zap) AGY: Resuming Chat...`;
            this.statusBarItem.backgroundColor = undefined;
          }

          const activeResetTime = fiveHourQuota?.resetTime ?? currentModelQuota?.resetTime;
          const success = await this.resumeActiveCascade(proc, currentModelId, resumePrompt, currentWorkspaceFsPath, activeResetTime);
          if (success) {
            state.waitingForRefill = false;
            state.hasUnresolvedRefill = false;
            state.failedResumeAttemptsAtPlateau = 0;
            state.lastFailedResumeFraction = undefined;
            state.currentState = 'DOWNCOUNTING';
            this.currentOperationalState = 'DOWNCOUNTING';
          } else {
            state.failedResumeAttemptsAtPlateau += 1;
            state.lastFailedResumeFraction = remainingFraction;
            this.log(
              `Pid ${proc.pid}: Resume attempt failed for model ${currentModelId} (attempt ${state.failedResumeAttemptsAtPlateau}/2 at quota ${(remainingFraction * 100).toFixed(2)}%). Retaining waitingForRefill state.`
            );
            state.waitingForRefill = true;
            state.currentState = 'WAITING_FOR_REFILL';
            this.currentOperationalState = 'WAITING_FOR_REFILL';
          }
        }
      } else {
        state.currentState = state.waitingForRefill ? 'WAITING_FOR_REFILL' : 'DOWNCOUNTING';
        this.currentOperationalState = state.currentState;
      }

      state.modelExhausted = false;
      this.updateStatusBarAndTooltip(
        proc,
        credits,
        state,
        currentModelId,
        currentModelQuota,
        remainingFraction,
        hasRemainingFraction,
        nowMs
      );
      state.lastRemainingFraction = remainingFraction;
      state.lastFiveHourFraction = currentFiveHourFraction;
    }
  }

  private updateStatusBarAndTooltip(
    proc: DetectedProcess,
    credits: UserCreditsStatus,
    state: ResumerState,
    currentModelId: string,
    currentModelQuota?: ModelQuotaInfo,
    remainingFraction: number = 1.0,
    hasRemainingFraction: boolean = true,
    nowMs: number = Date.now()
  ) {
    state.cachedTickArgs = {
      proc,
      credits,
      currentModelId,
      currentModelQuota,
      remainingFraction,
      hasRemainingFraction,
    };

    if (!this.statusBarItem) {
      return;
    }

    const showStatusBar = vscode.workspace.getConfiguration('antigravityCreditResumer').get<boolean>('showStatusBar', true);
    if (!showStatusBar) {
      this.statusBarItem.hide();
      return;
    }

    const modelLabel = currentModelQuota?.label || currentModelId;
    const shortModelName = getShortModelLabel(modelLabel);
    const quotaPercentageText = hasRemainingFraction ? `${(remainingFraction * 100).toFixed(2)}%` : '∞';

    // Status Bar text & color
    if (state.currentState === 'WEEKLY_LIMIT') {
      this.statusBarItem.text = `$(calendar) AGY: Weekly Cap (${shortModelName}: ${quotaPercentageText})`;
      this.statusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.errorBackground');
    } else if (state.currentState === 'WAITING_FOR_REFILL') {
      this.statusBarItem.text = `$(alert) AGY: Refill Watch (${shortModelName}: ${quotaPercentageText})`;
      this.statusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.errorBackground');
    } else if (state.currentState === 'LOW_QUOTA') {
      this.statusBarItem.text = `$(warning) AGY: Low Quota (${shortModelName}: ${quotaPercentageText})`;
      this.statusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
    } else if (state.currentState === 'SWITCHING_MODEL') {
      this.statusBarItem.text = `$(arrow-swap) AGY: Switching (${shortModelName}: ${quotaPercentageText})`;
      this.statusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
    } else if (state.currentState === 'DISPATCHING_RESUME' || state.currentState === 'RESUMING') {
      this.statusBarItem.text = `$(zap) AGY: Resuming Chat...`;
      this.statusBarItem.backgroundColor = undefined;
    } else if (state.currentState === 'REFILL_DETECTED') {
      this.statusBarItem.text = `$(check) AGY: Refilled (${quotaPercentageText})`;
      this.statusBarItem.backgroundColor = undefined;
    } else {
      this.statusBarItem.text = `$(credit-card) AGY: ${credits.availablePromptCredits}p/${credits.availableFlowCredits}a cr (${shortModelName}: ${quotaPercentageText})`;
      this.statusBarItem.backgroundColor = undefined;
    }

    const enrichedCurrent = currentModelQuota as EnrichedModelQuotaInfo | undefined;
    const primaryResetTime = enrichedCurrent?.weeklyQuota?.remainingFraction !== undefined && enrichedCurrent.weeklyQuota.remainingFraction <= 0.001
      ? (enrichedCurrent.weeklyQuota.resetTime || currentModelQuota?.resetTime)
      : currentModelQuota?.resetTime;
    const resetStr = primaryResetTime
      ? formatResetTime(primaryResetTime, hasRemainingFraction ? remainingFraction : undefined)
      : (hasRemainingFraction && remainingFraction >= 0.999 ? 'Full Quota' : 'N/A');

    // Dual-window breakdown lines when RetrieveUserQuotaSummary data is attached
    let dualWindowLines = '';
    if (enrichedCurrent?.fiveHourQuota || enrichedCurrent?.weeklyQuota) {
      if (enrichedCurrent.fiveHourQuota) {
        const fh = enrichedCurrent.fiveHourQuota;
        const fhPct =
          fh.remainingFraction !== undefined
            ? `${(fh.remainingFraction * 100).toFixed(2)}%`
            : fh.disabled
              ? '0.00%'
              : 'N/A';
        const fhReset = fh.resetTime
          ? formatResetTime(fh.resetTime, fh.remainingFraction)
          : fh.remainingFraction !== undefined && fh.remainingFraction >= 0.999
            ? 'Full Quota'
            : 'N/A';
        const fhDisabledTag = fh.disabled ? ' [Paused by Weekly Cap]' : '';
        dualWindowLines += `• **5-Hour Window**: ${fhPct} (refills ${fhReset})${fhDisabledTag}\n`;
      }
      if (enrichedCurrent.weeklyQuota) {
        const wk = enrichedCurrent.weeklyQuota;
        const wkPct =
          wk.remainingFraction !== undefined ? `${(wk.remainingFraction * 100).toFixed(2)}%` : 'N/A';
        const wkReset = wk.resetTime
          ? formatResetTime(wk.resetTime, wk.remainingFraction)
          : wk.remainingFraction !== undefined && wk.remainingFraction >= 0.999
            ? 'Full Quota'
            : 'N/A';
        dualWindowLines += `• **Weekly Window**: ${wkPct} (refills ${wkReset})\n`;
      }
    }

    // Construct list of all model quotas
    const modelQuotasLines = credits.models.map(m => {
      const isCurrent = m.model === currentModelId;
      const labelStr = isCurrent ? `**${m.label} (Active)**` : m.label;
      const mNorm = normalizeModelQuota(m);

      let detailStr = 'Unlimited';
      if (mNorm.isDisabled) {
        detailStr = 'Disabled';
      } else if (mNorm.hasRemainingFraction) {
        const pct = (mNorm.remainingFraction * 100).toFixed(2);
        const resetVal = m.resetTime
          ? formatResetTime(m.resetTime, mNorm.remainingFraction)
          : mNorm.remainingFraction >= 0.999
            ? 'Full Quota'
            : 'N/A';
        detailStr = `${pct}% (refills ${resetVal})`;
      }
      return `• ${labelStr}: ${detailStr}`;
    }).join('\n');

    const effectiveWeeklyIntervalMs = this.getEffectiveWeeklyPollIntervalMs();
    const weeklyCheckIntervalMinutes = Math.max(1, Math.round(effectiveWeeklyIntervalMs / 60000));
    let nextPollDisplayStr = '';
    if (state.currentState === 'WEEKLY_LIMIT') {
      const lastWeekly = state.lastWeeklyPollTime || this.lastWeeklyPollTime || this.lastPollTime;
      const nextWeeklyMs = Math.max(0, lastWeekly + effectiveWeeklyIntervalMs - nowMs);
      const nextWeeklySec = Math.ceil(nextWeeklyMs / 1000);
      const countdown =
        nextWeeklySec >= 60
          ? `${Math.floor(nextWeeklySec / 60)}m ${nextWeeklySec % 60}s`
          : `${nextWeeklySec}s`;
      nextPollDisplayStr = `in ~${countdown} (interval: ${weeklyCheckIntervalMinutes}m, or on window focus)`;
    } else {
      const nextPollMs = Math.max(0, this.lastPollTime + this.pollIntervalMs - nowMs);
      const nextPollSec = Math.ceil(nextPollMs / 1000);
      nextPollDisplayStr = `in ~${nextPollSec}s (interval: ${this.pollIntervalMs / 1000}s)`;
    }

    let stateTitle = '';
    let statePlan = '';
    let resumeReadyStr = state.activeTrajectoryId ? `\`${state.activeTrajectoryId}\` (Ready to resume)` : 'None active';

    if (state.currentState === 'WEEKLY_LIMIT') {
      stateTitle = '🔴 Weekly Quota Limit Reached — Early-Renewal Watch Active';
      statePlan = `Background checks run every ${weeklyCheckIntervalMinutes}m (plus immediately on window focus and within 60m of reset) to catch early Google budget renewals before the scheduled weekly reset.`;
      if (state.waitingForRefill && state.activeTrajectoryId) {
        resumeReadyStr = `\`${state.activeTrajectoryId}\` (Armed for auto-resume on early renewal / weekly reset)`;
      } else if (state.activeTrajectoryEligible === false) {
        resumeReadyStr = 'None interrupted (idle chat preserved)';
      } else {
        resumeReadyStr = 'None paused';
      }
    } else if (state.currentState === 'WAITING_FOR_REFILL') {
      stateTitle = `🔴 Quota Depleted — Refill Watch Active`;
      statePlan = `Auto-dispatch continuation message when 5h bucket refills or quota jump ≥10% (or ≥90%) is detected.`;
      if (state.waitingForRefill && state.activeTrajectoryId) {
        resumeReadyStr = `\`${state.activeTrajectoryId}\` (Armed for auto-resume on refill)`;
      } else if (state.activeTrajectoryEligible === false) {
        resumeReadyStr = 'None interrupted (idle chat preserved)';
      } else {
        resumeReadyStr = 'None paused';
      }
    } else if (state.currentState === 'LOW_QUOTA') {
      stateTitle = `🟡 Degradation Zone — Low Quota (${quotaPercentageText})`;
      statePlan = `Approaching exhaustion threshold (≤5%). Will arm refill watch or auto-switch on 0%.`;
      if (!state.waitingForRefill && state.activeTrajectoryEligible === false) {
        resumeReadyStr = 'None interrupted (idle chat preserved)';
      }
    } else if (state.currentState === 'SWITCHING_MODEL') {
      stateTitle = `🔀 Active Model Exhausted — Switching to Alternate Model`;
      statePlan = `Selecting best alternate candidate model and dispatching continuation message.`;
      resumeReadyStr = state.activeTrajectoryId ? `\`${state.activeTrajectoryId}\` (Switching target)` : 'None active';
    } else if (state.currentState === 'DISPATCHING_RESUME' || state.currentState === 'RESUMING') {
      stateTitle = `⚡ Dispatching Continuation Message to Active Chat`;
      statePlan = `Transmitting resume prompt payload to active trajectory via language server RPC.`;
      resumeReadyStr = state.activeTrajectoryId ? `\`${state.activeTrajectoryId}\` (Dispatching payload)` : 'None active';
    } else if (state.currentState === 'REFILL_DETECTED') {
      stateTitle = `🟢 Credit Refill Detected`;
      statePlan = `Quota replenished. Triggering continuation message.`;
    } else {
      stateTitle = `🟢 Active / Downcounting (${quotaPercentageText} quota remaining)`;
      statePlan = `Monitoring quota consumption. Will flag for refill when quota drops to 0%.`;
    }

    const lastResumedLine = state.lastResumedInfo
      ? `• **Last Resumption**: 🚀 Sent prompt "${state.lastResumedInfo.prompt}" to \`${state.lastResumedInfo.trajectoryId.substring(0, 8)}\` (${getShortModelLabel(state.lastResumedInfo.modelId)}) at ${state.lastResumedInfo.timestamp} (${state.lastResumedInfo.success ? 'Success' : 'Failed'})\n`
      : '';
    const diskUpdateLine = this.pendingDiskVersion
      ? `• **Update Ready on Disk**: 🔄 **v${this.pendingDiskVersion}** installed (running v${this.extensionVersion} in memory — restart Extension Host)\n`
      : '';

    const planSection =
      `### ⏱ Auto-Resumer Plan: [${state.currentState}]\n` +
      `• **Current State**: ${stateTitle}\n` +
      `• **Next Credit Poll**: ${nextPollDisplayStr}\n` +
      `• **Target Refill Window**: ${resetStr}\n` +
      `• **Active Trajectory**: ${resumeReadyStr}\n` +
      `${lastResumedLine}` +
      `${diskUpdateLine}` +
      `• **Action Plan**: ${statePlan}\n\n`;

    const tooltip = new vscode.MarkdownString(
      `**Antigravity Credit Auto-Resumer (v${this.extensionVersion})**\n\n` +
      `${planSection}` +
      `---\n\n` +
      `### 👤 Active Model Status\n` +
      `• **Model**: ${modelLabel}\n` +
      `• **Quota Remaining**: ${hasRemainingFraction ? `${(remainingFraction * 100).toFixed(2)}%` : 'Unlimited'}\n` +
      `${dualWindowLines}` +
      `• **Next Reset / Refill**: ${resetStr}\n\n` +
      `---\n\n` +
      `### 💳 Credit Pools (Current / Monthly)\n` +
      `• **Prompt Credits**: ${credits.availablePromptCredits} cr${credits.monthlyPromptCredits ? ` / ${credits.monthlyPromptCredits.toLocaleString()} cr` : ''}\n` +
      `• **AI Credits**: ${credits.availableFlowCredits} cr${credits.monthlyFlowCredits ? ` / ${credits.monthlyFlowCredits.toLocaleString()} cr` : ''}\n\n` +
      `---\n\n` +
      `### 📊 All Model Quotas (Rate Limits)\n` +
      `${modelQuotasLines}\n\n` +
      `---\n\n` +
      `👉 [Open Activity Logs](command:antigravityCreditResumer.showActivity) | [🔄 Rebuild & Update](command:antigravityCreditResumer.developerUpdate) | *v${this.extensionVersion}*`
    );
    tooltip.isTrusted = true;
    this.statusBarItem.tooltip = tooltip;
    this.statusBarItem.show();
  }

  private async resumeActiveCascade(proc: DetectedProcess, modelId: string, promptText: string, currentWorkspaceFsPath?: string, resetTime?: string): Promise<boolean> {
    this.activityChannel.appendLine(`[AutoResumer] Attempting to resume active cascade for process PID ${proc.pid} using model ${modelId}...`);

    const pState = this.states.get(proc.pid);
    const rawTrajectories = await this.getAllTrajectories(proc);
    const map = extractTrajectoryMap(rawTrajectories);
    const allIds = Object.keys(map);
    const candidateEntries = allIds
      .map(id => ({ id, traj: map[id] }))
      .filter(({ traj }) => matchesWorkspace(proc.workspaceId, traj, currentWorkspaceFsPath));

    this.log(`Pid ${proc.pid}: Found ${allIds.length} total trajectories from RPC, ${candidateEntries.length} matched workspace (${proc.workspaceId || 'global'}).`);

    let diskFallbackId: string | undefined;
    if (candidateEntries.length === 0) {
      const diskTraj = findLatestWorkspaceTrajectoryOnDisk(proc.workspaceId, undefined, currentWorkspaceFsPath);
      if (diskTraj) {
        this.log(`Pid ${proc.pid}: Discovered active workspace trajectory on disk: ${diskTraj.id}`);
        diskFallbackId = diskTraj.id;
      }
    }

    const evalTarget = evaluateWorkspaceResumeTarget(
      rawTrajectories,
      proc.workspaceId,
      currentWorkspaceFsPath,
      pState?.lastObservedRunningByRoot,
      Date.now(),
      this.pollIntervalMs,
      diskFallbackId
    );

    if (!evalTarget.eligible) {
      this.log(
        `Pid ${proc.pid}: Skipping resume dispatch — target conversation (${evalTarget.rootId || 'none'}) is not eligible (${evalTarget.reason}).`
      );
      return false;
    }

    const activeTrajectoryId = evalTarget.rootId || null;

    if (!activeTrajectoryId) {
      this.log(`Pid ${proc.pid}: No trajectories found to resume (raw keys=${Object.keys(rawTrajectories || {}).join(',')}).`);
      const now = new Date().toLocaleString();
      appendToLogFile(
        'resumer-history.md',
        `| \`${proc.pid}\` | \`${now}\` | **Resume Dispatched** | No active trajectories found to resume | Idle |\n`
      );
      return false;
    }

    if (pState) {
      pState.currentState = 'DISPATCHING_RESUME';
    }
    this.currentOperationalState = 'DISPATCHING_RESUME';
    if (this.statusBarItem) {
      this.statusBarItem.text = `$(zap) AGY: Resuming Chat...`;
      this.statusBarItem.backgroundColor = undefined;
    }

    this.log(`Pid ${proc.pid}: 🚀 DISPATCH: Sending continuation prompt "${promptText}" to trajectory ${activeTrajectoryId} using model ${modelId}`);
    this.activityChannel.appendLine(
      `[AutoResumer] 🚀 DISPATCH: Sending continuation prompt "${promptText}" to trajectory ${activeTrajectoryId} using model ${modelId}`
    );
    const success = await this.sendCascadeMessage(proc, activeTrajectoryId, modelId, promptText, resetTime);
    const now = new Date().toLocaleString();

    if (pState) {
      pState.lastResumedInfo = {
        timestamp: new Date().toLocaleTimeString(),
        trajectoryId: activeTrajectoryId,
        modelId,
        prompt: promptText,
        success,
      };
    }

    if (success) {
      this.activityChannel.appendLine(`[AutoResumer] ✅ Successfully resumed cascade ${activeTrajectoryId}.`);
      appendToLogFile(
        'resumer-history.md',
        `| \`${proc.pid}\` | \`${now}\` | **Resume Dispatched** | Sent prompt \`${promptText}\` to trajectory \`${activeTrajectoryId.substring(0, 8)}\` via model \`${modelId}\` | Success |\n`
      );
      const showNotifications = vscode.workspace.getConfiguration('antigravityCreditResumer').get<boolean>('showNotifications', true);
      if (showNotifications) {
        vscode.window.showInformationMessage(
          `[AGY Resumer] Automatically resumed cascade (${activeTrajectoryId.substring(0, 8)}) for model ${modelId}.`,
          'Show Logs'
        ).then(selection => {
          if (selection === 'Show Logs') {
            vscode.commands.executeCommand('antigravityCreditResumer.showActivity');
          }
        });
      }
      return true;
    } else {
      this.activityChannel.appendLine(`[AutoResumer] ❌ Failed to resume cascade ${activeTrajectoryId}.`);
      appendToLogFile(
        'resumer-history.md',
        `| \`${proc.pid}\` | \`${now}\` | **Resume Dispatched** | Failed to send prompt \`${promptText}\` to trajectory \`${activeTrajectoryId.substring(0, 8)}\` via model \`${modelId}\` | Failure |\n`
      );
      return false;
    }
  }

  private async getAllTrajectories(proc: DetectedProcess): Promise<any | null> {
    const payload = JSON.stringify({
      metadata: {
        ideName: 'antigravity',
        extensionName: 'antigravity',
        locale: 'en',
      },
    });

    for (const port of proc.ports) {
      const res = await postConnectRpc(
        port,
        proc.csrfToken,
        '/exa.language_server_pb.LanguageServerService/GetAllCascadeTrajectories',
        payload,
        2000
      );
      if (res && res.statusCode === 200 && res.body) {
        try {
          return JSON.parse(res.body);
        } catch {
          return null;
        }
      }
    }
    return null;
  }

  private async sendCascadeMessage(proc: DetectedProcess, trajectoryId: string, modelId: string, messageText: string, resetTime?: string): Promise<boolean> {
    const claimsDir = process.env.VITEST
      ? path.join(os.tmpdir(), `agy-ide-claims-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
      : undefined;
    const claimWindowKey = computeRefillWindowKey(resetTime, Date.now());
    const claim = acquireResumeClaim(
      trajectoryId,
      claimWindowKey,
      { host: 'ide', pid: proc.pid, modelId },
      claimsDir ? { claimsDir } : undefined
    );
    if (!claim.acquired) {
      this.log(
        `[ClaimLedger] Skipping duplicate resume for ${trajectoryId} — already claimed by ${claim.existingOwner?.host || 'another host'} (PID ${claim.existingOwner?.pid ?? '?'})`
      );
      return true;
    }

    const modernPayload = JSON.stringify({
      cascadeId: trajectoryId,
      items: [{ text: messageText }],
      cascadeConfig: {
        plannerConfig: {
          planModel: modelId,
        },
      },
      metadata: {
        ideName: 'antigravity',
        extensionName: 'antigravity',
        locale: 'en',
      },
    });

    for (const port of proc.ports) {
      const res = await postConnectRpc(
        port,
        proc.csrfToken,
        '/exa.language_server_pb.LanguageServerService/SendUserCascadeMessage',
        modernPayload,
        3000
      );
      if (res && res.statusCode === 200) {
        return true;
      }
      if (res && res.statusCode === 400) {
        const legacyPayload = JSON.stringify({
          message: messageText,
          selectedCascadeId: trajectoryId,
          requestedModel: {
            model: modelId,
          },
          metadata: {
            ideName: 'antigravity',
            extensionName: 'antigravity',
            locale: 'en',
          },
        });
        const fallbackRes = await postConnectRpc(
          port,
          proc.csrfToken,
          '/exa.language_server_pb.LanguageServerService/SendUserCascadeMessage',
          legacyPayload,
          3000
        );
        if (fallbackRes && fallbackRes.statusCode === 200) {
          return true;
        }
      }
    }
    releaseResumeClaim(claim.lockPath);
    return false;
  }
}

export function formatResetTime(resetTimeStr?: string, remainingFraction?: number): string {
  if (resetTimeStr) {
    try {
      const resetDate = new Date(resetTimeStr);
      if (!isNaN(resetDate.getTime())) {
        const now = new Date();
        const diffMs = resetDate.getTime() - now.getTime();
        if (diffMs > 0) {
          const diffMins = Math.floor(diffMs / 60000);
          const diffHours = Math.floor(diffMins / 60);
          const diffDays = Math.floor(diffHours / 24);

          let relativeStr = '';
          if (diffDays > 0) {
            relativeStr = `${diffDays}d ${diffHours % 24}h`;
          } else if (diffHours > 0) {
            relativeStr = `${diffHours}h ${diffMins % 60}m`;
          } else {
            relativeStr = `${diffMins}m`;
          }

          const isToday = resetDate.toDateString() === now.toDateString();
          const timeStr = resetDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
          let absoluteStr = '';
          if (isToday) {
            absoluteStr = `Today at ${timeStr}`;
          } else {
            const month = String(resetDate.getMonth() + 1).padStart(2, '0');
            const day = String(resetDate.getDate()).padStart(2, '0');
            absoluteStr = `${month}/${day} at ${timeStr}`;
          }

          return `in ${relativeStr} (${absoluteStr})`;
        }
      }
    } catch (e) {}
  }

  if (remainingFraction !== undefined && remainingFraction >= 0.999) {
    return 'Full Quota';
  }

  if (resetTimeStr) {
    try {
      const resetDate = new Date(resetTimeStr);
      if (!isNaN(resetDate.getTime())) {
        const now = new Date();
        if (resetDate.getTime() - now.getTime() <= 0) {
          return 'Pending Refill';
        }
      }
    } catch (e) {}
  }

  return 'N/A';
}

export function getShortModelLabel(label: string): string {
  if (!label) return 'Unknown';

  if (label.includes('GPT-OSS')) {
    return 'GPT-OSS';
  }

  const versionMatch = label.match(/(\d+(?:\.\d+)?)/);
  const version = versionMatch ? versionMatch[1] : '';

  let tier = '';
  if (label.includes('(XHigh)')) tier = '-XH';
  else if (label.includes('(High)')) tier = '-H';
  else if (label.includes('(Medium)')) tier = '-M';
  else if (label.includes('(Low)')) tier = '-L';

  if (label.includes('Sonnet')) {
    return version ? `Sonnet ${version}` : 'Sonnet';
  }
  if (label.includes('Opus')) {
    return version ? `Opus ${version}` : 'Opus';
  }

  const versionedGeminiMatch = label.match(/^Gemini\s+(\d+(?:\.\d+)?)\s+([^(]+?)(?:\s*\(|$)/i);
  if (versionedGeminiMatch) {
    const gemVersion = versionedGeminiMatch[1];
    const gemFamily = versionedGeminiMatch[2].trim();
    return `${gemVersion} ${gemFamily}${tier}`;
  }

  const unversionedGeminiMatch = label.match(/^Gemini\s+([^(]+?)(?:\s*\(|$)/i);
  if (unversionedGeminiMatch) {
    const gemFamily = unversionedGeminiMatch[1].trim();
    return `${gemFamily}${tier}`;
  }

  const cleaned = label.replace(/^(Gemini|Claude)\s+/i, '').trim();
  return cleaned || label.split(' ').slice(0, 2).join(' ');
}

export interface DiskTrajectoryInfo {
  id: string;
  mtime: number;
  transcriptPath: string;
}

export function findLatestWorkspaceTrajectoryOnDisk(
  workspaceId?: string,
  customHomeDir?: string,
  workspaceFsPath?: string
): DiskTrajectoryInfo | null {
  try {
    const baseHome = customHomeDir || os.homedir();
    const brainDirs = [
      path.join(baseHome, '.gemini', 'antigravity', 'brain'),
      path.join(baseHome, '.gemini', 'antigravity-ide', 'brain'),
    ];
    const candidates: DiskTrajectoryInfo[] = [];

    for (const brainDir of brainDirs) {
      if (!fs.existsSync(brainDir)) continue;

      const entries = fs.readdirSync(brainDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        if (entry.name.startsWith('.') || entry.name.includes('media') || entry.name.includes('scratch')) continue;

        const dirPath = path.join(brainDir, entry.name);
        const candidateFiles = ['transcript.jsonl', 'transcript_full.jsonl'];
        for (const fileName of candidateFiles) {
          const transcriptPath = path.join(dirPath, '.system_generated', 'logs', fileName);
          try {
            if (fs.existsSync(transcriptPath)) {
              const stat = fs.statSync(transcriptPath);
              candidates.push({ id: entry.name, mtime: stat.mtimeMs, transcriptPath });
              break;
            }
          } catch (e) {}
        }
      }
    }

    if (candidates.length === 0) return null;

    // Sort newest transcript file first
    candidates.sort((a, b) => b.mtime - a.mtime);

    const procNorm = normalizeWorkspaceString(workspaceId || '');
    const fsPathNorm = normalizeWorkspaceString(workspaceFsPath || '');

    for (const candidate of candidates.slice(0, 30)) {
      try {
        if ((!procNorm || procNorm === 'global') && !fsPathNorm) {
          return candidate;
        }

        // Fast check: Read up to 16KB from the head of the file to inspect workspace metadata in step 0
        const fd = fs.openSync(candidate.transcriptPath, 'r');
        const buffer = Buffer.alloc(16384);
        const bytesRead = fs.readSync(fd, buffer, 0, 16384, 0);
        fs.closeSync(fd);

        if (bytesRead > 0) {
          const headText = buffer.toString('utf-8', 0, bytesRead);
          const headNorm = normalizeWorkspaceString(headText);
          if (procNorm && procNorm !== 'global' && (headNorm.includes(procNorm) || procNorm.includes(headNorm))) {
            return candidate;
          }
          if (fsPathNorm && (headNorm.includes(fsPathNorm) || fsPathNorm.includes(headNorm))) {
            return candidate;
          }
        }
      } catch (e) {}
    }
  } catch (err) {}
  return null;
}

export function extractTrajectoryMap(rawResponse: any): Record<string, any> {
  if (!rawResponse) return {};
  if (rawResponse.trajectorySummaries && typeof rawResponse.trajectorySummaries === 'object') {
    return rawResponse.trajectorySummaries;
  }
  return typeof rawResponse === 'object' ? rawResponse : {};
}

export function normalizeWorkspaceString(str: string): string {
  if (!str) return '';
  return str
    .toLowerCase()
    .replace(/^file:\/\//, '')
    .replace(/^file_/, '')
    .replace(/[^a-z0-9]/g, '');
}

export function matchesWorkspace(procWorkspaceId: string | undefined, traj: any, workspaceFsPath?: string): boolean {
  if (!procWorkspaceId && !workspaceFsPath) return true; // Global process or no workspace context

  const procNorm = normalizeWorkspaceString(procWorkspaceId || '');
  const fsPathNorm = normalizeWorkspaceString(workspaceFsPath || '');
  if (!procNorm && !fsPathNorm) return true;

  const workspaceObjects = traj?.workspaces || [];
  const metadataUris = traj?.trajectoryMetadata?.workspaceUris || [];

  const uris: string[] = [
    ...workspaceObjects.map((w: any) => w.workspaceFolderAbsoluteUri || ''),
    ...metadataUris,
  ].filter(Boolean);
  if (uris.length === 0) return true; // No workspace restrictions on trajectory

  return uris.some((u) => {
    const uriNorm = normalizeWorkspaceString(u);
    if (procNorm && (uriNorm.includes(procNorm) || procNorm.includes(uriNorm))) return true;
    if (fsPathNorm && (uriNorm.includes(fsPathNorm) || fsPathNorm.includes(uriNorm))) return true;
    return false;
  });
}

export function isCurrentWorkspaceProcess(proc: DetectedProcess, currentWorkspaceFsPath?: string): boolean {
  if (!currentWorkspaceFsPath) {
    // If no workspace folder is open, match global or any process without a workspaceId
    return (!proc.workspaceId || proc.workspaceId.toLowerCase() === 'global') && (!proc.workspacePaths || proc.workspacePaths.length === 0);
  }
  const currentNorm = normalizeWorkspaceString(currentWorkspaceFsPath);
  if (!currentNorm) return false;

  if (proc.workspacePaths && proc.workspacePaths.length > 0) {
    for (const wp of proc.workspacePaths) {
      const wpNorm = normalizeWorkspaceString(wp);
      if (wpNorm && (currentNorm.includes(wpNorm) || wpNorm.includes(currentNorm))) {
        return true;
      }
    }
  }

  if (!proc.workspaceId) return false;
  const procNorm = normalizeWorkspaceString(proc.workspaceId);
  return Boolean(procNorm && (currentNorm.includes(procNorm) || procNorm.includes(currentNorm)));
}

export async function findTargetWorkspaceProcess(
  discovered: DetectedProcess[],
  currentWorkspaceFsPath?: string
): Promise<DetectedProcess | undefined> {
  // Never let an Antigravity IDE window attach to Antigravity.app's standalone Hub process
  const activeWithPorts = discovered.filter(
    p => p.ports && p.ports.length > 0 && p.hostKind !== 'app'
  );
  if (activeWithPorts.length === 0) {
    return undefined;
  }

  // 1. If only 1 language server process exists globally, bind to it
  if (activeWithPorts.length === 1) {
    return activeWithPorts[0];
  }

  if (!currentWorkspaceFsPath) {
    // If no workspace folder is open, match global or process without workspaceId
    return activeWithPorts.find(p => (!p.workspaceId || p.workspaceId.toLowerCase() === 'global') && (!p.workspacePaths || p.workspacePaths.length === 0)) || activeWithPorts[0];
  }

  // 2. Exact / substring Workspace string or `--add-dir` path matching
  const exactMatch = activeWithPorts.find(p => isCurrentWorkspaceProcess(p, currentWorkspaceFsPath));
  if (exactMatch) {
    return exactMatch;
  }

  // 3. File Descriptor / lsof inspection for candidate processes (e.g. hashed/opaque workspaceIds)
  for (const proc of activeWithPorts) {
    const hasFile = await hasProcessOpenFileInWorkspace(proc.pid, currentWorkspaceFsPath);
    if (hasFile) {
      return proc;
    }
  }

  // 4. Elimination Fallback:
  // If all other processes explicitly match different known workspaces (e.g. file_Users_arjan_personal_<other> or --add-dir=/other),
  // and there is an unassigned process with a hex/unmapped workspaceId, pick it.
  const otherWorkspaces = activeWithPorts.filter(p => {
    const hasExplicitPath = Boolean(
      (p.workspacePaths && p.workspacePaths.length > 0) ||
      (p.workspaceId && (p.workspaceId.startsWith('file_') || p.workspaceId.startsWith('/')))
    );
    if (!hasExplicitPath) return false;
    return !isCurrentWorkspaceProcess(p, currentWorkspaceFsPath);
  });

  const unassigned = activeWithPorts.filter(p => !otherWorkspaces.includes(p));
  if (unassigned.length === 1) {
    return unassigned[0];
  }

  return undefined;
}


export function readActiveTranscriptTail(transcriptPath: string, maxBytes: number = 65536): string | null {
  try {
    if (!fs.existsSync(transcriptPath)) return null;
    const stat = fs.statSync(transcriptPath);
    if (stat.size === 0) return null;

    const fd = fs.openSync(transcriptPath, 'r');

    if (stat.size <= maxBytes) {
      const buffer = Buffer.alloc(stat.size);
      const bytesRead = fs.readSync(fd, buffer, 0, stat.size, 0);
      fs.closeSync(fd);
      return buffer.toString('utf-8', 0, bytesRead);
    }

    // Read head 16KB for session start settings
    const headBytesToRead = Math.min(16384, stat.size);
    const headBuffer = Buffer.alloc(headBytesToRead);
    const headBytes = fs.readSync(fd, headBuffer, 0, headBytesToRead, 0);
    const headStr = headBuffer.toString('utf-8', 0, headBytes);

    // Read tail 64KB for recent turns
    const tailOffset = stat.size - maxBytes;
    const tailBuffer = Buffer.alloc(maxBytes);
    const tailBytes = fs.readSync(fd, tailBuffer, 0, maxBytes, tailOffset);
    const tailStr = tailBuffer.toString('utf-8', 0, tailBytes);

    fs.closeSync(fd);
    return `${headStr}\n${tailStr}`;
  } catch (err) {}
  return null;
}

export function parseModelFromSettingsChange(content: string, models: ModelQuotaInfo[] = []): string | null {
  if (!content) return null;

  const regex = /<USER_SETTINGS_CHANGE>[\s\S]*?`?Model Selection`?\s+from\s+.*?\s+to\s+([a-zA-Z0-9\s()._-]+?)\.(?!\d)/gi;
  const lines = content.split('\n');

  let foundJsonStep = false;

  // Scan lines backwards (latest turns first)
  for (let i = lines.length - 1; i >= 0; i--) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;

    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        const obj = JSON.parse(trimmed);
        if (obj.type === 'USER_INPUT' && typeof obj.content === 'string' && obj.content.includes('USER_SETTINGS_CHANGE')) {
          foundJsonStep = true;
          regex.lastIndex = 0;
          let match: RegExpExecArray | null;
          let latestInStep: string | null = null;
          while ((match = regex.exec(obj.content)) !== null) {
            if (match[1]) {
              const rawLabel = match[1].trim().replace(/^`|`$/g, '').replace(/\.$/, '').trim();
              const mappedId = mapModelLabelToModelId(rawLabel, models);
              if (mappedId) {
                latestInStep = mappedId;
              }
            }
          }
          if (latestInStep) {
            return latestInStep;
          }
        }

        if (typeof obj.model === 'string' && obj.model.trim().length > 0) {
          foundJsonStep = true;
          const stepModelRaw = obj.model.trim();
          const mappedStepModel = models.length > 0
            ? mapModelLabelToModelId(stepModelRaw, models)
            : stepModelRaw;
          if (mappedStepModel) {
            return mappedStepModel;
          }
        }
      } catch (e) {}
    }
  }

  // Fallback for raw non-JSON text (e.g. unit test mocks or plain strings)
  if (!foundJsonStep) {
    regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    let lastModelId: string | null = null;
    while ((match = regex.exec(content)) !== null) {
      if (match[1]) {
        const rawLabel = match[1].trim().replace(/^`|`$/g, '').replace(/\.$/, '').trim();
        const mappedId = mapModelLabelToModelId(rawLabel, models);
        if (mappedId) {
          lastModelId = mappedId;
        }
      }
    }
    if (lastModelId) return lastModelId;
  }

  return null;
}

export function mapModelLabelToModelId(label: string, models: ModelQuotaInfo[] = []): string | null {
  if (!label) return null;
  const trimmed = label.trim();
  if (trimmed.startsWith('<') || trimmed.includes('\\') || trimmed.includes('lines of')) return null;

  // 1. Direct match on model ID or server modelId slug (e.g. "gemini-4-carbon-medium")
  const directModel = models.find(m => m.model === trimmed);
  if (directModel) return directModel.model;

  const lowerTrimmed = trimmed.toLowerCase();
  const directModelId = models.find(m => m.modelId?.toLowerCase() === lowerTrimmed);
  if (directModelId) return directModelId.model;

  // 2. Direct match on label
  const directLabel = models.find(m => m.label?.toLowerCase() === lowerTrimmed);
  if (directLabel) return directLabel.model;

  // 3. Normalized alphanumeric match (exact equality first so "Orchestrator" does not collide with "Orchestrator (Neon)")
  const normLabel = lowerTrimmed.replace(/[^a-z0-9]/g, '');
  if (normLabel && normLabel.length >= 3) {
    for (const m of models) {
      const normMLabel = (m.label || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const normMModelId = (m.modelId || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const normMModel = (m.model || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      if (
        (normMLabel && normMLabel === normLabel) ||
        (normMModelId && normMModelId === normLabel) ||
        (normMModel && normMModel === normLabel)
      ) {
        return m.model;
      }
    }

    for (const m of models) {
      const normMLabel = (m.label || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const normMModelId = (m.modelId || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const normMModel = (m.model || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      if (normMLabel && (normMLabel.includes(normLabel) || normLabel.includes(normMLabel))) {
        return m.model;
      }
      if (normMModelId && (normMModelId.includes(normLabel) || normLabel.includes(normMModelId))) {
        return m.model;
      }
      if (normMModel && (normMModel.includes(normLabel) || normLabel.includes(normMModel))) {
        return m.model;
      }
    }
  }

  return null;
}

export function selectDeterministicDefaultModel(credits: UserCreditsStatus): string {
  if (!credits.models || credits.models.length === 0) return '';

  const availableModels = credits.models.filter(m => !(m as EnrichedModelQuotaInfo).disabled);
  if (availableModels.length === 0) return '';

  // 1. If language server provided an explicit non-placeholder default, or a placeholder default
  // whose resolved model label/id is a (Medium) Gemini model (e.g. Gemini 4 Carbon (Medium)), respect it
  const staticDefault = credits.rawResponse?.userStatus?.cascadeModelConfigData?.defaultOverrideModelConfig?.modelOrAlias?.model || '';
  if (staticDefault) {
    const matching = availableModels.find(m => m.model === staticDefault || m.modelId === staticDefault);
    if (!staticDefault.startsWith('MODEL_PLACEHOLDER_')) {
      if (matching?.model) return matching.model;
      const isExplicitlyDisabled = credits.models.some(
        m => (m.model === staticDefault || m.modelId === staticDefault) && Boolean((m as EnrichedModelQuotaInfo).disabled)
      );
      if (!isExplicitlyDisabled) {
        return staticDefault;
      }
    }
    const matchingLabel = (matching?.label || '').toLowerCase();
    const matchingId = (matching?.modelId || '').toLowerCase();
    const isGemini = matchingLabel.includes('gemini') || matchingId.includes('gemini');
    const isMedium = matchingLabel.includes('(medium)') || matchingLabel.includes('medium') || matchingId.includes('medium');
    if (matching?.model && isGemini && isMedium) {
      return matching.model;
    }
  }

  // 2. When no override is provided, prioritize modern Gemini 4+ (Medium) models ahead of legacy Flash
  if (!staticDefault) {
    const gemini4PlusMedium = availableModels.find(m => {
      const l = (m.label || '').toLowerCase();
      const id = (m.modelId || '').toLowerCase();
      const isModernGemini = /^gemini\s+([4-9]|\d{2,})\b/.test(l) || /^gemini-([4-9]|\d{2,})\b/.test(id);
      const isMedium = l.includes('(medium)') || l.includes('medium') || id.includes('medium');
      return isModernGemini && isMedium;
    });
    if (gemini4PlusMedium?.model) return gemini4PlusMedium.model;
  }

  // 3. Prioritize standard legacy Antigravity IDE default: Gemini Flash (Medium)
  const flashMedium = availableModels.find(m => {
    const l = (m.label || '').toLowerCase();
    const id = (m.modelId || '').toLowerCase();
    return (l.includes('flash') || id.includes('flash')) && (l.includes('medium') || l.includes('(medium)') || id.includes('medium'));
  });
  if (flashMedium?.model) return flashMedium.model;

  // 4. Gemini Flash (High)
  const flashHigh = availableModels.find(m => {
    const l = (m.label || '').toLowerCase();
    const id = (m.modelId || '').toLowerCase();
    return (l.includes('flash') || id.includes('flash')) && (l.includes('high') || l.includes('(high)') || id.includes('high'));
  });
  if (flashHigh?.model) return flashHigh.model;

  // 5. Any Gemini Flash
  const anyFlash = availableModels.find(m => {
    const l = (m.label || '').toLowerCase();
    const id = (m.modelId || '').toLowerCase();
    return l.includes('flash') || id.includes('flash');
  });
  if (anyFlash?.model) return anyFlash.model;

  // 6. If staticDefault was a placeholder and matches an enabled model in availableModels
  if (staticDefault) {
    const matching = availableModels.find(m => m.model === staticDefault || m.modelId === staticDefault);
    if (matching?.model) return matching.model;
  }

  // 7. Absolute fallback: first available enabled model
  return availableModels[0]?.model || '';
}

function findTranscriptPathByConversationId(conversationId: string, customHomeDir?: string): string | null {
  if (!conversationId) return null;
  const baseHome = customHomeDir || os.homedir();
  const brainDirs = [
    path.join(baseHome, '.gemini', 'antigravity', 'brain'),
    path.join(baseHome, '.gemini', 'antigravity-ide', 'brain'),
  ];
  const candidateFiles = ['transcript.jsonl', 'transcript_full.jsonl'];
  for (const brainDir of brainDirs) {
    for (const fileName of candidateFiles) {
      const p = path.join(brainDir, conversationId, '.system_generated', 'logs', fileName);
      try {
        if (fs.existsSync(p)) {
          return p;
        }
      } catch {}
    }
  }
  return null;
}

export function resolveActiveModelId(
  credits: UserCreditsStatus,
  lastModelQuotas?: Map<string, number>,
  lastActiveModelId?: string,
  rawTrajectories?: any,
  workspaceId?: string,
  explicitConfigModelId?: string,
  customHomeDir?: string,
  workspaceFsPath?: string
): string {
  // 1. Explicit VS Code Configuration (Highest Priority - Global UI Selection)
  if (explicitConfigModelId) {
    return explicitConfigModelId;
  }

  // 2. Active Transcript Tail (<USER_SETTINGS_CHANGE> or PLANNER_RESPONSE "model" slug from latest root chat session)
  try {
    if (rawTrajectories) {
      const rootTarget = evaluateWorkspaceResumeTarget(rawTrajectories, workspaceId, workspaceFsPath);
      if (rootTarget.rootId) {
        const rootTranscriptPath = findTranscriptPathByConversationId(rootTarget.rootId, customHomeDir);
        if (rootTranscriptPath) {
          const rootContent = readActiveTranscriptTail(rootTranscriptPath);
          if (rootContent) {
            const matchedRootModelId = parseModelFromSettingsChange(rootContent, credits.models);
            if (matchedRootModelId) {
              return matchedRootModelId;
            }
          }
        }
      }
    }

    const diskTraj = findLatestWorkspaceTrajectoryOnDisk(workspaceId, customHomeDir, workspaceFsPath);
    if (diskTraj?.transcriptPath) {
      const content = readActiveTranscriptTail(diskTraj.transcriptPath);
      if (content) {
        const matchedModelId = parseModelFromSettingsChange(content, credits.models);
        if (matchedModelId) {
          return matchedModelId;
        }
      }
    }
  } catch (err) {
    // Ignore transcript read errors and continue down precedence chain
  }

  // 3. Last Active Model (Sticky state)
  // Retain the current model across ticks to avoid bouncing between models in a shared quota pool.
  if (lastActiveModelId) {
    return lastActiveModelId;
  }

  // 4. Quota Delta Tracking: Find model whose remainingFraction decreased since last tick
  if (lastModelQuotas) {
    for (const m of credits.models) {
      const norm = normalizeModelQuota(m);
      if (m.model && !norm.isDisabled && norm.hasRemainingFraction) {
        const prev = lastModelQuotas.get(m.model);
        if (prev !== undefined && norm.remainingFraction < prev - 0.0001) {
          return m.model;
        }
      }
    }
  }

  // 5. Deterministic Default Selection from Language Server Models
  return selectDeterministicDefaultModel(credits);
}

#!/usr/bin/env node
import { PluginStateSnapshot } from '../core/types';
import { readPluginState } from '../core/state-store';

function formatPct(frac?: number): string {
  if (typeof frac !== 'number' || !Number.isFinite(frac)) {
    return 'N/A';
  }
  return `${(frac * 100).toFixed(1)}%`;
}

function formatRelative(iso?: string, nowMs: number = Date.now()): string {
  if (!iso) return 'N/A';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return iso;
  const diffMs = ts - nowMs;
  if (diffMs <= 0) return 'due now';
  const mins = Math.ceil(diffMs / 60000);
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  const parts: string[] = [];
  if (d > 0) parts.push(`${d}d`);
  if (h > 0) parts.push(`${h}h`);
  if (m > 0 || parts.length === 0) parts.push(`${m}m`);
  return `in ${parts.join(' ')}`;
}

export function isStateStale(state: PluginStateSnapshot, nowMs: number = Date.now()): boolean {
  const maxAgeMs = Math.max(state.pollIntervalSeconds * 2.5 * 1000, 3 * 60_000);
  return nowMs - state.updatedAtMs > maxAgeMs;
}

export function formatStatusReport(
  state: PluginStateSnapshot | null,
  nowMs: number = Date.now()
): string {
  if (!state) {
    return [
      'Antigravity Credit Auto-Resumer: OFFLINE',
      'No state snapshot found (~/.gemini/antigravity-credit-resumer/state.json).',
      'Open Antigravity.app with the Credit Resumer plugin enabled to start monitoring.',
    ].join('\n');
  }

  const stale = isStateStale(state, nowMs);
  const lines: string[] = [];
  lines.push(
    `Antigravity Credit Auto-Resumer v${state.version} [${stale ? 'OFFLINE / STALE' : state.operationalState}]`
  );
  lines.push(
    `Updated: ${state.updatedAt} | Hub PID: ${state.hubPid ?? 'N/A'} | Poll: ${state.pollIntervalSeconds}s${state.dashboardUrl ? ` | Dashboard: ${state.dashboardUrl}` : ''}`
  );
  if (stale) {
    lines.push('Note: Sidecar appears offline (Antigravity.app may be closed). Showing last recorded snapshot.');
  }

  lines.push('');
  lines.push('Quota Pools:');
  for (const pool of Object.values(state.pools || {})) {
    const flags: string[] = [];
    if (pool.waitingForRefill) flags.push('WAITING');
    if (pool.weeklyCapped) flags.push('WEEKLY_CAP');
    const flagStr = flags.length > 0 ? ` [${flags.join(', ')}]` : '';
    lines.push(
      `  • ${pool.displayName}${flagStr}: 5h ${formatPct(pool.fiveHourFraction)} (${formatRelative(pool.fiveHourResetTime, nowMs)}) | weekly ${formatPct(pool.weeklyFraction)} (${formatRelative(pool.weeklyResetTime, nowMs)})`
    );
  }

  lines.push('');
  lines.push(
    `Armed Queue: ${state.armedConversations.length} conversation(s) | Safety Fuse: max ${state.config.maxConcurrentResumes} (policy=${state.config.overflowPolicy}, stagger=${state.config.resumeStaggerSeconds}s)`
  );
  for (const c of state.armedConversations.slice(0, 10)) {
    lines.push(`  - ${c.summary || c.cascadeId} (${c.quotaPool}, ${c.modelLabel || c.modelId || 'default'})`);
  }

  if (state.activeOverflowAlert && !state.activeOverflowAlert.acknowledged) {
    lines.push('');
    lines.push(`ALERT [${state.activeOverflowAlert.policy.toUpperCase()}]: ${state.activeOverflowAlert.message}`);
  }

  return lines.join('\n');
}

export function runCli(
  argv: string[],
  options?: { baseDir?: string; nowMs?: number }
): { exitCode: number; output: string } {
  const args = argv.slice(2);
  const command = args.find((a) => !a.startsWith('-')) || 'status';
  const asJson = args.includes('--json');

  if (command !== 'status') {
    return {
      exitCode: 1,
      output: 'Usage: agy-resumer status [--json]',
    };
  }

  const nowMs = options?.nowMs ?? Date.now();
  const state = readPluginState(options?.baseDir);

  if (asJson) {
    const payload = state
      ? { online: !isStateStale(state, nowMs), ...state }
      : { online: false, error: 'state.json not found' };
    return {
      exitCode: 0,
      output: JSON.stringify(payload, null, 2),
    };
  }

  return {
    exitCode: 0,
    output: formatStatusReport(state, nowMs),
  };
}

if (require.main === module) {
  const res = runCli(process.argv);
  console.log(res.output);
  process.exit(res.exitCode);
}

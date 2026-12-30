import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  DEFAULT_RESUMER_CONFIG,
  ModelSelectionMode,
  OverflowPolicy,
  PluginStateSnapshot,
  ResumerConfig,
} from './types';

export function getDefaultStateBaseDir(): string {
  return path.join(os.homedir(), '.gemini', 'antigravity-credit-resumer');
}

export function getConfigPath(baseDir?: string): string {
  return path.join(baseDir || getDefaultStateBaseDir(), 'config.json');
}

export function getStatePath(baseDir?: string): string {
  return path.join(baseDir || getDefaultStateBaseDir(), 'state.json');
}

function clampInteger(value: unknown, fallback: number, min: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(min, Math.round(value));
}

function normalizeOverflowPolicy(value: unknown, fallback: OverflowPolicy): OverflowPolicy {
  return value === 'halt' || value === 'cap' ? value : fallback;
}

function normalizeModelSelectionMode(
  value: unknown,
  fallback: ModelSelectionMode
): ModelSelectionMode {
  return value === 'stick' || value === 'auto' ? value : fallback;
}

function normalizeResumePrompt(value: unknown, fallback: string): string {
  if (typeof value === 'string' && value.trim().length > 0) {
    return value.trim();
  }
  return fallback;
}

export function validateResumerConfig(raw: unknown): ResumerConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_RESUMER_CONFIG };
  }

  const obj = raw as Record<string, unknown>;
  return {
    modelSelectionMode: normalizeModelSelectionMode(
      obj.modelSelectionMode,
      DEFAULT_RESUMER_CONFIG.modelSelectionMode
    ),
    resumePrompt: normalizeResumePrompt(
      obj.resumePrompt,
      DEFAULT_RESUMER_CONFIG.resumePrompt
    ),
    checkInterval: clampInteger(
      obj.checkInterval,
      DEFAULT_RESUMER_CONFIG.checkInterval,
      5
    ),
    weeklyCheckIntervalMinutes: clampInteger(
      obj.weeklyCheckIntervalMinutes,
      DEFAULT_RESUMER_CONFIG.weeklyCheckIntervalMinutes,
      1
    ),
    maxConcurrentResumes: clampInteger(
      obj.maxConcurrentResumes,
      DEFAULT_RESUMER_CONFIG.maxConcurrentResumes,
      1
    ),
    overflowPolicy: normalizeOverflowPolicy(
      obj.overflowPolicy,
      DEFAULT_RESUMER_CONFIG.overflowPolicy
    ),
    resumeStaggerSeconds: clampInteger(
      obj.resumeStaggerSeconds,
      DEFAULT_RESUMER_CONFIG.resumeStaggerSeconds,
      0
    ),
    notificationsEnabled:
      typeof obj.notificationsEnabled === 'boolean'
        ? obj.notificationsEnabled
        : DEFAULT_RESUMER_CONFIG.notificationsEnabled,
    debugLogging:
      typeof obj.debugLogging === 'boolean'
        ? obj.debugLogging
        : DEFAULT_RESUMER_CONFIG.debugLogging,
  };
}

function ensureDir(dir: string): void {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  ensureDir(dir);
  const tmpPath = path.join(
    dir,
    `.${path.basename(filePath)}.${process.pid}.${Date.now()}.${Math.random()
      .toString(36)
      .slice(2, 10)}.tmp`
  );
  const serialized = JSON.stringify(data, null, 2) + '\n';
  try {
    fs.writeFileSync(tmpPath, serialized, 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath);
      }
    } catch {
      // Ignore cleanup failure
    }
    throw err;
  }
}

export function loadResumerConfig(baseDir?: string): ResumerConfig {
  const dir = baseDir || getDefaultStateBaseDir();
  ensureDir(dir);
  const configPath = path.join(dir, 'config.json');
  if (!fs.existsSync(configPath)) {
    return { ...DEFAULT_RESUMER_CONFIG };
  }
  try {
    const rawText = fs.readFileSync(configPath, 'utf8');
    const parsed = JSON.parse(rawText);
    return validateResumerConfig(parsed);
  } catch {
    return { ...DEFAULT_RESUMER_CONFIG };
  }
}

export function saveResumerConfig(
  partialOrFull: Partial<ResumerConfig>,
  baseDir?: string
): ResumerConfig {
  const existing = loadResumerConfig(baseDir);
  const merged = {
    ...existing,
    ...(partialOrFull && typeof partialOrFull === 'object' ? partialOrFull : {}),
  };
  const validated = validateResumerConfig(merged);
  writeJsonAtomic(getConfigPath(baseDir), validated);
  return validated;
}

export function writePluginState(
  snapshot: PluginStateSnapshot,
  baseDir?: string
): void {
  writeJsonAtomic(getStatePath(baseDir), snapshot);
}

export function readPluginState(baseDir?: string): PluginStateSnapshot | null {
  const statePath = getStatePath(baseDir);
  if (!fs.existsSync(statePath)) {
    return null;
  }
  try {
    const rawText = fs.readFileSync(statePath, 'utf8');
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    if (typeof parsed.updatedAtMs !== 'number' || !parsed.pools || typeof parsed.pools !== 'object') {
      return null;
    }
    return parsed as PluginStateSnapshot;
  } catch {
    return null;
  }
}

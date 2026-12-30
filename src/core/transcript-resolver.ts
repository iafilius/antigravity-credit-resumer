import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { QuotaPoolKey } from './types';

export interface ResolvedConversationModel {
  modelId?: string;
  label?: string;
  quotaPool: QuotaPoolKey;
}

export function inferQuotaPoolFromModel(modelOrLabel?: string): QuotaPoolKey {
  if (!modelOrLabel) {
    return 'gemini';
  }
  if (/claude|sonnet|opus|anthropic|gpt|openai|o1|o3/i.test(modelOrLabel)) {
    return '3p';
  }
  return 'gemini';
}

export function defaultBrainDirsForHost(hostKind: 'app' | 'ide' | 'all' = 'app'): string[] {
  const home = os.homedir();
  const appBrain = path.join(home, '.gemini', 'antigravity', 'brain');
  const ideBrain = path.join(home, '.gemini', 'antigravity-ide', 'brain');
  if (hostKind === 'app') return [appBrain];
  if (hostKind === 'ide') return [ideBrain];
  return [appBrain, ideBrain];
}

/**
 * Resolves the latest model used in a root conversation by inspecting the tail of its
 * `transcript.jsonl` for `PLANNER_RESPONSE.model` slugs or `<USER_SETTINGS_CHANGE>` tags.
 */
export function resolveRootConversationModelFromDisk(
  cascadeId: string,
  brainDirs: string[] = defaultBrainDirsForHost('app')
): ResolvedConversationModel | undefined {
  if (!cascadeId) {
    return undefined;
  }

  for (const brainDir of brainDirs) {
    const transcriptPath = path.join(brainDir, cascadeId, '.system_generated', 'logs', 'transcript.jsonl');
    if (!fs.existsSync(transcriptPath)) {
      continue;
    }

    try {
      const stat = fs.statSync(transcriptPath);
      const maxBytes = 256 * 1024;
      const start = Math.max(0, stat.size - maxBytes);
      const len = stat.size - start;
      if (len <= 0) {
        continue;
      }

      const fd = fs.openSync(transcriptPath, 'r');
      let tail = '';
      try {
        const buf = Buffer.alloc(len);
        fs.readSync(fd, buf, 0, len, start);
        tail = buf.toString('utf8');
      } finally {
        fs.closeSync(fd);
      }

      const lines = tail.split('\n');
      for (let i = lines.length - 1; i >= 0; i--) {
        const line = lines[i].trim();
        if (!line) {
          continue;
        }
        try {
          const parsed = JSON.parse(line);
          if (parsed?.type === 'PLANNER_RESPONSE' && typeof parsed?.model === 'string' && parsed.model.trim()) {
            const modelId = parsed.model.trim();
            return {
              modelId,
              quotaPool: inferQuotaPoolFromModel(modelId),
            };
          }
          if (typeof parsed?.content === 'string' && parsed.content.includes('Model Selection')) {
            const match = parsed.content.match(/Model Selection`?\s+from\s+.+?\s+to\s+([^.\n<]+)/i);
            if (match && match[1]) {
              const label = match[1].trim();
              return {
                label,
                quotaPool: inferQuotaPoolFromModel(label),
              };
            }
          }
        } catch {
          // Ignore partial first line if seek landed mid-line
        }
      }
    } catch {
      // Ignore unreadable transcript
    }
  }

  return undefined;
}

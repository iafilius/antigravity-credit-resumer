import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

export const DEFAULT_CLAIMS_DIR = path.join(
  os.homedir(),
  '.gemini',
  'antigravity-credit-resumer',
  'claims'
);

export const DEFAULT_CLAIM_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

export interface ClaimOptions {
  claimsDir?: string;
  ttlMs?: number;
  nowMs?: number;
}

export interface ClaimResult {
  acquired: boolean;
  lockPath: string;
  existingOwner?: any;
}

function sanitizeKey(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
}

/**
 * Computes a deterministic deduplication window key for a refill cycle.
 * Within the same 120-second window (or identical resetTime epoch), concurrent hosts
 * produce the same key so only one host acquires the atomic claim lock.
 */
export function computeRefillWindowKey(
  resetTime?: string,
  nowMs: number = Date.now(),
  bucketSeconds: number = 120
): string {
  const bucketMs = Math.max(10, bucketSeconds) * 1000;
  const bucket = Math.floor(nowMs / bucketMs);
  if (resetTime) {
    const resetMs = Date.parse(resetTime);
    if (!Number.isNaN(resetMs)) {
      // Combine rounded reset epoch (to nearest minute) with short wave bucket
      const resetMin = Math.floor(resetMs / 60000);
      return `r${resetMin}_b${bucket}`;
    }
  }
  return `b${bucket}`;
}

export function cleanupExpiredClaims(
  claimsDir: string = DEFAULT_CLAIMS_DIR,
  ttlMs: number = DEFAULT_CLAIM_TTL_MS,
  nowMs: number = Date.now()
): number {
  let removed = 0;
  try {
    if (!fs.existsSync(claimsDir)) {
      return 0;
    }
    const entries = fs.readdirSync(claimsDir);
    for (const entry of entries) {
      if (!entry.endsWith('.lock')) {
        continue;
      }
      const fullPath = path.join(claimsDir, entry);
      try {
        const stat = fs.statSync(fullPath);
        if (nowMs - stat.mtimeMs > ttlMs) {
          fs.unlinkSync(fullPath);
          removed++;
        }
      } catch {
        // Ignore race if another host already deleted it
      }
    }
  } catch {
    // Ignore cleanup errors
  }
  return removed;
}

/**
 * Atomically acquires a cross-host resume claim lock using O_CREAT | O_EXCL (`flag: 'wx'`).
 * Returns `{ acquired: true }` for the single winning host, or `{ acquired: false, existingOwner }`
 * if another host already claimed this `cascadeId` within the same refill window.
 */
export function acquireResumeClaim(
  cascadeId: string,
  windowKey: string,
  meta: Record<string, any> = {},
  options?: ClaimOptions
): ClaimResult {
  const claimsDir = options?.claimsDir ?? DEFAULT_CLAIMS_DIR;
  const ttlMs = options?.ttlMs ?? DEFAULT_CLAIM_TTL_MS;
  const nowMs = options?.nowMs ?? Date.now();

  const fileName = `${sanitizeKey(cascadeId)}--${sanitizeKey(windowKey)}.lock`;
  const lockPath = path.join(claimsDir, fileName);

  try {
    fs.mkdirSync(claimsDir, { recursive: true });
  } catch {
    // Fail-open if filesystem is read-only so we don't block legitimate resumes
    return { acquired: true, lockPath };
  }

  // Opportunistic cleanup of stale >24h locks
  cleanupExpiredClaims(claimsDir, ttlMs, nowMs);

  const payload = JSON.stringify({
    cascadeId,
    windowKey,
    pid: process.pid,
    claimedAt: new Date(nowMs).toISOString(),
    claimedAtMs: nowMs,
    ...meta,
  });

  try {
    fs.writeFileSync(lockPath, payload, { flag: 'wx', mode: 0o600 });
    return { acquired: true, lockPath };
  } catch (err: any) {
    if (err?.code === 'EEXIST') {
      let existingOwner: any;
      try {
        existingOwner = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
      } catch {
        existingOwner = undefined;
      }
      // If existing lock is expired past ttlMs, evict and retry once
      if (existingOwner?.claimedAtMs && nowMs - existingOwner.claimedAtMs > ttlMs) {
        try {
          fs.unlinkSync(lockPath);
          fs.writeFileSync(lockPath, payload, { flag: 'wx', mode: 0o600 });
          return { acquired: true, lockPath };
        } catch {
          return { acquired: false, lockPath, existingOwner };
        }
      }
      return { acquired: false, lockPath, existingOwner };
    }
    // Unexpected FS error: fail-open
    return { acquired: true, lockPath };
  }
}

export function releaseResumeClaim(lockPath: string): void {
  try {
    if (lockPath && fs.existsSync(lockPath)) {
      fs.unlinkSync(lockPath);
    }
  } catch {
    // Ignore cleanup errors
  }
}


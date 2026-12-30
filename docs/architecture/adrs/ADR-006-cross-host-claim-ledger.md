# ADR-006: Cross-Host Atomic Claim Ledger & Unified Refill Window Key

**Status:** Accepted

- **Date**: 2026-12-27
- **Deciders**: Solution Architecture
- **Applies To**: `src/core/claim-ledger.ts`, `src/auto-resumer.ts`, `src/core/hub-resumer-engine.ts`
- **Related ADRs**: [ADR-002](./ADR-002-dual-host-shared-core.md), [ADR-004](./ADR-004-interruption-scoped-eligibility-fence.md), [ADR-005](./ADR-005-overflow-safety-fuse-and-stagger.md)

## Context and Problem Statement

Power users routinely run **Antigravity IDE** (one or more VS Code Extension Host windows) and **Antigravity App (`Antigravity.app`)** (persistent Hub sidecar) concurrently on the same machine, or open multiple IDE windows targeting overlapping projects. When a shared quota pool refills:

1. Both the IDE Extension (`src/auto-resumer.ts`) and the App Hub Sidecar (`src/core/hub-resumer-engine.ts`) independently observe the quota recovery within seconds of each other.
2. Without atomic cross-process coordination, both hosts dispatch `SendUserCascadeMessage("continue")` to the exact same `cascadeId`, injecting duplicate user turns, corrupting agent reasoning loops, and burning double credits.
3. Crucially, cross-host deduplication only works if **both hosts compute the exact same lock filename** for a given `(cascadeId, refillWindow)`. An architectural audit caught an early formatting divergence where IDE passed `undefined` for `resetTime` while Hub formatted an ad-hoc `${poolKey}:${fiveHourResetTime || bucket}` string—preventing lockfile collision across hosts.

We need a zero-broker, OS-atomic deduplication mechanism with a single canonical refill-window key invariant shared unconditionally by both hosts.

## Decision Drivers

- **Kernel-Enforced Cross-Process Atomicity**: Eliminate TOCTOU races between concurrent IDE Extension Host windows and the Antigravity App Sidecar.
- **Zero Broker & Zero Native Addon Dependencies**: Run identically across macOS, Linux, and Windows on stock Node.js 18+ without native SQLite ABI mismatches or extra coordinator daemons.
- **Canonical Cross-Host Key Agreement**: Guarantee that IDE and App Hub compute identical lock keys for the same `(cascadeId, refillWindow)` with zero host- or pool-specific prefixes.
- **Self-Cleaning & Least-Privilege File Hygiene**: Automatically evict expired claim files, protect lock metadata with owner-only permissions (`0600`), and recover gracefully from failed dispatches or read-only filesystems.

## Considered Options

1. **Filesystem `O_CREAT | O_EXCL` (`wx`, `0600`) + Canonical Key + 24h TTL (Selected)** — Create atomic lockfiles under `~/.gemini/antigravity-credit-resumer/claims/` keyed strictly by `computeRefillWindowKey(fiveHourResetTime, nowMs)`.
2. **Local SQLite Database (`better-sqlite3`)** — Coordinate claims via SQLite transactions.
3. **Shared `state.json` Read-Modify-Write Flag** — Record claimed conversation IDs inside the shared state snapshot file.
4. **Local TCP / Unix Socket Coordinator Daemon** — Elect a leader process or run a third background daemon to arbitrate resume leases.

| Option | Cross-Process Atomicity | Runtime Dependencies | Crash / Stale Lock Recovery | Operational Footprint | Decision |
| --- | --- | --- | --- | --- | --- |
| **Filesystem `O_CREAT \| O_EXCL` (`wx`, `0600`) + Canonical Key + 24h TTL (Chosen)** | Kernel-enforced atomic across IDE, App Sidecar, and multiple windows | Zero (Node `fs` builtin) | Automatic via 24h `mtimeMs`/`claimedAtMs` eviction + `releaseResumeClaim` | Negligible (tiny JSON lockfiles in `~/.gemini/antigravity-credit-resumer/claims/`) | **Selected** |
| Local SQLite Database (`better-sqlite3`) | High (transactions) | Native C++ addon compilation across Electron / Node ABIs | Good | High — brittle ABI mismatches inside VS Code Extension Host and Homebrew bundles | Rejected |
| Shared `state.json` Read-Modify-Write Flag | Poor — classic TOCTOU race between two processes reading simultaneously | Zero | Medium | Low | Rejected |
| Local TCP / Unix Socket Coordinator Daemon | High | Medium — needs leader election or third daemon | Complex | High — extra failure domain | Rejected |

## Decision Outcome

Implement a **POSIX-Atomic Filesystem Claim Ledger** in `src/core/claim-ledger.ts` anchored at `~/.gemini/antigravity-credit-resumer/claims/`, governed by a **unified canonical `computeRefillWindowKey(fiveHourResetTime, nowMs)` invariant** across both IDE and App Hub:

1. **Unified Canonical Window-Key Invariant (`computeRefillWindowKey`)**:
   - Both hosts MUST generate `windowKey` exclusively via `computeRefillWindowKey(fiveHourResetTime, nowMs, bucketSeconds = 120)` in `src/core/claim-ledger.ts`:
     - **IDE (`src/auto-resumer.ts`)**: Passes `activeModelQuota?.fiveHourQuota?.resetTime ?? activeModelQuota?.resetTime` and `Date.now()`.
     - **App Hub (`src/core/hub-resumer-engine.ts`)**: Passes `poolSnapshot.fiveHourResetTime` and `nowMs` (no ad-hoc `${poolKey}:` prefix).
   - **Deterministic Key Format**:
     - When `fiveHourResetTime` parses to a valid timestamp: `` `r${Math.floor(resetMs / 60000)}_b${Math.floor(nowMs / 120000)}` `` (combining minute-rounded reset epoch with a 120-second UTC refill-wave bucket).
     - When `fiveHourResetTime` is absent or unparseable: `` `b${Math.floor(nowMs / 120000)}` ``.
   - Because a given `cascadeId` belongs to one active model/pool during a refill wave, omitting pool prefixes guarantees identical lock paths (`<sanitizedCascadeId>--<sanitizedWindowKey>.lock`) regardless of which host evaluates the refill first.

2. **Atomic Lock Acquisition (`acquireResumeClaim`)**:
   - Creates lock files using Node's `fs.writeFileSync(lockPath, payload, { flag: 'wx', mode: 0o600 })`, which maps directly to OS kernel atomic `O_CREAT | O_EXCL` with owner-only read/write permissions (`0600`).
   - Writes structured owner metadata JSON (`cascadeId`, `windowKey`, `pid`, `claimedAt`, `claimedAtMs`, `host`, plus optional `modelId`).
   - **Winner**: Receives `{ acquired: true, lockPath }` and proceeds to dispatch `SendUserCascadeMessage`.
   - **Loser (`EEXIST`)**: Reads `existingOwner`, receives `{ acquired: false, lockPath, existingOwner }`, and suppresses duplicate RPC dispatch (`skipped_claimed` event in Hub; dedupe log in IDE).

3. **Failure Recovery, Path Hygiene, & 24-Hour TTL Cleanup**:
   - `sanitizeKey()` strips any character outside `[a-zA-Z0-9._-]` and truncates to `120` characters to prevent path traversal or OS filename-length errors.
   - **24-Hour TTL (`DEFAULT_CLAIM_TTL_MS = 24 * 60 * 60 * 1000`)**: `cleanupExpiredClaims()` runs opportunistically on every `acquireResumeClaim()` call to unlink `.lock` files whose `mtimeMs` exceeds 24 hours. Additionally, if an `EEXIST` collision encounters a lock whose `claimedAtMs` is older than `ttlMs`, it unlinks and retries `wx` once.
   - **Failed Dispatch Rollback**: If IDE's `sendCascadeMessage()` fails across all candidate ports, it calls `releaseResumeClaim(claim.lockPath)` so a retry or peer host can still recover the conversation.
   - **Read-Only FS Fail-Open**: If the claims directory cannot be created or an unexpected non-`EEXIST` filesystem error occurs, `acquireResumeClaim()` fails open (`{ acquired: true }`) rather than permanently deadlocking all automated resumes.

## Consequences

### Positive

- **Guaranteed Single-Dispatch Across Hosts**: Kernel-level `O_CREAT | O_EXCL` (`wx`) eliminates TOCTOU race conditions between concurrent IDE windows and the Antigravity App Sidecar.
- **Deterministic Cross-Host Collision**: Standardizing both callers on `computeRefillWindowKey(fiveHourResetTime, nowMs)` ensures that IDE and App Hub hash the exact same `cascadeId` + refill cycle onto the exact same `.lock` path.
- **Self-Cleaning & Low Privilege**: Owner-only `0600` permissions protect metadata on shared machines, and 24-hour TTL pruning prevents unbounded file accumulation.

### Negative

- **120-Second Bucket Boundary Edge Case**: If Host A dispatches at `t = 119.9s` and Host B polls the same refill at `t = 120.1s`, their `Math.floor(nowMs / 120000)` wave buckets differ by 1. In practice this is strongly mitigated by pre-dispatch trajectory re-verification ([ADR-004](./ADR-004-interruption-scoped-eligibility-fence.md)), which sees the conversation already `RUNNING` on Host A and skips (`skipped_not_idle`).
- **Fail-Open on Unwritable Home Directory**: If `~/.gemini/antigravity-credit-resumer/claims/` is read-only, deduplication is bypassed in favor of liveness.

### Guardrails

- Both `src/auto-resumer.ts` and `src/core/hub-resumer-engine.ts` MUST call `computeRefillWindowKey(fiveHourResetTime, nowMs)` directly from `src/core/claim-ledger.ts` and MUST NOT add host-specific or pool-specific prefixes to `windowKey`.
- Lock files MUST always be written with `{ flag: 'wx', mode: 0o600 }`.
- Unit tests MUST explicitly verify cross-host collision between IDE-style and Hub-style calls for the same `cascadeId` and `fiveHourResetTime` (including fallback when `fiveHourResetTime` is undefined).

## Re-Check / Invalidation Triggers

Revisit this decision if any of the following measurable events occur:

- **Server-Side Idempotency Keys Available**: `SendUserCascadeMessage` adds a native `idempotencyKey` / `dedupeToken` field enforced by the Antigravity Language Server, removing the need for client-side lockfiles.
- **Bucket-Boundary Duplicate Resumes Observed**: Confirmed duplicate `"continue"` prompts occur across the `120s` refill-wave boundary despite pre-dispatch trajectory re-verification, warranting a wider bucket or sliding-window lock check.
- **Non-Atomic Networked Home Directories**: Users run Antigravity with `~/.gemini/` mounted on NFSv2/SMB filesystems where `O_CREAT | O_EXCL` is non-atomic or slow, requiring an alternative local temp/state lock path.
- **Host Unification**: IDE and App merge into a single process model ([ADR-002](./ADR-002-dual-host-shared-core.md)) where cross-host coordination is no longer required.

## Verification & Traceability

- **Source Modules**:
  - `src/core/claim-ledger.ts` (`DEFAULT_CLAIMS_DIR`, `DEFAULT_CLAIM_TTL_MS`, `computeRefillWindowKey`, `acquireResumeClaim`, `releaseResumeClaim`, `cleanupExpiredClaims`)
  - `src/auto-resumer.ts` (`sendCascadeMessage` calling `computeRefillWindowKey` + `acquireResumeClaim` + `releaseResumeClaim`)
  - `src/core/hub-resumer-engine.ts` (`dispatchPoolRefill` computing canonical `computeRefillWindowKey(poolSnapshot.fiveHourResetTime, nowMs)` and calling `deps.acquireClaim`)
  - `src/plugin/sidecar-main.ts` (`acquireClaim` wiring to `acquireResumeClaim` with `{ host: 'app-sidecar', pid: process.pid }`)
- **Automated Tests**:
  - `tests/claim-ledger.test.ts` (single-winner `wx` acquisition, `EEXIST` owner reporting, distinct refill windows permitted, 24h TTL stale cleanup)
  - `tests/hub-resumer-engine.test.ts` (`skipped_claimed` outcome and canonical window-key alignment)
  - `tests/auto-resumer.test.ts` (IDE claim acquisition, duplicate suppression, release on failed dispatch)

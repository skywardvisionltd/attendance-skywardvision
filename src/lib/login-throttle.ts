const FAILURE_WINDOW_MS = 15 * 60_000;
const MAX_FAILURES = 5;
const BLOCK_MS = 5 * 60_000;
const PRUNE_AT = 500;

/**
 * Ceiling for the account-wide counter, which is deliberately looser than the per-address one: a
 * client can forge its own address header on a direct connection, so the address pair alone is
 * rotatable. A run that cycles addresses still hits this before it reaches the password hash.
 */
export const ACCOUNT_MAX_FAILURES = 25;

type Attempts = {
  failures: number;
  firstFailureAt: number;
  blockedUntil: number;
};

/**
 * Per-process, in-memory: enough to blunt a scripted password guess against one admin
 * account on this deployment, and it deliberately holds no credentials. A second app
 * instance would keep its own counters, which is why the account itself stays the target.
 */
const attempts = new Map<string, Attempts>();

function prune(now: number) {
  if (attempts.size < PRUNE_AT) return;
  for (const [key, entry] of attempts) {
    if (now - entry.firstFailureAt > FAILURE_WINDOW_MS) attempts.delete(key);
  }
}

/** Milliseconds left before this key may try again; `0` means it is not blocked. */
export function retryAfterMs(key: string, now = Date.now()): number {
  const entry = attempts.get(key);
  if (!entry) return 0;
  if (entry.blockedUntil > now) return entry.blockedUntil - now;
  if (now - entry.firstFailureAt > FAILURE_WINDOW_MS) {
    attempts.delete(key);
    return 0;
  }
  return 0;
}

export function recordFailedAttempt(key: string, now = Date.now(), maxFailures = MAX_FAILURES): void {
  prune(now);

  const previous = attempts.get(key);
  const carried = previous && now - previous.firstFailureAt <= FAILURE_WINDOW_MS ? previous : null;
  const failures = (carried?.failures ?? 0) + 1;

  attempts.set(key, {
    failures,
    firstFailureAt: carried?.firstFailureAt ?? now,
    blockedUntil: failures >= maxFailures ? now + BLOCK_MS : 0,
  });
}

export function clearAttempts(key: string): void {
  attempts.delete(key);
}

/** Coarse on purpose — a precise countdown would only help whoever is probing. */
export function formatRetryAfter(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  return minutes === 1 ? "about a minute" : `about ${minutes} minutes`;
}

export type PollInput = {
  nowMs: number;
  visible: boolean;
  inFlight: boolean;
  // Callers supply all attempts (including failures) over both policy intervals.
  // Decisions do not reserve capacity or coordinate callers.
  attemptsMs: readonly number[];
  windowMs: number;
  maxAttempts: number;
  minIntervalMs: number;
};

export type PollDecision =
  | { allow: true; reason: 'ready' }
  | { allow: false; reason: 'invalid' | 'hidden' | 'in-flight' | 'budget' | 'spacing' };

export function decidePoll(input: PollInput): PollDecision {
  const { nowMs, visible, inFlight, attemptsMs, windowMs, maxAttempts, minIntervalMs } = input;
  const valid = (n: number) => Number.isSafeInteger(n) && n >= 0;

  if (
    !valid(nowMs) || !valid(windowMs) || windowMs === 0 ||
    !valid(maxAttempts) || !valid(minIntervalMs) ||
    typeof visible !== 'boolean' || typeof inFlight !== 'boolean' ||
    !Array.isArray(attemptsMs)
  ) return { allow: false, reason: 'invalid' };

  let count = 0;
  let latest: number | undefined;
  for (const attempt of attemptsMs) {
    if (!valid(attempt) || attempt > nowMs) return { allow: false, reason: 'invalid' };
    if (nowMs - attempt < windowMs) count++;
    if (latest === undefined || attempt > latest) latest = attempt;
  }

  if (!visible) return { allow: false, reason: 'hidden' };
  if (inFlight) return { allow: false, reason: 'in-flight' };
  if (count >= maxAttempts) return { allow: false, reason: 'budget' };
  if (latest !== undefined && nowMs - latest < minIntervalMs)
    return { allow: false, reason: 'spacing' };
  return { allow: true, reason: 'ready' };
}

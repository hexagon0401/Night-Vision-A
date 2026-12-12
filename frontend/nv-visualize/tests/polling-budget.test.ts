import { describe, expect, it } from 'vitest';
import { decidePoll, type PollInput } from '../src/monitor/polling-budget';

const base: PollInput = {
  nowMs: 1000, visible: true, inFlight: false, attemptsMs: [],
  windowMs: 100, maxAttempts: 2, minIntervalMs: 20,
};

const decide = (overrides: Partial<PollInput>) => decidePoll({ ...base, ...overrides });

describe('decidePoll', () => {
  it('allows an empty history', () => {
    expect(decide({})).toEqual({ allow: true, reason: 'ready' });
  });

  it.each<[string, Partial<PollInput>, string]>([
    ['hidden takes priority', { visible: false, inFlight: true, maxAttempts: 0 }, 'hidden'],
    ['in-flight takes priority', { inFlight: true, maxAttempts: 0 }, 'in-flight'],
    ['exhausted before spacing', { attemptsMs: [950, 999] }, 'budget'],
    ['zero budget', { maxAttempts: 0 }, 'budget'],
    ['exact window expiry', { attemptsMs: [900, 950] }, 'ready'],
    ['just inside window', { attemptsMs: [901, 950] }, 'budget'],
    ['just before spacing', { attemptsMs: [981] }, 'spacing'],
    ['exact spacing', { attemptsMs: [980] }, 'ready'],
    ['spacing across windows', { attemptsMs: [700], minIntervalMs: 301 }, 'spacing'],
    ['long spacing opens', { attemptsMs: [700], minIntervalMs: 300 }, 'ready'],
  ])('%s', (_, overrides, reason) => {
    expect(decide(overrides)).toEqual({ allow: reason === 'ready', reason });
  });

  it('counts duplicates and finds the latest without mutating unsorted history', () => {
    const attemptsMs = Object.freeze([990, 800, 950, 950]);
    expect(decide({ attemptsMs, maxAttempts: 3 })).toEqual({ allow: false, reason: 'budget' });
    expect(decide({ attemptsMs, maxAttempts: 4 })).toEqual({ allow: false, reason: 'spacing' });
    expect(attemptsMs).toEqual([990, 800, 950, 950]);
  });

  it.each<Partial<PollInput>>([
    { windowMs: 0 }, { windowMs: -1 }, { windowMs: 1.5 },
    { maxAttempts: -1 }, { maxAttempts: 0.5 }, { minIntervalMs: -1 },
    { minIntervalMs: Infinity }, { nowMs: -1 }, { nowMs: NaN },
    { nowMs: Number.MAX_SAFE_INTEGER + 1 },
    { attemptsMs: [1001], visible: false }, { attemptsMs: [-1] },
    { attemptsMs: [NaN] }, { attemptsMs: [1.5] },
    { attemptsMs: [Number.MAX_SAFE_INTEGER + 1] },
    { visible: 1 as unknown as boolean }, { inFlight: 'false' as unknown as boolean },
  ])('rejects invalid input %o', (overrides) => {
    expect(decide(overrides)).toEqual({ allow: false, reason: 'invalid' });
  });
});

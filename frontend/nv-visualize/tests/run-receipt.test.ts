// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { normalizeRunReceipt } from '../src/monitor/run-receipt';
import type { RunReceiptInput } from '../src/monitor/run-receipt';
import { renderRunReceipt } from '../src/monitor/run-receipt-view';

const nowMs = 10_000;
const input: RunReceiptInput = {
  runStatus: 'success',
  publicationEvidence: 'success',
  sourceAt: 8_000,
  runAt: 9_000,
  publishedAt: 9_500,
  maxSourceAgeMs: 2_000,
};

function normalize(overrides: Partial<RunReceiptInput> = {}) {
  return normalizeRunReceipt({ ...input, ...overrides }, nowMs);
}

describe('normalizeRunReceipt', () => {
  it('accepts explicit success with valid timestamps', () => {
    expect(normalize()).toEqual({
      runStatus: 'success',
      publicationStatus: 'published',
      sourceFreshness: 'current',
      sourceAt: 8_000,
      runAt: 9_000,
      publishedAt: 9_500,
    });
  });

  it('allows publication at the exact run time', () => {
    expect(normalize({ publishedAt: 9_000 }).publicationStatus).toBe('published');
  });

  it('does not infer publication from timestamps alone', () => {
    expect(normalize({ publicationEvidence: 'unknown' }).publicationStatus).toBe('unknown');
  });

  it('keeps observed execution success when the run time is missing', () => {
    expect(normalize({ runAt: null })).toMatchObject({
      runStatus: 'success',
      runAt: null,
      publicationStatus: 'unknown',
      publishedAt: null,
    });
  });

  it('requires a publication time for success', () => {
    expect(normalize({ publishedAt: null }).publicationStatus).toBe('unknown');
  });

  it.each(['failed', 'blocked'] as const)('preserves explicit publication %s without times', (status) => {
    expect(normalize({ publicationEvidence: status, runAt: null, publishedAt: null }))
      .toMatchObject({ runStatus: 'success', publicationStatus: status });
  });

  it.each([
    ['partial', 'published'], ['failed', 'blocked'], ['blocked', 'blocked'], ['unknown', 'unknown'],
  ] as const)('keeps %s execution explicit and guards against an ineligible publication', (runStatus, publicationStatus) => {
    expect(normalize({ runStatus })).toMatchObject({
      runStatus, publicationStatus, publishedAt: publicationStatus === 'published' ? input.publishedAt : null,
    });
  });

  it.each([
    ['failed', 'failed'],
    ['blocked', 'blocked'],
    ['success', 'unknown'],
  ] as const)('handles publication evidence %s for unknown execution', (publicationEvidence, publicationStatus) => {
    expect(normalize({ runStatus: 'unknown', publicationEvidence })).toMatchObject({
      runStatus: 'unknown',
      publicationStatus,
      publishedAt: null,
    });
  });

  it('marks publication before a valid run as failed', () => {
    expect(normalize({ publishedAt: 8_999 }).publicationStatus).toBe('failed');
  });

  it.each([NaN, Infinity, -Infinity, 10_001, -8_640_000_000_000_001, 1.5])(
    'rejects invalid or future timestamp %s', (value) => {
      expect(normalize({ sourceAt: value, runAt: value, publishedAt: value })).toEqual({
        runStatus: 'success',
        publicationStatus: value === nowMs + 1 ? 'failed' : 'unknown',
        sourceFreshness: 'unknown',
        sourceAt: null,
        runAt: null,
        publishedAt: null,
      });
    },
  );

  it('rejects a future publication without discarding a valid run', () => {
    expect(normalize({ publishedAt: nowMs + 1 })).toMatchObject({
      runAt: 9_000,
      publishedAt: null,
      publicationStatus: 'failed',
    });
  });

  it('treats the exact source age threshold as current', () => {
    expect(normalize({ sourceAt: nowMs - input.maxSourceAgeMs }).sourceFreshness).toBe('current');
  });

  it('uses source age even when publication is recent', () => {
    expect(normalize({ sourceAt: 7_999, publishedAt: nowMs }).sourceFreshness).toBe('stale');
  });

  it('distinguishes a missing source from epoch zero', () => {
    expect(normalize({ sourceAt: null })).toMatchObject({ sourceAt: null, sourceFreshness: 'unknown' });
    expect(normalize({ sourceAt: 0 })).toMatchObject({ sourceAt: 0, sourceFreshness: 'stale' });
  });

  it.each([-1, NaN, Infinity])('treats invalid maximum age %s as unknown', (maxSourceAgeMs) => {
    expect(normalize({ maxSourceAgeMs }).sourceFreshness).toBe('unknown');
  });

  it('leaves times unverified when the supplied clock is invalid', () => {
    expect(normalizeRunReceipt(input, NaN)).toMatchObject({
      runStatus: 'success',
      publicationStatus: 'unknown',
      sourceFreshness: 'unknown',
      sourceAt: null,
      runAt: null,
      publishedAt: null,
    });
  });
});

describe('renderRunReceipt', () => {
  it('renders separate Korean outcome and timestamp rows without mounting', () => {
    const list = renderRunReceipt(normalize({ runStatus: 'partial', publicationEvidence: 'failed' }));
    expect(list.tagName).toBe('DL');
    expect(list.isConnected).toBe(false);
    expect(Array.from(list.querySelectorAll('dt'), (node) => node.textContent)).toEqual([
      '실행 상태', '게시 상태', '자료 최신성', '수집 시각 (UTC)', '실행 시각 (UTC)', '게시 시각 (UTC)',
    ]);
    expect(Array.from(list.querySelectorAll('dd'), (node) => node.textContent)).toEqual([
      '부분 성공', '실패', '최신',
      '1970-01-01T00:00:08.000Z',
      '1970-01-01T00:00:09.000Z',
      '미확인',
    ]);
  });

  it('shows unknown times separately while retaining observed outcomes', () => {
    const list = renderRunReceipt(normalize({
      publicationEvidence: 'blocked',
      sourceAt: null,
      runAt: null,
      publishedAt: null,
    }));
    expect(Array.from(list.querySelectorAll('dd'), (node) => node.textContent)).toEqual([
      '성공', '차단', '미확인', '미확인', '미확인', '미확인',
    ]);
  });
});

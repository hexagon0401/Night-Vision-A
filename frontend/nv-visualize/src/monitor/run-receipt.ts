export type RunStatus = 'success' | 'partial' | 'failed' | 'blocked' | 'unknown';
export type PublicationEvidence = 'success' | 'failed' | 'blocked' | 'unknown';
export type PublicationStatus = 'published' | 'failed' | 'blocked' | 'unknown';
export type SourceFreshness = 'current' | 'stale' | 'unknown';

export interface RunReceiptInput {
  runStatus: RunStatus;
  publicationEvidence: PublicationEvidence;
  sourceAt: number | null;
  runAt: number | null;
  publishedAt: number | null;
  maxSourceAgeMs: number;
}

export interface RunReceipt {
  runStatus: RunStatus;
  publicationStatus: PublicationStatus;
  sourceFreshness: SourceFreshness;
  sourceAt: number | null;
  runAt: number | null;
  publishedAt: number | null;
}

function isEpochMs(value: number | null): value is number {
  return value !== null && Number.isInteger(value) && Number.isFinite(new Date(value).getTime());
}

export function normalizeRunReceipt(input: RunReceiptInput, nowMs: number): RunReceipt {
  const validNow = isEpochMs(nowMs);
  const timestamp = (value: number | null): number | null =>
    validNow && isEpochMs(value) && value <= nowMs ? value : null;

  const sourceAt = timestamp(input.sourceAt);
  const runAt = timestamp(input.runAt);
  const publishedAt = timestamp(input.publishedAt);
  const { publicationEvidence, maxSourceAgeMs } = input;

  let publicationStatus: PublicationStatus = 'unknown';
  if (input.runStatus === 'failed' || input.runStatus === 'blocked') {
    publicationStatus = 'blocked';
  } else if (input.runStatus === 'unknown') {
    publicationStatus = publicationEvidence === 'failed' || publicationEvidence === 'blocked'
      ? publicationEvidence
      : 'unknown';
  } else if (publicationEvidence === 'failed' ||
      (validNow && isEpochMs(input.publishedAt) && input.publishedAt > nowMs) ||
      (runAt !== null && publishedAt !== null && publishedAt < runAt)) {
    publicationStatus = 'failed';
  } else if (publicationEvidence === 'blocked') {
    publicationStatus = 'blocked';
  } else if (publicationEvidence === 'success' && runAt !== null && publishedAt !== null) {
    publicationStatus = 'published';
  }

  let sourceFreshness: SourceFreshness = 'unknown';
  if (sourceAt !== null && Number.isFinite(maxSourceAgeMs) && maxSourceAgeMs >= 0) {
    sourceFreshness = nowMs - sourceAt <= maxSourceAgeMs ? 'current' : 'stale';
  }

  return {
    runStatus: input.runStatus,
    publicationStatus,
    sourceFreshness,
    sourceAt,
    runAt,
    publishedAt: publicationStatus === 'published' ? publishedAt : null,
  };
}

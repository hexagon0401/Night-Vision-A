import { normalizeRunReceipt, type RunReceipt } from './run-receipt';

type StatusObject = Record<string, unknown>;

function isObject(value: unknown): value is StatusObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseStarted(value: unknown): number | null {
  if (typeof value !== 'string') return null;

  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:?\d{2})$/.exec(value);
  if (!match || match[0] !== value) return null;

  const [, yearText, monthText, dayText, hourText, minuteText, secondText, fraction, zone] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);

  if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59) {
    return null;
  }

  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (day < 1 || day > daysInMonth[month - 1]!) return null;

  if (!zone || zone === '-00:00' || zone === '-0000') return null;
  let offset = zone;
  if (zone !== 'Z') {
    const offsetHour = Number(zone.slice(1, 3));
    const offsetMinute = Number(zone.slice(-2));
    if (offsetHour > 23 || offsetMinute > 59) return null;
    offset = `${zone.slice(0, 3)}:${zone.slice(-2)}`;
  }

  const milliseconds = (fraction ?? '').padEnd(3, '0').slice(0, 3);
  const timestamp = Date.parse(`${value.slice(0, 19)}.${milliseconds}${offset}`);
  return Number.isFinite(timestamp) ? timestamp : null;
}

export function statusRunReceipt(payload: unknown, nowMs: number): RunReceipt {
  const runs = isObject(payload) && Array.isArray(payload.runs) ? payload.runs : null;
  const latest: unknown = runs?.[0];
  const run = isObject(latest) ? latest : null;
  const executionStatus = run?.state === 'complete'
    ? 'success'
    : run?.state === 'failed'
      ? 'failed'
      : 'unknown';

  const receipt = normalizeRunReceipt({
    runStatus: executionStatus,
    runAt: parseStarted(run?.started),
    publicationEvidence: 'unknown',
    sourceAt: null,
    publishedAt: null,
    maxSourceAgeMs: Number.NaN,
  }, nowMs);

  // Legacy status exposes no publication evidence, even when execution failed.
  return { ...receipt, publicationStatus: 'unknown', publishedAt: null };
}

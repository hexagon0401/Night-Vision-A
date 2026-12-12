import type { RunReceipt } from './run-receipt';

const runLabels = {
  success: '성공',
  partial: '부분 성공',
  failed: '실패',
  blocked: '차단',
  unknown: '미확인',
};

const publicationLabels = {
  published: '게시 완료',
  failed: '실패',
  blocked: '차단',
  unknown: '미확인',
};

const freshnessLabels = {
  current: '최신',
  stale: '오래됨',
  unknown: '미확인',
};

function formatTime(value: number | null): string {
  return value === null ? '미확인' : new Date(value).toISOString();
}

export function renderRunReceipt(receipt: RunReceipt): HTMLDListElement {
  const list = document.createElement('dl');
  list.lang = 'ko';

  function addRow(label: string, value: string): void {
    const term = document.createElement('dt');
    const description = document.createElement('dd');
    term.textContent = label;
    description.textContent = value;
    list.append(term, description);
  }

  addRow('실행 상태', runLabels[receipt.runStatus]);
  addRow('게시 상태', publicationLabels[receipt.publicationStatus]);
  addRow('자료 최신성', freshnessLabels[receipt.sourceFreshness]);
  addRow('수집 시각 (UTC)', formatTime(receipt.sourceAt));
  addRow('실행 시각 (UTC)', formatTime(receipt.runAt));
  addRow('게시 시각 (UTC)', formatTime(receipt.publishedAt));

  return list;
}

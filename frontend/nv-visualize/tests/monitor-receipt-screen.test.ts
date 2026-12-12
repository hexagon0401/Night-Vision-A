// @vitest-environment jsdom
import { expect, test, vi } from 'vitest';
vi.mock('../src/map/renderer', () => ({ createMap: vi.fn() }));
vi.mock('../src/monitor/ontology/workbench', () => ({ mountOntology: () => ({ dispose() {} }), isMappedLegacyEvent: () => false }));
vi.mock('../src/monitor/layers', () => ({ layerControl: () => () => {} }));
vi.mock('../src/monitor/nearby', () => ({ mountNearby: () => () => {} }));
vi.mock('../src/ui/controls', async (load) => ({ ...await load<typeof import('../src/ui/controls')>(), accountControl: () => () => {}, readSession: async () => ({ user: null }) }));
import { mountMonitor } from '../src/monitor/view';

test.each([
  { scenario: 'synthetic provider present', hasProvider: true },
  { scenario: 'empty providers', hasProvider: false },
])('actual monitor shows execution separately and does not call an extra endpoint for the receipt ($scenario)', async ({ hasProvider }) => {
  const reply = {
    runs_per_day: 12, stale: false, last_success: '2026-12-11T07:00:00Z',
    next_scheduled_at: '2026-12-11T10:00:00Z',
    runs: [{ state: 'failed', started: '2026-12-11T08:00:00Z' }],
    providers: hasProvider ? [{ provider: 'synthetic', created: '2026-12-11T07:00:00Z', metadata: { records: 12 } }] : [],
  };
  const mock = vi.fn(async (path: string) => {
    const url = new URL(path, window.location.href);
    const body = ({
      '/api/v2/status': reply,
      '/api/v2/overview': { countries: [] },
      '/api/v2/cases': { cases: [] },
      '/api/v2/monitor-summary': { result: null },
      '/api/v2/events': { events: [] },
    } as Record<string, unknown>)[url.pathname];
    if (!body) throw new Error('Unexpected request: ' + url.pathname);
    return { ok: true, json: async () => body };
  });
  vi.stubGlobal('fetch', mock);
  const root = document.createElement('div');
  document.body.append(root);
  const dispose = mountMonitor(root, () => ({ update: vi.fn(), focus: vi.fn(), destroy: vi.fn() }));
  try {
    root.querySelector<HTMLButtonElement>('.monitor-notice')!.click();
    await vi.waitFor(() => {
      const receipt = root.querySelector('.monitor-run-receipt')!;
      expect(receipt).not.toBeNull();
      const rows = Array.from(receipt.querySelectorAll('dd'), node => node.textContent);
      expect(rows).toEqual(['실패', '미확인', '미확인', '미확인', '2026-12-11T08:00:00.000Z', '미확인']);
    });
    const panel = root.querySelector('.monitor-panel')!;
    if (hasProvider) {
      expect(panel.textContent).toContain('기존 자료 있음');
    } else {
      const notices = Array.from(panel.querySelectorAll('.inline-notice'), node => node.textContent);
      expect(notices).toContain('기존 자료를 확인할 수 없습니다. 수집 및 연결 상태를 확인하세요.');
      expect(panel.textContent).not.toContain('최초 수집');
    }
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    window.dispatchEvent(new Event('nv:auth-change'));
    await vi.waitFor(() => {
      expect(mock.mock.calls.filter(([path]) => new URL(path, window.location.href).pathname === '/api/v2/overview')).toHaveLength(2);
    });
    const endpoints = mock.mock.calls.map(([path]) => new URL(path, window.location.href).pathname);
    expect(endpoints.filter(path => path === '/api/v2/status')).toHaveLength(1);
    expect(endpoints.filter(path => path === '/api/v2/events')).toHaveLength(2);
    expect(mock.mock.calls.slice(0, 5).map(([path]) => new URL(path, window.location.href).pathname).sort()).toEqual([
      '/api/v2/cases', '/api/v2/events', '/api/v2/monitor-summary', '/api/v2/overview', '/api/v2/status',
    ]);
  } finally {
    dispose();
    root.remove();
    Reflect.deleteProperty(document, 'visibilityState');
    vi.unstubAllGlobals();
  }
});

test('hidden mount stays unverified until an allowed auth-change status read', async () => {
  const reply = {
    runs_per_day: 12, stale: false, last_success: '2026-12-11T07:00:00Z',
    next_scheduled_at: '2026-12-11T10:00:00Z',
    runs: [{ state: 'failed', started: '2026-12-11T08:00:00Z' }],
    providers: [],
  };
  const mock = vi.fn(async (path: string) => {
    const url = new URL(path, window.location.href);
    const body = ({
      '/api/v2/status': reply,
      '/api/v2/overview': { countries: [] },
      '/api/v2/cases': { cases: [] },
      '/api/v2/monitor-summary': { result: null },
      '/api/v2/events': { events: [] },
    } as Record<string, unknown>)[url.pathname];
    if (!body) throw new Error('Unexpected request: ' + url.pathname);
    return { ok: true, json: async () => body };
  });
  const callsTo = (endpoint: string) =>
    mock.mock.calls.filter(([path]) =>
      new URL(path, window.location.href).pathname === endpoint
    );

  vi.stubGlobal('fetch', mock);
  Object.defineProperty(document, 'visibilityState', {
    configurable: true, value: 'hidden',
  });
  const root = document.createElement('div');
  document.body.append(root);
  const dispose = mountMonitor(root, () => ({
    update: vi.fn(), focus: vi.fn(), destroy: vi.fn(),
  }));
  try {
    const notice = root.querySelector<HTMLButtonElement>('.monitor-notice')!;
    expect(notice.textContent).toBe('감시 상태 미확인');

    await vi.waitFor(() => {
      expect(callsTo('/api/v2/overview')).toHaveLength(1);
      expect(callsTo('/api/v2/events')).toHaveLength(1);
    });
    expect(callsTo('/api/v2/status')).toHaveLength(0);
    expect(notice.textContent).toBe('감시 상태 미확인');

    Object.defineProperty(document, 'visibilityState', {
      configurable: true, value: 'visible',
    });
    document.dispatchEvent(new Event('visibilitychange'));
    await Promise.resolve();
    expect(callsTo('/api/v2/status')).toHaveLength(0);
    expect(notice.textContent).toBe('감시 상태 미확인');

    window.dispatchEvent(new Event('nv:auth-change'));
    await vi.waitFor(() => {
      expect(callsTo('/api/v2/status')).toHaveLength(1);
    });

    notice.click();
    await vi.waitFor(() => {
      const receipt = root.querySelector('.monitor-run-receipt')!;
      expect(receipt).not.toBeNull();
      const rows = Array.from(
        receipt.querySelectorAll('dd'), node => node.textContent
      );
      expect(rows).toEqual([
        '실패', '미확인', '미확인', '미확인',
        '2026-12-11T08:00:00.000Z', '미확인',
      ]);
    });
    expect(callsTo('/api/v2/status')).toHaveLength(1);
  } finally {
    dispose();
    root.remove();
    Reflect.deleteProperty(document, 'visibilityState');
    vi.unstubAllGlobals();
  }
});

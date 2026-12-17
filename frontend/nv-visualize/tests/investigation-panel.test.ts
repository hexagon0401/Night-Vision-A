// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { enginePanel } from "../src/monitor/engine-panel";
import report from "../../../examples/investigation/synthetic-report.json";
afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
test("report preview and authenticated apply are distinct user actions, with clear and download compatibility", async () => {
  const mock = vi.fn(async (path: string, options: any) => {
    if (path.includes("/map-apply"))
      return {
        ok: true,
        json: async () => ({
          report_id: report.report_id,
          features: report.map.features,
          publication: { state: "authorized" },
        }),
      };
    return {
      ok: true,
      json: async () =>
        path.includes("/investigate?")
          ? { ...report, schema_version: "nv-investigation/2.0" }
          : report,
    };
  });
  vi.stubGlobal("fetch", mock);
  const host = document.createElement("section");
  document.body.append(host);
  const apply = vi.fn(),
    preview = vi.fn();
  const dispose = enginePanel(host, "event:synthetic", apply, preview);
  const button = (name: string) =>
    Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(
      (b) => b.textContent === name,
    )!;
  try {
    await vi.waitFor(() =>
      expect(button("보고서 만들기").disabled).toBe(false),
    );
    expect(mock).toHaveBeenCalledTimes(1);
    expect(apply).not.toHaveBeenCalled();
    button("보고서 만들기").click();
    await vi.waitFor(() =>
      expect(button("지도 미리보기").disabled).toBe(false),
    );
    expect(JSON.parse(mock.mock.calls[1][1].body)).toEqual({
      event_id: "event:synthetic",
      analyze: false,
      deep: false,
    });
    button("지도 미리보기").click();
    expect(preview.mock.calls.at(-1)![0][0].properties.preview).toBe(true);
    expect(apply).not.toHaveBeenCalled();
    button("지도에 적용").click();
    await vi.waitFor(() => expect(apply).toHaveBeenCalledTimes(1));
    expect(mock.mock.calls.at(-1)![0]).toContain("/map-apply");
    expect(apply.mock.calls[0][1]).toBe(report.report_id);
    button("적용 취소").click();
    expect(apply.mock.calls.at(-1)![0]).toEqual([]);
  } finally {
    dispose();
  }
});
test("login failure keeps deterministic evidence and never applies the map", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string) =>
      path.includes("/investigate?")
        ? {
            ok: true,
            json: async () => ({
              ...report,
              schema_version: "nv-investigation/2.0",
            }),
          }
        : { ok: false, status: 401 },
    ),
  );
  const host = document.createElement("section");
  document.body.append(host);
  const apply = vi.fn();
  const dispose = enginePanel(host, "event:synthetic", apply);
  try {
    await vi.waitFor(() =>
      expect(host.textContent).toContain("기존 근거 조회됨"),
    );
    Array.from(host.querySelectorAll<HTMLButtonElement>("button"))
      .find((b) => b.textContent === "NIM 분석")!
      .click();
    await vi.waitFor(() =>
      expect(host.textContent).toContain("허용 계정으로 로그인"),
    );
    expect(apply).not.toHaveBeenCalled();
    expect(host.textContent).toContain("비교 기준선 미확인");
  } finally {
    dispose();
  }
});

test("a deep action continues six bounded HTTP stages sequentially without repeating earlier roles", async () => {
  let completed = 0,
    inFlight = 0,
    maxInFlight = 0;
  const fetcher = vi.fn(async (path: string) => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await Promise.resolve();
    inFlight--;
    if (path.includes("/investigate?"))
      return {
        ok: true,
        json: async () => ({
          ...report,
          schema_version: "nv-investigation/2.0",
        }),
      };
    completed++;
    return {
      ok: true,
      json: async () => ({
        ...report,
        continuation: {
          job_id: "investigation-job:" + "a".repeat(64),
          state: completed === 6 ? "complete" : "partial",
          completed_steps: completed,
          total_steps: 6,
          stop_reason: completed === 6 ? null : "batch_pending",
        },
      }),
    };
  });
  vi.stubGlobal("fetch", fetcher);
  const host = document.createElement("section");
  document.body.append(host);
  const dispose = enginePanel(host, "event:synthetic");
  try {
    await vi.waitFor(() =>
      expect(host.textContent).toContain("기존 근거 조회됨"),
    );
    Array.from(host.querySelectorAll<HTMLButtonElement>("button"))
      .find((button) => button.textContent === "심층 분석 · 3회")!
      .click();
    await vi.waitFor(() => expect(completed).toBe(6));
    await vi.waitFor(() =>
      expect(host.getAttribute("aria-busy")).not.toBe("true"),
    );
    expect(maxInFlight).toBe(1);
    expect(fetcher).toHaveBeenCalledTimes(7);
    expect(
      fetcher.mock.calls.filter(([path]) => path.endsWith("/resume")),
    ).toHaveLength(5);
  } finally {
    dispose();
  }
});

test.each(["quota", "no-progress"])(
  "bounded continuation stops on %s and retains the saved job",
  async (failure) => {
    let requests = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (path: string) => {
        if (path.includes("/investigate?"))
          return {
            ok: true,
            json: async () => ({
              ...report,
              schema_version: "nv-investigation/2.0",
            }),
          };
        requests++;
        return {
          ok: true,
          json: async () => ({
            ...report,
            continuation: {
              job_id: "investigation-job:" + "a".repeat(64),
              state: "partial",
              completed_steps: 1,
              total_steps: 6,
              stop_reason:
                requests === 1 || failure === "no-progress"
                  ? "batch_pending"
                  : "ai_daily_budget_exhausted",
            },
          }),
        };
      }),
    );
    const host = document.createElement("section");
    document.body.append(host);
    const dispose = enginePanel(host, "event:synthetic");
    try {
      await vi.waitFor(() =>
        expect(host.textContent).toContain("기존 근거 조회됨"),
      );
      Array.from(host.querySelectorAll<HTMLButtonElement>("button"))
        .find((button) => button.textContent === "심층 분석 · 3회")!
        .click();
      await vi.waitFor(() =>
        expect(host.textContent).toContain(
          failure === "quota"
            ? "부분 보고서 저장됨"
            : "분석 단계가 진행되지 않아",
        ),
      );
      expect(requests).toBe(2);
      expect(
        Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(
          (button) => button.textContent === "저장된 분석 재개",
        )!.hidden,
      ).toBe(false);
    } finally {
      dispose();
    }
  },
);

test("critical verdict is visible before a withheld draft and a shared model is disclosed", async () => {
  const source = report.source_ledger[0].source_id;
  const draft = {
    ...report,
    ai: {
      analysis_format: "nv-layers/1",
      review_outcome: "null_result",
      shared_review_model: true,
      result: {
        sections: Object.fromEntries(
          ["PLANNER", "L0", "L1", "L2", "L2.5", "L3", "L4", "RETRO"].map(
            (k) => [k, "draft " + k],
          ),
        ),
      },
      iterations: [
        {
          role: "critic",
          model: "same",
          state: "validated",
          round: 1,
          result: { critique: "Missing observations [S:" + source + "]" },
        },
      ],
    },
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, json: async () => draft })),
  );
  const host = document.createElement("div");
  const dispose = enginePanel(host, "synthetic");
  try {
    await vi.waitFor(() =>
      expect(host.textContent).toContain("근거 부족 · 결론 보류"),
    );
    expect(host.textContent).toContain("Missing observations [1]");
    expect(host.textContent).toContain("같은 모델");
    expect(
      host.querySelector<HTMLDetailsElement>("details.signal-entry")
        ?.textContent,
    ).toContain("draft L4");
    expect(
      host.querySelector<HTMLDetailsElement>("details.signal-entry")?.open,
    ).toBe(false);
  } finally {
    dispose();
  }
});

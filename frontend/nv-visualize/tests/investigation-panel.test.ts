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

import { signalIndex, signalView, type SignalMap } from "./signal";
import {
  previewInvestigation,
  type InvestigationPreview,
} from "../../../../shared/investigation-report.mjs";
import type { Feature, Geometry } from "geojson";
const node = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text = "",
  cls = "",
) => {
  const element = document.createElement(tag);
  element.textContent = text;
  element.className = cls;
  return element;
};
const issueLabels: Record<string, string> = {
  baseline_unavailable: "비교 기준선 미확인",
  source_text_unverified: "원문·독립성 검토 필요",
  unsupported_map_geometry: "관측과 일치하지 않는 위치",
  invalid_map_feature: "지도 항목 검증 실패",
};
let panelSequence = 0;
export function enginePanel(
  host: HTMLElement,
  eventId: string,
  applyMap: (
    features: Feature<Geometry>[],
    reportId: string | null,
    report?: any,
  ) => void = () => {},
  previewMap: (features: Feature<Geometry>[], report?: any) => void = () => {},
  signalMap?: SignalMap,
) {
  const abort = new AbortController();
  let disposed = false;
  let result: any = null;
  let preview: InvestigationPreview | null = null;
  let busy = false;
  let appliedReport: string | null = null;
  const root = node("section", "", "nv-engine-panel");
  root.setAttribute("aria-label", "NV 조사");
  const status = node("p", "기존 근거를 확인하고 있습니다.", "engine-state");
  status.setAttribute("role", "status");
  const tabs = node("div", "", "investigation-tabs");
  tabs.setAttribute("aria-label", "조사 단계");
  tabs.setAttribute("role", "tablist");
  const content = node("div", "", "investigation-content");
  content.id = "nv-signals-" + ++panelSequence;
  content.setAttribute("role", "tabpanel");
  content.tabIndex = 0;
  function resetSignals() {
    signalMap?.highlight([]);
    content
      .querySelectorAll(".nv-signal")
      .forEach((section) => section.dispatchEvent(new Event("refresh")));
  }
  signalMap?.changes.addEventListener("change", resetSignals, {
    signal: abort.signal,
  });
  const actions = node("div", "", "event-actions");
  const create = node("button", "보고서 만들기");
  const analyze = node("button", "NIM 분석");
  const deep = node("button", "심층 분석 · 3회");
  const resume = node("button", "저장된 분석 재개");
  const recover = node("button", "저장된 분석 찾기");
  let savedJobId: string | null = null;
  const download = node("button", "JSON 저장");
  const mapPreview = node("button", "지도 미리보기");
  const apply = node("button", "지도에 적용");
  const clear = node("button", "적용 취소");
  const stopLabels: Record<string, string> = {
    batch_pending: "다음 역할 실행 대기",
    ai_daily_budget_exhausted: "오늘의 AI 한도 소진",
    ai_review_budget_exhausted: "오늘의 반증 검토 한도 소진",
    nim_not_enabled: "NIM 연결·활성화 확인 필요",
    nim_quota_or_model_unavailable: "모델 접근 또는 무료 한도 확인 필요",
    ai_uncited_assessment: "핵심 판단에 연결된 출처가 없어 보류",
    ai_incomplete_revision: "가설 또는 반증 조건 누락",
    ai_evidence_budget: "입력 자료 크기 제한",
    analysis_unavailable: "분석 연결 확인 필요",
  };
  const previewHost = node("div", "", "report-preview");
  previewHost.setAttribute("aria-live", "polite");
  let active = "candidates";
  const tabNames = [
    ["candidates", "이상징후"],
    ["evidence", "근거"],
    ["report", "보고서·지도"],
  ];
  for (const [key, title] of tabNames) {
    const button = node("button", title);
    button.setAttribute("role", "tab");
    button.onclick = () => {
      active = key;
      render();
    };
    button.id = content.id + "-" + key;
    button.setAttribute("aria-controls", content.id);
    button.dataset.tab = key;
    tabs.append(button);
  }
  tabs.addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const buttons = Array.from(tabs.querySelectorAll("button"));
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? 2
          : (index + (event.key === "ArrowLeft" ? 2 : 1)) % 3;
    buttons[next].click();
    buttons[next].focus();
  });
  root.append(
    node("h3", "NV 조사"),
    status,
    tabs,
    content,
    actions,
    previewHost,
  );
  const advanced = node("details");
  const modes = node("div", "", "event-actions");
  modes.append(analyze, deep);
  root.insertBefore(modes, tabs);
  modes.append(
    node(
      "small",
      "분석·반증 1회 또는 심층 3회 · 저장된 근거만 사용합니다. 심층은 하루 한 건입니다.",
    ),
  );
  advanced.append(node("summary", "저장된 분석·추가 옵션"), recover, resume);
  actions.append(create, download, mapPreview, apply, clear);
  root.append(advanced);
  host.append(root);
  function controls() {
    create.disabled = analyze.disabled = deep.disabled = busy;
    resume.hidden =
      !savedJobId &&
      (!result?.continuation || result.continuation.state === "complete");
    resume.disabled = busy;
    const hasReport = result?.schema_version === "nv-investigation/2.1";
    if (hasReport && !advanced.contains(create)) {
      advanced.append(create);
      create.textContent = "새 보고서 만들기";
    }
    mapPreview.hidden = !hasReport;
    apply.hidden = !preview;
    clear.hidden = !appliedReport;
    download.hidden = !result;
    recover.disabled = busy;
    download.disabled = busy || !result;
    mapPreview.disabled =
      busy || result?.schema_version !== "nv-investigation/2.1";
    apply.disabled =
      busy ||
      !preview ||
      preview.validation.state !== "validated" ||
      !preview.features.length;
    clear.disabled = !appliedReport;
    root.setAttribute("aria-busy", String(busy));
  }
  function section(title: string, texts: string[]) {
    const section = node("section", "", "engine-section");
    section.append(node("h4", title));
    for (const text of texts) section.append(node("p", text));
    content.append(section);
  }
  function showAssessment() {
    const ai = result.ai;
    const steps = ai.iterations ?? [];
    const outcome = ai.review_outcome;
    const accepted = outcome === "reviewed";
    const titles: Record<string, string> = {
      reviewed: "반증 검토 통과 · 독립 검증 별도",
      revision_required: "수정 필요 · 결론 보류",
      null_result: "근거 부족 · 결론 보류",
      incomplete: "반증 검토 미완료",
    };
    const sources = new Map<string, number>(
      result.source_ledger.map((s: any, i: number) => [s.source_id, i + 1]),
    );
    const refs = new Set<string>();
    const cite = (text: string) =>
      text.replace(/\[S:([^\]]+)\]/g, (_, id) => {
        refs.add(id);
        return "[" + (sources.get(id) ?? "?") + "]";
      });
    const last = steps.at(-1);
    const critique =
      last?.role === "critic" && last.state === "validated"
        ? last.result.critique
        : null;
    const headline = accepted
      ? ai.result.sections.L4
      : (critique ??
        "최종 검토가 확인되지 않아 분석 초안을 구분해 표시합니다.");
    section(titles[outcome] ?? "이전 분석 · 판정 미확인", [
      cite(headline),
      ...(ai.shared_review_model
        ? ["분석과 반증에 같은 모델을 사용했습니다."]
        : []),
    ]);
    if (accepted && critique) section("반증 검토", [cite(critique)]);
    section("한계와 추가 확인 조건", [cite(ai.result.sections.RETRO)]);
    const phases = node("details", "", "signal-entry");
    phases.append(
      node("summary", accepted ? "분석 레이어" : "분석 초안 · 확정 전"),
    );
    for (const key of [
      "PLANNER",
      "L0",
      "L1",
      "L2",
      "L2.5",
      "L3",
      ...(accepted ? [] : ["L4"]),
    ])
      phases.append(node("h4", key), node("p", cite(ai.result.sections[key])));
    content.append(phases);
    const history = node("details", "", "signal-entry");
    history.append(node("summary", "회차별 가설 수정과 반증"));
    for (const step of steps) {
      if (step.state !== "validated") continue;
      history.append(
        node(
          "h4",
          step.round +
            "회 · " +
            (step.role === "analyst" ? "분석" : "반증") +
            " · " +
            step.model,
        ),
      );
      const text =
        step.role === "analyst" ? step.result?.changes : step.result?.critique;
      if (typeof text === "string") history.append(node("p", cite(text)));
      for (const h of step.result?.hypotheses ?? [])
        history.append(
          node("p", cite(h.claim)),
          node("small", "반증 조건 · " + cite(h.falsifier)),
        );
    }
    content.append(history);
    const ledger = node("details", "", "signal-entry");
    ledger.append(node("summary", "인용 출처 " + refs.size + "건"));
    for (const id of refs) {
      const index = sources.get(id);
      if (!index) continue;
      const source = result.source_ledger[index - 1];
      ledger.append(
        node(
          "p",
          "[" +
            index +
            "] " +
            (source.publisher ?? "발행처 미확인") +
            " · " +
            (source.catalog_title ?? id),
        ),
      );
    }
    content.append(ledger);
  }
  function render() {
    signalMap?.highlight([]);
    content.setAttribute("aria-labelledby", content.id + "-" + active);
    content.replaceChildren();
    for (const button of Array.from(tabs.querySelectorAll("button"))) {
      const selected = button.dataset.tab === active;
      button.setAttribute("aria-selected", String(selected));
      button.tabIndex = selected ? 0 : -1;
    }
    controls();
    if (!result) return;
    modes.hidden = active !== "candidates";
    if (active === "candidates") {
      const candidates = result.detector?.candidates ?? [];
      section("탐지 결과", [
        result.detector?.state === "published_python_engine"
          ? `${candidates.length}개 후보 · 국가 시계열`
          : "비교 기준선 미확인",
      ]);
      const lookup = signalIndex(result.detector);
      const entries = candidates.slice(-20).reverse();
      for (const [i, candidate] of entries.entries()) {
        const signal =
          result.detector.state === "published_python_engine"
            ? lookup(candidate)
            : null;
        const item = node("details", "", "signal-entry");
        item.open = i === 0;
        const label = signal
          ? signal.date + " · " + signal.label
          : (candidate.detector ?? "탐지 방법 미확인");
        item.append(node("summary", label));
        if (signal)
          item.append(signalView(signal, result.charter?.geography, signalMap));
        const audit = node("details", "", "signal-audit");
        audit.append(
          node(
            "summary",
            "탐지 근거 · " + (candidate.detector ?? "방법 미확인"),
          ),
          node("p", candidate.baseline_description ?? "기준선 설명 미확인"),
          node(
            "p",
            `${candidate.window_start_utc ?? "기간 미확인"} → ${candidate.window_end_utc ?? "미확인"}`,
          ),
          node("p", `점수 ${candidate.score ?? "미확인"} · 위험 확률 미보정`),
        );
        item.append(audit);
        content.append(item);
      }
      if (!candidates.length)
        section("검토 범위", [
          "현재 결과에 후보가 없습니다. 자료 범위와 누락을 확인하세요.",
        ]);
      if (
        result.ai?.analysis_format === "nv-layers/1" &&
        result.ai.result?.sections
      ) {
        showAssessment();
      } else if (result.ai?.result)
        for (const [key, title] of [
          ["summary", "해석"],
          ["alternatives", "대안"],
          ["counterevidence", "반증"],
          ["unknowns", "미확인"],
        ])
          section(
            title,
            (result.ai.result[key] ?? []).map(
              (item: any) => `${item.text} · ${item.source_ids.join(", ")}`,
            ),
          );
      for (const hypothesis of result.ai?.review_outcome &&
      result.ai.review_outcome !== "reviewed"
        ? []
        : (result.hypotheses ?? []))
        section(hypothesis.id, [
          hypothesis.statement,
          hypothesis.falsifier,
          "검토 상태 " + hypothesis.status,
        ]);
    } else if (active === "evidence") {
      for (const claim of result.claims ?? [])
        section("주장 · " + claim.status, [
          claim.statement,
          "출처 " + (claim.source_ids ?? []).join(", "),
        ]);
      const sources = node("section", "", "engine-sources");
      sources.append(node("h4", "출처"));
      for (const source of result.source_ledger ?? []) {
        try {
          const url = new URL(source.url);
          if (url.protocol !== "https:" || url.username || url.password)
            continue;
          const link = node("a", source.publisher + " · " + source.source_id);
          link.href = url.href;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          sources.append(
            link,
            node(
              "small",
              source.quote_span
                ? "인용 구간 있음 · 독립 검증 별도"
                : "원문 인용·독립성 미확인",
            ),
          );
        } catch {
          /* Invalid source links never become clickable. */
        }
      }
      content.append(sources);
    } else {
      if (
        result.ai?.analysis_format === "nv-layers/1" &&
        result.ai.result?.sections
      )
        showAssessment();
      section("형식화 보고서", [
        result.report_id
          ? "JSON 2.1 · 구조와 출처 참조 검증됨"
          : "보고서를 만들면 검증된 JSON과 지도 미리보기를 사용할 수 있습니다.",
        "지도 반영은 미리보기 후 직접 적용합니다.",
      ]);
      for (const issue of result.validation?.issues ?? [])
        section(issue.state === "blocked" ? "차단" : "추가 검토", [
          issueLabels[issue.code] ?? issue.code,
        ]);
      if (result.execution?.completed_at_utc)
        section("보고서 시각", [
          new Date(result.execution.completed_at_utc).toLocaleString("ko-KR", {
            timeZone: "Asia/Seoul",
          }) + " KST",
        ]);
      if (result.ai?.input_scope)
        section("AI 검토 범위", [
          `${result.ai.input_scope.candidate_ids.length}개 선택 후보 · ${result.ai.input_scope.source_ids.length}개 출처. 전체 후보 검토는 별도입니다.`,
        ]);
      const details = node("details");
      details.append(node("summary", "실제 실행과 미실행 모듈"));
      for (const module of result.module_results ?? [])
        details.append(
          node(
            "p",
            `${module.module.replace("nv2-", "")} · ${module.status === "blocked" ? "미실행 · 필수 자료 부족" : module.status === "partial" ? "부분 처리" : "어댑터 처리 완료"}`,
          ),
        );
      if (result.report_id) {
        const identity = node("details");
        identity.append(
          node("summary", "보고서 식별자"),
          node("code", result.report_id),
        );
        content.append(identity);
      }
      for (const step of result.ai?.iterations ?? [])
        details.append(
          node(
            "p",
            `${step.round}회 · ${step.role === "analyst" ? "분석" : "반증"} · ${step.state} · ${step.model ?? "모델 미확인"} · 사용량 ${JSON.stringify(step.usage ?? null)}`,
          ),
        );
      content.append(details);
      if (result.continuation)
        section("분석 진행", [
          `${result.continuation.completed_steps}/${result.continuation.total_steps}단계`,
          result.continuation.stop_reason
            ? (stopLabels[result.continuation.stop_reason] ??
              "분석 중단 · 실행 기록 확인 필요")
            : "예정된 단계 완료",
        ]);

      section("실행 범위", [
        "서버 어댑터 실행 · 외부 15개 플러그인 원격 실행 미연결",
        "모델의 동의와 출처의 독립성은 별도로 검토합니다.",
      ]);
      if (result.execution?.ai?.state === "unavailable")
        section("AI 중단", ["기존 근거와 통계 결과를 유지했습니다."]);
    }
  }
  async function request(path: string, body?: unknown) {
    const response = await fetch(path, {
      signal: abort.signal,
      credentials: "same-origin",
      ...(body === undefined
        ? {}
        : {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }),
    });
    if (!response.ok)
      throw Error(
        [401, 403].includes(response.status)
          ? "허용 계정으로 로그인한 뒤 사용할 수 있습니다."
          : response.status === 429
            ? "사용 한도에 도달했습니다. 기존 결과를 유지합니다."
            : "요청을 완료하지 못했습니다. 기존 결과를 유지합니다.",
      );
    return response.json();
  }
  async function run(operation: () => Promise<void>, message: string) {
    if (busy || disposed) return;
    busy = true;
    status.textContent = message;
    controls();
    try {
      await operation();
    } catch (error) {
      if (!disposed) status.textContent = (error as Error).message;
    } finally {
      busy = false;
      if (!disposed) controls();
    }
  }
  async function continueBatches(initial: any) {
    let next = initial;
    let batches = 0;
    while (!disposed) {
      result = next;
      preview = null;
      previewMap([]);
      previewHost.replaceChildren();
      active = "report";
      render();
      if (next.continuation?.stop_reason !== "batch_pending") return next;
      status.textContent = `분석 ${next.continuation.completed_steps}/${next.continuation.total_steps}단계 저장 · 다음 역할 실행 중`;
      if (++batches > 6)
        throw Error("자동 재개 한도에 도달했습니다. 저장된 분석을 확인하세요.");
      const following = await request(
        "/api/v2/engine/report-jobs/" +
          encodeURIComponent(next.continuation.job_id) +
          "/resume",
        {},
      );
      if (
        following.continuation?.job_id !== next.continuation.job_id ||
        (following.continuation?.stop_reason === "batch_pending" &&
          !(
            following.continuation.completed_steps >
            next.continuation.completed_steps
          ))
      )
        throw Error("분석 단계가 진행되지 않아 자동 재개를 멈췄습니다.");
      next = following;
    }
    return next;
  }
  async function createReport(ai: boolean, deep = false) {
    const initial = await request("/api/v2/engine/reports", {
      event_id: eventId,
      analyze: ai,
      deep,
    });
    const next = await continueBatches(initial);
    if (disposed) return;
    result = next;
    preview = null;
    previewMap([]);
    previewHost.replaceChildren();
    active = "report";
    status.textContent =
      next.continuation?.state === "partial"
        ? "부분 보고서 저장됨 · 중단 사유와 실행 기록을 확인하세요."
        : ai && next.ai?.state !== "available"
          ? "보고서 준비됨 · AI 결과는 보류 또는 사용 불가"
          : "보고서 준비됨 · 지도 미적용";
    render();
  }
  create.onclick = () =>
    void run(() => createReport(false), "보고서를 구성하고 있습니다.");
  const surface = host.closest(".monitor-evidence");
  const hidden = () => {
    resetSignals();
    preview = null;
    previewMap([]);
    previewHost.replaceChildren();
    controls();
  };
  surface?.addEventListener("nv:surface-hidden", hidden);
  analyze.onclick = () =>
    void run(() => createReport(true), "NIM 분석 중 · 기존 결과를 유지합니다.");
  deep.onclick = () =>
    void run(
      () => createReport(true, true),
      "분석·반증 3회 진행 중 · 완료 단계는 저장됩니다.",
    );
  recover.onclick = () =>
    void run(async () => {
      const response = await request(
        "/api/v2/engine/report-jobs?event=" + encodeURIComponent(eventId),
      );
      if (disposed) return;
      savedJobId = response.job?.job_id ?? null;
      status.textContent = savedJobId
        ? "저장된 분석을 찾았습니다. 재개하면 완료된 단계를 재사용합니다."
        : "저장된 분석이 없습니다.";
    }, "저장된 실행 기록을 확인하고 있습니다.");
  resume.onclick = () =>
    void run(async () => {
      const initial = await request(
        "/api/v2/engine/report-jobs/" +
          encodeURIComponent(savedJobId ?? result.continuation.job_id) +
          "/resume",
        {},
      );
      const next = await continueBatches(initial);
      if (disposed) return;
      savedJobId = null;
      result = next;
      preview = null;
      previewMap([]);
      previewHost.replaceChildren();
      status.textContent =
        next.continuation.state === "complete"
          ? "반복 분석 완료 · 독립 검증 별도"
          : "부분 결과 저장 · 한도와 중단 사유를 확인하세요.";
      render();
    }, "저장된 단계부터 재개하고 있습니다.");
  mapPreview.onclick = () => {
    if (!result) return;
    preview = previewInvestigation(result);
    previewMap(
      preview.features.map((feature) => ({
        ...feature,
        properties: { ...feature.properties, preview: true },
      })),
      result,
    );
    previewHost.replaceChildren(
      node("strong", `미리보기 ${preview.features.length}개`),
      node(
        "p",
        preview.validation.state === "validated"
          ? preview.features.length
            ? "근거에 연결된 지도 항목입니다. 적용하면 현재 지도에 표시됩니다."
            : "표시할 관측 위치가 없습니다. 위치를 임의로 추가하지 않습니다."
          : "보고서 검증 실패 · 지도 반영 차단",
      ),
    );
    controls();
  };
  apply.onclick = () =>
    void run(async () => {
      const next = await request(
        "/api/v2/engine/reports/" +
          encodeURIComponent(result.report_id) +
          "/map-apply",
        {},
      );
      if (disposed) return;
      applyMap(next.features, next.report_id, result);
      previewMap([]);
      appliedReport = next.report_id;
      status.textContent = "현재 지도에 적용됨 · 새로고침 시 해제";
    }, "지도 적용 권한과 보고서를 확인하고 있습니다.");
  clear.onclick = () => {
    applyMap([], appliedReport);
    appliedReport = null;
    status.textContent = "지도 적용 취소됨 · 보고서 보존";
    controls();
  };
  download.onclick = () => {
    if (!result) return;
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(result, null, 2)], { type: "application/json" }),
    );
    const link = node("a");
    link.href = url;
    link.download = "NV-investigation.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  render();
  void run(async () => {
    const data = await request(
      "/api/v2/engine/investigate?event=" + encodeURIComponent(eventId),
    );
    if (!disposed) {
      result = data;
      status.textContent = "기존 근거 조회됨 · 보고서 미생성";
      render();
    }
  }, "근거를 확인하고 있습니다.");
  return () => {
    disposed = true;
    signalMap?.highlight([]);
    surface?.removeEventListener("nv:surface-hidden", hidden);
    previewMap([]);
    abort.abort();
    root.remove();
  };
}

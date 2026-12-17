import type { EventRecord } from "./events";

export interface SignalMap {
  records: () => EventRecord[];
  changes: EventTarget;
  highlight: (rows: EventRecord[]) => void;
}

const metrics = {
  reported_conflict_events: ["보고 사건", "건"],
  reported_fatalities_best: ["사망자 최적 추정", "명"],
} as const;

interface Sample {
  observation_id: string;
  metric: keyof typeof metrics;
  observed_at_utc: string;
  entity_id: string;
  unit: string;
  value: number | null;
}

function day(value: string) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d\d-\d\dT00:00:00(?:\.0+)?(?:Z|\+00:00)$/.test(value)
  )
    return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) &&
    date.toISOString().startsWith(value.slice(0, 10))
    ? value.slice(0, 10)
    : null;
}

export function signalIndex(detector: any) {
  const index = new Map<string, Sample | null>();
  for (const row of detector?.observations ?? []) {
    if (row?.observation_id)
      index.set(row.observation_id, index.has(row.observation_id) ? null : row);
  }
  return (candidate: any) => {
    if (
      !["median-mad", "cusum"].includes(candidate.detector) ||
      !Array.isArray(candidate.observation_ids)
    )
      return null;
    const rows: Sample[] = [];
    for (const id of candidate.observation_ids) {
      const row = index.get(id);
      if (
        !row ||
        !day(row.observed_at_utc) ||
        !row.entity_id ||
        !Object.hasOwn(metrics, row.metric) ||
        row.value == null ||
        !Number.isFinite(row.value) ||
        row.value < 0
      )
        return null;
      if (
        rows.length &&
        (row.metric !== rows[0].metric ||
          row.entity_id !== rows[0].entity_id ||
          row.unit !== rows[0].unit ||
          Date.parse(row.observed_at_utc) <=
            Date.parse(rows.at(-1)!.observed_at_utc))
      )
        return null;
      rows.push(row);
    }
    if (
      rows.length < 2 ||
      day(rows[0].observed_at_utc) !== day(candidate.window_start_utc) ||
      day(rows.at(-1)!.observed_at_utc) !== day(candidate.window_end_utc)
    )
      return null;
    const sorted = rows
      .slice(0, -1)
      .map((r) => r.value!)
      .sort((a, b) => a - b);
    const median =
      (sorted[Math.floor((sorted.length - 1) / 2)] +
        sorted[Math.floor(sorted.length / 2)]) /
      2;
    const current = rows.at(-1)!;
    const [label, unit] = metrics[current.metric];
    return {
      rows,
      label,
      unit,
      median,
      value: current.value!,
      date: day(current.observed_at_utc)!,
    };
  };
}

export function matchingEvents(
  records: EventRecord[],
  country: string,
  date: string,
) {
  return records.filter(
    (r) =>
      country &&
      r.country === country &&
      r.kind === "ucdp" &&
      r.day === date &&
      r.precision === 1 &&
      r.lat != null &&
      r.lon != null &&
      Math.abs(r.lat) <= 85 &&
      Math.abs(r.lon) <= 180,
  );
}

export function signalView(
  signal: NonNullable<ReturnType<ReturnType<typeof signalIndex>>>,
  country: string,
  map?: SignalMap,
) {
  const { rows, label, unit, median, value, date } = signal;
  const block = document.createElement("section");
  block.className = "nv-signal";
  const title = document.createElement("h4");
  title.textContent = [country, date, label].filter(Boolean).join(" · ");
  const number = document.createElement("strong");
  number.textContent = value.toLocaleString("ko-KR") + unit;
  const comparison = document.createElement("span");
  const delta = value - median;
  comparison.textContent = `이전 ${rows.length - 1}회 중앙값 ${median}${unit} · ${delta > 0 ? "+" : ""}${delta}${unit}`;
  const chart = document.createElement("div");
  chart.className = "signal-bars";
  chart.setAttribute("aria-hidden", "true");
  const peak = Math.max(1, ...rows.map((r) => r.value!));
  const first = Date.parse(rows[0].observed_at_utc);
  const days =
    (Date.parse(rows.at(-1)!.observed_at_utc) - first) / 86400000 + 1;
  const table = document.createElement("details");
  const summary = document.createElement("summary");
  summary.textContent = "일별 관측값 · 빈칸은 자료 없음";
  table.append(summary);
  for (const r of rows) {
    const bar = document.createElement("i");
    bar.style.left =
      (100 * ((Date.parse(r.observed_at_utc) - first) / 86400000)) / days + "%";
    bar.style.width = 90 / days + "%";
    bar.style.height = (100 * r.value!) / peak + "%";
    chart.append(bar);
    const line = document.createElement("div");
    line.textContent = day(r.observed_at_utc) + "　" + r.value + unit;
    table.append(line);
  }
  const axis = document.createElement("div");
  axis.className = "signal-axis";
  for (const dateLabel of [day(rows[0].observed_at_utc), date]) {
    const tick = document.createElement("span");
    tick.textContent = dateLabel;
    axis.append(tick);
  }
  block.append(title, number, comparison, chart, axis, table);
  if (map && country) {
    let matches: EventRecord[] = [];
    const note = document.createElement("small");
    note.textContent =
      "현재 목록에서 같은 국가·시작일의 정밀 위치만 비교합니다. 원인 관계는 미확인입니다.";
    const toggle = document.createElement("button");
    toggle.type = "button";
    const list = document.createElement("details");
    const heading = document.createElement("summary");
    heading.textContent = "지도에 표시할 사건";
    list.append(heading);
    const populate = () => {
      list.replaceChildren(heading);
      if (!list.open) return;
      for (const record of matches) {
        const item = document.createElement("p");
        item.textContent = [
          record.title,
          record.id,
          record.lat + "°, " + record.lon + "°",
        ].join(" · ");
        list.append(item);
      }
    };
    list.ontoggle = populate;
    const refresh = () => {
      matches = matchingEvents(map.records(), country, date);
      toggle.textContent = matches.length
        ? `지도에서 ${matches.length}건 강조`
        : "표시할 정밀 위치 없음";
      list.hidden = !matches.length;
      populate();
      toggle.disabled = !matches.length;
      toggle.setAttribute("aria-pressed", "false");
    };
    refresh();
    block.addEventListener("refresh", refresh);
    toggle.onclick = () => {
      const on = toggle.getAttribute("aria-pressed") !== "true";
      block.parentElement
        ?.querySelectorAll(".nv-signal button")
        .forEach((b) => b.setAttribute("aria-pressed", "false"));
      toggle.setAttribute("aria-pressed", String(on));
      map.highlight(on ? matches : []);
    };
    block.append(toggle, note, list);
  }
  return block;
}

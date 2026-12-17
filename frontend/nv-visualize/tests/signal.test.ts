// @vitest-environment jsdom
import { expect, test } from "vitest";
import { signalIndex, matchingEvents, signalView } from "../src/monitor/signal";
import type { EventRecord } from "../src/monitor/events";

const observations = [0, 2, 4, 12].map((value, i) => ({
  observation_id: String(i),
  entity_id: "country",
  metric: "reported_conflict_events",
  observed_at_utc: "2026-01-0" + [1, 2, 4, 5][i] + "T00:00:00Z",
  unit: "events/day",
  value,
}));
const candidate = {
  detector: "cusum",
  observation_ids: ["0", "1", "2", "3"],
  window_start_utc: observations[0].observed_at_utc,
  window_end_utc: observations[3].observed_at_utc,
};

test("prior median excludes the target and the chart preserves missing days and zero", () => {
  const signal = signalIndex({ observations })(candidate)!;
  expect(signal.median).toBe(2);
  const view = signalView(signal, "test");
  expect(view.textContent).toContain("2026-01-01　0건");
  const bars = view.querySelectorAll("i");
  expect(bars.length).toBe(4);
  expect(bars[2].style.left).toBe("60%");
});
test("ambiguous or incomplete comparisons have no visual projection", () => {
  for (const bad of [
    { value: null },
    { value: NaN },
    { metric: "other" },
    { entity_id: "other" },
    { unit: "other" },
    { observed_at_utc: "2026-01-01T00:00:00Z" },
  ]) {
    const rows = observations.map((r, i) => (i === 1 ? { ...r, ...bad } : r));
    expect(signalIndex({ observations: rows })(candidate)).toBeNull();
  }
  expect(
    signalIndex({ observations: [...observations, observations[0]] })(
      candidate,
    ),
  ).toBeNull();
  expect(
    signalIndex({ observations })({
      ...candidate,
      window_end_utc: "2026-01-06T00:00:00Z",
    }),
  ).toBeNull();
});
test("map comparison respects start day, country, source and point precision", () => {
  const row = {
    country: "test",
    kind: "ucdp",
    day: "2026-01-05",
    precision: 1,
    lat: 0,
    lon: 0,
  } as EventRecord;
  const records = [
    row,
    ...[
      { country: "other" },
      { day: "2026-01-04", end_day: row.day },
      { precision: 3 },
      { kind: "rss" },
      { lat: null },
      { lon: 181 },
    ].map((change) => ({ ...row, ...change })),
  ];
  expect(matchingEvents(records, row.country, row.day)).toEqual([row]);
});

import { expect, test } from "vitest";
import { investigationEvidence } from "../../../services/cloudflare/investigation-evidence.js";
import { packInvestigation } from "../../../services/cloudflare/investigation-reason.js";

function fixture() {
  const rows = Array.from({ length: 90 }, (_, i) => ({
    source_id: "source:" + String(i).padStart(64, "0"),
    independence_group: "one-family",
  }));
  const times = rows.map((_, i) =>
    new Date(Date.UTC(2026, 0, i + 1)).toISOString(),
  );
  const observations = ["events", "fatalities"].flatMap((metric) =>
    rows.map((source, i) => ({
      metric,
      entity_id: "country",
      unit: metric,
      observation_id: metric + i,
      value: i === 65 ? 18 : i % 2 ? 4 : 2,
      observed_at_utc: times[i],
      provenance: { source_ids: [source.source_id] },
    })),
  );
  const anomalies = [
    ["events", 65],
    ["fatalities", 89],
    ["events", 89],
  ].map(([metric, i]) => ({
    anomaly_id: String(metric) + i,
    detector: "median-mad",
    window_start_utc: times[Number(i) - 64],
    window_end_utc: times[Number(i)],
    observation_ids: Array.from(
      { length: 65 },
      (_, j) => String(metric) + (Number(i) - 64 + j),
    ),
  }));
  return {
    investigation: {
      case_id: "selected",
      charter: {
        window_start: times[65].slice(0, 10),
        publication_cutoff_utc: times[89],
      },
      claims: [{ statement: "event", source_ids: ["event"] }],
      source_ledger: [
        { source_id: "event" },
        ...rows,
        {
          source_id: "future",
          catalog_title: "future",
          published_at: "2099-01-01",
        },
      ],
      detector: {},
    },
    payload: { case: { observations }, analysis: { anomalies } },
  };
}
test("event day outranks a newer unrelated spike and both metrics retain prior-only evidence within budget", () => {
  const { investigation, payload } = fixture();
  const e = investigationEvidence(investigation, payload);
  expect(e.claims[0].statement).toBe("event");
  expect(e.candidates[0]).toMatchObject({
    metric: "events",
    matches_event_start_day: true,
    prior_count: 64,
    prior_median: 3,
    value: 18,
    delta: 15,
  });
  expect(e.candidates[1]).toMatchObject({
    metric: "fatalities",
    matches_event_start_day: false,
  });
  expect(e.unreviewed_candidates).toBe(1);
  expect(e.catalog_leads_only).toEqual([]);
  const { packet } = packInvestigation({
    ...e,
    previous_analysis: {
      sections: {
        L2: "test",
        L4: "accepted",
        RETRO: "gap",
        L3: "x".repeat(18000),
      },
    },
    prior_review: { critique: "objection" },
  });
  expect(packet.previous_analysis.sections.L4).toBe("accepted");
  expect(packet.prior_review.critique).toBe("objection");
  expect(JSON.stringify(packet).length).toBeLessThan(18000);
});
test("unknown measurements cannot become zero or be silently dropped from a baseline", () => {
  const { investigation, payload } = fixture();
  payload.case.observations[50].value = NaN;
  expect(
    investigationEvidence(investigation, payload).candidates.map(
      (c: any) => c.metric,
    ),
  ).toEqual(["fatalities"]);
});

test("a quiet detector keeps the selected week, original uncertainty and actor provenance", () => {
  const { investigation, payload } = fixture();
  investigation.case_id = "event";
  payload.analysis.anomalies = [];
  const e = investigationEvidence(investigation, payload, {
    id: "event",
    actors: ["reported party"],
    fatality_validation: "invalid_provider_estimates",
    best: 500,
  });
  expect(e.event?.reported_actors).toEqual(["reported party"]);
  expect(e.event?.fatality_estimates).toBeNull();
  expect(e.candidates).toEqual([]);
  expect(e.country_week_ending_event_start).toHaveLength(14);
  expect(e.country_week_ending_event_start.at(-1)?.day).toBe(
    investigation.charter.window_start,
  );
});

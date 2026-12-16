import { test, expect } from "vitest";
import { assembleInvestigation } from "../../../services/cloudflare/nv2-engine.js";
import {
  buildInvestigationReport,
  previewInvestigation,
  validateInvestigation,
  canonicalJSON,
  contentHash,
} from "../../../shared/investigation-report.mjs";
import { readEvidenceMap } from "../src/monitor/evidence-map";
const now = "2026-11-12T08:00:00Z";
const record = {
  id: "ucdp:synthetic",
  title: "SYNTHETIC FIXTURE ONLY",
  country: "Synthetic",
  day: "2026-10-01",
  end_day: "2026-10-02",
  lat: 20,
  lon: 30,
  precision: 1,
};
const report = () =>
  buildInvestigationReport(assembleInvestigation(record, null, [], now), {
    startedAt: now,
    completedAt: now,
  });
test("legacy reports remain readable, new reports preserve unknowns and link map positions to supplied observations", async () => {
  const legacy = assembleInvestigation(record, null, [], now);
  expect(readEvidenceMap(legacy)).toHaveLength(1);
  const next = await report();
  expect(next.validation.state).toBe("validated");
  expect(next.execution.independent_verification).toBe("unverified");
  expect(next.observations[0].observed_at_utc).toBeNull();
  expect(next.input_snapshot.hash).toBeNull();
  expect(next.publication.state).toBe("not_applied");
  expect(next.hypotheses).toHaveLength(2);
  expect(readEvidenceMap(next)).toHaveLength(1);
  expect(next.validation.issues.map((x) => x.code)).toContain(
    "baseline_unavailable",
  );
});
test("same frozen inputs generate identical report ID and deterministic map with no mutation", async () => {
  const a = await report(),
    b = await report(),
    before = canonicalJSON(a);
  expect(a.report_id).toBe(b.report_id);
  expect(previewInvestigation(a)).toEqual(previewInvestigation(b));
  expect(canonicalJSON(a)).toBe(before);
  expect(await contentHash({ b: 1, a: 2 })).toBe(
    await contentHash({ a: 2, b: 1 }),
  );
});
test.each(["claim", "source", "geometry", "observation", "link", "time", "ai"])(
  "invalid %s cannot be promoted to map",
  async (kind) => {
    const value = await report();
    if (kind === "claim") value.claims[0].source_ids = ["missing"];
    if (kind === "source")
      value.source_ledger.push({ ...value.source_ledger[0] });
    if (kind === "geometry")
      value.map.features[0].geometry.coordinates = [31, 21];
    if (kind === "observation") value.observations = [];
    if (kind === "link") value.evidence_links[0].claim_id = "unknown";
    if (kind === "time") value.execution.completed_at_utc = "not-a-date";
    if (kind === "ai")
      value.ai = {
        result: { summary: [{ text: "SYNTHETIC", source_ids: ["missing"] }] },
      };
    expect(validateInvestigation(value).state).toBe("blocked");
    expect(previewInvestigation(value).features).toEqual([]);
    expect(() => readEvidenceMap(value)).toThrow();
  },
);
test("regional records have no invented precise position even when a detector candidate exists", async () => {
  const legacy = assembleInvestigation(
    { ...record, precision: 2 },
    null,
    [],
    now,
  );
  const value = await buildInvestigationReport(legacy, { completedAt: now });
  expect(previewInvestigation(value).features).toEqual([]);
  expect(value.observations).toEqual([]);
});
test("malformed JSON collections produce validation failures instead of exceptions", async () => {
  const value = await report();
  value.evidence_links = {};
  expect(validateInvestigation(value).state).toBe("blocked");
  expect(validateInvestigation(null).state).toBe("blocked");
});

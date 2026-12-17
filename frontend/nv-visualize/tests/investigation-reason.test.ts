import { afterEach, expect, test, vi } from "vitest";
vi.mock("../../../services/cloudflare/nim.js", () => ({
  completion: vi.fn(),
  selectModel: vi.fn(async (_env: any, model: string) => ({
    model,
    requested_model: model,
  })),
  nimHealth: vi.fn(),
  reasoningMode: vi.fn(),
}));
vi.mock("../../../services/cloudflare/ai.js", async (load) => ({
  ...(await load<typeof import("../../../services/cloudflare/ai.js")>()),
  reserve: vi.fn(),
}));
import { completion, nimHealth } from "../../../services/cloudflare/nim.js";
import { reserve } from "../../../services/cloudflare/ai.js";
import { interpretInvestigation } from "../../../services/cloudflare/investigation-reason.js";
const phases = ["PLANNER", "L0", "L1", "L2", "L2.5", "L3", "L4", "RETRO"];
const analysis = () => ({
  sections: Object.fromEntries(
    phases.map((phase) => [phase, "SYNTHETIC bounded evidence only [S:S1]"]),
  ),
  source_ids: ["S1"],
  hypotheses: [
    {
      id: "H1",
      claim: "SYNTHETIC hypothesis",
      falsifier: "SYNTHETIC falsifier",
      status: "open",
    },
  ],
  changes: "SYNTHETIC change",
  research_requests: [],
});
const evidence = {
  case_id: "synthetic",
  sources: [{ source_id: "source:synthetic", url: "https://example.test/" }],
  claims: [],
  candidates: [],
};
function env() {
  const cache = new Map<string, string>();
  return {
    NVIDIA_API_KEY_A: "synthetic-a",
    NVIDIA_API_KEY_B: "synthetic-b",
    NIM_MODEL: "synthetic-A",
    NIM_REVIEW_MODEL: "synthetic-B",
    NIM_ENABLED: "true",
    DB: {
      prepare(sql: string) {
        return {
          bind(...args: any[]) {
            return {
              async first() {
                return sql.includes("FROM ai_results") && cache.has(args[0])
                  ? { body: cache.get(args[0]) }
                  : null;
              },
              async run() {
                if (sql.startsWith("INSERT OR IGNORE INTO ai_results"))
                  cache.set(args[0], args[3]);
                return { meta: { changes: 1 } };
              },
            };
          },
        };
      },
    },
  };
}
afterEach(() => vi.clearAllMocks());
test("full analysis preserves eight layers and restores citations, while caching avoids another quota or NIM call", async () => {
  vi.mocked(completion).mockResolvedValue({
    report: analysis(),
    diagnostic: { usage: { total_tokens: 12 } },
  });
  const runtime = env();
  const result = await interpretInvestigation(
    runtime,
    evidence,
    "synthetic-owner",
    "investigation-round-0",
    false,
  );
  expect(Object.keys(result.result.sections)).toEqual(phases);
  expect(result.result.source_ids).toEqual(["source:synthetic"]);
  expect(result.result.sections.L2).toContain("[S:source:synthetic]");
  expect(vi.mocked(completion).mock.calls[0][1]).toMatchObject({
    model: "synthetic-A",
    key: "synthetic-a",
    maxTokens: 4096,
  });
  expect(reserve).toHaveBeenCalledWith(runtime.DB, "synthetic-owner", false);
  expect(
    (
      await interpretInvestigation(
        runtime,
        evidence,
        "synthetic-owner",
        "investigation-round-0",
        false,
      )
    ).cached,
  ).toBe(true);
  expect(completion).toHaveBeenCalledTimes(1);
  expect(reserve).toHaveBeenCalledTimes(1);
});
test("critic uses role B and 2048 tokens, with model agreement excluded from independent evidence", async () => {
  vi.mocked(completion).mockResolvedValue({
    report: {
      verdict: "null",
      critique: "SYNTHETIC no independent evidence [S:S1]",
      source_ids: ["S1"],
      rubric: Array.from({ length: 9 }, () => ({
        criterion: "SYNTHETIC",
        score: 0,
        max: 2,
      })),
      research_requests: [],
    },
    diagnostic: { usage: null },
  });
  const runtime = env();
  const result = await interpretInvestigation(
    runtime,
    evidence,
    "synthetic-owner",
    "investigation-round-0",
    true,
  );
  expect(vi.mocked(completion).mock.calls[0][1]).toMatchObject({
    model: "synthetic-B",
    key: "synthetic-b",
    maxTokens: 2048,
  });
  expect(reserve).toHaveBeenCalledWith(runtime.DB, "synthetic-owner", true);
  expect(result.independent_verification).toBe(false);
});
test("unknown citations, added coordinates and malformed phases are rejected after counting the attempted call", async () => {
  const runtime = env();
  const bad = analysis();
  bad.source_ids = ["S99"];
  vi.mocked(completion).mockResolvedValue({ report: bad, diagnostic: {} });
  await expect(
    interpretInvestigation(runtime, evidence, "owner", "x-0", false),
  ).rejects.toThrow("beta_unknown_source");
  const geo = analysis();
  geo.sections.L4 = "Unsupported pair 12.345, 34.567";
  vi.mocked(completion).mockResolvedValue({ report: geo, diagnostic: {} });
  await expect(
    interpretInvestigation(runtime, evidence, "owner", "x-1", false),
  ).rejects.toThrow("ai_added_location_or_link");
  const missing = analysis();
  delete missing.sections.RETRO;
  vi.mocked(completion).mockResolvedValue({ report: missing, diagnostic: {} });
  await expect(
    interpretInvestigation(runtime, evidence, "owner", "x-2", false),
  ).rejects.toThrow("beta_missing_phase");
  expect(reserve).toHaveBeenCalledTimes(3);
});

test("a ledger entry alone cannot validate a conclusion with no inline grounding", async () => {
  const report = analysis();
  report.sections.L4 = "This is an unsupported conclusion";
  vi.mocked(completion).mockResolvedValue({ report, diagnostic: {} });
  await expect(
    interpretInvestigation(env(), evidence, "owner", "x-0", false),
  ).rejects.toThrow("ai_uncited_assessment");
});

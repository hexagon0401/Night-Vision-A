import { afterEach, expect, test, vi } from "vitest";
vi.mock("../../../services/cloudflare/investigation-reason.js", () => ({
  interpretInvestigation: vi.fn(),
}));
import { interpretInvestigation as reason } from "../../../services/cloudflare/investigation-reason.js";
import { runInvestigationIterations } from "../../../services/cloudflare/investigation-iterations.js";
const reply = () => ({
  status: "validated",
  model: "synthetic-model",
  result: { summary: [], alternatives: [], counterevidence: [], unknowns: [] },
  cached: false,
  generation: { usage: { total_tokens: 12 } },
});
afterEach(() => vi.resetAllMocks());
test("three explicit loops alternate six roles and pass prior output, checkpointing every completed call", async () => {
  vi.mocked(reason).mockResolvedValue(reply());
  const checkpoint = vi.fn();
  const result = await runInvestigationIterations(
    {},
    { sources: [] },
    "synthetic-user",
    { rounds: 3, checkpoint },
  );
  expect(result.state).toBe("complete");
  expect(result.steps).toHaveLength(6);
  expect(checkpoint).toHaveBeenCalledTimes(6);
  expect(vi.mocked(reason).mock.calls.map((call) => call[4])).toEqual([
    false,
    true,
    false,
    true,
    false,
    true,
  ]);
  expect(vi.mocked(reason).mock.calls[1][1].prior_review).toEqual(
    reply().result,
  );
});
test("quota failure preserves steps and resume starts at the failed role without repeating completed calls", async () => {
  vi.mocked(reason)
    .mockResolvedValueOnce(reply())
    .mockRejectedValueOnce(Error("ai_daily_budget_exhausted"));
  const stopped = await runInvestigationIterations(
    {},
    { sources: [] },
    "synthetic-user",
    { rounds: 3 },
  );
  expect(stopped.steps).toHaveLength(1);
  expect(stopped.stop_reason).toBe("ai_daily_budget_exhausted");
  vi.mocked(reason).mockReset().mockResolvedValue(reply());
  const resumed = await runInvestigationIterations(
    {},
    { sources: [] },
    "synthetic-user",
    { rounds: 3, previous: stopped.steps },
  );
  expect(resumed.state).toBe("complete");
  expect(reason).toHaveBeenCalledTimes(5);
  expect(vi.mocked(reason).mock.calls[0][4]).toBe(true);
});
test("withheld output is not completed work; retry repeats that role", async () => {
  vi.mocked(reason).mockResolvedValueOnce({
    ...reply(),
    status: "withheld",
    result: null,
  });
  const stopped = await runInvestigationIterations(
    {},
    { sources: [] },
    "synthetic-user",
  );
  expect(stopped.state).toBe("partial");
  vi.mocked(reason).mockReset().mockResolvedValue(reply());
  await runInvestigationIterations({}, { sources: [] }, "synthetic-user", {
    previous: stopped.steps,
  });
  expect(reason).toHaveBeenCalledTimes(2);
  expect(vi.mocked(reason).mock.calls[0][4]).toBe(false);
});

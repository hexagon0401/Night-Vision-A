import { interpretInvestigation } from "./investigation-reason.js";

/** Role calls use the existing global, per-user and review reservations. */
export async function runInvestigationIterations(
  env,
  evidence,
  userId,
  { rounds = 1, previous = [], checkpoint = async () => {} } = {},
) {
  const steps = [];
  for (const step of previous) {
    if (step.state !== "validated") break;
    steps.push(step);
  }
  let feedback = null;
  for (const step of steps)
    if (step.state === "validated") feedback = step.result;
  for (let index = steps.length; index < rounds * 2; index++) {
    const role = index % 2 === 0 ? "analyst" : "critic";
    const input = { ...evidence, prior_review: feedback };
    try {
      const response = await interpretInvestigation(
        env,
        input,
        userId,
        "investigation-round-" + Math.floor(index / 2),
        role === "critic",
      );
      const step = {
        round: Math.floor(index / 2) + 1,
        role,
        state: response.status,
        model: response.model ?? null,
        requested_model: response.requested_model ?? null,
        cached: response.cached ?? false,
        usage: response.generation?.usage ?? null,
        result: response.result,
        analyzed_at: response.analyzed_at ?? null,
        independent_verification: false,
      };
      steps.push(step);
      await checkpoint(steps);
      if (response.status !== "validated")
        return {
          state: "partial",
          steps,
          stop_reason: response.validation_error ?? "ai_withheld",
        };
      feedback = response.result;
    } catch (error) {
      return {
        state: "partial",
        steps,
        stop_reason: /^(nim_|ai_|beta_|invalid_|unsupported_)/.test(
          error.message,
        )
          ? error.message
          : "analysis_unavailable",
      };
    }
  }
  return { state: "complete", steps, stop_reason: null };
}

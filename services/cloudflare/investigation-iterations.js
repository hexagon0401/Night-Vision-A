import { interpretInvestigation } from "./investigation-reason.js";

/** Role calls use the existing global, per-user and review reservations. */
export async function runInvestigationIterations(
  env,
  evidence,
  userId,
  { rounds = 1, previous = [], checkpoint = async () => {}, maxSteps = 6 } = {},
) {
  const steps = [];
  for (const step of previous) {
    if (step.state !== "validated") break;
    steps.push(step);
  }
  let feedback = null;
  for (const step of steps)
    if (step.state === "validated") feedback = step.result;
  const end = Math.min(rounds * 2, steps.length + maxSteps);
  for (let index = steps.length; index < end; index++) {
    const role = index % 2 === 0 ? "analyst" : "critic";
    // Reconstruct both sides from saved steps, including after a Worker restart.
    const prior = steps.at(-2)?.result;
    const input = {
      ...evidence,
      rounds,
      prior_review: feedback,
      ...(role === "analyst" && prior ? { previous_analysis: prior } : {}),
      ...(role === "critic" && prior
        ? { previous_critique: prior.critique }
        : {}),
    };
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
        prompt_version: response.prompt_version ?? null,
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
  return steps.length === rounds * 2
    ? { state: "complete", steps, stop_reason: null }
    : { state: "partial", steps, stop_reason: "batch_pending" };
}

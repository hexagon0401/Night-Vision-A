import { investigationEvidence } from "./investigation-evidence.js";
import { runInvestigationIterations } from "./investigation-iterations.js";
import { requireValue, stmt, sha, random, utcDay } from "./core.js";

export async function createInvestigationJob(
  env,
  user,
  investigation,
  payload,
  deep,
  record,
) {
  // One global deep job per day, independent of the unchanged NIM reservations.
  const jobId =
    "investigation-job:" + (await sha(deep ? "deep:" + utcDay() : random()));
  const job = {
    job_id: jobId,
    case_id: investigation.case_id,
    rounds: deep ? 3 : 1,
    created_at: new Date().toISOString(),
    state: "partial",
    steps: [],
    stop_reason: null,
    lease_until: 0,
    lease_token: null,
    investigation,
    evidence: investigationEvidence(investigation, payload, record),
    input_hash: investigation.execution_receipts?.[0]?.input_hash ?? null,
  };
  await stmt(
    env.DB,
    "INSERT OR IGNORE INTO context_reviews VALUES(?,?,?,?,?,?)",
    jobId,
    job.case_id,
    "",
    job.created_at,
    user.user_id,
    JSON.stringify(job),
  ).run();
  const saved = await stmt(
    env.DB,
    "SELECT body FROM context_reviews WHERE id=? AND user_id=?",
    jobId,
    user.user_id,
  ).first();
  requireValue(saved, "ai_deep_daily_budget", 429);
  const current = JSON.parse(saved.body);
  requireValue(current.case_id === job.case_id, "ai_deep_daily_budget", 429);
  return current;
}
export async function resumeInvestigationJob(env, user, jobId) {
  const now = Date.now(),
    token = random();
  const claimed = await stmt(
    env.DB,
    "UPDATE context_reviews SET body=json_set(body,'$.lease_token',?,'$.lease_until',?) WHERE id=? AND user_id=? AND COALESCE(json_extract(body,'$.lease_until'),0)<=? RETURNING body",
    token,
    now + 480000,
    jobId,
    user.user_id,
    now,
  ).first();
  requireValue(claimed, "analysis_busy_or_job_unavailable", 409);
  const job = JSON.parse(claimed.body);
  const save = async () => {
    const saved = await stmt(
      env.DB,
      "UPDATE context_reviews SET body=? WHERE id=? AND user_id=? AND json_extract(body,'$.lease_token')=?",
      JSON.stringify(job),
      jobId,
      user.user_id,
      token,
    ).run();
    requireValue(saved.meta?.changes === 1, "analysis_lease_lost", 409);
  };
  try {
    const result = await runInvestigationIterations(
      env,
      job.evidence,
      user.user_id,
      {
        rounds: job.rounds,
        // A single role per Worker invocation leaves headroom under Free D1 limits.
        maxSteps: 1,
        previous: job.steps,
        checkpoint: async (steps) => {
          job.steps = steps;
          await save();
        },
      },
    );
    job.steps = result.steps;
    job.state = result.state;
    job.stop_reason = result.stop_reason;
    if (!job.completed_at || result.state !== "complete")
      job.completed_at = new Date().toISOString();
  } finally {
    job.lease_until = 0;
    job.lease_token = null;
    await save();
  }
  const analysis = [...job.steps]
    .reverse()
    .find((step) => step.role === "analyst" && step.state === "validated");
  const finalStep = job.steps.at(-1);
  const verdict =
    job.state === "complete" &&
    finalStep?.role === "critic" &&
    finalStep.state === "validated"
      ? finalStep.result?.verdict
      : null;
  job.investigation.ai = {
    review_outcome:
      verdict === "pass"
        ? "reviewed"
        : verdict === "revise"
          ? "revision_required"
          : verdict === "null"
            ? "null_result"
            : "incomplete",
    shared_review_model:
      !!analysis &&
      finalStep?.role === "critic" &&
      finalStep.model === analysis.model,
    state: analysis ? "available" : "unavailable",
    result: analysis?.result ?? null,
    external_research_performed: false,
    analysis_format: analysis?.result?.sections
      ? "nv-layers/1"
      : "legacy-summary",
    model: analysis?.model ?? null,
    iterations: job.steps,
    iteration_state: job.state,
    stop_reason: job.stop_reason,
    input_scope: {
      unreviewed_candidates: job.evidence.unreviewed_candidates ?? null,
      candidate_ids: (job.evidence.candidates ?? []).map(
        (candidate) => candidate.anomaly_id,
      ),
      claim_ids: (job.evidence.claims ?? []).map((claim) => claim.claim_id),
      source_ids: (job.evidence.sources ?? []).map(
        (source) => source.source_id,
      ),
      description:
        "Only this bounded evidence packet was interpreted; other candidates remain unreviewed.",
    },
    independent_verification: false,
  };
  return job;
}

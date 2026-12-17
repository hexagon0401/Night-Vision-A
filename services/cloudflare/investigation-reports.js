import { body, json, requireValue, sameOrigin, stmt, sha } from "./core.js";
import { requireUser } from "./auth.js";
import {
  createInvestigationJob,
  resumeInvestigationJob,
} from "./investigation-jobs.js";
import { readInvestigation } from "./nv2-engine.js";
import {
  buildInvestigationReport,
  previewInvestigation,
} from "../../shared/investigation-report.mjs";

// Uses the existing 30-day review store. No collection, migration or GET writes.
export async function reportRoute(request, env, url) {
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    requireValue(false, "invalid_report_path");
  }
  const listJobs = pathname === "/api/v2/engine/report-jobs";
  const creation = url.pathname === "/api/v2/engine/reports";
  const jobMatch =
    /^\/api\/v2\/engine\/report-jobs\/(investigation-job:[a-f0-9]{64})(?:\/(resume))?$/.exec(
      pathname,
    );
  const match =
    /^\/api\/v2\/engine\/reports\/(report:[a-f0-9]{64})(?:\/(map-preview|map-apply))?$/.exec(
      pathname,
    );
  requireValue(
    creation || match || jobMatch || listJobs,
    "report_not_found",
    404,
  );
  requireValue(
    request.method ===
      (creation || match?.[2] === "map-apply" || jobMatch?.[2] === "resume"
        ? "POST"
        : "GET"),
    "method_not_allowed",
    405,
  );
  if (request.method === "POST") sameOrigin(request);
  const user = await requireUser(request, env);
  if (listJobs) {
    const eventId = url.searchParams.get("event");
    requireValue(
      typeof eventId === "string" && eventId.length <= 180,
      "invalid_event",
    );
    const row = await stmt(
      env.DB,
      "SELECT body FROM context_reviews WHERE event_id=? AND user_id=? AND id LIKE 'investigation-job:%' ORDER BY created DESC LIMIT 1",
      eventId,
      user.user_id,
    ).first();
    if (!row) return json({ job: null });
    const job = JSON.parse(row.body);
    return json({
      job: {
        job_id: job.job_id,
        state: job.state,
        completed_steps: job.steps.filter((step) => step.state === "validated")
          .length,
        total_steps: job.rounds * 2,
        stop_reason: job.stop_reason,
      },
    });
  }
  if (jobMatch) {
    if (!jobMatch[2]) {
      const row = await stmt(
        env.DB,
        "SELECT body FROM context_reviews WHERE id=? AND user_id=?",
        jobMatch[1],
        user.user_id,
      ).first();
      requireValue(row, "report_not_found", 404);
      const job = JSON.parse(row.body);
      return json({
        job_id: job.job_id,
        state: job.state,
        steps: job.steps,
        stop_reason: job.stop_reason,
      });
    }
    const job = await resumeInvestigationJob(env, user, jobMatch[1]);
    return await saveJobReport(env, user, job);
  }
  if (creation) {
    const input = await body(request, 2000);
    requireValue(
      typeof input.event_id === "string" &&
        input.event_id.length <= 180 &&
        (input.analyze === undefined || typeof input.analyze === "boolean") &&
        (input.deep === undefined || typeof input.deep === "boolean") &&
        (!input.deep || input.analyze),
      "invalid_report_request",
    );
    const startedAt = new Date().toISOString();
    const { investigation, r, payload } = await readInvestigation(
      env,
      input.event_id,
    );
    if (input.analyze) {
      const initial = await createInvestigationJob(
        env,
        user,
        investigation,
        payload,
        input.deep === true,
        r,
      );
      const job = await resumeInvestigationJob(env, user, initial.job_id);
      return await saveJobReport(env, user, job);
    }
    const report = await buildInvestigationReport(investigation, {
      startedAt,
      completedAt: new Date().toISOString(),
      inputHash:
        investigation.execution_receipts?.[0]?.input_hash ?? r.hash ?? null,
    });
    report.report_id =
      "report:" + (await sha(user.user_id + ":" + report.report_id));
    requireValue(
      report.validation.state === "validated",
      "report_validation_failed",
      422,
    );
    await stmt(
      env.DB,
      "INSERT OR IGNORE INTO context_reviews VALUES(?,?,?,?,?,?)",
      report.report_id,
      r.id,
      r.hash,
      report.execution.completed_at_utc,
      user.user_id,
      JSON.stringify(report),
    ).run();
    return json(report);
  }
  const row = await stmt(
    env.DB,
    "SELECT body FROM context_reviews WHERE id=? AND user_id=?",
    match[1],
    user.user_id,
  ).first();
  requireValue(row, "report_not_found", 404);
  const report = JSON.parse(row.body);
  if (!match[2]) return json(report);
  const preview = previewInvestigation(report);
  if (match[2] === "map-preview") return json(preview);
  requireValue(
    preview.validation.state === "validated",
    "report_validation_failed",
    422,
  );
  requireValue(
    preview.features.length > 0,
    "report_has_no_mappable_observations",
    422,
  );
  const receiptId =
    "map-authorization:" +
    (await sha(
      user.user_id + ":" + report.report_id + ":" + preview.transform_version,
    ));
  const receipt = {
    receipt_id: receiptId,
    report_id: report.report_id,
    transform_version: preview.transform_version,
    state: "authorized",
    scope: "user_session_map",
    authorized_at_utc: new Date().toISOString(),
    rendered_at_utc: null,
  };
  await stmt(
    env.DB,
    "INSERT OR IGNORE INTO context_reviews VALUES(?,?,?,?,?,?)",
    receiptId,
    report.case_id,
    report.input_snapshot.hash ?? "",
    receipt.authorized_at_utc,
    user.user_id,
    JSON.stringify(receipt),
  ).run();
  const saved = await stmt(
    env.DB,
    "SELECT body FROM context_reviews WHERE id=? AND user_id=?",
    receiptId,
    user.user_id,
  ).first();
  return json({ ...preview, publication: JSON.parse(saved.body) });
}

async function saveJobReport(env, user, job) {
  const report = await buildInvestigationReport(job.investigation, {
    startedAt: job.created_at,
    completedAt: job.completed_at,
    inputHash: job.input_hash,
  });
  report.continuation = {
    job_id: job.job_id,
    state: job.state,
    completed_steps: job.steps.filter((step) => step.state === "validated")
      .length,
    total_steps: job.rounds * 2,
    stop_reason: job.stop_reason,
  };
  report.report_id =
    "report:" + (await sha(user.user_id + ":" + report.report_id));
  requireValue(
    report.validation.state === "validated",
    "report_validation_failed",
    422,
  );
  await stmt(
    env.DB,
    "INSERT OR IGNORE INTO context_reviews VALUES(?,?,?,?,?,?)",
    report.report_id,
    report.case_id,
    job.input_hash ?? "",
    report.execution.completed_at_utc,
    user.user_id,
    JSON.stringify(report),
  ).run();
  return json(report);
}

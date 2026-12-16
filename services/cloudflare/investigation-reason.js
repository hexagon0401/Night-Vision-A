import { completion, selectModel, nimHealth } from "./nim.js";
import { nimKeys } from "./credentials.js";
import { reserve, evidenceAliases } from "./ai.js";
import { betaPrompt } from "./beta-prompt.js";
import { validateBetaOutput } from "./beta.js";
import { requireValue, sha, stmt, utcDay } from "./core.js";

function restoreReport(value, aliases, key = "") {
  if (key === "source_ids")
    return value.map((id) => {
      requireValue(aliases.has(id), "ai_unknown_source", 502);
      return aliases.get(id);
    });
  if (Array.isArray(value))
    return value.map((item) => restoreReport(item, aliases));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([name, item]) => [
        name,
        restoreReport(item, aliases, name),
      ]),
    );
  if (typeof value === "string")
    return value.replace(/\[S:([^\]]+)\]/g, (_, id) => {
      requireValue(aliases.has(id), "ai_unknown_source", 502);
      return "[S:" + aliases.get(id) + "]";
    });
  return value;
}
export async function interpretInvestigation(
  env,
  evidence,
  userId,
  kind,
  review,
) {
  const keys = nimKeys(env);
  requireValue(
    keys.primary && env.NIM_ENABLED === "true",
    "nim_not_enabled",
    503,
  );
  const role = review ? "critic" : "analyst";
  const selection = await selectModel(
    env,
    review ? env.NIM_REVIEW_MODEL : env.NIM_MODEL,
    role,
  );
  requireValue(
    typeof selection.model === "string" && selection.model.length <= 160,
    "nim_model_not_configured",
    503,
  );
  const { packet, aliases } = evidenceAliases(evidence);
  const input = JSON.stringify(packet);
  requireValue(input.length <= 18000, "ai_evidence_budget", 413);
  const cacheKey = await sha(
    JSON.stringify([
      "nv-investigation-layers:1",
      selection.model,
      role,
      kind,
      evidence,
    ]),
  );
  const cached = await stmt(
    env.DB,
    "SELECT body FROM ai_results WHERE cache_key=?",
    cacheKey,
  ).first();
  if (cached) return { ...JSON.parse(cached.body), cached: true };
  const paused = await stmt(
    env.DB,
    "SELECT value FROM settings WHERE key=?",
    "nim-paused:" + utcDay() + ":" + selection.model,
  ).first();
  requireValue(!paused, "nim_quota_or_access_paused", 429);
  await reserve(env.DB, userId, review);
  const round = Number(kind.split("-").at(-1)) + 1;
  const { report, diagnostic } = await completion(env, {
    model: selection.model,
    key: review ? keys.review : keys.primary,
    maxTokens: review ? 2048 : 4096,
    messages: [
      {
        role: "system",
        content:
          betaPrompt(role, round) +
          "\nUse only the supplied evidence packet. research_requests are proposals and will NOT be fetched. Do not add URLs or coordinate pairs. Allowed source IDs: " +
          JSON.stringify([...aliases.keys()]),
      },
      { role: "user", content: input },
    ],
  });
  try {
    validateBetaOutput(report, role, new Set(aliases.keys()));
    requireValue(
      !/https?:\/\/|\b-?\d{1,3}\.\d+\s*[,/]\s*-?\d{1,3}\.\d+/.test(
        JSON.stringify(report),
      ),
      "ai_added_location_or_link",
      502,
    );
  } catch (error) {
    await nimHealth(env, selection.model, {
      state: "withheld",
      error: error.message,
      ...diagnostic,
    });
    throw error;
  }
  const result = restoreReport(report, aliases);
  const response = {
    status: "validated",
    result,
    ...selection,
    generation: diagnostic,
    analyzed_at: new Date().toISOString(),
    independent_verification: false,
    prompt_version: "nv-investigation-layers:1",
    cached: false,
  };
  await nimHealth(env, selection.model, { state: "available", ...diagnostic });
  await stmt(
    env.DB,
    "INSERT OR IGNORE INTO ai_results VALUES(?,?,?,?,?)",
    cacheKey,
    response.analyzed_at,
    selection.model,
    JSON.stringify(response),
    "investigation",
  ).run();
  return response;
}

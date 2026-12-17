/** Machine-readable investigation contract shared by the Worker and viewer. */
export const REPORT_VERSION = "nv-investigation/2.1";
const states = new Set([
  "observed",
  "documented",
  "reported",
  "inferred",
  "scenario",
  "refuted",
  "unresolved",
  "disputed",
  "unverified",
]);
const object = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const day = (value) =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString().slice(0, 10) === value;
const time = (value) =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(
    value,
  ) &&
  day(value.slice(0, 10)) &&
  Number(value.slice(11, 13)) < 24 &&
  Number(value.slice(14, 16)) < 60 &&
  Number(value.slice(17, 19)) < 60 &&
  Number.isFinite(Date.parse(value));
export function canonicalJSON(value) {
  if (Array.isArray(value))
    return (
      "[" +
      value
        .map((item) => (item === undefined ? "null" : canonicalJSON(item)))
        .join(",") +
      "]"
    );
  if (object(value))
    return (
      "{" +
      Object.keys(value)
        .filter((key) => value[key] !== undefined)
        .sort()
        .map((key) => JSON.stringify(key) + ":" + canonicalJSON(value[key]))
        .join(",") +
      "}"
    );
  return JSON.stringify(value);
}
export async function contentHash(value) {
  const bytes = new TextEncoder().encode(canonicalJSON(value));
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    (n) => n.toString(16).padStart(2, "0"),
  ).join("");
}
function validGeometry(geometry) {
  if (!object(geometry)) return false;
  const point = (p) =>
    Array.isArray(p) &&
    p.length === 2 &&
    p.every(Number.isFinite) &&
    Math.abs(p[0]) <= 180 &&
    Math.abs(p[1]) <= 90;
  const ring = (r) =>
    Array.isArray(r) &&
    r.length >= 4 &&
    r.every(point) &&
    canonicalJSON(r[0]) === canonicalJSON(r.at(-1));
  if (geometry.type === "Point") return point(geometry.coordinates);
  if (geometry.type === "LineString")
    return (
      Array.isArray(geometry.coordinates) &&
      geometry.coordinates.length >= 2 &&
      geometry.coordinates.every(point)
    );
  if (geometry.type === "Polygon")
    return (
      Array.isArray(geometry.coordinates) &&
      geometry.coordinates.length > 0 &&
      geometry.coordinates.every(ring)
    );
  if (geometry.type === "MultiPolygon")
    return (
      Array.isArray(geometry.coordinates) &&
      geometry.coordinates.length > 0 &&
      geometry.coordinates.every(
        (p) => Array.isArray(p) && p.length && p.every(ring),
      )
    );
  return false;
}
export function validateInvestigation(value, { draft = false } = {}) {
  const issues = [];
  const reject = (code, id = null) =>
    issues.push({ state: "blocked", code, item_id: id });
  if (
    !object(value) ||
    ![REPORT_VERSION, "nv-investigation/2.0"].includes(value.schema_version)
  )
    return {
      state: "blocked",
      issues: [{ state: "blocked", code: "unsupported_report", item_id: null }],
    };
  const sources = Array.isArray(value.source_ledger) ? value.source_ledger : [];
  const ids = new Set();
  if (!Array.isArray(value.source_ledger) || sources.length > 500)
    reject("source_ledger_required");
  for (const source of sources) {
    try {
      const url = new URL(source.url);
      if (
        [...url.searchParams.keys()].some((key) =>
          /^(token|access_token|api_key|key|signature|authorization)$/i.test(
            key,
          ),
        )
      )
        throw Error();
      if (
        typeof source.source_id !== "string" ||
        !source.source_id ||
        ids.has(source.source_id) ||
        url.protocol !== "https:" ||
        url.username ||
        url.password
      )
        throw Error();
      ids.add(source.source_id);
      for (const key of ["published_at", "retrieved_at"]) {
        if (source[key] != null && !time(source[key]))
          reject("invalid_source_time", source.source_id);
        if (
          time(source[key]) &&
          time(value.charter?.publication_cutoff_utc) &&
          Date.parse(source[key]) >
            Date.parse(value.charter.publication_cutoff_utc)
        )
          reject("source_after_cutoff", source.source_id);
      }
    } catch {
      reject("invalid_source", source?.source_id);
    }
  }
  const claims = Array.isArray(value.claims) ? value.claims : [];
  const claimIds = new Set();
  if (!Array.isArray(value.claims) || claims.length > 500)
    reject("claims_required");
  for (const claim of claims) {
    if (
      !object(claim) ||
      typeof claim.claim_id !== "string" ||
      claimIds.has(claim.claim_id) ||
      !states.has(claim.status) ||
      typeof claim.statement !== "string" ||
      !claim.statement.trim() ||
      !Array.isArray(claim.source_ids) ||
      !claim.source_ids.length ||
      !claim.source_ids.every((id) => ids.has(id))
    )
      reject("invalid_claim", claim?.claim_id);
    claimIds.add(claim?.claim_id);
  }
  if (value.ai?.analysis_format === "nv-layers/1" && value.ai.result) {
    const analysis = value.ai.result;
    const phases = ["PLANNER", "L0", "L1", "L2", "L2.5", "L3", "L4", "RETRO"];
    if (
      !object(analysis.sections) ||
      !phases.every(
        (phase) =>
          typeof analysis.sections[phase] === "string" &&
          analysis.sections[phase].trim().length >= 10,
      ) ||
      !Array.isArray(analysis.source_ids) ||
      !analysis.source_ids.length ||
      !analysis.source_ids.every((id) => ids.has(id))
    )
      reject("invalid_layer_analysis");
    if (
      !Array.isArray(analysis.hypotheses) ||
      analysis.hypotheses.length > 3 ||
      !analysis.hypotheses.every(
        (h) =>
          object(h) &&
          typeof h.claim === "string" &&
          typeof h.falsifier === "string" &&
          ["open", "supported", "refuted"].includes(h.status),
      )
    )
      reject("invalid_hypotheses");
    for (const citation of JSON.stringify(analysis).matchAll(/\[S:([^\]]+)\]/g))
      if (!ids.has(citation[1])) reject("ai_unknown_source");
  } else if (value.ai?.result)
    for (const section of Object.values(value.ai.result)) {
      if (!Array.isArray(section)) {
        reject("invalid_ai_section");
        continue;
      }
      for (const claim of section)
        if (
          !Array.isArray(claim?.source_ids) ||
          !claim.source_ids.every((id) => ids.has(id))
        )
          reject("ai_unknown_source");
    }
  if (value.schema_version === REPORT_VERSION) {
    if (!draft && !/^report:[a-f0-9]{64}$/.test(value.report_id ?? ""))
      reject("invalid_report_id");
    if (
      !Array.isArray(value.entities) ||
      !Array.isArray(value.observations) ||
      value.observations.length > 500 ||
      !Array.isArray(value.evidence_links) ||
      !object(value.publication) ||
      value.publication.scope !== "user_session_map"
    )
      reject("invalid_report_contract");
    if (
      !day(value.charter?.window_start) ||
      !day(value.charter?.window_end) ||
      value.charter.window_start > value.charter.window_end
    )
      reject("invalid_event_interval");
  }
  const entityIds = new Set();
  if (value.schema_version === REPORT_VERSION) {
    for (const entity of Array.isArray(value.entities) ? value.entities : []) {
      if (
        !object(entity) ||
        typeof entity.entity_id !== "string" ||
        entityIds.has(entity.entity_id) ||
        !states.has(entity.status) ||
        !Array.isArray(entity.source_ids) ||
        !entity.source_ids.length ||
        !entity.source_ids.every((id) => ids.has(id))
      )
        reject("invalid_entity", entity?.entity_id);
      entityIds.add(entity?.entity_id);
    }
    if (value.relations !== null && !Array.isArray(value.relations))
      reject("invalid_relations");
    for (const relation of Array.isArray(value.relations)
      ? value.relations
      : []) {
      if (
        !object(relation) ||
        !entityIds.has(relation.subject_id) ||
        !entityIds.has(relation.object_id) ||
        relation.subject_id === relation.object_id ||
        !states.has(relation.status) ||
        !Array.isArray(relation.source_ids) ||
        !relation.source_ids.length ||
        !relation.source_ids.every((id) => ids.has(id))
      )
        reject("invalid_relation", relation?.relation_id);
    }
  }
  const observations = Array.isArray(value.observations)
    ? value.observations
    : [];
  const observationIds = new Set();
  if (!object(value.detector) || !Array.isArray(value.detector.candidates))
    reject("invalid_detector");
  for (const candidate of Array.isArray(value.detector?.candidates)
    ? value.detector.candidates
    : [])
    if (
      !object(candidate) ||
      (candidate.score != null && !Number.isFinite(candidate.score))
    )
      reject("invalid_candidate_score", candidate?.anomaly_id);
  for (const observation of observations) {
    if (
      !object(observation) ||
      typeof observation.observation_id !== "string" ||
      observationIds.has(observation.observation_id) ||
      !validGeometry(observation.geometry) ||
      !Array.isArray(observation.source_ids) ||
      !observation.source_ids.length ||
      !observation.source_ids.every((id) => ids.has(id))
    )
      reject("invalid_observation", observation?.observation_id);
    if (
      value.schema_version === REPORT_VERSION &&
      !entityIds.has(observation?.entity_id)
    )
      reject("observation_unknown_entity", observation?.observation_id);
    observationIds.add(observation?.observation_id);
  }
  if (
    value.evidence_links !== undefined &&
    !Array.isArray(value.evidence_links)
  )
    reject("invalid_evidence_links");
  for (const link of Array.isArray(value.evidence_links)
    ? value.evidence_links
    : [])
    if (
      !object(link) ||
      !claimIds.has(link.claim_id) ||
      !ids.has(link.source_id) ||
      ![
        "SUPPORTS",
        "CONTRADICTS",
        "MENTIONS",
        "DERIVED_FROM",
        "UNVERIFIED_MATCH",
      ].includes(link.role)
    )
      reject("invalid_evidence_link", link.evidence_link_id);
  const features = value.map?.features;
  if (
    value.map?.type !== "FeatureCollection" ||
    !Array.isArray(features) ||
    features.length > 500
  )
    reject("invalid_map");
  else
    for (const feature of features) {
      const props = feature?.properties;
      if (
        feature?.type !== "Feature" ||
        !validGeometry(feature?.geometry) ||
        !object(props) ||
        !states.has(props.evidence_status) ||
        !Array.isArray(props.source_ids) ||
        !props.source_ids.length ||
        !props.source_ids.every((id) => ids.has(id))
      )
        reject("invalid_map_feature", props?.id);
      if (value.schema_version === REPORT_VERSION) {
        const observation = observations.find(
          (item) => item?.observation_id === props?.observation_id,
        );
        if (
          !observation ||
          canonicalJSON(observation.geometry) !==
            canonicalJSON(feature.geometry) ||
          canonicalJSON(observation.source_ids) !==
            canonicalJSON(props.source_ids)
        )
          reject("unsupported_map_geometry", props?.id);
      }
    }
  if (
    !object(value.charter) ||
    !value.charter.question ||
    !time(value.charter.publication_cutoff_utc)
  )
    reject("invalid_charter");
  if (
    value.schema_version === REPORT_VERSION &&
    (!object(value.execution) ||
      !time(value.execution.completed_at_utc) ||
      !time(value.execution.started_at_utc) ||
      Date.parse(value.execution.started_at_utc) >
        Date.parse(value.execution.completed_at_utc) ||
      !object(value.input_snapshot) ||
      !Array.isArray(value.hypotheses))
  )
    reject("missing_execution_contract");
  if (value.detector?.state !== "published_python_engine")
    issues.push({
      state: "warning",
      code: "baseline_unavailable",
      item_id: null,
    });
  if (!sources.length || sources.some((s) => !s.quote_span))
    issues.push({
      state: "warning",
      code: "source_text_unverified",
      item_id: null,
    });
  return {
    state: issues.some((i) => i.state === "blocked") ? "blocked" : "validated",
    issues,
  };
}
/** Only called with the server's existing evidence projection, never model geometry. */
export async function buildInvestigationReport(
  legacy,
  { startedAt, completedAt, inputHash = null } = {},
) {
  const report = structuredClone(legacy);
  report.schema_version = REPORT_VERSION;
  report.data_origin =
    legacy.synthetic === true ? "synthetic" : (legacy.data_origin ?? "unknown");
  report.observations = report.map.features.map((feature) => ({
    observation_id: "observation:" + feature.properties.id,
    entity_id: report.case_id,
    geometry: structuredClone(feature.geometry),
    source_ids: [...feature.properties.source_ids],
    observed_at_utc: null,
    interval: {
      from: report.charter.window_start,
      to: report.charter.window_end,
    },
    precision: "provider_reported_point",
  }));
  report.map.features.forEach((feature, index) => {
    feature.properties.title = report.claims[0]?.statement ?? report.case_id;
    feature.properties.observation_id =
      report.observations[index].observation_id;
  });
  report.evidence_links = report.claims.flatMap((claim) =>
    claim.source_ids.map((sourceId) => ({
      evidence_link_id: claim.claim_id + ":" + sourceId,
      claim_id: claim.claim_id,
      source_id: sourceId,
      role: "MENTIONS",
      status: claim.status,
      quote_span: null,
    })),
  );
  report.hypotheses =
    report.module_results.find((m) => m.module === "nv2-hypothesis-lab")?.result
      ?.hypotheses ?? [];
  report.entities = [
    {
      entity_id: report.case_id,
      kind: "event",
      status: "reported",
      source_ids: [report.source_ledger[0]?.source_id].filter(Boolean),
    },
  ];
  report.relations = null;
  report.relations_state = "not_evaluated";
  if (
    legacy.ai?.analysis_format === "nv-layers/1" &&
    Array.isArray(legacy.ai.result?.hypotheses)
  )
    report.hypotheses = legacy.ai.result.hypotheses.map(
      (hypothesis, index) => ({
        id: hypothesis.id ?? "H" + (index + 1),
        statement: hypothesis.claim,
        falsifier: hypothesis.falsifier,
        status: "inferred",
        model_assessment: legacy.ai.review_outcome && legacy.ai.review_outcome !== "reviewed" ? "open" : hypothesis.status,
        ...(legacy.ai.review_outcome ? {review_outcome:legacy.ai.review_outcome} : {}),
        source_ids: legacy.ai.result.source_ids,
        independent_verification: false,
      }),
    );
  report.input_snapshot = {
    dataset_snapshot: legacy.dataset_snapshot ?? null,
    hash: inputHash,
    hash_status: inputHash ? "input_hash_available" : "unknown",
    source_ids: report.source_ledger.map((s) => s.source_id),
    limitations: report.detector.warnings ?? [],
  };
  report.execution = {
    state: "partial",
    started_at_utc: startedAt ?? completedAt,
    completed_at_utc: completedAt,
    executor: "bounded_server_adapters",
    ai: report.ai,
    modules: report.execution_receipts ?? [],
    independent_verification: "unverified",
  };
  report.publication = {
    state: "not_applied",
    scope: "user_session_map",
    applied_at_utc: null,
  };
  report.validation = validateInvestigation(report, { draft: true });
  report.report_id = "report:" + (await contentHash(report));
  return report;
}
export function previewInvestigation(report) {
  const validation = validateInvestigation(report);
  return {
    report_id: report.report_id ?? null,
    transform_version: "nv-map/1",
    validation,
    features:
      validation.state === "validated"
        ? structuredClone(report.map.features)
        : [],
    excluded: validation.issues.filter((i) => i.state === "blocked"),
    publication: { state: "not_applied", scope: "user_session_map" },
  };
}

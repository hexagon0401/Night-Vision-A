// A review compares a reported event with country series. It does not re-score
// anomalies or infer event membership from a point, a date, or a headline.
export function investigationEvidence(investigation, payload, record) {
  const { charter, case_id, detector, source_ledger } = investigation;
  const ledger = new Map(source_ledger.map((s) => [s.source_id, s]));
  const claims = investigation.claims.slice(0, 1);
  const used = new Set(claims.flatMap((c) => c.source_ids));
  const observations = new Map(
    (payload?.case?.observations ?? []).map((o) => [o.observation_id, o]),
  );
  // Preserve the selected day's context even when no detector crossed a threshold.
  const end = Date.parse(charter.window_start);
  const eventWeek = [];
  for (const row of observations.values()) {
    const age = end - Date.parse(row.observed_at_utc);
    const ids = row.provenance?.source_ids;
    if (
      !(age >= 0 && age < 7 * 86400000) ||
      !ids?.length ||
      ids.some((id) => !ledger.has(id))
    )
      continue;
    if (eventWeek.length === 14) break;
    ids.forEach((id) => used.add(id));
    eventWeek.push({
      day: row.observed_at_utc.slice(0, 10),
      metric: row.metric,
      value: Number.isFinite(row.value) ? row.value : null,
      unit: row.unit,
      source_ids: ids,
    });
  }
  const candidates = [];
  const all = payload?.analysis?.anomalies ?? [];
  const ordered = [...all].reverse().sort((a, b) => {
    const priority = (c) =>
      c.window_end_utc?.slice(0, 10) === charter.window_start ? 1 : 0;
    return (
      priority(b) - priority(a) ||
      String(b.window_end_utc).localeCompare(String(a.window_end_utc))
    );
  });
  for (const a of ordered) {
    if (candidates.length === 2) break;
    if (!["median-mad", "cusum"].includes(a.detector)) continue;
    const rows = (a.observation_ids ?? []).map((id) => observations.get(id));
    const target = rows.at(-1);
    if (
      !target ||
      rows.length < 2 ||
      candidates.some((c) => c.metric === target.metric)
    )
      continue;
    if (
      rows.some(
        (o, i) =>
          !o ||
          !Number.isFinite(o.value) ||
          o.metric !== target.metric ||
          o.entity_id !== target.entity_id ||
          o.unit !== target.unit ||
          !Number.isFinite(Date.parse(o.observed_at_utc)) ||
          (i &&
            Date.parse(o.observed_at_utc) <=
              Date.parse(rows[i - 1].observed_at_utc)) ||
          !o.provenance?.source_ids?.length ||
          o.provenance.source_ids.some((id) => !ledger.has(id)),
      )
    )
      continue;
    if (
      rows[0].observed_at_utc !== a.window_start_utc ||
      target.observed_at_utc !== a.window_end_utc
    )
      continue;
    const prior = rows
      .slice(0, -1)
      .map((o) => o.value)
      .sort((a, b) => a - b);
    const median =
      (prior[Math.floor((prior.length - 1) / 2)] +
        prior[Math.floor(prior.length / 2)]) /
      2;
    const ids = [...new Set(rows.flatMap((o) => o.provenance.source_ids))];
    if (new Set([...used, ...ids]).size > 132) continue;
    ids.forEach((id) => used.add(id));
    candidates.push({
      anomaly_id: a.anomaly_id,
      detector: a.detector,
      metric: target.metric,
      unit: target.unit,
      score_uncalibrated: a.score,
      baseline_description: a.baseline_description,
      window_start_utc: a.window_start_utc,
      window_end_utc: a.window_end_utc,
      matches_event_start_day:
        a.window_end_utc.slice(0, 10) === charter.window_start,
      prior_count: prior.length,
      prior_median: median,
      value: target.value,
      delta: target.value - median,
      recent: rows.slice(-6).map((o) => ({
        day: o.observed_at_utc.slice(0, 10),
        value: o.value,
        source_ids: o.provenance.source_ids,
      })),
      source_ids: ids,
    });
  }
  // Catalog items are leads only. Do not relay provider URLs, images or keys.
  const leads = [];
  for (const s of source_ledger) {
    if (!s.catalog_title || used.has(s.source_id) || leads.length >= 4)
      continue;
    if (
      s.published_at &&
      !(
        Date.parse(s.published_at) <= Date.parse(charter.publication_cutoff_utc)
      )
    )
      continue;
    leads.push({
      title: s.catalog_title,
      published_at: s.published_at,
      source_ids: [s.source_id],
    });
    used.add(s.source_id);
  }
  const sources = [...used].map((id) => {
    const s = ledger.get(id);
    return {
      source_id: id,
      family: s?.independence_group ?? s?.publisher ?? null,
    };
  });
  const event =
    record?.id === case_id && used.has(case_id)
      ? {
          source_ids: [case_id],
          country: record.country,
          start_day: record.day,
          end_day: record.end_day,
          acquired_at: record.acquired_at,
          version: record.version,
          dataset: record.dataset,
          reported_actors: (record.actors ?? [])
            .slice(0, 6)
            .map((name) => String(name).slice(0, 100)),
          conflict_type: record.conflict_type,
          position_precision: record.precision,
          fatality_estimates:
            record.fatality_validation === "invalid_provider_estimates"
              ? null
              : {
                  low: record.low ?? null,
                  best: record.best ?? null,
                  high: record.high ?? null,
                },
        }
      : null;
  return {
    case_id,
    charter,
    event,
    claims,
    candidates,
    country_week_ending_event_start: eventWeek,
    sources,
    catalog_leads_only: leads,
    unreviewed_candidates: all.length - candidates.length,
    warnings: [
      "National series use start-day buckets. Missing days are unknown. Same-day association is not attribution. Catalog titles are unverified leads only.",
      ...(detector.warnings ?? [])
        .slice(0, 3)
        .map((w) => String(w).slice(0, 180)),
    ],
  };
}

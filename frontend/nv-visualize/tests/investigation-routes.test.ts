import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";
vi.mock("../../../services/cloudflare/auth.js", () => ({
  requireUser: vi.fn(async (request: Request) => {
    const id = request.headers.get("x-test-user");
    if (!id) throw new Error("github_login_required");
    return { user_id: id };
  }),
}));
vi.mock("../../../services/cloudflare/nv2-engine.js", () => ({
  readInvestigation: vi.fn(),
}));
vi.mock("../../../services/cloudflare/ai.js", () => ({
  caseEvidence: vi.fn(),
}));
vi.mock("../../../services/cloudflare/investigation-reason.js", () => ({
  interpretInvestigation: vi.fn(),
}));
import { readInvestigation } from "../../../services/cloudflare/nv2-engine.js";
import { interpretInvestigation as reason } from "../../../services/cloudflare/investigation-reason.js";
import { reportRoute } from "../../../services/cloudflare/investigation-reports.js";
const origin = "https://nv.example.test";
const now = "2026-11-12T08:00:00Z";
function database() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(
    readFileSync(
      new URL(
        "../../../services/cloudflare/migrations/0003_event_context.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  return {
    prepare(sql: string) {
      return {
        bind(...args: any[]) {
          return {
            async first() {
              return sqlite.prepare(sql).get(...args) ?? null;
            },
            async run() {
              const value = sqlite.prepare(sql).run(...args);
              return { meta: { changes: Number(value.changes) } };
            },
          };
        },
      };
    },
    sqlite,
  };
}
function investigation() {
  return {
    schema_version: "nv-investigation/2.0",
    case_id: "event:synthetic",
    charter: {
      question: "SYNTHETIC ONLY",
      window_start: "2026-10-01",
      window_end: "2026-10-02",
      publication_cutoff_utc: now,
    },
    source_ledger: [
      {
        source_id: "source:synthetic",
        url: "https://example.test/synthetic",
        publisher: "SYNTHETIC",
        published_at: null,
        retrieved_at: now,
        quote_span: null,
      },
    ],
    claims: [
      {
        claim_id: "claim:synthetic",
        statement: "SYNTHETIC ONLY",
        status: "reported",
        source_ids: ["source:synthetic"],
      },
    ],
    module_results: [],
    map: {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          geometry: { type: "Point", coordinates: [30, 20] },
          properties: {
            id: "event:synthetic",
            source_ids: ["source:synthetic"],
            evidence_status: "reported",
          },
        },
      ],
    },
    detector: { state: "waiting_for_baseline", candidates: [], warnings: [] },
    ai: { state: "not_requested" },
  };
}
function call(
  env: any,
  path: string,
  method = "GET",
  data?: unknown,
  user = "synthetic-owner",
) {
  const request = new Request(origin + path, {
    method,
    headers: {
      Origin: origin,
      "Content-Type": "application/json",
      ...(user ? { "x-test-user": user } : {}),
    },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  });
  return reportRoute(request, env, new URL(request.url));
}
afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
test("report creation, read-only preview, authenticated idempotent application and ownership use real SQLite", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw Error("Network forbidden in synthetic test");
    }),
  );
  const DB = database(),
    env = { DB };
  vi.mocked(readInvestigation).mockResolvedValue({
    investigation: investigation(),
    r: { id: "event:synthetic", hash: "synthetic-input" },
    payload: null,
  });
  try {
    const report = await (
      await call(env, "/api/v2/engine/reports", "POST", {
        event_id: "event:synthetic",
      })
    ).json();
    expect(report.schema_version).toBe("nv-investigation/2.1");
    expect(reason).not.toHaveBeenCalled();
    const before = DB.sqlite
      .prepare("SELECT COUNT(*) AS n FROM context_reviews")
      .get()!.n;
    const path = "/api/v2/engine/reports/" + report.report_id;
    const preview = await (await call(env, path + "/map-preview")).json();
    expect(preview.features).toHaveLength(1);
    expect(preview.publication.state).toBe("not_applied");
    expect(
      DB.sqlite.prepare("SELECT COUNT(*) AS n FROM context_reviews").get()!.n,
    ).toBe(before);
    const a = await (await call(env, path + "/map-apply", "POST", {})).json();
    const b = await (await call(env, path + "/map-apply", "POST", {})).json();
    expect(a.publication).toEqual(b.publication);
    expect(a.publication.state).toBe("authorized");
    expect(a.publication.rendered_at_utc).toBeNull();
    await expect(
      call(env, path, "GET", undefined, "other-owner"),
    ).rejects.toThrow("report_not_found");
    await expect(call(env, path, "GET", undefined, "")).rejects.toThrow(
      "github_login_required",
    );
    const request = new Request(origin + path + "/map-apply", {
      method: "POST",
      headers: {
        Origin: "https://foreign.example",
        "x-test-user": "synthetic-owner",
      },
    });
    await expect(
      reportRoute(request, env, new URL(request.url)),
    ).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    DB.sqlite.close();
  }
});
test("deep jobs persist partial results, enforce lease ownership and resume at the failed role", async () => {
  const DB = database(),
    env = { DB };
  vi.mocked(readInvestigation).mockResolvedValue({
    investigation: investigation(),
    r: { id: "event:synthetic", hash: "synthetic-input" },
    payload: null,
  });
  const response = {
    status: "validated",
    model: "synthetic-model",
    result: {
      summary: [],
      alternatives: [],
      counterevidence: [],
      unknowns: [],
    },
    generation: { usage: null },
  };
  vi.mocked(reason)
    .mockResolvedValueOnce(response)
    .mockRejectedValueOnce(Error("ai_daily_budget_exhausted"));
  try {
    const partial = await (
      await call(env, "/api/v2/engine/reports", "POST", {
        event_id: "event:synthetic",
        analyze: true,
        deep: true,
      })
    ).json();
    expect(partial.continuation.completed_steps).toBe(1);
    expect(partial.continuation.state).toBe("partial");
    const jobId = partial.continuation.job_id;
    const resume = "/api/v2/engine/report-jobs/" + jobId + "/resume";
    const stopped = await (await call(env, resume, "POST", {})).json();
    expect(stopped.continuation.stop_reason).toBe("ai_daily_budget_exhausted");
    const body = JSON.parse(
      String(
        DB.sqlite
          .prepare("SELECT body FROM context_reviews WHERE id=?")
          .get(jobId)!.body,
      ),
    );
    body.lease_until = Date.now() + 10000;
    DB.sqlite
      .prepare("UPDATE context_reviews SET body=? WHERE id=?")
      .run(JSON.stringify(body), jobId);
    await expect(call(env, resume, "POST", {})).rejects.toThrow(
      "analysis_busy_or_job_unavailable",
    );
    body.lease_until = 0;
    DB.sqlite
      .prepare("UPDATE context_reviews SET body=? WHERE id=?")
      .run(JSON.stringify(body), jobId);
    vi.mocked(reason).mockReset().mockResolvedValue(response);
    let complete = await (await call(env, resume, "POST", {})).json();
    while (complete.continuation.stop_reason === "batch_pending")
      complete = await (await call(env, resume, "POST", {})).json();
    expect(complete.continuation.completed_steps).toBe(6);
    expect(reason).toHaveBeenCalledTimes(5);
    const again = await (await call(env, resume, "POST", {})).json();
    expect(again.report_id).toBe(complete.report_id);
    expect(reason).toHaveBeenCalledTimes(5);
    await expect(
      call(
        env,
        "/api/v2/engine/reports",
        "POST",
        { event_id: "different:synthetic", analyze: true, deep: true },
        "other-owner",
      ),
    ).rejects.toThrow("ai_deep_daily_budget");
  } finally {
    DB.sqlite.close();
  }
});

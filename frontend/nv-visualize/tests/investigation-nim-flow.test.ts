import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
vi.mock("../../../services/cloudflare/auth.js", () => ({
  requireUser: vi.fn(async () => ({ user_id: "synthetic-owner" })),
}));
vi.mock("../../../services/cloudflare/nv2-engine.js", () => ({
  readInvestigation: vi.fn(),
}));
vi.mock("../../../services/cloudflare/nim.js", () => ({
  completion: vi.fn(),
  selectModel: vi.fn(async (_env: any, model: string) => ({
    model,
    requested_model: model,
  })),
  nimHealth: vi.fn(),
  reasoningMode: vi.fn(),
}));
import { readInvestigation } from "../../../services/cloudflare/nv2-engine.js";
import { completion } from "../../../services/cloudflare/nim.js";
import { reportRoute } from "../../../services/cloudflare/investigation-reports.js";
import { validateInvestigation } from "../../../shared/investigation-report.mjs";
import legacy from "../../../examples/investigation/synthetic-input.json";

test("real route, SQLite reservations, six full role calls and map preview preserve provenance and quota counts", async () => {
  const db = new DatabaseSync(":memory:");
  for (const name of ["0001_monitor.sql", "0003_event_context.sql"])
    db.exec(
      readFileSync(
        new URL(
          "../../../services/cloudflare/migrations/" + name,
          import.meta.url,
        ),
        "utf8",
      ),
    );
  let queries = 0;
  const DB = {
    prepare(sql: string) {
      return {
        bind(...args: any[]) {
          return {
            sql,
            async first() {
              queries++;
              return db.prepare(sql).get(...args) ?? null;
            },
            async run() {
              queries++;
              return {
                meta: { changes: Number(db.prepare(sql).run(...args).changes) },
              };
            },
            async all() {
              queries++;
              return { results: db.prepare(sql).all(...args) };
            },
          };
        },
      };
    },
    async batch(statements: any[]) {
      const result = [];
      db.exec("BEGIN");
      try {
        for (const statement of statements)
          result.push(
            statement.sql.includes("RETURNING")
              ? await statement.all()
              : await statement.run(),
          );
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
  const env = {
    DB,
    NIM_ENABLED: "true",
    NIM_MODEL: "synthetic-A",
    NIM_REVIEW_MODEL: "synthetic-B",
    NVIDIA_API_KEY_A: "synthetic-a",
    NVIDIA_API_KEY_B: "synthetic-b",
  };
  vi.mocked(readInvestigation).mockResolvedValue({
    investigation: structuredClone(legacy),
    r: { id: legacy.case_id, hash: "a".repeat(64) },
    payload: null,
  });
  vi.mocked(completion).mockImplementation(async (_env: any, options: any) => ({
    diagnostic: { usage: { total_tokens: 12 } },
    report:
      options.model === "synthetic-A"
        ? {
            sections: Object.fromEntries(
              ["PLANNER", "L0", "L1", "L2", "L2.5", "L3", "L4", "RETRO"].map(
                (phase) => [phase, "SYNTHETIC ONLY bounded evidence [S:S1]"],
              ),
            ),
            source_ids: ["S1"],
            hypotheses: [
              {
                id: "H1",
                claim: "Synthetic unverified hypothesis",
                falsifier: "Synthetic falsification test",
                status: "open",
              },
            ],
            changes: "Synthetic feedback handled",
            research_requests: [],
          }
        : {
            verdict: "null",
            critique: "Synthetic evidence gap [S:S1]",
            source_ids: ["S1"],
            rubric: Array.from({ length: 9 }, () => ({
              criterion: "Synthetic criterion",
              score: 0,
              max: 2,
            })),
            research_requests: [],
          },
  }));
  const call = async (path: string, body?: unknown) => {
    const request = new Request("https://nv.example.test" + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Origin: "https://nv.example.test",
        "Content-Type": "application/json",
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const before = queries;
    const response = await reportRoute(request, env, new URL(request.url));
    expect(queries - before).toBeLessThanOrEqual(35); // leaves 15 queries for real auth/init/snapshot reads
    return response.json();
  };
  try {
    let report = await call("/api/v2/engine/reports", {
      event_id: legacy.case_id,
      analyze: true,
      deep: true,
    });
    expect(report.continuation.completed_steps).toBe(1);
    while (report.continuation.stop_reason === "batch_pending")
      report = await call(
        "/api/v2/engine/report-jobs/" + report.continuation.job_id + "/resume",
        {},
      );
    expect(report.continuation.completed_steps).toBe(6);
    expect(report.continuation.state).toBe("complete");
    const second = JSON.parse(
      vi.mocked(completion).mock.calls[2][1].messages[1].content,
    );
    expect(second.previous_analysis.sections.L4).toContain("[S:S1]");
    expect(second.prior_review.verdict).toBe("null");
    expect(report.ai.review_outcome).toBe("null_result");
    expect(report.hypotheses[0].model_assessment).toBe("open");
    expect(report.ai.analysis_format).toBe("nv-layers/1");
    expect(report.hypotheses[0].status).toBe("inferred");
    expect(report.ai.external_research_performed).toBe(false);
    expect(validateInvestigation(report).state).toBe("validated");
    expect(completion).toHaveBeenCalledTimes(6);
    expect(
      db
        .prepare("SELECT bucket,count FROM quotas ORDER BY bucket")
        .all()
        .map((row) => [row.bucket, row.count]),
    ).toEqual([
      ["nim", 6],
      ["review", 3],
      ["user:synthetic-owner", 6],
    ]);
    const preview = await call(
      "/api/v2/engine/reports/" + report.report_id + "/map-preview",
    );
    expect(preview.features).toHaveLength(1);
    expect(preview.publication.state).toBe("not_applied");
    expect(completion).toHaveBeenCalledTimes(6);
    const restored = await call(
      "/api/v2/engine/report-jobs/" + report.continuation.job_id + "/resume",
      {},
    );
    expect(restored.report_id).toBe(report.report_id);
    expect(completion).toHaveBeenCalledTimes(6);
    const apply = await call(
      "/api/v2/engine/reports/" + report.report_id + "/map-apply",
      {},
    );
    expect(apply.publication.state).toBe("authorized");
    expect(apply.publication.rendered_at_utc).toBeNull();
  } finally {
    db.close();
    vi.clearAllMocks();
  }
});

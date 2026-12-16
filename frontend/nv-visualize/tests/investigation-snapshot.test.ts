import { expect, test, vi } from "vitest";
vi.mock("../../../services/cloudflare/event-context.js", () => ({
  resolveEvent: vi.fn(async () => ({
    snapshot: "synthetic-old-snapshot",
    r: {
      id: "ucdp:synthetic",
      title: "SYNTHETIC ONLY",
      country: "SYNTHETIC",
      day: "2026-01-01",
      end_day: "2026-01-02",
      lat: 0,
      lon: 0,
      precision: 1,
      hash: "a".repeat(64),
    },
  })),
}));
import { readInvestigation } from "../../../services/cloudflare/nv2-engine.js";
test("baseline and context are read from the resolved event snapshot even when publication could advance heads", async () => {
  const calls: { sql: string; args: any[] }[] = [];
  const env = {
    DB: {
      prepare(sql: string) {
        return {
          bind(...args: any[]) {
            calls.push({ sql, args });
            return {
              async first() {
                return null;
              },
              async all() {
                return { results: [] };
              },
            };
          },
        };
      },
    },
  };
  const { investigation } = await readInvestigation(env, "ucdp:synthetic");
  const query = calls.find((c) => c.sql.includes("FROM cases"))!;
  expect(query.sql).toContain("WHERE snapshot=?");
  expect(query.sql).not.toContain("JOIN heads");
  expect(query.args).toEqual(["synthetic-old-snapshot", "SYNTHETIC"]);
  expect(investigation.dataset_snapshot).toBe("synthetic-old-snapshot");
  expect(
    calls.find((c) => c.sql.includes("event_context_cache"))!.args.at(-1),
  ).toBe("context:5:synthetic-old-snapshot");
});

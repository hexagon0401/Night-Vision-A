import { expect, test } from "@playwright/test";
const viewports = [
  [320, 400],
  [320, 480],
  [320, 568],
  [390, 844],
  [768, 1024],
  [1024, 768],
  [1366, 768],
  [1440, 900],
  [1920, 1080],
  [844, 390],
];
const record = {
  id: "ucdp:synthetic",
  kind: "ucdp",
  title: "SYNTHETIC ONLY — long title ".repeat(5),
  country: "SYNTHETIC",
  day: "2026-11-01",
  end_day: "2026-11-02",
  lat: 20,
  lon: 30,
  precision: 1,
  low: null,
  best: null,
  high: null,
  hash: "synthetic-input",
  version: "fixture",
  actors: [],
  source_url: "https://example.test/",
};
for (const [width, height] of viewports)
  test(`console header, real close target and scrolling ${width}x${height}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.hostname !== "127.0.0.1") return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      const values: Record<string, unknown> = {
        "/api/auth/me": { configured: true, user: null },
        "/api/v2/status": {
          runs_per_day: 12,
          last_success: null,
          stale: true,
          runs: [],
          providers: [],
        },
        "/api/v2/overview": { countries: [] },
        "/api/v2/cases": { cases: [] },
        "/api/v2/events": { records: [record] },
        "/api/v2/monitor-summary": { result: null },
        "/api/v2/ontology/status": { enabled: false, ready: false },
      };
      return route.fulfill({ json: values[url.pathname] ?? {} });
    });
    await page.goto("/?view=monitor");
    const login = page.getByRole("link", { name: "GitHub 로그인" });
    await expect(login).toBeVisible();
    const header = await page.locator(".topbar").boundingBox();
    const account = await login.boundingBox();
    expect(header!.x).toBeGreaterThanOrEqual(0);
    expect(header!.x + header!.width).toBeLessThanOrEqual(width);
    expect(account!.x + account!.width).toBeLessThanOrEqual(width);
    expect(account!.height).toBeGreaterThanOrEqual(44);
    await page.getByRole("button", { name: "현황", exact: true }).click();
    await page.getByRole("tab", { name: "사건 목록", exact: true }).click();
    await page.locator('[data-event-id="ucdp:synthetic"]').click();
    const detail = page.getByRole("region", { name: "사건 상세", exact: true });
    await expect(detail).toBeVisible();
    const close = detail.getByRole("button", { name: "닫기", exact: true });
    const box = await close.boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);
    const before = box!.y;
    await detail.locator(".panel-body").evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    expect((await close.boundingBox())!.y).toBe(before);
    expect(
      await page
        .locator(".map")
        .evaluate((el) => el.getBoundingClientRect().height),
    ).toBeGreaterThan(0);
    if (width <= 767 && height <= 600) {
      const bounds = await detail.boundingBox();
      expect(bounds!.height).toBe(height);
    }
    expect(
      await close.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return el.contains(
          document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
        );
      }),
    ).toBe(true);
    await close.click();
    await expect(detail).toBeHidden();
    await page.getByText("지도 도구", { exact: true }).click();
    await page.getByText("사건 표시", { exact: true }).click();
    await page.getByLabel("사건 색상", { exact: true }).selectOption("amber");
    await page.keyboard.press("Escape");
    await expect(page.locator(".layer-control")).not.toHaveAttribute(
      "open",
      "",
    );
    await page.getByText("지도 도구", { exact: true }).click();
    await expect(page.getByLabel("사건 색상", { exact: true })).toHaveValue(
      "amber",
    );
    await page.screenshot({
      path: test.info().outputPath(`console-${width}x${height}.png`),
    });
    expect(errors).toEqual([]);
  });

for (const width of [1440, 390])
  test(`synthetic report to explicit map application and JSON download ${width}px`, async ({
    page,
  }) => {
    const { readFileSync } = await import("node:fs");
    const report = JSON.parse(
      readFileSync(
        new URL(
          "../../../examples/investigation/synthetic-report.json",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    await page.setViewportSize({ width, height: 900 });
    let reportWrites = 0,
      applications = 0;
    const fixture = { ...record, lat: 0, lon: 0 };
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.hostname !== "127.0.0.1") return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      if (url.pathname === "/api/v2/engine/reports") {
        reportWrites++;
        expect(route.request().postDataJSON().analyze).toBe(false);
        return route.fulfill({ json: report });
      }
      if (url.pathname.endsWith("/map-apply")) {
        applications++;
        return route.fulfill({
          json: {
            report_id: report.report_id,
            features: report.map.features,
            publication: { state: "authorized" },
          },
        });
      }
      const values: Record<string, unknown> = {
        "/api/auth/me": {
          configured: true,
          user: { login: "synthetic-owner" },
        },
        "/api/v2/status": {
          runs_per_day: 12,
          last_success: null,
          stale: true,
          runs: [],
          providers: [],
        },
        "/api/v2/overview": { countries: [] },
        "/api/v2/cases": { cases: [] },
        "/api/v2/events": { records: [fixture] },
        "/api/v2/monitor-summary": { result: null },
        "/api/v2/ontology/status": { enabled: false, ready: false },
        "/api/v2/engine/investigate": {
          ...report,
          schema_version: "nv-investigation/2.0",
        },
      };
      return route.fulfill({ json: values[url.pathname] ?? {} });
    });
    await page.goto("/?view=monitor");
    await page.getByRole("button", { name: "현황", exact: true }).click();
    await page.getByRole("tab", { name: "사건 목록", exact: true }).click();
    await page.locator('[data-event-id="ucdp:synthetic"]').click();
    const detail = page.getByRole("region", { name: "사건 상세", exact: true });
    await detail
      .getByRole("button", { name: "NV 엔진으로 검토", exact: true })
      .click();
    const engine = detail.getByRole("region", { name: "NV 조사", exact: true });
    await expect(engine).toContainText("기존 근거 조회됨");
    expect(reportWrites).toBe(0);
    expect(applications).toBe(0);
    await engine
      .getByRole("button", { name: "보고서 만들기", exact: true })
      .click();
    await expect(engine).toContainText("보고서 준비됨");
    expect(reportWrites).toBe(1);
    expect(applications).toBe(0);
    await engine
      .getByRole("button", { name: "지도 미리보기", exact: true })
      .click();
    await expect(engine.locator(".report-preview")).toContainText(
      "미리보기 1개",
    );
    expect(applications).toBe(0);
    await engine
      .getByRole("button", { name: "지도에 적용", exact: true })
      .click();
    await expect(engine).toContainText("현재 지도에 적용됨");
    expect(applications).toBe(1);
    const download = page.waitForEvent("download");
    await engine
      .getByRole("button", { name: "JSON 저장", exact: true })
      .click();
    expect((await download).suggestedFilename()).toBe("NV-investigation.json");
    await page.screenshot({
      path: test.info().outputPath(`investigation-${width}.png`),
    });
    await engine
      .getByRole("button", { name: "적용 취소", exact: true })
      .click();
    await expect(engine).toContainText("지도 적용 취소됨");
    expect(applications).toBe(1);
  });

test("evidence-only file preview renders and can be picked without any source events", async ({
  page,
}) => {
  const { readFileSync } = await import("node:fs");
  const report = readFileSync(
    new URL(
      "../../../examples/investigation/synthetic-report.json",
      import.meta.url,
    ),
    "utf8",
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() =>
    localStorage.setItem(
      "nv:camera:v1",
      JSON.stringify({ center: [0, 0], zoom: 4 }),
    ),
  );
  await page.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (u.hostname !== "127.0.0.1") return route.abort();
    if (!u.pathname.startsWith("/api/")) return route.continue();
    const values: Record<string, unknown> = {
      "/api/auth/me": { configured: true, user: { login: "synthetic-owner" } },
      "/api/v2/status": {
        runs_per_day: 12,
        last_success: null,
        stale: true,
        runs: [],
        providers: [],
      },
      "/api/v2/overview": { countries: [] },
      "/api/v2/cases": { cases: [] },
      "/api/v2/events": { records: [] },
      "/api/v2/monitor-summary": { result: null },
      "/api/v2/ontology/status": { enabled: false, ready: false },
    };
    return route.fulfill({ json: values[u.pathname] ?? {} });
  });
  await page.goto("/?view=monitor");
  await expect(page.locator(".monitor-notice")).toContainText(
    "기존 자료 미확인",
  );
  await page
    .getByLabel("NV2 근거 지도 JSON", { exact: true })
    .setInputFiles({
      name: "synthetic-report.json",
      mimeType: "application/json",
      buffer: Buffer.from(report),
    });
  const preview = page.getByRole("region", { name: "지도 파일 미리보기" });
  await expect(preview).toBeVisible();
  const info = page.getByRole("region", { name: "지도 근거 상세" });
  const map = await page.locator(".map").boundingBox();
  await expect
    .poll(async () => {
      await page.mouse.click(map!.x + map!.width / 2, map!.y + map!.height / 2);
      return info.isVisible();
    })
    .toBe(true);
  await expect(info).toContainText("source:synthetic-only");
  await expect(info).toContainText("시나리오");
  await info.getByRole("button", { name: "지도 근거 닫기" }).click();
  await expect(preview).toBeVisible();
  await preview.getByRole("button", { name: "개인 지도에 적용" }).click();
  await expect(preview).toBeHidden();
  await expect(page.locator(".map-message")).toContainText("독립 검증 미수행");
});

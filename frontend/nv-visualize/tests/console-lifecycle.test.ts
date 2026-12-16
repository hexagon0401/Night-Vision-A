// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
vi.mock("../src/ui/controls", () => ({ accountControl: () => () => {} }));
import { mountBeta } from "../src/beta/view";
import { installPanelHost } from "../src/ui/panel-host";
const settle = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve();
};
afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
test("replaced panel has one scrolling body and Escape restores the opening control", async () => {
  const host = document.createElement("main");
  host.innerHTML =
    '<button id="open">Open</button><section class="monitor-panel" hidden><div class="inspector-header"><h2>First</h2><button>닫기</button></div><p>FIRST</p></section><section class="monitor-evidence" hidden><div class="inspector-header"><h2>Second</h2><button>닫기</button></div><p>SECOND</p></section>';
  document.body.append(host);
  const panels = host.querySelectorAll<HTMLElement>("section");
  const open = host.querySelector<HTMLButtonElement>("#open")!;
  open.focus();
  panels.forEach((panel) => {
    panel.querySelector("button")!.onclick = () => {
      panel.hidden = true;
    };
  });
  const dispose = installPanelHost(host);
  try {
    panels[0].hidden = false;
    await settle();
    expect(host.classList.contains("panel-open")).toBe(true);
    expect(panels[0].querySelectorAll(":scope>.panel-body")).toHaveLength(1);
    panels[1].hidden = false;
    await settle();
    expect(panels[0].hidden).toBe(true);
    expect(panels[1].hidden).toBe(false);
    panels[1].querySelector("button")!.focus();
    host.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    await settle();
    expect(panels[1].hidden).toBe(true);
    expect(document.activeElement).toBe(open);
  } finally {
    dispose();
  }
});
test("late beta report cannot replace the newer selection, and empty refresh clears busy state", async () => {
  const pending = new Map<string, (body: any) => void>();
  const mock = vi.fn(
    (url: string) =>
      new Promise((resolve) =>
        pending.set(url, (body) =>
          resolve({ ok: true, json: async () => body }),
        ),
      ),
  );
  vi.stubGlobal("fetch", mock);
  const host = document.createElement("main");
  document.body.append(host);
  const dispose = mountBeta(host);
  const data = (name: string) => ({
    topic: name,
    state: "complete",
    cutoff: "2026-11-12T08:00:00Z",
    models: { analyst: "synthetic-A", critic: "synthetic-B" },
    input: { sources: [] },
    steps: [],
  });
  try {
    pending.get("/api/v2/beta")!({
      runs: [
        { id: "A", cutoff: "SYNTHETIC", state: "partial" },
        { id: "B", cutoff: "SYNTHETIC", state: "partial" },
      ],
    });
    await settle();
    // A finishes so the list is enabled; subsequent A request deliberately ignores abort.
    pending.get("/api/v2/beta/A")!(data("FIRST"));
    await settle();
    const select = host.querySelector("select")!;
    select.value = "A";
    select.dispatchEvent(new Event("change"));
    await settle();
    const late = pending.get("/api/v2/beta/A")!;
    select.value = "B";
    select.dispatchEvent(new Event("change"));
    await settle();
    pending.get("/api/v2/beta/B")!(data("SECOND"));
    await settle();
    late(data("OLD"));
    await settle();
    expect(host.textContent).toContain("SECOND");
    expect(host.textContent).not.toContain("OLD");
    select.value = "A";
    select.dispatchEvent(new Event("change"));
    await settle();
    const stale = pending.get("/api/v2/beta/A")!;
    Array.from(host.querySelectorAll("button"))
      .find((button) => button.textContent === "새로고침")!
      .click();
    await settle();
    pending.get("/api/v2/beta")!({ runs: [] });
    await settle();
    stale(data("STALE"));
    await settle();
    expect(host.textContent).toContain("아직 베타 실행 결과가 없습니다");
    expect(host.querySelector("[aria-busy=true]")).toBeNull();
    expect(host.textContent).not.toContain("STALE");
  } finally {
    dispose();
  }
});

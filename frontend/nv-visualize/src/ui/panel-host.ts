import { createElement, X } from "lucide";
/** One dismissal owner and one independently scrolling body per map surface. */
export function installPanelHost(host: HTMLElement) {
  const selector =
    ".monitor-panel,.monitor-evidence,.ontology-dossier,.tool-panel";
  const known = new Map<HTMLElement, boolean>();
  const returns = new WeakMap<HTMLElement, HTMLElement>();
  let active: HTMLElement | null = null;
  let disposed = false;
  let fullSurface: HTMLElement | null = null;
  const inertStates = new Map<HTMLElement, boolean>();
  function restoreBackground() {
    for (const [element, inert] of inertStates) element.inert = inert;
    inertStates.clear();
  }
  function visible(panel: HTMLElement) {
    return !panel.hidden && panel.isConnected;
  }
  function reconcile() {
    if (disposed) return;
    observer.disconnect();
    const panels = Array.from(host.querySelectorAll<HTMLElement>(selector));
    for (const panel of panels) {
      const header = panel.querySelector<HTMLElement>(
        ":scope > .inspector-header,:scope > .ontology-dossier-header,:scope > header",
      );
      if (header) {
        header.classList.add("panel-header");
        const close =
          header.querySelector<HTMLButtonElement>("[data-panel-close]") ??
          header.querySelector<HTMLButtonElement>("button");
        if (close) {
          if (!close.getAttribute("aria-label"))
            close.setAttribute(
              "aria-label",
              close.textContent?.trim() || "닫기",
            );
          close.classList.add("panel-dismiss");
          close.title = close.getAttribute("aria-label")!;
          close.dataset.panelClose = "true";
          if (!header.querySelector(".panel-expand")) {
            const expand = document.createElement("button");
            expand.className = "panel-expand";
            expand.textContent = "확대";
            expand.setAttribute("aria-label", "패널 확대");
            expand.setAttribute("aria-expanded", "false");
            expand.onclick = () => {
              const expanded = panel.classList.toggle("panel-expanded");
              expand.textContent = expanded ? "축소" : "확대";
              expand.setAttribute(
                "aria-label",
                expanded ? "패널 축소" : "패널 확대",
              );
              expand.setAttribute("aria-expanded", String(expanded));
            };
            header.insertBefore(expand, close);
          }
          if (!close.querySelector("svg"))
            close.append(
              createElement(X, {
                width: "18",
                height: "18",
                "aria-hidden": "true",
              }),
            );
        }
        if (!panel.querySelector(":scope > .panel-body")) {
          const body = document.createElement("div");
          body.className = "panel-body";
          body.tabIndex = 0;
          body.setAttribute(
            "aria-label",
            (panel.getAttribute("aria-label") ?? "패널") + " 내용",
          );
          for (const child of Array.from(panel.children))
            if (child !== header) body.append(child);
          panel.append(body);
        }
      }
      const open = visible(panel);
      if (open && !known.get(panel)) {
        if (active && active !== panel) {
          active.hidden = true;
          active.dispatchEvent(new Event("nv:surface-hidden"));
          known.set(active, false);
        }
        host
          .querySelector<HTMLDetailsElement>(".layer-control")
          ?.removeAttribute("open");
        active = panel;
        if (
          document.activeElement instanceof HTMLElement &&
          !panel.contains(document.activeElement)
        )
          returns.set(panel, document.activeElement);
      }
      if (!open && known.get(panel)) {
        panel.dispatchEvent(new Event("nv:surface-hidden"));
        if (active === panel) {
          active = null;
          host.classList.remove("panel-open");
          restoreBackground();
          const previous = returns.get(panel);
          const target =
            previous?.isConnected && !previous.closest("[hidden]")
              ? previous
              : host.querySelector<HTMLElement>(".topbar button,.topbar a");
          target?.focus({ preventScroll: true });
        }
      }
      known.set(panel, open);
    }
    for (const panel of known.keys())
      if (!panel.isConnected) {
        known.delete(panel);
        if (active === panel) active = null;
      }
    host.classList.toggle("panel-open", active !== null);
    restoreBackground();
    const tools = host.querySelector<HTMLElement>(".layer-control[open]");
    const surface = active ?? tools;
    const bounds = surface?.getBoundingClientRect();
    fullSurface =
      bounds &&
      bounds.height >= window.innerHeight - 2 &&
      bounds.width >= window.innerWidth - 2
        ? surface
        : null;
    if (fullSurface) {
      const main = host.querySelector("main") ?? host;
      for (const child of Array.from(main.children))
        if (
          child instanceof HTMLElement &&
          child !== fullSurface &&
          !child.contains(fullSurface)
        ) {
          inertStates.set(child, child.inert);
          child.inert = true;
        }
    }
    observer.observe(host, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["hidden", "open", "data-signal-map"],
    });
  }
  const observer = new MutationObserver(reconcile);
  const escape = (event: KeyboardEvent) => {
    if (event.key === "Tab" && fullSurface) {
      const controls = Array.from(
        fullSurface.querySelectorAll<HTMLElement>(
          "button,a[href],input,select,textarea,[tabindex]",
        ),
      ).filter(
        (element) =>
          element.tabIndex >= 0 &&
          !element.hasAttribute("disabled") &&
          element.getClientRects().length,
      );
      if (
        controls.length &&
        ((event.shiftKey && document.activeElement === controls[0]) ||
          (!event.shiftKey && document.activeElement === controls.at(-1)))
      ) {
        event.preventDefault();
        (event.shiftKey ? controls.at(-1) : controls[0])?.focus();
      }
      return;
    }
    if (event.key !== "Escape") return;
    const menu = host.querySelector<HTMLDetailsElement>(
      ".utility-menu[open],.account-menu[open],.layer-control[open]",
    );
    if (menu) {
      menu.open = false;
      menu.querySelector<HTMLElement>("summary")?.focus();
    } else if (active)
      active.querySelector<HTMLButtonElement>("[data-panel-close]")?.click();
    else return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  host.addEventListener("keydown", escape, true);
  window.addEventListener("resize", reconcile);
  reconcile();
  return () => {
    disposed = true;
    observer.disconnect();
    host.removeEventListener("keydown", escape, true);
    window.removeEventListener("resize", reconcile);
    restoreBackground();
    known.clear();
  };
}

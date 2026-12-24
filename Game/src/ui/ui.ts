// UI layers: full screens (menu, hero select), the HUD, modal panels with a back stack, toasts, banners.
import { button, h } from "./dom";

interface PanelEntry { el: HTMLElement; content: HTMLElement; onClose?: () => void; closable: boolean }

export class UI {
  readonly screenLayer: HTMLElement;
  readonly hudLayer: HTMLElement;
  readonly panelLayer: HTMLElement;
  readonly overlayLayer: HTMLElement;
  private toasts: HTMLElement;
  private stack: PanelEntry[] = [];
  private currentScreen: HTMLElement | null = null;
  private hintEl: HTMLElement | null = null;
  private hintTimer = 0;
  onPanelChange: (() => void) | null = null;
  clickSound: (() => void) | null = null;

  constructor(root: HTMLElement) {
    this.hudLayer = h("div", { id: "hud", class: "layer hidden" });
    this.screenLayer = h("div", { class: "layer screens" });
    this.overlayLayer = h("div", { class: "layer overlays" });
    this.panelLayer = h("div", { class: "layer panels" });
    this.toasts = h("div", { id: "toasts" });
    root.append(this.hudLayer, this.screenLayer, this.overlayLayer, this.panelLayer, this.toasts);
    root.addEventListener("click", (e) => { if ((e.target as HTMLElement).closest("button")) this.clickSound?.(); });
  }

  setScreen(el: HTMLElement | null) {
    this.currentScreen?.remove();
    this.currentScreen = el;
    if (el) this.screenLayer.append(el);
  }

  /** Dialogue / quiz overlays that are not modal panels. */
  setOverlay(el: HTMLElement | null) {
    this.overlayLayer.replaceChildren(...(el ? [el] : []));
  }

  openPanel(content: HTMLElement, opts: { onClose?: () => void; closable?: boolean; replace?: boolean } = {}) {
    if (opts.replace && this.stack.length) { const top = this.stack.pop()!; top.el.remove(); }
    for (const p of this.stack) p.el.classList.add("hidden");
    const wrap = h("div", { class: "panel-wrap" }, content);
    const closable = opts.closable ?? true;
    const entry: PanelEntry = { el: wrap, content, onClose: opts.onClose, closable };
    wrap.addEventListener("pointerdown", (e) => { if (e.target === wrap && entry.closable && this.stack[this.stack.length - 1] === entry) this.closePanel(); });
    this.panelLayer.append(wrap);
    this.stack.push(entry);
    this.onPanelChange?.();
    const focusable = content.querySelector<HTMLElement>("[autofocus]");
    focusable?.focus();
  }

  closePanel() {
    const top = this.stack.pop();
    if (!top) return;
    top.el.remove();
    this.stack[this.stack.length - 1]?.el.classList.remove("hidden");
    top.onClose?.();
    this.onPanelChange?.();
  }

  /** Closes the panel that shows `content`, also when another panel (a question to the player) lies on top of it. */
  closeTop(content: HTMLElement) {
    const i = this.stack.findIndex((p) => p.content === content);
    if (i >= 0) while (this.stack.length > i) this.closePanel();
  }

  /** Swaps the content of an open panel in place: no flicker, and panels on top stay open. */
  replacePanel(old: HTMLElement, content: HTMLElement, closable = false) {
    const entry = this.stack.find((p) => p.content === old);
    if (!entry) { this.openPanel(content, { closable }); return; }
    entry.el.replaceChildren(content);
    entry.content = content;
    entry.closable = closable;
  }

  closeAllPanels() { while (this.stack.length) this.closePanel(); }
  get panelOpen() { return this.stack.length > 0; }
  get topClosable() { return this.stack[this.stack.length - 1]?.closable ?? false; }

  /** Standard panel shell with a title and a close button. */
  panel(title: string, body: (HTMLElement | string | null)[], opts: { wide?: boolean; sub?: string; close?: boolean } = {}) {
    return h("div", { class: `panel${opts.wide ? " wide" : ""}` },
      h("div", { class: "panel-head" }, h("h1", null, title), opts.close === false ? null : button("✕", () => this.closePanel(), "close", { "aria-label": "Close" })),
      opts.sub ? h("p", { class: "sub" }, opts.sub) : null,
      ...body);
  }

  /** Is `el` inside the top-most panel (or is no panel open above it)? */
  isTop(el: HTMLElement): boolean {
    const top = this.stack[this.stack.length - 1];
    return !!top && top.el.contains(el);
  }

  confirm(title: string, message: string, ok: string, onOk: () => void, danger = false, cancel = "Cancel") {
    this.openPanel(this.panel(title, [
      h("p", { class: "sub" }, message),
      h("div", { class: "row end" }, button(cancel, () => this.closePanel(), "btn secondary", { autofocus: true, "data-test": "confirm-cancel" }), button(ok, () => { this.closePanel(); onOk(); }, danger ? "btn danger" : "btn", { "data-test": "confirm-ok" })),
    ], { close: false }));
  }

  toast(message: string, icon = "✨") {
    const t = h("div", { class: "toast" }, h("span", { class: "ti" }, icon), h("span", { dir: "auto" }, message));
    this.toasts.append(t);
    setTimeout(() => t.remove(), 3500);
    while (this.toasts.children.length > 4) this.toasts.firstElementChild?.remove();
  }

  banner(title: string, sub = "") {
    const b = h("div", { class: "banner" }, h("div", { class: "t", dir: "auto" }, title), sub ? h("div", { class: "s", dir: "auto" }, sub) : null);
    document.body.append(b);
    setTimeout(() => b.remove(), 3700);
  }

  floatText(textValue: string, x: number, y: number) {
    const f = h("div", { class: "xp-float", style: `left:${x}px;top:${y}px` }, textValue);
    document.body.append(f);
    setTimeout(() => f.remove(), 1200);
  }

  hint(message: string, ms = 2200) {
    if (!this.hintEl) { this.hintEl = h("div", { class: "hint" }); this.hudLayer.append(this.hintEl); }
    this.hintEl.textContent = message;
    this.hintEl.classList.remove("hidden");
    clearTimeout(this.hintTimer);
    this.hintTimer = window.setTimeout(() => this.hintEl?.classList.add("hidden"), ms);
  }
}

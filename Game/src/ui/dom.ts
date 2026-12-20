// Tiny DOM helpers: no framework, no innerHTML with untrusted text (all AI text goes through textContent).
type Child = Node | string | number | null | undefined | false;
type Attrs = Record<string, unknown> & { class?: string; style?: string; dataset?: Record<string, string> };

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs | null = null, ...children: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === "class") el.className = String(v);
      else if (k === "style") el.setAttribute("style", String(v));
      else if (k === "dataset") Object.assign(el.dataset, v as Record<string, string>);
      else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
      else if (k in el && typeof v !== "string") (el as unknown as Record<string, unknown>)[k] = v;
      else el.setAttribute(k, v === true ? "" : String(v));
    }
  }
  append(el, children);
  return el;
}

export function append(el: HTMLElement, children: (Child | Child[])[]) {
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function clear(el: HTMLElement) { while (el.firstChild) el.removeChild(el.firstChild); return el; }

/** Text that may be in any language / direction (AI content): the browser picks LTR or RTL per paragraph. */
export function text(tag: "p" | "span" | "div" | "h2" | "h3" | "strong", value: string, cls = "") {
  return h(tag, { class: cls, dir: "auto" }, value);
}

export function button(label: string | Node, onClick: () => void, cls = "btn", attrs: Attrs = {}) {
  return h("button", { class: cls, type: "button", onClick: (e: Event) => { e.stopPropagation(); onClick(); }, ...attrs }, label);
}

export const fmt = (n: number) => Math.round(n).toLocaleString("en-US");

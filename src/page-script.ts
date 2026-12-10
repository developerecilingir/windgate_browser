export type ViewMode = "smart" | "full" | "interactive";

export interface SnapshotOptions {
  mode: ViewMode;
  prefix: string;
}

export interface ElementInfo {
  ref: string;
  kind: string;
  name: string;
}

export interface FrameSnapshot {
  lines: string[];
  elements: ElementInfo[];
  scroll: { y: number; height: number; viewport: number };
  hiddenTextDropped: number;
  adsDropped: number;
  cookie?: { accept?: string; reject?: string };
}

export function snapshotInPage(opts: SnapshotOptions): FrameSnapshot {
  const w = window as unknown as { __wgNext?: number };
  if (typeof w.__wgNext !== "number") w.__wgNext = 1;
  const lines: string[] = [];
  const elements: ElementInfo[] = [];
  const seen = new Set<string>();
  let buffer = "";
  let hiddenTextDropped = 0;
  let adsDropped = 0;
  const smart = opts.mode !== "full";
  const withText = opts.mode !== "interactive";
  const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "CANVAS", "HEAD", "META", "LINK", "IFRAME", "FRAME", "OBJECT", "EMBED"]);
  const ROLES = new Set(["button", "link", "checkbox", "radio", "tab", "menuitem", "menuitemcheckbox", "menuitemradio", "option", "switch", "combobox", "textbox", "searchbox", "slider", "spinbutton", "treeitem"]);
  const INPUT_KIND: Record<string, string> = {
    text: "textbox", search: "textbox(search)", email: "textbox(email)", url: "textbox(url)", tel: "textbox(tel)",
    password: "textbox(password)", number: "textbox(number)", date: "date", "datetime-local": "datetime", time: "time",
    month: "month", week: "week", color: "color", range: "slider", file: "file", checkbox: "checkbox", radio: "radio",
    submit: "button", button: "button", reset: "button", image: "button",
  };
  const AD = /(^|[\s_-])(ad|ads|advert|adverts|advertisement|sponsored|adsbygoogle|adslot|adunit|dfp)([\s_-]|$)/i;
  const COOKIE = /cookie|consent|gdpr|onetrust|didomi|usercentrics|cookiebot|truste|cmp-|-cmp|qc-cmp/i;
  const REJECT = /reject|decline|deny|refuse|only (necessary|essential|required)|(necessary|essential) only|use necessary|reddet|kabul etm|yaln[ıi]zca gerekli|sadece gerekli|zorunlu|ablehnen|nur notwendige|refuser|rechazar|rifiuta/i;
  const ACCEPT = /accept|agree|allow|got it|i understand|^ok$|^okay$|kabul|anlad[ıi]m|tamam|akzeptieren|zustimmen|accepter|aceptar|accetta/i;

  const clip = (s: string, n: number) => {
    const t = s.replace(/\s+/g, " ").trim();
    return t.length > n ? t.slice(0, n - 1) + "…" : t;
  };
  const q = (s: string) => JSON.stringify(s);
  const flush = () => {
    let t = buffer.replace(/\s+/g, " ").trim();
    buffer = "";
    while (t.length > 900) {
      let cut = t.lastIndexOf(" ", 900);
      if (cut < 400) cut = 900;
      lines.push(t.slice(0, cut));
      t = t.slice(cut).trim();
    }
    if (t) lines.push(t);
  };
  const style = (el: Element) => getComputedStyle(el);
  const boxVisible = (el: Element) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    if (r.right < 0 || r.bottom + window.scrollY < 0) return false;
    return true;
  };
  const textOf = (el: Element): string => (el as HTMLElement).innerText ?? el.textContent ?? "";
  const totalText = Math.max(1, textOf(document.body ?? document.documentElement).length);

  const nameOf = (el: Element): string => {
    const aria = el.getAttribute("aria-label");
    if (aria) return clip(aria, 100);
    const lb = el.getAttribute("aria-labelledby");
    if (lb) {
      const t = lb.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
      if (t.trim()) return clip(t, 100);
    }
    const tag = el.tagName;
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") {
      const type = (el as HTMLInputElement).type;
      if (tag === "INPUT" && ["submit", "button", "reset"].includes(type)) {
        const v = (el as HTMLInputElement).value;
        if (v) return clip(v, 100);
      }
      const id = el.getAttribute("id");
      if (id) {
        const l = document.querySelector(`label[for="${CSS.escape(id)}"]`);
        if (l && l.textContent?.trim()) return clip(l.textContent, 100);
      }
      const wrap = el.closest("label");
      if (wrap) {
        const copy = wrap.cloneNode(true) as Element;
        copy.querySelectorAll("input,select,textarea,button,script,style").forEach((c) => c.remove());
        const t = clip(copy.textContent ?? "", 100);
        if (t) return t;
      }
      const ph = el.getAttribute("placeholder");
      if (ph) return clip(ph, 100);
      const title = el.getAttribute("title");
      if (title) return clip(title, 100);
      const nm = el.getAttribute("name");
      if (nm) return clip(nm, 60);
      return "";
    }
    const t = clip(textOf(el), 100);
    if (t) return t;
    const img = el.querySelector("img[alt]");
    if (img && img.getAttribute("alt")) return clip(img.getAttribute("alt") ?? "", 100);
    const title = el.getAttribute("title");
    if (title) return clip(title, 100);
    const svgTitle = el.querySelector("svg title");
    if (svgTitle?.textContent) return clip(svgTitle.textContent, 100);
    return "";
  };

  const isInteractive = (el: Element, s: CSSStyleDeclaration): boolean => {
    const tag = el.tagName;
    if (tag === "A") return el.hasAttribute("href");
    if (tag === "BUTTON" || tag === "SELECT" || tag === "TEXTAREA" || tag === "SUMMARY") return true;
    if (tag === "INPUT") return (el as HTMLInputElement).type !== "hidden";
    const role = el.getAttribute("role");
    if (role && ROLES.has(role)) return true;
    const ce = el.getAttribute("contenteditable");
    if (ce !== null && ce !== "false") return true;
    if (el.hasAttribute("onclick")) return true;
    const ti = el.getAttribute("tabindex");
    if (ti !== null && Number(ti) >= 0 && s.cursor === "pointer") return true;
    return false;
  };

  const ref = (el: Element): string => {
    let n = el.getAttribute("data-wg-ref");
    if (!n) {
      n = String(w.__wgNext!++);
      el.setAttribute("data-wg-ref", n);
    }
    return opts.prefix + n;
  };

  const shortHref = (href: string): string => {
    try {
      const u = new URL(href, location.href);
      if (u.protocol === "javascript:") return "";
      if (u.origin === location.origin) return clip(u.pathname + u.search + u.hash, 120);
      return clip(u.href, 140);
    } catch {
      return "";
    }
  };

  const info = (el: Element): { id: string; kind: string; name: string; extras: string[] } => {
    const tag = el.tagName;
    const id = ref(el);
    const name = nameOf(el);
    const extras: string[] = [];
    const role = el.getAttribute("role");
    let kind: string;
    if (tag === "A" && !role) {
      kind = "link";
      const h = shortHref(el.getAttribute("href") ?? "");
      if (h) extras.push(`→ ${h}`);
      if (el.getAttribute("target") === "_blank") extras.push("(new tab)");
    } else if (tag === "INPUT") {
      const inp = el as HTMLInputElement;
      kind = INPUT_KIND[inp.type] ?? `textbox(${inp.type})`;
      if (inp.type === "checkbox" || inp.type === "radio") {
        extras.push(inp.checked ? "checked" : "unchecked");
      } else if (inp.type === "password") {
        if (inp.value) extras.push(`=${q("•".repeat(Math.min(inp.value.length, 8)))}`);
      } else if (inp.type === "file") {
        if (inp.files && inp.files.length) extras.push(`=${q(Array.from(inp.files).map((f) => f.name).join(", "))}`);
      } else if (!["submit", "button", "reset", "image"].includes(inp.type)) {
        extras.push(`=${q(clip(inp.value, 200))}`);
        if (inp.required) extras.push("required");
      }
    } else if (tag === "TEXTAREA") {
      const ta = el as HTMLTextAreaElement;
      kind = "textbox(multiline)";
      extras.push(`=${q(clip(ta.value, 300))}`);
      if (ta.required) extras.push("required");
    } else if (tag === "SELECT") {
      const sel = el as HTMLSelectElement;
      kind = "select";
      const chosen = Array.from(sel.selectedOptions).map((o) => clip(o.text, 60));
      const list = Array.from(sel.options).slice(0, 15).map((o) => clip(o.text, 40));
      extras.push(`=${q(chosen.join(", "))} options: ${list.join(" | ")}${sel.options.length > 15 ? ` … (+${sel.options.length - 15})` : ""}`);
    } else {
      const ce = el.getAttribute("contenteditable");
      kind = role ?? (tag === "BUTTON" ? "button" : tag === "SUMMARY" ? "summary" : "clickable");
      if (ce !== null && ce !== "false" && !role) kind = "textbox(rich)";
      const checked = el.getAttribute("aria-checked") ?? el.getAttribute("aria-selected") ?? el.getAttribute("aria-pressed");
      if (checked !== null) extras.push(checked === "true" ? "checked" : "unchecked");
      const exp = el.getAttribute("aria-expanded");
      if (exp !== null) extras.push(exp === "true" ? "expanded" : "collapsed");
      if (role === "link" || tag === "A") {
        const h = shortHref(el.getAttribute("href") ?? "");
        if (h) extras.push(`→ ${h}`);
      }
    }
    if ((el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true") extras.push("disabled");
    if (!seen.has(id)) {
      seen.add(id);
      elements.push({ ref: id, kind, name });
    }
    return { id, kind, name, extras };
  };

  const describe = (el: Element): string => {
    const i = info(el);
    return [`[${i.id}] ${i.kind} ${q(i.name)}`, ...i.extras].join(" ");
  };

  const compact = (el: Element): string => {
    const i = info(el);
    if (i.kind === "link" || i.kind === "button" || i.kind === "clickable" || i.kind === "menuitem" || i.kind === "tab") {
      return `[${i.id}] ${i.name || i.kind}`;
    }
    return [`[${i.id}] ${i.kind} ${q(i.name)}`, ...i.extras].join(" ");
  };

  const hasInteractiveDescendant = (el: Element) =>
    el.querySelector("input:not([type=hidden]),select,textarea,button,a[href]") !== null;

  const isAd = (el: Element): boolean => {
    if (!smart) return false;
    const tag = el.tagName;
    if (tag === "INS" && el.classList.contains("adsbygoogle")) return true;
    const id = el.getAttribute("id") ?? "";
    const cls = typeof el.className === "string" ? el.className : "";
    if (id.startsWith("google_ads") || id.startsWith("div-gpt-ad")) return true;
    if ((id && AD.test(id)) || (cls && AD.test(cls))) return el.querySelector("main,article,form") === null;
    const al = el.getAttribute("aria-label");
    if (al && /^(advertisement|sponsored|reklam)$/i.test(al.trim())) return true;
    return false;
  };

  const pruned = (el: Element, s: CSSStyleDeclaration): boolean => {
    if (s.display === "none" || parseFloat(s.opacity) === 0) return true;
    if (el.getAttribute("aria-hidden") === "true" && !hasInteractiveDescendant(el)) return true;
    if (el.hasAttribute("hidden") && s.display !== "contents") return true;
    if (isAd(el)) {
      adsDropped++;
      return true;
    }
    return false;
  };

  const childrenOf = (node: Node): Node[] => {
    const el = node as Element;
    if (el.shadowRoot) return Array.from(el.shadowRoot.childNodes);
    if (el.tagName === "SLOT") {
      const assigned = (el as HTMLSlotElement).assignedNodes({ flatten: true });
      if (assigned.length) return assigned;
    }
    return Array.from(node.childNodes);
  };

  const textVisible = (node: Node): boolean => {
    const parent = node.parentElement;
    if (!parent) return true;
    const ps = style(parent);
    if (ps.visibility !== "visible" || parseFloat(ps.fontSize) < 4 || !boxVisible(parent)) {
      hiddenTextDropped++;
      return false;
    }
    return true;
  };

  const inline = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) {
      const t = node.textContent ?? "";
      if (!t.trim()) return t.length ? " " : "";
      return textVisible(node) ? t : "";
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return "";
    const el = node as Element;
    const tag = el.tagName.toUpperCase();
    if (SKIP.has(tag)) return "";
    const s = style(el);
    if (pruned(el, s)) return "";
    if (isInteractive(el, s)) {
      if (s.visibility !== "visible" || !boxVisible(el)) return "";
      return ` ${compact(el)} `;
    }
    if (tag === "IMG") {
      const alt = el.getAttribute("alt");
      return alt && alt.trim() && boxVisible(el) ? ` [img: ${clip(alt, 60)}] ` : "";
    }
    if (tag === "BR") return " ";
    const inner = childrenOf(el).map(inline).join("");
    return s.display.startsWith("inline") ? inner : ` ${inner} `;
  };

  const collect = (node: Node, out: { tokens: string[]; controls: string[]; headings: string[] }): void => {
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    const tag = el.tagName.toUpperCase();
    if (SKIP.has(tag)) return;
    const s = style(el);
    if (pruned(el, s)) return;
    if (isInteractive(el, s)) {
      if (s.visibility !== "visible" || !boxVisible(el)) return;
      const i = info(el);
      if (i.kind === "link" || i.kind === "button" || i.kind === "clickable" || i.kind === "menuitem" || i.kind === "tab" || i.kind === "summary") {
        out.tokens.push(`[${i.id}] ${i.name || i.kind}`);
      } else {
        out.controls.push([`[${i.id}] ${i.kind} ${q(i.name)}`, ...i.extras].join(" "));
      }
      if (tag !== "A" && tag !== "BUTTON") childrenOf(el).forEach((c) => collect(c, out));
      return;
    }
    if (/^H[1-3]$/.test(tag) && boxVisible(el)) {
      const t = clip(textOf(el), 160);
      if (t) out.headings.push(`${"#".repeat(Number(tag[1]))} ${t}`);
    }
    childrenOf(el).forEach((c) => collect(c, out));
  };

  const regionLabel = (el: Element): string => {
    if (!smart) return "";
    const tag = el.tagName;
    const role = el.getAttribute("role");
    let label = "";
    if (tag === "NAV" || role === "navigation") label = "nav";
    else if (role === "contentinfo" || (tag === "FOOTER" && !el.closest("article,main,section"))) label = "footer";
    else if (tag === "ASIDE" || role === "complementary") label = "sidebar";
    else if (role === "banner" || (tag === "HEADER" && !el.closest("article,main,section"))) label = "header";
    if (!label) return "";
    if (el.querySelector("main,[role=main]")) return "";
    if (textOf(el).length > totalText * 0.5) return "";
    return label;
  };

  const emitRegion = (el: Element, label: string) => {
    const out = { tokens: [] as string[], controls: [] as string[], headings: [] as string[] };
    childrenOf(el).forEach((c) => collect(c, out));
    if (!out.tokens.length && !out.controls.length && !out.headings.length) return;
    flush();
    if (label === "header" && withText) lines.push(...out.headings);
    const max = label === "footer" || label === "sidebar" ? 6 : 12;
    if (out.tokens.length) {
      const more = out.tokens.length > max ? ` · … (+${out.tokens.length - max} more, mode=full shows all)` : "";
      const aria = el.getAttribute("aria-label");
      lines.push(`${label}${aria ? ` ${q(clip(aria, 40))}` : ""}: ${out.tokens.slice(0, max).join(" · ")}${more}`);
    }
    lines.push(...out.controls);
  };

  const findCookieBanner = (): Element | null => {
    const cands = Array.from(document.querySelectorAll("[id],[class],[aria-label]")).filter((el) => {
      const key = `${el.getAttribute("id") ?? ""} ${typeof el.className === "string" ? el.className : ""} ${el.getAttribute("aria-label") ?? ""}`;
      return COOKIE.test(key);
    });
    for (const el of cands) {
      const s = style(el);
      if (s.display === "none" || s.visibility !== "visible" || !boxVisible(el)) continue;
      if (!el.querySelector("button,a,[role=button],input[type=button],input[type=submit]")) continue;
      let p: Element | null = el;
      let floating = false;
      for (let i = 0; p && i < 6; i++, p = p.parentElement) {
        const ps = style(p);
        const role = p.getAttribute("role");
        if (ps.position === "fixed" || ps.position === "sticky" || role === "dialog" || role === "alertdialog") {
          floating = true;
          break;
        }
      }
      if (!floating) continue;
      if (textOf(el).length > totalText * 0.8 && totalText > 3000) continue;
      return el;
    }
    return null;
  };

  const cookieEl = document.body ? findCookieBanner() : null;
  let cookie: FrameSnapshot["cookie"];
  const cookieButtons: Element[] = [];
  if (cookieEl) {
    cookie = {};
    cookieEl.querySelectorAll("button,a,[role=button],input[type=button],input[type=submit]").forEach((b) => {
      const bs = style(b);
      if (bs.display === "none" || bs.visibility !== "visible" || !boxVisible(b)) return;
      cookieButtons.push(b);
      const label = nameOf(b);
      if (!cookie!.reject && REJECT.test(label)) cookie!.reject = ref(b);
      else if (!cookie!.accept && ACCEPT.test(label)) cookie!.accept = ref(b);
    });
  }

  const isDataTable = (table: HTMLTableElement): boolean => {
    if (table.getAttribute("role") === "presentation" || table.getAttribute("role") === "none") return false;
    if (table.querySelector("table")) return false;
    const rows = Array.from(table.rows);
    if (rows.length < 2) return false;
    const counts = rows.map((r) => r.cells.length);
    const cols = Math.max(...counts);
    if (cols < 2) return false;
    if (table.querySelector("th,thead,caption")) return true;
    if (rows.length < 3) return false;
    const same = counts.filter((c) => c === cols).length;
    if (same / rows.length < 0.8) return false;
    const len = textOf(table).length / Math.max(1, rows.length * cols);
    return len < 120;
  };

  const emitTable = (table: HTMLTableElement) => {
    flush();
    const rows = Array.from(table.rows).filter((r) => style(r).display !== "none");
    const cols = Math.max(...rows.map((r) => r.cells.length));
    const id = ref(table);
    if (!seen.has(id)) {
      seen.add(id);
      elements.push({ ref: id, kind: "table", name: clip(table.caption?.textContent ?? "", 80) });
    }
    const cap = table.caption?.textContent ? ` ${q(clip(table.caption.textContent, 80))}` : "";
    lines.push(`[${id}] table${cap} ${rows.length} rows × ${cols} columns`);
    const max = 40;
    for (const r of rows.slice(0, max)) {
      const cells = Array.from(r.cells).map((c) => clip(inline(c), 200));
      lines.push(`| ${cells.join(" | ")} |`);
    }
    if (rows.length > max) lines.push(`… ${rows.length - max} more rows. extract with kind=table and ref=${id} returns every row.`);
  };

  let muted = 0;
  const labelsControl = (label: HTMLLabelElement): boolean => {
    const c = label.control ?? label.querySelector("input,select,textarea");
    if (!c) return false;
    const cs = style(c);
    return cs.display !== "none" && cs.visibility === "visible" && boxVisible(c);
  };

  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      const t = node.textContent ?? "";
      if (!t.trim()) {
        if (t.length) buffer += " ";
        return;
      }
      if (!textVisible(node)) return;
      if (withText && muted === 0) buffer += t;
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) {
      if (node.nodeType === Node.DOCUMENT_FRAGMENT_NODE) node.childNodes.forEach(walk);
      return;
    }
    const el = node as Element;
    const tag = el.tagName.toUpperCase();
    if (SKIP.has(tag)) {
      if ((tag === "IFRAME" || tag === "FRAME") && boxVisible(el) && !isAd(el)) {
        flush();
        lines.push(`[frame ${q(clip(el.getAttribute("title") ?? el.getAttribute("name") ?? "", 60))} ${shortHref(el.getAttribute("src") ?? "")}]`);
      }
      return;
    }
    const s = style(el);
    if (pruned(el, s)) return;

    if (smart && el === cookieEl) {
      flush();
      const tokens = cookieButtons.slice(0, 6).map((b) => {
        const i = info(b);
        return `[${i.id}] ${i.name || i.kind}`;
      });
      lines.push(`cookie banner: ${tokens.join(" · ")}`);
      return;
    }

    const label = regionLabel(el);
    if (label) {
      emitRegion(el, label);
      return;
    }

    const role = el.getAttribute("role");
    if ((role === "dialog" || role === "alertdialog" || (tag === "DIALOG" && (el as HTMLDialogElement).open)) && boxVisible(el)) {
      flush();
      const modal = el.getAttribute("aria-modal") === "true" || (tag === "DIALOG" && el.matches(":modal"));
      const lb = el.getAttribute("aria-labelledby");
      const title = el.getAttribute("aria-label") ?? (lb ? document.getElementById(lb.split(/\s+/)[0])?.textContent : "") ?? "";
      lines.push(`--- dialog${title.trim() ? ` ${q(clip(title, 80))}` : ""}${modal ? " (modal: the rest of the page is blocked until it is closed)" : ""} ---`);
      childrenOf(el).forEach(walk);
      flush();
      lines.push("--- end of dialog ---");
      return;
    }

    const block = !s.display.startsWith("inline") && s.display !== "contents";
    const cell = s.display === "table-cell";

    if (isInteractive(el, s)) {
      if (s.visibility !== "visible" || !boxVisible(el)) return;
      flush();
      lines.push(describe(el));
      const native = tag === "A" || tag === "BUTTON" || tag === "SELECT" || tag === "TEXTAREA" || tag === "INPUT" || tag === "SUMMARY";
      if (!native) {
        childrenOf(el).forEach(walk);
        flush();
      } else if (tag === "A" || tag === "BUTTON" || tag === "SUMMARY") {
        el.querySelectorAll("input:not([type=hidden]),select,textarea").forEach((c) => {
          const cs = style(c);
          if (cs.display !== "none" && boxVisible(c)) lines.push(describe(c));
        });
      }
      return;
    }

    if (/^H[1-6]$/.test(tag)) {
      if (s.visibility !== "visible" || !boxVisible(el)) return;
      flush();
      const t = clip(textOf(el), 200);
      if (t) lines.push(`${"#".repeat(Number(tag[1]))} ${t}`);
      if (hasInteractiveDescendant(el)) {
        const keep = buffer;
        childrenOf(el).forEach((c) => {
          if (c.nodeType === Node.ELEMENT_NODE) walk(c);
        });
        buffer = keep;
      }
      return;
    }

    if (tag === "TABLE" && withText && isDataTable(el as HTMLTableElement)) {
      emitTable(el as HTMLTableElement);
      return;
    }

    if (tag === "IMG") {
      const alt = el.getAttribute("alt");
      if (withText && alt && alt.trim() && boxVisible(el)) buffer += ` [img: ${clip(alt, 80)}] `;
      return;
    }

    if (tag === "BR") {
      buffer += " ";
      return;
    }

    if (block && !cell) flush();
    if (tag === "LI" && withText) buffer += "- ";
    if (tag === "LABEL" && labelsControl(el as HTMLLabelElement)) {
      muted++;
      childrenOf(el).forEach(walk);
      muted--;
      if (block) flush();
      return;
    }
    childrenOf(el).forEach(walk);
    if (cell) buffer += " | ";
    else if (block) flush();
  };

  if (document.body) walk(document.body);
  flush();
  return {
    lines: lines.filter((l) => l !== "-" && l !== "|"),
    elements,
    scroll: {
      y: Math.round(window.scrollY),
      height: Math.round(document.documentElement.scrollHeight),
      viewport: Math.round(window.innerHeight),
    },
    hiddenTextDropped,
    adsDropped,
    cookie,
  };
}

export function riskInPage(el: Element): { risky: boolean; reason: string; name: string } {
  const name = ((el as HTMLElement).innerText || el.getAttribute("aria-label") || (el as HTMLInputElement).value || "").replace(/\s+/g, " ").trim().slice(0, 80);
  const text = [
    (el as HTMLElement).innerText ?? "",
    el.getAttribute("aria-label") ?? "",
    (el as HTMLInputElement).value ?? "",
    el.getAttribute("title") ?? "",
  ].join(" ").toLowerCase();
  const words = /\b(pay|pay now|buy|buy now|purchase|checkout|place order|confirm order|complete order|subscribe|donate|transfer|send money|delete account|close account|delete|remove)\b|öde|ödeme|satın al|siparişi (onayla|tamamla|ver)|hesabı sil|abone ol|bağış|para gönder|havale|sil\b/;
  const m = text.match(words);
  if (m) return { risky: true, reason: `button text contains "${m[0].trim()}"`, name };
  const form = el.closest("form") ?? (el as HTMLButtonElement).form ?? null;
  if (form) {
    const sensitive = form.querySelector(
      'input[autocomplete^="cc-"],input[name*="card" i],input[name*="cvv" i],input[name*="cvc" i],input[name*="iban" i],input[id*="card" i]',
    );
    const isSubmit =
      (el.tagName === "BUTTON" && ((el as HTMLButtonElement).type === "submit" || !el.getAttribute("type"))) ||
      (el.tagName === "INPUT" && ["submit", "image"].includes((el as HTMLInputElement).type));
    if (sensitive && isSubmit) return { risky: true, reason: "submits a form with payment fields", name };
  }
  return { risky: false, reason: "", name };
}

export function settleInPage(opts: { quietMs: number; maxMs: number }): Promise<void> {
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout>;
    const done = () => {
      obs.disconnect();
      clearTimeout(hard);
      resolve();
    };
    const obs = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(done, opts.quietMs);
    });
    obs.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    timer = setTimeout(done, opts.quietMs);
    const hard = setTimeout(done, opts.maxMs);
  });
}

export function challengeTextInPage(): string {
  const title = document.title.toLowerCase();
  const body = (document.body?.innerText ?? "").slice(0, 5000).toLowerCase();
  const signals: [RegExp, string][] = [
    [/just a moment|attention required|checking your browser/, "cloudflare challenge page"],
    [/verify (that )?you are (a )?human|are you a robot|i'?m not a robot|ben robot değilim|robot olmadığınızı/, "human verification prompt"],
    [/unusual traffic from your computer/, "unusual traffic block"],
    [/press (&|and) hold/, "press and hold challenge"],
  ];
  for (const [re, label] of signals) {
    if (re.test(title) || re.test(body)) return label;
  }
  return "";
}

export function findSearchInPage(): { ref?: string; toggle?: string } {
  const w = window as unknown as { __wgNext?: number };
  if (typeof w.__wgNext !== "number") w.__wgNext = 1;
  const visible = (el: Element) => {
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return s.display !== "none" && s.visibility === "visible" && r.width > 2 && r.height > 2;
  };
  const mark = (el: Element) => {
    let n = el.getAttribute("data-wg-ref");
    if (!n) {
      n = String(w.__wgNext!++);
      el.setAttribute("data-wg-ref", n);
    }
    return n;
  };
  const selectors = [
    'input[type="search"]',
    '[role="searchbox"]',
    'form[role="search"] input:not([type=hidden]):not([type=submit]):not([type=button])',
    '[role="search"] input:not([type=hidden]):not([type=submit]):not([type=button])',
    'input[name="q"],input[name="query"],input[name="search"],input[name="s"],input[name="k"],input[name="keyword"],input[name="keywords"],input[name="search_query"],input[name="text"]',
    'input[placeholder*="search" i],input[aria-label*="search" i],input[placeholder*="ara" i],input[aria-label*="ara" i],input[id*="search" i],input[class*="search" i]',
    'textarea[name="q"],textarea[aria-label*="search" i]',
  ];
  for (const sel of selectors) {
    for (const el of Array.from(document.querySelectorAll(sel))) {
      const type = (el as HTMLInputElement).type;
      if (["hidden", "checkbox", "radio", "submit", "button", "password"].includes(type)) continue;
      if (visible(el)) return { ref: mark(el) };
    }
  }
  for (const el of Array.from(document.querySelectorAll('button,a,[role="button"]'))) {
    const label = `${el.getAttribute("aria-label") ?? ""} ${el.getAttribute("title") ?? ""} ${(el as HTMLElement).innerText ?? ""}`.trim();
    if (/^(search|ara|suche|buscar|rechercher)\b/i.test(label) && visible(el)) return { toggle: mark(el) };
  }
  return {};
}

export interface ExtractResult {
  kind: string;
  source: string;
  columns?: string[];
  rows: unknown[];
  total: number;
}

export function extractInPage(root: Element | null, opts: { kind: "auto" | "list" | "table" | "links"; limit: number }): ExtractResult {
  const clean = (s: string | null | undefined, n = 400) => {
    const t = (s ?? "").replace(/\s+/g, " ").trim();
    return t.length > n ? t.slice(0, n - 1) + "…" : t;
  };
  const visible = (el: Element) => {
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return s.display !== "none" && s.visibility === "visible" && r.width > 2 && r.height > 2;
  };
  const abs = (href: string | null) => {
    try {
      return new URL(href ?? "", location.href).href;
    } catch {
      return "";
    }
  };
  const base = root ?? document.querySelector("main,[role=main]") ?? document.body;
  const describeEl = (el: Element) => `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}${typeof el.className === "string" && el.className.trim() ? "." + el.className.trim().split(/\s+/).slice(0, 2).join(".") : ""}`;

  const table = (t: HTMLTableElement): ExtractResult => {
    const all = Array.from(t.rows);
    let columns: string[] | undefined;
    let body = all;
    if (all.length && all[0].querySelector("th")) {
      columns = Array.from(all[0].cells).map((c) => clean(c.innerText, 80));
      body = all.slice(1);
    }
    const rows = body.slice(0, opts.limit).map((r) => {
      const cells = Array.from(r.cells).map((c) => clean(c.innerText, 300));
      if (!columns) return cells;
      const o: Record<string, string> = {};
      cells.forEach((c, i) => (o[columns![i] || `col${i + 1}`] = c));
      const a = r.querySelector("a[href]");
      if (a) o._link = abs(a.getAttribute("href"));
      return o;
    });
    return { kind: "table", source: describeEl(t), columns, rows, total: body.length };
  };

  const links = (): ExtractResult => {
    const seen = new Set<string>();
    const rows: { text: string; href: string }[] = [];
    for (const a of Array.from(base.querySelectorAll("a[href]"))) {
      if (!visible(a)) continue;
      const href = abs(a.getAttribute("href"));
      const text = clean((a as HTMLElement).innerText || a.getAttribute("aria-label") || a.querySelector("img")?.getAttribute("alt"), 160);
      if (!href || href.startsWith("javascript:") || !text) continue;
      const key = href + "|" + text;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push({ text, href });
    }
    return { kind: "links", source: describeEl(base), rows: rows.slice(0, opts.limit), total: rows.length };
  };

  const list = (min: number): ExtractResult | null => {
    const sig = (el: Element) => `${el.tagName}.${typeof el.className === "string" ? el.className.trim().split(/\s+/).filter((c) => !/\d{2,}/.test(c)).sort().join(".") : ""}`;
    let best: { items: Element[]; score: number; parent: Element } | null = null;
    const parents: Element[] = [base, ...Array.from(base.querySelectorAll("*"))];
    for (const p of parents) {
      if (p.children.length < min) continue;
      const groups = new Map<string, Element[]>();
      for (const c of Array.from(p.children)) {
        if (["SCRIPT", "STYLE", "BR", "HR"].includes(c.tagName)) continue;
        const k = sig(c);
        const g = groups.get(k);
        if (g) g.push(c);
        else groups.set(k, [c]);
      }
      for (const g of groups.values()) {
        if (g.length < min) continue;
        const vis = g.filter(visible);
        if (vis.length < min) continue;
        const sample = vis.slice(0, 8);
        const avg = sample.reduce((n, e) => n + Math.min(300, ((e as HTMLElement).innerText ?? "").trim().length), 0) / sample.length;
        if (avg < 12) continue;
        const depthBonus = p === base && root ? 3 : 1;
        const score = vis.length * Math.sqrt(avg) * depthBonus;
        if (!best || score > best.score) best = { items: vis, score, parent: p };
      }
    }
    if (!best) return null;
    if (best.items[0].tagName === "TR") {
      const t = best.items[0].closest("table");
      if (t) return table(t as HTMLTableElement);
    }
    const rows = best.items.slice(0, opts.limit).map((el) => {
      const ls = Array.from(el.querySelectorAll("a[href]"))
        .map((a) => ({ text: clean((a as HTMLElement).innerText || a.getAttribute("aria-label"), 120), href: abs(a.getAttribute("href")) }))
        .filter((l) => l.href && !l.href.startsWith("javascript:"));
      const o: Record<string, unknown> = { text: clean((el as HTMLElement).innerText, 400) };
      const heading = el.querySelector("h1,h2,h3,h4,h5,h6");
      if (heading) o.title = clean((heading as HTMLElement).innerText, 160);
      else if (ls.length && ls[0].text) o.title = ls[0].text;
      if (ls.length) o.link = ls[0].href;
      if (ls.length > 1) o.links = ls.slice(0, 5);
      const price = ((el as HTMLElement).innerText ?? "").match(/(?:[$€£₺]\s?\d[\d.,]*|\d[\d.,]*\s?(?:TL|USD|EUR|GBP|₺|€|\$|£))/);
      if (price) o.price = price[0];
      const img = el.querySelector("img[alt]");
      if (img && img.getAttribute("alt")) o.image = clean(img.getAttribute("alt"), 120);
      return o;
    });
    return { kind: "list", source: `${best.items.length} × ${describeEl(best.items[0])} in ${describeEl(best.parent)}`, rows, total: best.items.length };
  };

  if (opts.kind === "links") return links();
  if (opts.kind === "table" || (opts.kind === "auto" && base.tagName === "TABLE")) {
    const t = base.tagName === "TABLE" ? (base as HTMLTableElement) : (Array.from(base.querySelectorAll("table")).filter(visible).sort((a, b) => b.rows.length - a.rows.length)[0] as HTMLTableElement | undefined);
    if (t) return table(t);
    return { kind: "table", source: "none", rows: [], total: 0 };
  }
  const l = list(3) ?? list(2);
  if (l) return l;
  if (opts.kind === "auto") {
    const t = Array.from(base.querySelectorAll("table")).filter(visible).sort((a, b) => b.rows.length - a.rows.length)[0] as HTMLTableElement | undefined;
    if (t && t.rows.length > 2) return table(t);
  }
  return { kind: "list", source: "none", rows: [], total: 0 };
}

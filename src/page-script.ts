export interface SnapshotOptions {
  mode: "full" | "interactive";
  prefix: string;
}

export interface FrameSnapshot {
  lines: string[];
  scroll: { y: number; height: number; viewport: number };
  hiddenTextDropped: number;
}

export function snapshotInPage(opts: SnapshotOptions): FrameSnapshot {
  const w = window as unknown as { __cbNext?: number };
  if (typeof w.__cbNext !== "number") w.__cbNext = 1;
  const lines: string[] = [];
  let buffer = "";
  let hiddenTextDropped = 0;
  const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "CANVAS", "HEAD", "META", "LINK", "IFRAME", "FRAME", "OBJECT", "EMBED"]);
  const ROLES = new Set(["button", "link", "checkbox", "radio", "tab", "menuitem", "menuitemcheckbox", "menuitemradio", "option", "switch", "combobox", "textbox", "searchbox", "slider", "spinbutton", "treeitem"]);
  const INPUT_KIND: Record<string, string> = {
    text: "textbox", search: "textbox(search)", email: "textbox(email)", url: "textbox(url)", tel: "textbox(tel)",
    password: "textbox(password)", number: "textbox(number)", date: "date", "datetime-local": "datetime", time: "time",
    month: "month", week: "week", color: "color", range: "slider", file: "file", checkbox: "checkbox", radio: "radio",
    submit: "button", button: "button", reset: "button", image: "button",
  };

  const clip = (s: string, n: number) => {
    const t = s.replace(/\s+/g, " ").trim();
    return t.length > n ? t.slice(0, n - 1) + "…" : t;
  };
  const q = (s: string) => JSON.stringify(s);
  const flush = () => {
    const t = buffer.replace(/\s+/g, " ").trim();
    if (t) lines.push(clip(t, 600));
    buffer = "";
  };
  const style = (el: Element) => getComputedStyle(el);
  const boxVisible = (el: Element) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    if (r.right < 0 || r.bottom + window.scrollY < 0) return false;
    return true;
  };

  const textOf = (el: Element): string => {
    const h = el as HTMLElement;
    return h.innerText ?? el.textContent ?? "";
  };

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
      const id = el.getAttribute("id");
      if (id) {
        const l = document.querySelector(`label[for="${CSS.escape(id)}"]`);
        if (l && l.textContent?.trim()) return clip(l.textContent, 100);
      }
      const wrap = el.closest("label");
      if (wrap) {
        const t = clip(textOf(wrap), 100);
        if (t) return t;
      }
      const type = (el as HTMLInputElement).type;
      if (tag === "INPUT" && ["submit", "button", "reset"].includes(type)) {
        const v = (el as HTMLInputElement).value;
        if (v) return clip(v, 100);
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
    if (img) return clip(img.getAttribute("alt") ?? "", 100);
    return clip(el.getAttribute("title") ?? "", 100);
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
    let n = el.getAttribute("data-cb-ref");
    if (!n) {
      n = String(w.__cbNext!++);
      el.setAttribute("data-cb-ref", n);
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

  const describe = (el: Element): string => {
    const tag = el.tagName;
    const id = ref(el);
    const name = nameOf(el);
    const parts: string[] = [];
    const disabled = (el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true";
    const role = el.getAttribute("role");
    if (tag === "A" && !role) {
      parts.push(`[${id}] link ${q(name)}`);
      const h = shortHref(el.getAttribute("href") ?? "");
      if (h) parts.push(`→ ${h}`);
      if (el.getAttribute("target") === "_blank") parts.push("(new tab)");
    } else if (tag === "INPUT") {
      const inp = el as HTMLInputElement;
      const kind = INPUT_KIND[inp.type] ?? `textbox(${inp.type})`;
      parts.push(`[${id}] ${kind} ${q(name)}`);
      if (inp.type === "checkbox" || inp.type === "radio") {
        parts.push(inp.checked ? "checked" : "unchecked");
      } else if (inp.type === "password") {
        if (inp.value) parts.push(`=${q("•".repeat(Math.min(inp.value.length, 8)))}`);
      } else if (inp.type === "file") {
        if (inp.files && inp.files.length) parts.push(`=${q(Array.from(inp.files).map((f) => f.name).join(", "))}`);
      } else if (!["submit", "button", "reset", "image"].includes(inp.type)) {
        parts.push(`=${q(clip(inp.value, 200))}`);
        if (inp.required) parts.push("required");
      }
    } else if (tag === "TEXTAREA") {
      const ta = el as HTMLTextAreaElement;
      parts.push(`[${id}] textbox(multiline) ${q(name)} =${q(clip(ta.value, 300))}`);
      if (ta.required) parts.push("required");
    } else if (tag === "SELECT") {
      const sel = el as HTMLSelectElement;
      const chosen = Array.from(sel.selectedOptions).map((o) => clip(o.text, 60));
      const opts2 = Array.from(sel.options).slice(0, 15).map((o) => clip(o.text, 40));
      parts.push(`[${id}] select ${q(name)} =${q(chosen.join(", "))} options: ${opts2.join(" | ")}${sel.options.length > 15 ? ` … (+${sel.options.length - 15})` : ""}`);
    } else {
      const ce = el.getAttribute("contenteditable");
      let kind = role ?? (tag === "BUTTON" ? "button" : tag === "SUMMARY" ? "summary" : "clickable");
      if (ce !== null && ce !== "false" && !role) kind = "textbox(rich)";
      parts.push(`[${id}] ${kind} ${q(name)}`);
      const checked = el.getAttribute("aria-checked") ?? el.getAttribute("aria-selected") ?? el.getAttribute("aria-pressed");
      if (checked !== null) parts.push(checked === "true" ? "checked" : "unchecked");
      const exp = el.getAttribute("aria-expanded");
      if (exp !== null) parts.push(exp === "true" ? "expanded" : "collapsed");
      if (role === "link" || tag === "A") {
        const h = shortHref(el.getAttribute("href") ?? "");
        if (h) parts.push(`→ ${h}`);
      }
    }
    if (disabled) parts.push("disabled");
    return parts.join(" ");
  };

  const hasInteractiveDescendant = (el: Element) =>
    el.querySelector("input:not([type=hidden]),select,textarea,button,a[href]") !== null;

  const walkChildren = (node: Node) => {
    const el = node as Element;
    if (el.shadowRoot) {
      el.shadowRoot.childNodes.forEach(walk);
      return;
    }
    if (el.tagName === "SLOT") {
      const assigned = (el as HTMLSlotElement).assignedNodes({ flatten: true });
      if (assigned.length) {
        assigned.forEach(walk);
        return;
      }
    }
    node.childNodes.forEach(walk);
  };

  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      const t = node.textContent ?? "";
      if (!t.trim()) {
        if (t.length) buffer += " ";
        return;
      }
      const parent = node.parentElement;
      if (parent) {
        const ps = style(parent);
        const fs = parseFloat(ps.fontSize);
        if (ps.visibility !== "visible" || fs < 4 || !boxVisible(parent)) {
          hiddenTextDropped++;
          return;
        }
      }
      if (opts.mode === "full") buffer += t;
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) {
      if (node.nodeType === Node.DOCUMENT_FRAGMENT_NODE) node.childNodes.forEach(walk);
      return;
    }
    const el = node as Element;
    const tag = el.tagName.toUpperCase();
    if (SKIP.has(tag)) {
      if (tag === "IFRAME" || tag === "FRAME") {
        if (boxVisible(el)) {
          flush();
          lines.push(`[frame ${q(clip(el.getAttribute("title") ?? el.getAttribute("name") ?? "", 60))} ${shortHref(el.getAttribute("src") ?? "")}]`);
        }
      }
      return;
    }
    const s = style(el);
    if (s.display === "none" || parseFloat(s.opacity) === 0) return;
    if (el.getAttribute("aria-hidden") === "true" && !hasInteractiveDescendant(el)) return;
    if (el.hasAttribute("hidden") && s.display !== "contents") return;

    const block = !s.display.startsWith("inline") && s.display !== "contents";
    const cell = s.display === "table-cell";

    if (isInteractive(el, s)) {
      if (s.visibility !== "visible" || !boxVisible(el)) return;
      flush();
      lines.push(describe(el));
      const tagI = el.tagName;
      const descend = tagI !== "A" && tagI !== "BUTTON" && tagI !== "SELECT" && tagI !== "TEXTAREA" && tagI !== "INPUT" && tagI !== "SUMMARY";
      if (descend || hasInteractiveDescendant(el)) {
        if (descend && opts.mode === "full") walkChildren(el);
        else if (!descend) el.querySelectorAll("input:not([type=hidden]),select,textarea").forEach((c) => {
          const cs = style(c);
          if (cs.display !== "none" && boxVisible(c)) lines.push(describe(c));
        });
        else walkChildren(el);
        flush();
      }
      return;
    }

    if (/^H[1-6]$/.test(tag)) {
      if (s.visibility !== "visible" || !boxVisible(el)) return;
      flush();
      const t = clip(textOf(el), 200);
      if (t) lines.push(`${"#".repeat(Number(tag[1]))} ${t}`);
      if (hasInteractiveDescendant(el)) {
        const before = buffer;
        walkChildren(el);
        buffer = before;
      }
      return;
    }

    if (tag === "IMG") {
      const alt = el.getAttribute("alt");
      if (opts.mode === "full" && alt && alt.trim() && boxVisible(el)) buffer += ` [img: ${clip(alt, 80)}] `;
      return;
    }

    if (tag === "BR") {
      buffer += "\n";
      return;
    }

    if (block && !cell) flush();
    if (tag === "LI" && opts.mode === "full") buffer += "- ";
    walkChildren(el);
    if (cell) buffer += " | ";
    else if (block) flush();
  };

  if (document.body) walk(document.body);
  flush();
  return {
    lines,
    scroll: {
      y: Math.round(window.scrollY),
      height: Math.round(document.documentElement.scrollHeight),
      viewport: Math.round(window.innerHeight),
    },
    hiddenTextDropped,
  };
}

export function riskInPage(el: Element): { risky: boolean; reason: string } {
  const text = [
    (el as HTMLElement).innerText ?? "",
    el.getAttribute("aria-label") ?? "",
    (el as HTMLInputElement).value ?? "",
    el.getAttribute("title") ?? "",
  ].join(" ").toLowerCase();
  const words = /\b(pay|pay now|buy|buy now|purchase|checkout|place order|confirm order|complete order|subscribe|donate|transfer|send money|delete account|close account|delete|remove)\b|öde|ödeme|satın al|siparişi (onayla|tamamla|ver)|hesabı sil|abone ol|bağış|para gönder|havale|sil\b/;
  const m = text.match(words);
  if (m) return { risky: true, reason: `button text contains "${m[0].trim()}"` };
  const form = el.closest("form") ?? (el as HTMLButtonElement).form ?? null;
  if (form) {
    const sensitive = form.querySelector(
      'input[autocomplete^="cc-"],input[name*="card" i],input[name*="cvv" i],input[name*="cvc" i],input[name*="iban" i],input[id*="card" i]',
    );
    const isSubmit =
      (el.tagName === "BUTTON" && ((el as HTMLButtonElement).type === "submit" || !el.getAttribute("type"))) ||
      (el.tagName === "INPUT" && ["submit", "image"].includes((el as HTMLInputElement).type));
    if (sensitive && isSubmit) return { risky: true, reason: "submits a form with payment fields" };
  }
  return { risky: false, reason: "" };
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

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { WindgateBrowser, callTool, loadConfig } from "../dist/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const only = process.argv.slice(2).map((s) => s.toLowerCase());
const sites = JSON.parse(readFileSync(join(here, "real-sites.json"), "utf8")).filter((s) => !only.length || only.some((o) => s.name.toLowerCase().includes(o)));
const home = process.env.WG_HOME ?? mkdtempSync(join(tmpdir(), "wg-real-"));
process.env.WG_HOME = home;
const browser = new WindgateBrowser(loadConfig({ headless: process.env.WG_HEADLESS !== "0" }));

function classify(r) {
  if (r.status === "human_required") return "human_required";
  if (r.status === "blocked") return "blocked";
  if (/network this browser runs on does not allow|proxy refused/i.test(r.text)) return "network_blocked";
  if (/DNS lookup failed|no network connection/i.test(r.text)) return "no_network";
  if (r.status === "error") return "error";
  return "ok";
}

function body(text) {
  const m = /<<<page content[^\n]*\n([\s\S]*?)\n<<<end of page content>>>/.exec(text);
  return m ? m[1] : "";
}

const rows = [];
for (const s of sites) {
  const row = { name: s.name, url: s.url, open: "", lines: 0, elements: 0, chars: 0, ms: 0, search: "", extract: "", form: "", note: "" };
  const t0 = Date.now();
  let r = await callTool(browser, "navigate", { url: s.url });
  row.ms = Date.now() - t0;
  row.open = classify(r);
  const view = body(r.text);
  row.lines = view ? view.split("\n").length : 0;
  row.elements = (view.match(/\[(?:f\d+:)?\d+\]/g) ?? []).length;
  row.chars = r.text.length;
  if (row.open === "ok") {
    if (row.lines < 3) {
      row.open = "empty_view";
      row.note = "page view has fewer than 3 lines";
    } else if (s.expect && !view.toLowerCase().includes(s.expect.toLowerCase())) {
      row.open = "unexpected_content";
      row.note = `"${s.expect}" not in the view`;
    }
  } else {
    row.note = r.text.split("\n").find((l) => /Error|HUMAN REQUIRED|Blocked/.test(l))?.slice(0, 160) ?? "";
  }
  if (row.open === "ok" && s.search) {
    r = await callTool(browser, "search_site", { query: s.search });
    const c = classify(r);
    row.search = c !== "ok" ? c : body(r.text).toLowerCase().includes(s.searchExpect.toLowerCase()) ? "ok" : "unexpected_content";
    if (row.search !== "ok") row.note = r.text.split("\n")[0].slice(0, 160);
  }
  if (row.open === "ok" && s.extract) {
    r = await callTool(browser, "extract", { kind: s.extract });
    row.extract = r.ok && r.data.rows.length >= 3 ? `ok (${r.data.total})` : "failed";
  }
  if (row.open === "ok" && s.form) {
    r = await callTool(browser, "fill_form", { fields: s.form });
    row.form = r.ok ? "ok" : "failed";
    if (!r.ok) row.note = r.text.slice(0, 160);
  }
  rows.push(row);
  console.log(`${row.open.padEnd(18)} ${s.name.padEnd(20)} ${String(row.lines).padStart(4)} lines ${String(row.elements).padStart(4)} elements ${String(row.ms).padStart(6)}ms ${[row.search && `search:${row.search}`, row.extract && `extract:${row.extract}`, row.form && `form:${row.form}`].filter(Boolean).join(" ")} ${row.note}`);
}
await browser.close();

const count = (k, v) => rows.filter((r) => r[k] === v || (v === "ok" && String(r[k]).startsWith("ok"))).length;
const tried = (k) => rows.filter((r) => r[k]).length;
const reachable = rows.filter((r) => !["network_blocked", "no_network"].includes(r.open));
const summary = {
  date: new Date().toISOString(),
  sites: rows.length,
  reachable: reachable.length,
  open_ok: count("open", "ok"),
  human_required: count("open", "human_required"),
  search_ok: `${count("search", "ok")}/${tried("search")}`,
  extract_ok: `${count("extract", "ok")}/${tried("extract")}`,
  form_ok: `${count("form", "ok")}/${tried("form")}`,
  avg_chars: Math.round(reachable.reduce((n, r) => n + r.chars, 0) / Math.max(1, reachable.length)),
};
const md = [
  "# windgate real-site report",
  "",
  `Run: ${summary.date}`,
  "",
  `- Sites: ${summary.sites}, reachable from this network: ${summary.reachable}`,
  `- Opened and readable: ${summary.open_ok}`,
  `- Stopped for a human (CAPTCHA or bot check): ${summary.human_required}`,
  `- Site search worked: ${summary.search_ok}`,
  `- List extraction worked: ${summary.extract_ok}`,
  `- Form filling worked: ${summary.form_ok}`,
  `- Average size of a page view: ${summary.avg_chars} characters`,
  "",
  "| Site | Open | Lines | Elements | Time | Search | Extract | Form | Note |",
  "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  ...rows.map((r) => `| ${r.name} | ${r.open} | ${r.lines} | ${r.elements} | ${(r.ms / 1000).toFixed(1)}s | ${r.search} | ${r.extract} | ${r.form} | ${r.note.replace(/\|/g, "/")} |`),
  "",
].join("\n");
const out = join(here, "..", "reports");
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "real-sites.md"), md);
writeFileSync(join(out, "real-sites.json"), JSON.stringify({ summary, rows }, null, 2));
console.log("\n" + JSON.stringify(summary, null, 2));
console.log(`Report written to ${join(out, "real-sites.md")}`);
if (reachable.length === 0) console.log("No site was reachable. This network blocks outside sites; run this on a machine with open internet access.");

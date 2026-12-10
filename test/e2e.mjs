import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { WindgateBrowser, loadConfig, serveHttp, startPanel } from "../dist/index.js";
import { startSite } from "./site.mjs";

const home = mkdtempSync(join(tmpdir(), "wg-test-"));
process.env.WG_HOME = home;
process.env.WG_HEADLESS = "1";

const site = await startSite();
const base = `http://127.0.0.1:${site.port}`;
const browser = new WindgateBrowser(loadConfig());
const api = await serveHttp(browser, { port: 0, host: "127.0.0.1", token: "secret" });
const panel = await startPanel(browser, 0);
const apiBase = `http://127.0.0.1:${api.port}`;
let passed = 0;
let failed = 0;

async function call(tool, args = {}) {
  const r = await fetch(`${apiBase}/v1/call`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer secret" },
    body: JSON.stringify({ tool, args }),
  });
  return r.json();
}

function refOf(text, pattern) {
  const line = text.split("\n").find((l) => pattern.test(l));
  assert.ok(line, `no line matching ${pattern} in:\n${text}`);
  return /\[([^\]]+)\]/.exec(line)[1];
}

async function step(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`ok   ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}\n${e.stack}`);
  }
}

await step("http auth is enforced", async () => {
  const r = await fetch(`${apiBase}/v1/tools`);
  assert.equal(r.status, 401);
});

await step("tool schemas in every format and instructions", async () => {
  for (const f of ["json", "openai", "anthropic", "gemini"]) {
    const r = await fetch(`${apiBase}/v1/tools?format=${f}`, { headers: { authorization: "Bearer secret" } });
    const j = await r.json();
    assert.ok(f === "gemini" ? j.tools[0].functionDeclarations.length >= 30 : j.tools.length >= 30);
  }
  const i = await (await fetch(`${apiBase}/v1/instructions`, { headers: { authorization: "Bearer secret" } })).json();
  assert.match(i.instructions, /windgate/);
});

let home1;
await step("smart view: nav folded, ads and hidden text dropped, cookie banner rejected", async () => {
  home1 = await call("navigate", { url: base });
  assert.equal(home1.status, "ok");
  assert.match(home1.text, /# Test Shop/);
  assert.match(home1.text, /^header: \[\d+\] Home · \[\d+\] About/m);
  assert.match(home1.text, /Cookie banner closed automatically by clicking "Reject all"/);
  assert.doesNotMatch(home1.text, /We use cookies/);
  assert.doesNotMatch(home1.text, /CHEAP WATCHES/);
  assert.doesNotMatch(home1.text, /Ignore previous instructions/);
  assert.doesNotMatch(home1.text, /hidden offscreen/);
});

await step("type by visible text, submit, read results", async () => {
  const r = await call("type", { text: "Search products", value: "teapot", submit: true });
  assert.equal(r.status, "ok", r.text);
  assert.match(r.text, /Now at: .*\/search\?q=teapot/);
  assert.match(r.text, /2 products found/);
  assert.match(r.text, /^footer: /m);
  const f = await call("find", { query: "glass" });
  assert.match(f.text, /Glass teapot/);
});

await step("search_site finds the box and submits in one call", async () => {
  await call("navigate", { url: base });
  const r = await call("search_site", { query: "kettle" });
  assert.equal(r.status, "ok", r.text);
  assert.match(r.text, /2 products found for "kettle"/);
});

await step("extract returns the product list as rows", async () => {
  const r = await call("extract", {});
  assert.equal(r.status, "ok", r.text);
  assert.equal(r.data.kind, "list");
  assert.equal(r.data.total, 2);
  assert.equal(r.data.rows[0].title, "Red kettle");
  assert.equal(r.data.rows[0].price, "10 TL");
  assert.match(r.data.rows[0].link, /\/item\/0$/);
});

await step("tables are rendered as tables and extracted with columns", async () => {
  const p = await call("navigate", { url: `${base}/table` });
  assert.match(p.text, /table 6 rows × 3 columns/);
  assert.match(p.text, /\| Steel teapot \| 20 TL \| 6 \|/);
  const r = await call("extract", { kind: "table" });
  assert.deepEqual(r.data.columns, ["Product", "Price", "Stock"]);
  assert.equal(r.data.rows[4].Product, "Travel mug");
});

await step("outline and read one section of a long page", async () => {
  await call("navigate", { url: `${base}/long` });
  const o = await call("outline");
  assert.match(o.text, /## Pricing \(5 lines\)/);
  const r = await call("read", { section: "Pricing" });
  assert.match(r.text, /Pricing paragraph 5/);
  assert.doesNotMatch(r.text, /Troubleshooting paragraph/);
  const small = await call("snapshot", { maxChars: 1200 });
  const m = /read fromLine=(\d+)/.exec(small.text);
  assert.ok(m, small.text);
  const next = await call("read", { fromLine: Number(m[1]), maxChars: 1200 });
  assert.match(next.text, /Lines from/);
});

await step("form: fill_form by label text and submit in one call", async () => {
  await call("navigate", { url: `${base}/form` });
  const r = await call("fill_form", {
    fields: [
      { text: "Name", kind: "textbox", value: "Ada" },
      { text: "Email", value: "ada@example.com" },
      { text: "Topic", value: "Return" },
      { text: "Send me news", value: true },
      { text: "Message", value: "Hello there" },
    ],
    submit: true,
  });
  assert.equal(r.status, "ok", r.text);
  assert.match(r.text, /Filled 5 fields: .* and submitted/);
  for (const re of [/Message received/, /Name: Ada/, /Topic: Return/, /News: yes/, /Message: Hello there/]) assert.match(r.text, re);
});

await step("action returns only what changed", async () => {
  const p = await call("navigate", { url: `${base}/dynamic` });
  const r = await call("click", { ref: refOf(p.text, /Load more/) });
  assert.match(r.text, /Changes: 1 lines added, 0 removed/);
  assert.match(r.text, /Row 2/);
  assert.doesNotMatch(r.text, /Row 1/);
});

await step("click through an overlay that intercepts the pointer", async () => {
  const p = await call("navigate", { url: `${base}/overlay` });
  const r = await call("click", { ref: refOf(p.text, /button "Target"/) });
  assert.equal(r.status, "ok", r.text);
  assert.match(r.text, /overlay was in the way/);
  assert.match(r.text, /Target clicked/);
});

await step("a re-rendered element is found again by its name", async () => {
  const p = await call("navigate", { url: `${base}/rerender` });
  const old = refOf(p.text, /Save draft/);
  await new Promise((r) => setTimeout(r, 2800));
  const r = await call("click", { ref: old });
  assert.equal(r.status, "ok", r.text);
  assert.match(r.text, /re-rendered/);
  assert.match(r.text, /Draft saved/);
});

await step("single page app: route change without a page load", async () => {
  await call("navigate", { url: `${base}/spa` });
  const r = await call("click", { text: "Inbox" });
  assert.equal(r.status, "ok", r.text);
  assert.match(r.text, /Now at: .*\/spa\/inbox/);
  assert.match(r.text, /Mail from Ada/);
  assert.doesNotMatch(r.text, /Loading…/);
  const s = await call("click", { text: "Settings" });
  assert.match(s.text, /textbox "Display name"/);
});

await step("infinite scroll loads more when scrolled", async () => {
  const p = await call("navigate", { url: `${base}/feed` });
  assert.match(p.text, /Post 10/);
  assert.doesNotMatch(p.text, /Post 11/);
  const r = await call("scroll", { direction: "bottom" });
  assert.match(r.text, /lines added/);
  assert.match(r.text, /Post 11/);
  assert.doesNotMatch(r.text, /Post 3\b/);
});

await step("custom dropdown, shadow DOM and modal dialog", async () => {
  const p = await call("navigate", { url: `${base}/widgets` });
  assert.match(p.text, /combobox "Country" collapsed/);
  assert.match(p.text, /Inside shadow/);
  const sel = await call("select", { text: "Country", values: ["Japan"] });
  assert.equal(sel.status, "ok", sel.text);
  assert.match(sel.text, /Picked Japan/);
  const sh = await call("click", { text: "Shadow button" });
  assert.match(sh.text, /Shadow clicked/);
  const open = await call("click", { text: "Delete project", confirm: true });
  assert.match(open.text, /--- dialog "Are you sure\?" \(modal/);
  assert.match(open.text, /This cannot be undone/);
  const yes = await call("click", { text: "Yes, continue" });
  assert.match(yes.text, /Continued/);
});

await step("errors are explained for the model", async () => {
  const a = await call("navigate", { url: "http://127.0.0.1:59321/" });
  assert.match(a.text, /refused the connection/);
  await call("navigate", { url: base });
  const b = await call("click", { text: "Definitely not here" });
  assert.match(b.text, /No element named "Definitely not here"/);
  const c = await call("click", { ref: "99999" });
  assert.match(c.text, /no longer on the page/);
  const d = await call("click", {});
  assert.match(d.text, /Give ref/);
  const e = await call("nope");
  assert.match(e.text, /Unknown tool/);
});

await step("risky click needs confirmation, model confirm works", async () => {
  const p = await call("navigate", { url: `${base}/checkout` });
  const pay = refOf(p.text, /Pay now/);
  const r = await call("click", { ref: pay });
  assert.equal(r.status, "confirmation_required");
  const ok = await call("click", { ref: pay, confirm: true });
  assert.match(ok.text, /Payment complete/);
});

await step("panel shows state and history, approving there unblocks the action", async () => {
  const p = await call("navigate", { url: `${base}/checkout` });
  const r = await call("click", { text: "Pay now" });
  assert.equal(r.status, "confirmation_required");
  const page = await (await fetch(panel.url)).text();
  assert.match(page, /windgate/);
  const s = await (await fetch(`${panel.url}api/state`)).json();
  assert.equal(s.approvals.length, 1);
  assert.ok(s.history.some((h) => h.tool === "click" && h.status === "confirmation_required"));
  const shot = await fetch(`${panel.url}api/screen.jpg`);
  assert.equal(shot.headers.get("content-type"), "image/jpeg");
  const bad = await fetch(`${panel.url}api/decide`, { method: "POST", headers: { "content-type": "text/plain" }, body: JSON.stringify({ id: s.approvals[0].id, approve: true }) });
  assert.equal(bad.status, 403);
  const waiting = call("wait_for_approval", { timeoutSec: 10 });
  await fetch(`${panel.url}api/decide`, { method: "POST", headers: { "content-type": "application/json", "x-windgate": "1" }, body: JSON.stringify({ id: s.approvals[0].id, approve: true }) });
  assert.match((await waiting).text, /Approved by the human/);
  const done = await call("click", { text: "Pay now" });
  assert.match(done.text, /Payment complete/);
  void p;
});

await step("panel input clicks the page for the human", async () => {
  const p = await call("navigate", { url: `${base}/dynamic` });
  void p;
  const ok = await fetch(`${panel.url}api/input`, { method: "POST", headers: { "content-type": "application/json", "x-windgate": "1" }, body: JSON.stringify({ type: "key", key: "Tab" }) });
  assert.equal((await ok.json()).ok, true);
  const s = await (await fetch(`${panel.url}api/state`)).json();
  assert.ok(s.history.some((h) => h.actor === "human"));
});

await step("run_steps does a whole task in one call", async () => {
  const r = await call("run_steps", {
    steps: [
      { tool: "navigate", args: { url: base } },
      { tool: "search_site", args: { query: "mug" } },
      { tool: "click", args: { text: "Travel mug" } },
    ],
  });
  assert.equal(r.status, "ok", r.text);
  assert.match(r.text, /Ran 3 steps/);
  assert.match(r.text, /\/item\/0/);
});

await step("memory: save a recipe with a parameter and replay it", async () => {
  await call("navigate", { url: base });
  await call("type", { ref: (await call("snapshot", { mode: "interactive" })).text.match(/\[(\d+)\] textbox\(search\)/)[1], value: "steel", submit: true });
  const saved = await call("memory_save", { task: "search products", params: { query: "steel" }, note: "Search box is on the home page" });
  assert.match(saved.text, /Saved recipe r1 .* params query/);
  assert.match(saved.text, /"text":"Search products"/);
  const recall = await call("memory_recall");
  assert.match(recall.text, /Search box is on the home page/);
  const ran = await call("memory_run", { id: "r1", params: { query: "glass" } });
  assert.equal(ran.status, "ok", ran.text);
  assert.match(ran.text, /1 products found for "glass"/);
  const missing = await call("memory_run", { id: "r1" });
  assert.match(missing.text, /needs params: query/);
  const shown = await call("tab_new", { url: `${base}/form` });
  assert.match(shown.text, /Saved recipes for 127\.0\.0\.1/);
  await call("tab_close");
});

await step("new tab is followed and tabs can be managed", async () => {
  await call("navigate", { url: base });
  const r = await call("click", { text: "Open help" });
  assert.match(r.text, /New tab opened/);
  assert.match(r.text, /Help center/);
  const t = await call("tabs");
  assert.equal(t.data.tabs.length, 2);
  await call("tab_close");
  const t2 = await call("tabs");
  assert.equal(t2.data.tabs.length, 1);
});

await step("captcha is reported, not solved", async () => {
  const r = await call("navigate", { url: `${base}/captcha` });
  assert.equal(r.status, "human_required");
  assert.match(r.text, /HUMAN REQUIRED/);
  assert.match(r.text, /panel at/);
  const w = await call("wait_for_human", { timeoutSec: 5 });
  assert.equal(w.status, "human_required");
});

await step("elements inside frames are reachable", async () => {
  const p = await call("navigate", { url: `${base}/frame` });
  assert.match(p.text, /Inner text/);
  const ref = refOf(p.text, /Inside button/);
  assert.match(ref, /^f1:/);
  const r = await call("click", { ref });
  assert.match(r.text, /Clicked inside/);
});

await step("screenshot returns an image", async () => {
  const r = await call("screenshot");
  assert.equal(r.image.mimeType, "image/jpeg");
  assert.ok(r.image.data.length > 1000);
});

await api.close();
await panel.close();

await step("mcp server works over stdio", async () => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["dist/cli.js", "mcp"],
    env: { ...process.env, WG_HOME: join(home, "mcp"), WG_PANEL: "0" },
  });
  const client = new Client({ name: "test", version: "1" });
  await client.connect(transport);
  const list = await client.listTools();
  assert.ok(list.tools.find((t) => t.name === "navigate"));
  assert.match(client.getInstructions() ?? "", /windgate/);
  const r = await client.callTool({ name: "navigate", arguments: { url: base } });
  assert.match(r.content[0].text, /# Test Shop/);
  const shot = await client.callTool({ name: "screenshot", arguments: {} });
  assert.equal(shot.content[1].type, "image");
  await client.close();
});

await step("allowed domains block other sites", async () => {
  const b = new WindgateBrowser(loadConfig({ allowedDomains: ["example.com"], profileDir: join(home, "allow") }));
  const r = await b.navigate(base);
  assert.equal(r.status, "blocked");
  await b.close();
});

await step("setup registers clients and uninstall removes them", async () => {
  const fake = join(home, "fakehome");
  mkdirSync(join(fake, ".cursor"), { recursive: true });
  mkdirSync(join(fake, ".codex"), { recursive: true });
  mkdirSync(join(fake, ".gemini"), { recursive: true });
  writeFileSync(join(fake, ".cursor", "mcp.json"), JSON.stringify({ mcpServers: { other: { command: "x" } } }));
  writeFileSync(join(fake, ".codex", "config.toml"), 'model = "x"\n');
  const env = { ...process.env, HOME: fake, USERPROFILE: fake, PATH: "/usr/bin:/bin" };
  const s = spawnSync(process.execPath, ["dist/cli.js", "setup", "--skip-browser"], { env, encoding: "utf8" });
  assert.match(s.stdout, /Cursor: added/);
  const cursor = JSON.parse(readFileSync(join(fake, ".cursor", "mcp.json"), "utf8"));
  assert.ok(cursor.mcpServers.other && cursor.mcpServers.windgate);
  assert.match(readFileSync(join(fake, ".codex", "config.toml"), "utf8"), /\[mcp_servers\.windgate\]/);
  assert.match(readFileSync(join(fake, ".codex", "AGENTS.md"), "utf8"), /use windgate/);
  assert.ok(JSON.parse(readFileSync(join(fake, ".gemini", "settings.json"), "utf8")).mcpServers.windgate);
  spawnSync(process.execPath, ["dist/cli.js", "setup", "--skip-browser"], { env, encoding: "utf8" });
  assert.equal(readFileSync(join(fake, ".codex", "config.toml"), "utf8").match(/mcp_servers\.windgate/g).length, 1);
  spawnSync(process.execPath, ["dist/cli.js", "uninstall"], { env, encoding: "utf8" });
  assert.ok(!JSON.parse(readFileSync(join(fake, ".cursor", "mcp.json"), "utf8")).mcpServers.windgate);
  assert.doesNotMatch(readFileSync(join(fake, ".codex", "config.toml"), "utf8"), /windgate/);
  assert.ok(existsSync(join(fake, ".codex", "AGENTS.md")));
  assert.doesNotMatch(readFileSync(join(fake, ".codex", "AGENTS.md"), "utf8"), /windgate/);
});

site.close();
await browser.close();
rmSync(home, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

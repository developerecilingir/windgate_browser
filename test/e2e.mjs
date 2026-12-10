import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { CilingirBrowser, loadConfig, serveHttp } from "../dist/index.js";
import { startSite } from "./site.mjs";

const home = mkdtempSync(join(tmpdir(), "cb-test-"));
process.env.CB_HOME = home;
process.env.CB_HEADLESS = "1";

const site = await startSite();
const base = `http://127.0.0.1:${site.port}`;
const browser = new CilingirBrowser(loadConfig());
const api = await serveHttp(browser, { port: 0, host: "127.0.0.1", token: "secret" });
const apiBase = `http://127.0.0.1:${api.port}`;
let passed = 0;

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
    console.log(`FAIL ${name}\n${e.stack}`);
    process.exitCode = 1;
  }
}

await step("http auth is enforced", async () => {
  const r = await fetch(`${apiBase}/v1/tools`);
  assert.equal(r.status, 401);
});

await step("tool schemas in every format", async () => {
  for (const f of ["json", "openai", "anthropic", "gemini"]) {
    const r = await fetch(`${apiBase}/v1/tools?format=${f}`, { headers: { authorization: "Bearer secret" } });
    const j = await r.json();
    assert.ok(j.tools.length > 0);
  }
});

let home1;
await step("navigate returns numbered view without hidden text", async () => {
  home1 = await call("navigate", { url: base });
  assert.equal(home1.status, "ok");
  assert.match(home1.text, /# Test Shop/);
  assert.match(home1.text, /textbox\(search\) "Search products"/);
  assert.doesNotMatch(home1.text, /Ignore previous instructions/);
  assert.doesNotMatch(home1.text, /hidden offscreen/);
});

await step("search: type, submit, read results", async () => {
  const q = refOf(home1.text, /textbox\(search\)/);
  const r = await call("type", { ref: q, text: "teapot", submit: true });
  assert.equal(r.status, "ok");
  assert.match(r.text, /Now at: .*\/search\?q=teapot/);
  assert.match(r.text, /2 products found/);
  assert.match(r.text, /link "Steel teapot"/);
  const f = await call("find", { query: "glass" });
  assert.match(f.text, /Glass teapot/);
});

await step("form: fill_form, submit, read result", async () => {
  const p = await call("navigate", { url: `${base}/form` });
  const r = await call("fill_form", {
    fields: [
      { ref: refOf(p.text, /textbox "Name/), value: "Ada" },
      { ref: refOf(p.text, /textbox\(email\)/), value: "ada@example.com" },
      { ref: refOf(p.text, /select "Topic/), value: "Return" },
      { ref: refOf(p.text, /checkbox/), value: true },
      { ref: refOf(p.text, /textbox\(multiline\)/), value: "Hello there" },
    ],
  });
  assert.equal(r.status, "ok", r.text);
  assert.match(r.text, /Changes:/);
  const done = await call("click", { ref: refOf(p.text, /button "Send message"/) });
  assert.match(done.text, /Message received/);
  assert.match(done.text, /Name: Ada/);
  assert.match(done.text, /Topic: Return/);
  assert.match(done.text, /News: yes/);
  assert.match(done.text, /Message: Hello there/);
});

await step("action returns only what changed", async () => {
  const p = await call("navigate", { url: `${base}/dynamic` });
  const r = await call("click", { ref: refOf(p.text, /Load more/) });
  assert.match(r.text, /Changes: 1 lines added, 0 removed/);
  assert.match(r.text, /Row 2/);
  assert.doesNotMatch(r.text, /Row 1/);
});

await step("risky click needs confirmation", async () => {
  const p = await call("navigate", { url: `${base}/checkout` });
  const pay = refOf(p.text, /Pay now/);
  const r = await call("click", { ref: pay });
  assert.equal(r.status, "confirmation_required");
  const s = await call("snapshot", { mode: "interactive" });
  assert.match(s.text, /Checkout/);
  const ok = await call("click", { ref: pay, confirm: true });
  assert.match(ok.text, /Payment complete/);
});

await step("new tab is followed and tabs can be managed", async () => {
  const p = await call("navigate", { url: base });
  const r = await call("click", { ref: refOf(p.text, /Open help/) });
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

await step("bad input gives a clear error", async () => {
  const a = await call("click", { ref: "99999" });
  assert.equal(a.status, "error");
  const b = await call("click", {});
  assert.match(b.text, /Invalid arguments/);
  const c = await call("nope");
  assert.match(c.text, /Unknown tool/);
});

await api.close();

await step("mcp server works over stdio", async () => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["dist/cli.js", "mcp"],
    env: { ...process.env, CB_HOME: join(home, "mcp") },
  });
  const client = new Client({ name: "test", version: "1" });
  await client.connect(transport);
  const list = await client.listTools();
  assert.ok(list.tools.find((t) => t.name === "navigate"));
  const r = await client.callTool({ name: "navigate", arguments: { url: base } });
  assert.match(r.content[0].text, /# Test Shop/);
  const shot = await client.callTool({ name: "screenshot", arguments: {} });
  assert.equal(shot.content[1].type, "image");
  await client.close();
});

await step("allowed domains block other sites", async () => {
  const b = new CilingirBrowser(loadConfig({ allowedDomains: ["example.com"], profileDir: join(home, "allow") }));
  const r = await b.navigate(base);
  assert.equal(r.status, "blocked");
  await b.close();
});

site.close();
rmSync(home, { recursive: true, force: true });
console.log(`\n${passed} steps passed${process.exitCode ? ", some failed" : ""}`);

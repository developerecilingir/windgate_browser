import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { WindgateBrowser } from "./browser.js";

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>windgate panel</title>
<style>
:root{--bg:#0e1116;--panel:#161b22;--line:#262d36;--text:#e6edf3;--dim:#8b949e;--ai:#58a6ff;--human:#d2a8ff;--ok:#3fb950;--warn:#d29922;--bad:#f85149}
*{box-sizing:border-box}
body{margin:0;font:13px/1.45 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;background:var(--bg);color:var(--text);height:100vh;display:grid;grid-template-rows:auto 1fr}
header{display:flex;align-items:center;gap:12px;padding:10px 16px;border-bottom:1px solid var(--line);background:var(--panel)}
header h1{font-size:14px;margin:0;letter-spacing:.04em}
header .dot{width:8px;height:8px;border-radius:50%;background:var(--dim)}
header .dot.on{background:var(--ok)}
#url{flex:1;color:var(--dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-family:ui-monospace,monospace;font-size:12px}
main{display:grid;grid-template-columns:minmax(0,1fr) 380px;min-height:0}
#stage{position:relative;overflow:auto;padding:16px;display:flex;flex-direction:column;gap:10px;min-height:0}
#tabs{display:flex;gap:6px;flex-wrap:wrap}
.tab{padding:3px 9px;border:1px solid var(--line);border-radius:999px;color:var(--dim);max-width:220px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tab.active{color:var(--text);border-color:var(--ai)}
#screen{width:100%;border:1px solid var(--line);border-radius:6px;cursor:crosshair;background:#000;display:block}
#screen.off{opacity:.35;cursor:default}
#controls{display:flex;gap:8px}
#controls input{flex:1;background:var(--panel);border:1px solid var(--line);color:var(--text);border-radius:6px;padding:7px 10px;font:inherit}
button{background:var(--panel);color:var(--text);border:1px solid var(--line);border-radius:6px;padding:6px 12px;font:inherit;cursor:pointer}
button:hover{border-color:var(--dim)}
button.approve{border-color:var(--ok);color:var(--ok)}
button.deny{border-color:var(--bad);color:var(--bad)}
aside{border-left:1px solid var(--line);display:flex;flex-direction:column;min-height:0;background:var(--panel)}
aside h2{font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:var(--dim);margin:14px 16px 8px}
#approvals:empty{display:none}
.approval{margin:0 12px 10px;padding:10px 12px;border:1px solid var(--warn);border-radius:8px;background:rgba(210,153,34,.08)}
.approval b{display:block;margin-bottom:2px}
.approval small{color:var(--dim);display:block;margin-bottom:8px}
.approval .row{display:flex;gap:8px}
#history{flex:1;overflow:auto;padding:0 8px 16px;margin:0;list-style:none}
#history li{display:grid;grid-template-columns:42px 1fr;gap:8px;padding:6px 8px;border-radius:6px}
#history li:hover{background:rgba(255,255,255,.03)}
#history .who{font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:.06em;padding-top:2px}
#history .who.ai{color:var(--ai)}
#history .who.human{color:var(--human)}
#history .tool{font-family:ui-monospace,monospace;font-size:12px}
#history .sum{color:var(--dim);font-size:12px;word-break:break-word}
#history .st-error .tool,#history .st-blocked .tool{color:var(--bad)}
#history .st-confirmation_required .tool,#history .st-human_required .tool{color:var(--warn)}
.hint{color:var(--dim);font-size:12px}
@media (max-width:900px){main{grid-template-columns:1fr}aside{border-left:0;border-top:1px solid var(--line);max-height:45vh}}
</style>
</head>
<body>
<header><span class="dot" id="dot"></span><h1>windgate</h1><span id="url">starting…</span><span class="hint" id="mode"></span></header>
<main>
<section id="stage">
<div id="tabs"></div>
<img id="screen" class="off" alt="Live view of the browser">
<div id="controls"><input id="say" placeholder="Type into the page, Enter to send"><button id="esc">Esc</button><button id="up">↑</button><button id="down">↓</button></div>
<div class="hint">Click the picture to click the page. This is how you finish a CAPTCHA or sign in when the browser has no window.</div>
</section>
<aside>
<h2>Waiting for you</h2>
<div id="approvals"></div>
<h2>Steps</h2>
<ol id="history" reversed></ol>
</aside>
</main>
<script>
const $ = (id) => document.getElementById(id);
let state = null, lastHist = -1, lastApprovals = "";
const post = (path, body) => fetch(path, { method: "POST", headers: { "content-type": "application/json", "x-windgate": "1" }, body: JSON.stringify(body) });
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
function short(args) {
  const s = JSON.stringify(args);
  return s === "{}" ? "" : s.length > 140 ? s.slice(0, 139) + "…" : s;
}
async function tick() {
  try {
    state = await (await fetch("api/state")).json();
  } catch { $("dot").className = "dot"; return; }
  $("dot").className = state.running ? "dot on" : "dot";
  const active = state.tabs.find((t) => t.active);
  $("url").textContent = active ? active.url : "browser not started yet";
  $("mode").textContent = (state.headless ? "headless" : "window") + " · confirm: " + state.confirmMode;
  $("tabs").innerHTML = state.tabs.map((t) => '<span class="tab' + (t.active ? " active" : "") + '" title="' + esc(t.url) + '">' + esc(t.id + " " + (t.title || t.url)) + "</span>").join("");
  const ak = JSON.stringify(state.approvals.map((a) => a.id));
  if (ak !== lastApprovals) {
    lastApprovals = ak;
    $("approvals").innerHTML = state.approvals.map((a) =>
      '<div class="approval"><b>' + esc(a.name || "Action") + '</b><small>' + esc(a.reason) + " · " + esc(a.url) + '</small><div class="row"><button class="approve" data-id="' + a.id + '" data-ok="1">Approve</button><button class="deny" data-id="' + a.id + '">Deny</button></div></div>').join("");
  }
  const h = state.history;
  const top = h.length ? h[h.length - 1].n : 0;
  if (top !== lastHist) {
    lastHist = top;
    $("history").innerHTML = h.slice().reverse().map((e) =>
      '<li class="st-' + e.status + '"><span class="who ' + e.actor + '">' + e.actor + '</span><div><div class="tool">' + esc(e.tool) + ' <span class="sum">' + esc(short(e.args)) + '</span></div><div class="sum">' + esc(e.summary) + (e.ms ? " · " + (e.ms / 1000).toFixed(1) + "s" : "") + "</div></div></li>").join("");
  }
}
async function frame() {
  if (state && state.running) {
    const img = new Image();
    img.onload = () => { $("screen").src = img.src; $("screen").classList.remove("off"); setTimeout(frame, 700); };
    img.onerror = () => setTimeout(frame, 1500);
    img.src = "api/screen.jpg?t=" + Date.now();
  } else setTimeout(frame, 1000);
}
$("approvals").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-id]");
  if (!b) return;
  post("api/decide", { id: b.dataset.id, approve: b.dataset.ok === "1" }).then(tick);
});
$("screen").addEventListener("click", (e) => {
  if (!state || !state.running) return;
  const r = e.target.getBoundingClientRect();
  const x = ((e.clientX - r.left) / r.width) * state.viewport.width;
  const y = ((e.clientY - r.top) / r.height) * state.viewport.height;
  post("api/input", { type: "click", x, y });
});
$("say").addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  const v = e.target.value;
  e.target.value = "";
  if (v) post("api/input", { type: "text", text: v }).then(() => post("api/input", { type: "key", key: "Enter" }));
  else post("api/input", { type: "key", key: "Enter" });
});
$("esc").onclick = () => post("api/input", { type: "key", key: "Escape" });
$("up").onclick = () => post("api/input", { type: "scroll", dy: -500 });
$("down").onclick = () => post("api/input", { type: "scroll", dy: 500 });
tick(); setInterval(tick, 1000); frame();
</script>
</body>
</html>`;

function json(res: ServerResponse, code: number, body: unknown) {
  const data = JSON.stringify(body);
  res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(data);
}

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  let raw = "";
  for await (const c of req) {
    raw += c;
    if (raw.length > 100000) throw new Error("too large");
  }
  return raw ? JSON.parse(raw) : {};
}

export async function startPanel(browser: WindgateBrowser, port: number, host = "127.0.0.1"): Promise<{ url: string; close: () => Promise<void> }> {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      const hostHeader = (req.headers.host ?? "").split(":")[0];
      if (!["127.0.0.1", "localhost", "[::1]", host].includes(hostHeader)) return json(res, 403, { error: "bad host" });
      if (req.method === "GET" && url.pathname === "/") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "DENY" });
        return res.end(PAGE);
      }
      if (req.method === "GET" && url.pathname === "/favicon.ico") {
        res.writeHead(204);
        return res.end();
      }
      if (req.method === "GET" && url.pathname === "/api/state") return json(res, 200, await browser.panelState());
      if (req.method === "GET" && url.pathname === "/api/screen.jpg") {
        const img = await browser.panelScreenshot();
        if (!img) return json(res, 404, { error: "no page" });
        res.writeHead(200, { "content-type": "image/jpeg", "cache-control": "no-store" });
        return res.end(img);
      }
      if (req.method === "POST") {
        if (req.headers["x-windgate"] !== "1" || !(req.headers["content-type"] ?? "").startsWith("application/json")) return json(res, 403, { error: "forbidden" });
        const b = await body(req);
        if (url.pathname === "/api/decide") return json(res, 200, { ok: browser.decide(String(b.id), Boolean(b.approve)) });
        if (url.pathname === "/api/input") return json(res, 200, { ok: await browser.panelInput(b as { type: string }) });
      }
      return json(res, 404, { error: "not found" });
    } catch (e) {
      return json(res, 400, { error: (e as Error).message });
    }
  });
  const listen = (p: number) =>
    new Promise<number>((resolve, reject) => {
      server.once("error", reject);
      server.listen(p, host, () => {
        server.removeListener("error", reject);
        const a = server.address();
        resolve(typeof a === "object" && a ? a.port : p);
      });
    });
  let actual: number;
  try {
    actual = await listen(port);
  } catch {
    actual = await listen(0);
  }
  const url = `http://${host === "::1" ? "[::1]" : host}:${actual}/`;
  browser.panelUrl = url;
  return { url, close: () => new Promise<void>((r) => server.close(() => r())) };
}

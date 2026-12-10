import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import type { WindgateBrowser } from "./browser.js";
import { INSTRUCTIONS } from "./mcp.js";
import { anthropicTools, callTool, geminiTools, jsonSchemas, openAiTools } from "./tools.js";

export interface HttpOptions {
  port: number;
  host: string;
  token?: string;
}

function send(res: ServerResponse, code: number, body: unknown) {
  const data = JSON.stringify(body);
  res.writeHead(code, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(data) });
  res.end(data);
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > 5_000_000) throw new Error("Request body too large");
    chunks.push(c as Buffer);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  return raw ? JSON.parse(raw) : {};
}

function authorized(req: IncomingMessage, token?: string): boolean {
  if (!token) return true;
  const got = Buffer.from((req.headers.authorization ?? "").replace(/^Bearer\s+/i, ""));
  const want = Buffer.from(token);
  return got.length === want.length && timingSafeEqual(got, want);
}

export function serveHttp(browser: WindgateBrowser, opts: HttpOptions) {
  let queue: Promise<unknown> = Promise.resolve();
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      const path = url.pathname.replace(/\/+$/, "") || "/";
      if (req.headers.origin) return send(res, 403, { ok: false, error: "Browser origins are not allowed" });
      if (!authorized(req, opts.token)) return send(res, 401, { ok: false, error: "Missing or wrong bearer token" });
      if (req.method === "GET" && path === "/") {
        return send(res, 200, {
          name: "windgate",
          version: "0.2.0",
          endpoints: {
            "GET /v1/tools?format=json|openai|anthropic|gemini": "tool definitions",
            "POST /v1/call": 'body {"tool": "navigate", "args": {"url": "example.com"}}',
            "POST /v1/tools/{name}": "body is the args object",
            "GET /v1/instructions": "a system prompt paragraph that explains the browser to any model",
          },
        });
      }
      if (req.method === "GET" && path === "/v1/instructions") return send(res, 200, { instructions: INSTRUCTIONS, panel: browser.panelUrl ?? null });
      if (req.method === "GET" && path === "/v1/tools") {
        const format = url.searchParams.get("format") ?? "json";
        const body = format === "openai" ? openAiTools() : format === "anthropic" ? anthropicTools() : format === "gemini" ? geminiTools() : jsonSchemas();
        return send(res, 200, { tools: body });
      }
      if (req.method === "POST" && (path === "/v1/call" || path.startsWith("/v1/tools/"))) {
        const body = (await readJson(req)) as Record<string, unknown>;
        const name = path === "/v1/call" ? String(body.tool ?? body.name ?? "") : decodeURIComponent(path.slice("/v1/tools/".length));
        let args = path === "/v1/call" ? body.args ?? body.arguments ?? {} : body;
        if (typeof args === "string") args = JSON.parse(args);
        const run = queue.then(() => callTool(browser, name, args));
        queue = run.catch(() => {});
        const result = await run;
        return send(res, 200, result);
      }
      return send(res, 404, { ok: false, error: `No route ${req.method} ${path}` });
    } catch (e) {
      return send(res, 400, { ok: false, error: (e as Error).message });
    }
  });
  return new Promise<{ port: number; close: () => Promise<void> }>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port, opts.host, () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : opts.port;
      resolve({
        port,
        close: async () => {
          await new Promise<void>((r) => server.close(() => r()));
          await browser.close();
        },
      });
    });
  });
}

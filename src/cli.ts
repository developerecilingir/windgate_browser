#!/usr/bin/env node
import { CilingirBrowser } from "./browser.js";
import { loadConfig } from "./config.js";
import { serveHttp } from "./http.js";
import { serveMcp } from "./mcp.js";
import { callTool, tools } from "./tools.js";

const HELP = `cilingirbrowser: a web browser for AI models

Usage:
  cilingirbrowser mcp                 MCP server over stdio
  cilingirbrowser http [--port 7878]  HTTP API on 127.0.0.1
  cilingirbrowser call <tool> [json]  run one tool and print the result
  cilingirbrowser tools               list tools

Environment:
  CB_HEADLESS=0|1          window or headless (default: window when a display exists)
  CB_PROFILE_DIR           persistent profile folder (default ~/.cilingirbrowser/profile)
  CB_DOWNLOADS_DIR         download folder
  CB_ALLOWED_DOMAINS       comma separated allowlist, empty means all sites
  CB_CONFIRM_RISKY=0|1     require confirm: true for pay, buy, delete (default 1)
  CB_CHROME_PATH           Chrome or Chromium binary
  CB_MAX_CHARS             default size of a page view (8000)
  CB_HTTP_TOKEN            bearer token for the HTTP API
  CB_HTTP_HOST             bind address (default 127.0.0.1)
`;

function arg(name: string, fallback?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

async function main() {
  const cmd = process.argv[2];
  if (!cmd || cmd === "help" || cmd === "--help" || cmd === "-h") {
    process.stdout.write(HELP);
    return;
  }
  if (cmd === "tools") {
    for (const t of tools) process.stdout.write(`${t.name.padEnd(16)} ${t.description}\n`);
    return;
  }
  const browser = new CilingirBrowser(loadConfig());
  if (cmd === "mcp") {
    await serveMcp(browser);
    return;
  }
  if (cmd === "http") {
    const port = Number(arg("port", process.env.CB_HTTP_PORT ?? "7878"));
    const host = arg("host", process.env.CB_HTTP_HOST ?? "127.0.0.1")!;
    const token = process.env.CB_HTTP_TOKEN;
    if (!["127.0.0.1", "localhost", "::1"].includes(host) && !token) {
      process.stderr.write("Refusing to listen on a public address without CB_HTTP_TOKEN.\n");
      process.exit(1);
    }
    const s = await serveHttp(browser, { port, host, token });
    process.stderr.write(`cilingirbrowser HTTP API on http://${host}:${s.port}\n`);
    const stop = async () => {
      await s.close();
      process.exit(0);
    };
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
    return;
  }
  if (cmd === "call") {
    const name = process.argv[3] ?? "";
    const raw = process.argv[4];
    const r = await callTool(browser, name, raw ? JSON.parse(raw) : {});
    process.stdout.write(r.text + "\n");
    await browser.close();
    process.exit(r.ok ? 0 : 1);
  }
  process.stderr.write(`Unknown command "${cmd}"\n\n${HELP}`);
  process.exit(1);
}

main().catch((e) => {
  process.stderr.write(`${(e as Error).message}\n`);
  process.exit(1);
});

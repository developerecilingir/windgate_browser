#!/usr/bin/env node
import { WindgateBrowser } from "./browser.js";
import { loadConfig } from "./config.js";
import { serveHttp } from "./http.js";
import { serveMcp } from "./mcp.js";
import { startPanel } from "./panel.js";
import { doctor, setup } from "./setup.js";
import { callTool, tools } from "./tools.js";

const HELP = `windgate: a web browser for AI models

Usage:
  windgate setup [--only claude-code,cursor,...]   install the browser and register the MCP server in every AI client found
  windgate uninstall                                remove those registrations
  windgate doctor                                   check that everything works
  windgate mcp                                      MCP server over stdio (starts the panel too)
  windgate http [--port 7878]                       HTTP API on 127.0.0.1 (starts the panel too)
  windgate call <tool> [json]                       run one tool and print the result
  windgate tools                                    list tools

Environment:
  WG_HEADLESS=0|1          window or headless (default: window when a display exists)
  WG_VIEW=smart|full|interactive   default page view (smart)
  WG_COOKIE_BANNER=reject|accept|ignore   what to do with cookie banners (reject)
  WG_CONFIRM_RISKY=1|0|human       confirmation for pay, buy, delete (1: model passes confirm after asking, human: only the panel can approve)
  WG_PANEL=1|0, WG_PANEL_PORT      live panel (default on, port 7879)
  WG_PROFILE_DIR, WG_DOWNLOADS_DIR, WG_MEMORY_DIR
  WG_ALLOWED_DOMAINS       comma separated allowlist, empty means all sites
  WG_CHROME_PATH           Chrome or Chromium binary
  WG_MAX_CHARS             size of a page view (8000)
  WG_HTTP_TOKEN, WG_HTTP_HOST, WG_HTTP_PORT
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
    for (const t of tools) process.stdout.write(`${t.name.padEnd(18)} ${t.description}\n`);
    return;
  }
  if (cmd === "setup" || cmd === "install") {
    const only = arg("only")?.split(",").map((s) => s.trim());
    await setup({ only, skipBrowser: process.argv.includes("--skip-browser") });
    const ok = await doctor();
    process.stdout.write(ok ? "\nwindgate is ready. Restart your AI client so it loads the new MCP server.\n" : "\nSetup finished with problems, see above.\n");
    process.exit(ok ? 0 : 1);
  }
  if (cmd === "uninstall") {
    await setup({ remove: true });
    return;
  }
  if (cmd === "doctor") {
    process.exit((await doctor()) ? 0 : 1);
  }
  const config = loadConfig();
  const browser = new WindgateBrowser(config);
  if (cmd === "mcp") {
    await serveMcp(browser, { panel: config.panel });
    return;
  }
  if (cmd === "http") {
    const port = Number(arg("port", process.env.WG_HTTP_PORT ?? "7878"));
    const host = arg("host", process.env.WG_HTTP_HOST ?? "127.0.0.1")!;
    const token = process.env.WG_HTTP_TOKEN;
    if (!["127.0.0.1", "localhost", "::1"].includes(host) && !token) {
      process.stderr.write("Refusing to listen on a public address without WG_HTTP_TOKEN.\n");
      process.exit(1);
    }
    const s = await serveHttp(browser, { port, host, token });
    process.stderr.write(`windgate HTTP API on http://${host}:${s.port}\n`);
    const panel = config.panel ? await startPanel(browser, config.panelPort).catch(() => undefined) : undefined;
    if (panel) process.stderr.write(`windgate panel: ${panel.url}\n`);
    const stop = async () => {
      await panel?.close();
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

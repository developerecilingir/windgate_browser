import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";

export interface Config {
  profileDir: string;
  downloadsDir: string;
  headless: boolean;
  executablePath?: string;
  allowedDomains: string[];
  confirmMode: "off" | "model" | "human";
  cookieBanner: "reject" | "accept" | "ignore";
  view: "smart" | "full" | "interactive";
  memoryDir: string;
  panelPort: number;
  panel: boolean;
  maxChars: number;
  proxy?: { server: string; bypass?: string };
  viewport: { width: number; height: number };
  locale?: string;
}

const CHROME_CANDIDATES = [
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/snap/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
];

function bundledChromium(): string | undefined {
  try {
    const p = chromium.executablePath();
    return p && existsSync(p) ? p : undefined;
  } catch {
    return undefined;
  }
}

function flag(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === "") return fallback;
  return !["0", "false", "no", "off"].includes(value.toLowerCase());
}

function oneOf<T extends string>(value: string | undefined, options: readonly T[], fallback: T): T {
  const v = (value ?? "").toLowerCase() as T;
  return options.includes(v) ? v : fallback;
}

function confirmMode(value: string | undefined): "off" | "model" | "human" {
  if (value === undefined || value === "") return "model";
  const v = value.toLowerCase();
  if (v === "human") return "human";
  return flag(v, true) ? "model" : "off";
}

function list(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function loadConfig(overrides: Partial<Config> = {}): Config {
  const env = process.env;
  const home = env.WG_HOME ?? join(homedir(), ".windgate");
  const hasDisplay = process.platform !== "linux" || Boolean(env.DISPLAY || env.WAYLAND_DISPLAY);
  const proxyServer = env.WG_PROXY ?? env.HTTPS_PROXY ?? env.https_proxy;
  const bypass = env.WG_PROXY_BYPASS ?? env.NO_PROXY ?? env.no_proxy;
  const executablePath = env.WG_CHROME_PATH ?? CHROME_CANDIDATES.find((p) => existsSync(p)) ?? bundledChromium();
  return {
    profileDir: env.WG_PROFILE_DIR ?? join(home, "profile"),
    downloadsDir: env.WG_DOWNLOADS_DIR ?? join(home, "downloads"),
    headless: flag(env.WG_HEADLESS, !hasDisplay),
    executablePath,
    allowedDomains: list(env.WG_ALLOWED_DOMAINS),
    confirmMode: confirmMode(env.WG_CONFIRM_RISKY),
    cookieBanner: oneOf(env.WG_COOKIE_BANNER, ["reject", "accept", "ignore"] as const, "reject"),
    view: oneOf(env.WG_VIEW, ["smart", "full", "interactive"] as const, "smart"),
    memoryDir: env.WG_MEMORY_DIR ?? join(home, "memory"),
    panelPort: Number(env.WG_PANEL_PORT ?? 7879),
    panel: flag(env.WG_PANEL, true),
    maxChars: Number(env.WG_MAX_CHARS ?? 8000),
    proxy: proxyServer ? { server: proxyServer, bypass } : undefined,
    viewport: {
      width: Number(env.WG_VIEWPORT_WIDTH ?? 1280),
      height: Number(env.WG_VIEWPORT_HEIGHT ?? 900),
    },
    locale: env.WG_LOCALE,
    ...overrides,
  };
}

export function hostAllowed(url: string, allowed: string[]): boolean {
  if (allowed.length === 0) return true;
  let host: string;
  try {
    const u = new URL(url);
    if (!["http:", "https:"].includes(u.protocol)) return true;
    host = u.hostname.toLowerCase();
  } catch {
    return true;
  }
  return allowed.some((d) => host === d || host.endsWith("." + d));
}

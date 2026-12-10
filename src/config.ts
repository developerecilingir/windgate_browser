import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface Config {
  profileDir: string;
  downloadsDir: string;
  headless: boolean;
  executablePath?: string;
  allowedDomains: string[];
  confirmRisky: boolean;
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

function flag(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === "") return fallback;
  return !["0", "false", "no", "off"].includes(value.toLowerCase());
}

function list(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function loadConfig(overrides: Partial<Config> = {}): Config {
  const env = process.env;
  const home = env.CB_HOME ?? join(homedir(), ".cilingirbrowser");
  const hasDisplay = process.platform !== "linux" || Boolean(env.DISPLAY || env.WAYLAND_DISPLAY);
  const proxyServer = env.CB_PROXY ?? env.HTTPS_PROXY ?? env.https_proxy;
  const bypass = env.CB_PROXY_BYPASS ?? env.NO_PROXY ?? env.no_proxy;
  const executablePath = env.CB_CHROME_PATH ?? CHROME_CANDIDATES.find((p) => existsSync(p));
  return {
    profileDir: env.CB_PROFILE_DIR ?? join(home, "profile"),
    downloadsDir: env.CB_DOWNLOADS_DIR ?? join(home, "downloads"),
    headless: flag(env.CB_HEADLESS, !hasDisplay),
    executablePath,
    allowedDomains: list(env.CB_ALLOWED_DOMAINS),
    confirmRisky: flag(env.CB_CONFIRM_RISKY, true),
    maxChars: Number(env.CB_MAX_CHARS ?? 8000),
    proxy: proxyServer ? { server: proxyServer, bypass } : undefined,
    viewport: {
      width: Number(env.CB_VIEWPORT_WIDTH ?? 1280),
      height: Number(env.CB_VIEWPORT_HEIGHT ?? 900),
    },
    locale: env.CB_LOCALE,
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

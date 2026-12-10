import { z } from "zod";
import type { ActionResult, CilingirBrowser } from "./browser.js";

export interface ToolDef {
  name: string;
  description: string;
  schema: z.ZodObject<z.ZodRawShape>;
  readOnly?: boolean;
  run: (b: CilingirBrowser, args: any) => Promise<ActionResult>;
}

const ref = z.string().describe('Element number from the page view, e.g. "12" or "f1:4" for an element inside frame f1.');
const maxChars = z.number().int().min(500).max(100000).optional().describe("Character budget for the returned page view.");

export const tools: ToolDef[] = [
  {
    name: "navigate",
    description: "Open a URL in the active tab and return a compact text view of the page. Interactive elements are numbered like [12]; use those numbers in other tools.",
    schema: z.object({ url: z.string().describe("Full URL or bare domain."), tab: z.string().optional().describe("Tab id, defaults to the active tab.") }),
    run: (b, a) => b.navigate(a.url, a.tab),
  },
  {
    name: "snapshot",
    description: "Return the current page as compact text: headings, text and numbered interactive elements. mode=interactive returns only headings and elements, which is cheaper.",
    schema: z.object({ mode: z.enum(["full", "interactive"]).optional(), maxChars }),
    readOnly: true,
    run: (b, a) => b.snapshotTool(a),
  },
  {
    name: "click",
    description: "Click an element by its number. Returns what changed on the page. Irreversible-looking buttons (pay, buy, delete, place order) need confirm: true after asking the human.",
    schema: z.object({
      ref,
      confirm: z.boolean().optional().describe("Set only after the human approved an irreversible action."),
      double: z.boolean().optional(),
      button: z.enum(["left", "right", "middle"]).optional(),
      acceptDialog: z.boolean().optional().describe("Accept a confirm() dialog this click opens. Dialogs are dismissed by default."),
    }),
    run: (b, a) => b.click(a.ref, a),
  },
  {
    name: "type",
    description: "Replace the text of an input, textarea or editable element. submit: true presses Enter afterwards.",
    schema: z.object({
      ref,
      text: z.string(),
      submit: z.boolean().optional(),
      append: z.boolean().optional().describe("Keep existing text and type at the end."),
      slowly: z.boolean().optional().describe("Type key by key, for fields that react to each keystroke such as autocomplete."),
      confirm: z.boolean().optional(),
    }),
    run: (b, a) => b.type(a.ref, a.text, a),
  },
  {
    name: "fill_form",
    description: "Fill several fields in one call. Text fields take a string, checkboxes and radios take true or false, selects take an option label or a list of labels.",
    schema: z.object({
      fields: z.array(z.object({ ref, value: z.union([z.string(), z.boolean(), z.array(z.string())]) })).min(1),
    }),
    run: (b, a) => b.fillForm(a.fields),
  },
  {
    name: "select",
    description: "Choose option(s) in a <select> by visible label or value.",
    schema: z.object({ ref, values: z.array(z.string()).min(1) }),
    run: (b, a) => b.select(a.ref, a.values),
  },
  {
    name: "check",
    description: "Check or uncheck a checkbox, radio or switch.",
    schema: z.object({ ref, checked: z.boolean() }),
    run: (b, a) => b.check(a.ref, a.checked),
  },
  {
    name: "hover",
    description: "Move the pointer over an element, for menus that open on hover.",
    schema: z.object({ ref }),
    run: (b, a) => b.hover(a.ref),
  },
  {
    name: "press",
    description: 'Press a key or chord such as "Enter", "Escape", "ArrowDown", "Control+A". With ref, the key goes to that element.',
    schema: z.object({ key: z.string(), ref: ref.optional() }),
    run: (b, a) => b.press(a.key, a.ref),
  },
  {
    name: "scroll",
    description: "Scroll the page by screens, to the top or bottom, or bring an element into view. Useful for pages that load more content when scrolled.",
    schema: z.object({
      direction: z.enum(["up", "down", "top", "bottom"]).optional(),
      screens: z.number().min(0.1).max(20).optional(),
      ref: ref.optional(),
    }),
    run: (b, a) => b.scroll(a),
  },
  {
    name: "wait",
    description: "Wait until text appears, until text disappears, or for a number of milliseconds.",
    schema: z.object({ text: z.string().optional(), gone: z.string().optional(), ms: z.number().int().optional(), timeoutMs: z.number().int().optional() }),
    run: (b, a) => b.wait(a),
  },
  {
    name: "find",
    description: "Search the current page text for words and return the matching lines with their element numbers. Cheaper than a full snapshot on long pages.",
    schema: z.object({ query: z.string(), limit: z.number().int().min(1).max(200).optional() }),
    readOnly: true,
    run: (b, a) => b.find(a.query, a.limit),
  },
  {
    name: "read",
    description: "Read the full text of one element, or the page view starting from a given line number (to continue after a cut).",
    schema: z.object({ ref: ref.optional(), fromLine: z.number().int().min(1).optional(), maxChars }),
    readOnly: true,
    run: (b, a) => b.read(a),
  },
  {
    name: "screenshot",
    description: "Take a JPEG screenshot of the viewport, the full page, or one element. Use when layout or images matter.",
    schema: z.object({ fullPage: z.boolean().optional(), ref: ref.optional() }),
    readOnly: true,
    run: (b, a) => b.screenshot(a),
  },
  {
    name: "back",
    description: "Go back in history.",
    schema: z.object({}),
    run: (b) => b.history("back"),
  },
  {
    name: "forward",
    description: "Go forward in history.",
    schema: z.object({}),
    run: (b) => b.history("forward"),
  },
  {
    name: "reload",
    description: "Reload the page.",
    schema: z.object({}),
    run: (b) => b.history("reload"),
  },
  {
    name: "tabs",
    description: "List open tabs with their ids. The active tab is marked with *.",
    schema: z.object({}),
    readOnly: true,
    run: (b) => b.tabsList(),
  },
  {
    name: "tab_new",
    description: "Open a new tab, optionally at a URL, and make it active.",
    schema: z.object({ url: z.string().optional() }),
    run: (b, a) => b.tabNew(a.url),
  },
  {
    name: "tab_switch",
    description: "Make another tab active and return its page view.",
    schema: z.object({ tab: z.string() }),
    run: (b, a) => b.tabSwitch(a.tab),
  },
  {
    name: "tab_close",
    description: "Close a tab, the active one by default.",
    schema: z.object({ tab: z.string().optional() }),
    run: (b, a) => b.tabClose(a.tab),
  },
  {
    name: "upload",
    description: "Attach local files to a file input.",
    schema: z.object({ ref, paths: z.array(z.string()).min(1) }),
    run: (b, a) => b.uploadFile(a.ref, a.paths),
  },
  {
    name: "downloads",
    description: "List files downloaded in this session and where they were saved.",
    schema: z.object({}),
    readOnly: true,
    run: (b) => b.downloadsList(),
  },
  {
    name: "wait_for_human",
    description: "After a HUMAN REQUIRED result (for example a CAPTCHA), wait until the human has finished the step in the browser window, then continue.",
    schema: z.object({ timeoutSec: z.number().int().min(5).max(1800).optional() }),
    run: (b, a) => b.waitForHuman(a.timeoutSec),
  },
  {
    name: "status",
    description: "Show browser settings: headless or windowed, profile folder, allowed domains, confirmation policy.",
    schema: z.object({}),
    readOnly: true,
    run: (b) => b.status(),
  },
];

export const toolMap = new Map(tools.map((t) => [t.name, t]));

export async function callTool(b: CilingirBrowser, name: string, args: unknown): Promise<ActionResult> {
  const tool = toolMap.get(name);
  if (!tool) return { ok: false, status: "error", text: `Unknown tool "${name}". Available: ${tools.map((t) => t.name).join(", ")}` };
  const parsed = tool.schema.safeParse(args ?? {});
  if (!parsed.success) {
    return { ok: false, status: "error", text: `Invalid arguments for ${name}: ${parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ")}` };
  }
  return tool.run(b, parsed.data);
}

export function jsonSchemas() {
  return tools.map((t) => ({ name: t.name, description: t.description, parameters: z.toJSONSchema(t.schema) }));
}

export function openAiTools() {
  return jsonSchemas().map((t) => ({ type: "function", function: t }));
}

export function anthropicTools() {
  return jsonSchemas().map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters }));
}

export function geminiTools() {
  return [{ functionDeclarations: jsonSchemas() }];
}

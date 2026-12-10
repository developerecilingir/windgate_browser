import { z } from "zod";
import type { ActionResult, WindgateBrowser, Target } from "./browser.js";
import { hostOf, substitute, type Step } from "./memory.js";

export interface ToolDef {
  name: string;
  description: string;
  schema: z.ZodObject<z.ZodRawShape>;
  readOnly?: boolean;
  replay?: boolean;
  run: (b: WindgateBrowser, args: any) => Promise<ActionResult>;
}

const ref = z.string().describe('Element number from the page view, e.g. "12", or "f1:4" for an element inside frame f1.');
const text = z.string().describe("Visible name of the element, used when you have no ref, e.g. \"Sign in\". Matching is case-insensitive.");
const kind = z.string().describe('Narrow a text match to one kind: link, button, textbox, select, checkbox, radio, tab.');
const maxChars = z.number().int().min(500).max(100000).optional().describe("Character budget for the returned text.");
const target = { ref: ref.optional(), text: text.optional(), kind: kind.optional() };
const pick = (a: Target): Target => ({ ref: a.ref, text: a.text, kind: a.kind });

export const tools: ToolDef[] = [
  {
    name: "navigate",
    description:
      "Open a URL and return a compact text view of the page. Interactive elements are numbered like [12]; pass those numbers as ref to other tools. Navigation, footers and sidebars are folded into one line each, ads are left out, cookie banners are closed automatically.",
    schema: z.object({ url: z.string().describe("Full URL or bare domain."), tab: z.string().optional().describe("Tab id, defaults to the active tab.") }),
    replay: true,
    run: (b, a) => b.navigate(a.url, a.tab),
  },
  {
    name: "search_site",
    description: "Find the search box of the current site, type the query, submit it and return the results page. One call instead of snapshot, type and press.",
    schema: z.object({ query: z.string() }),
    replay: true,
    run: (b, a) => b.searchSite(a.query),
  },
  {
    name: "snapshot",
    description: "Return the current page as text. mode=smart (default) folds navigation and drops ads, mode=interactive returns only headings and elements (cheapest), mode=full returns everything.",
    schema: z.object({ mode: z.enum(["smart", "full", "interactive"]).optional(), maxChars }),
    readOnly: true,
    run: (b, a) => b.snapshotTool(a),
  },
  {
    name: "outline",
    description: "List the headings of the page with line numbers and section sizes. Use it on long pages, then read one section.",
    schema: z.object({}),
    readOnly: true,
    run: (b) => b.outline(),
  },
  {
    name: "read",
    description: 'Read part of the page: one section by heading (section="Pricing"), the view from a line number (fromLine), or the full text of one element (ref or text).',
    schema: z.object({ ...target, section: z.string().optional(), fromLine: z.number().int().min(1).optional(), maxChars }),
    readOnly: true,
    run: (b, a) => b.read(a),
  },
  {
    name: "find",
    description: "Search the page text for words and return the matching lines with their element numbers. Cheaper than a snapshot on long pages.",
    schema: z.object({ query: z.string(), limit: z.number().int().min(1).max(200).optional() }),
    readOnly: true,
    run: (b, a) => b.find(a.query, a.limit),
  },
  {
    name: "extract",
    description:
      "Return structured data from the page as JSON rows: the main repeated list (search results, products, articles) with title, link, price and text, a table with its columns, or all links. Give ref to pick a specific list or table.",
    schema: z.object({ ...target, kind: z.enum(["auto", "list", "table", "links"]).optional(), limit: z.number().int().min(1).max(1000).optional(), maxChars }),
    readOnly: true,
    run: (b, a) => b.extract({ ref: a.ref, text: a.text, kind: a.kind, limit: a.limit, maxChars: a.maxChars }),
  },
  {
    name: "click",
    description:
      "Click an element by ref or by visible text. Returns only what changed on the page. Overlays in the way are closed and the click retried. Irreversible buttons (pay, buy, delete, place order) return confirmation_required.",
    schema: z.object({
      ...target,
      confirm: z.boolean().optional().describe("Set only after the human approved an irreversible action."),
      double: z.boolean().optional(),
      button: z.enum(["left", "right", "middle"]).optional(),
      acceptDialog: z.boolean().optional().describe("Accept a confirm() dialog this click opens. Dialogs are dismissed by default."),
    }),
    replay: true,
    run: (b, a) => b.click(pick(a), a),
  },
  {
    name: "type",
    description: "Replace the text of an input, textarea or editable element. submit: true presses Enter afterwards.",
    schema: z.object({
      ...target,
      value: z.string().describe("The text to type."),
      submit: z.boolean().optional(),
      append: z.boolean().optional().describe("Keep existing text and type at the end."),
      slowly: z.boolean().optional().describe("Type key by key, for fields that react to each keystroke such as autocomplete."),
      confirm: z.boolean().optional(),
    }),
    replay: true,
    run: (b, a) => b.type(pick(a), a.value, a),
  },
  {
    name: "fill_form",
    description:
      "Fill several fields in one call and optionally submit. Each field is found by ref or by its label text. Text fields take a string, checkboxes take true or false, selects take an option label. submit: true clicks the form's submit button, or give the button's text.",
    schema: z.object({
      fields: z.array(z.object({ ...target, value: z.union([z.string(), z.boolean(), z.array(z.string())]) })).min(1),
      submit: z.union([z.boolean(), z.string()]).optional(),
      confirm: z.boolean().optional(),
    }),
    replay: true,
    run: (b, a) => b.fillForm(a.fields, { submit: a.submit, confirm: a.confirm }),
  },
  {
    name: "select",
    description: "Choose option(s) by visible label. Works on native <select> and on custom dropdowns (it opens the list and clicks the option).",
    schema: z.object({ ...target, values: z.array(z.string()).min(1) }),
    replay: true,
    run: (b, a) => b.select(pick(a), a.values),
  },
  {
    name: "check",
    description: "Check or uncheck a checkbox, radio or switch.",
    schema: z.object({ ...target, checked: z.boolean() }),
    replay: true,
    run: (b, a) => b.check(pick(a), a.checked),
  },
  {
    name: "hover",
    description: "Move the pointer over an element, for menus that open on hover.",
    schema: z.object(target),
    replay: true,
    run: (b, a) => b.hover(pick(a)),
  },
  {
    name: "press",
    description: 'Press a key or chord such as "Enter", "Escape", "ArrowDown", "Control+A". With ref or text, the key goes to that element.',
    schema: z.object({ key: z.string(), ...target }),
    replay: true,
    run: (b, a) => b.press(a.key, pick(a)),
  },
  {
    name: "scroll",
    description: "Scroll by screens, to the top or bottom, or bring an element into view. Use it on pages that load more content when scrolled.",
    schema: z.object({ direction: z.enum(["up", "down", "top", "bottom"]).optional(), screens: z.number().min(0.1).max(20).optional(), ...target }),
    replay: true,
    run: (b, a) => b.scroll(a),
  },
  {
    name: "wait",
    description: "Wait until text appears, until text disappears, or for a number of milliseconds.",
    schema: z.object({ text: z.string().optional(), gone: z.string().optional(), ms: z.number().int().optional(), timeoutMs: z.number().int().optional() }),
    replay: true,
    run: (b, a) => b.wait(a),
  },
  {
    name: "screenshot",
    description: "Take a JPEG screenshot of the viewport, the full page, or one element. Use it only when layout or images matter; the text view is cheaper.",
    schema: z.object({ fullPage: z.boolean().optional(), ...target }),
    readOnly: true,
    run: (b, a) => b.screenshot(a),
  },
  {
    name: "run_steps",
    description:
      "Run several actions in one call, e.g. navigate, fill_form, click. Each step is {tool, args}. Stops at the first step that fails or needs a human, and returns a short line per step plus the final page.",
    schema: z.object({
      steps: z.array(z.object({ tool: z.string(), args: z.record(z.string(), z.unknown()).optional() })).min(1).max(40),
      continueOnError: z.boolean().optional(),
    }),
    run: (b, a) => runSteps(b, a.steps, Boolean(a.continueOnError)),
  },
  { name: "back", description: "Go back in history.", schema: z.object({}), replay: true, run: (b) => b.goHistory("back") },
  { name: "forward", description: "Go forward in history.", schema: z.object({}), replay: true, run: (b) => b.goHistory("forward") },
  { name: "reload", description: "Reload the page.", schema: z.object({}), replay: true, run: (b) => b.goHistory("reload") },
  { name: "tabs", description: "List open tabs with their ids. The active tab is marked with *.", schema: z.object({}), readOnly: true, run: (b) => b.tabsList() },
  {
    name: "tab_new",
    description: "Open a new tab, optionally at a URL, and make it active.",
    schema: z.object({ url: z.string().optional() }),
    run: (b, a) => b.tabNew(a.url),
  },
  { name: "tab_switch", description: "Make another tab active and return its page view.", schema: z.object({ tab: z.string() }), run: (b, a) => b.tabSwitch(a.tab) },
  { name: "tab_close", description: "Close a tab, the active one by default.", schema: z.object({ tab: z.string().optional() }), run: (b, a) => b.tabClose(a.tab) },
  {
    name: "upload",
    description: "Attach local files to a file input.",
    schema: z.object({ ...target, paths: z.array(z.string()).min(1) }),
    run: (b, a) => b.uploadFile(pick(a), a.paths),
  },
  { name: "downloads", description: "List files downloaded in this session and where they were saved.", schema: z.object({}), readOnly: true, run: (b) => b.downloadsList() },
  {
    name: "memory_save",
    description:
      "Remember something about the current site. task saves the steps you just did (since the last navigate) as a reusable recipe; params turns literal values into placeholders, e.g. {\"query\": \"teapot\"}. note saves a fact such as \"login is under Account > Sign in\".",
    schema: z.object({
      task: z.string().optional(),
      params: z.record(z.string(), z.string()).optional(),
      note: z.string().optional(),
      steps: z.array(z.object({ tool: z.string(), args: z.record(z.string(), z.unknown()) })).optional(),
    }),
    run: (b, a) => b.memorySave(a),
  },
  {
    name: "memory_recall",
    description: "Show saved notes and recipes for a site (the current one by default), or list every site with memory.",
    schema: z.object({ host: z.string().optional() }),
    readOnly: true,
    run: (b, a) => b.memoryRecall(a.host),
  },
  {
    name: "memory_run",
    description: "Replay a saved recipe with new parameter values. Elements are found again by their visible names, so it survives layout changes.",
    schema: z.object({ id: z.string(), host: z.string().optional(), params: z.record(z.string(), z.string()).optional() }),
    run: (b, a) => runRecipe(b, a.id, a.host, a.params ?? {}),
  },
  {
    name: "memory_forget",
    description: "Delete one recipe by id, or all memory for a site.",
    schema: z.object({ host: z.string().optional(), id: z.string().optional() }),
    run: (b, a) => b.memoryForget(a.host, a.id),
  },
  {
    name: "wait_for_human",
    description: "After a HUMAN REQUIRED result (for example a CAPTCHA), wait until the human has finished the step in the browser window or the panel, then continue.",
    schema: z.object({ timeoutSec: z.number().int().min(5).max(1800).optional() }),
    run: (b, a) => b.waitForHuman(a.timeoutSec),
  },
  {
    name: "wait_for_approval",
    description: "After confirmation_required, wait until the human approves or denies the action in the panel.",
    schema: z.object({ id: z.string().optional(), timeoutSec: z.number().int().min(5).max(1800).optional() }),
    run: (b, a) => b.waitForApproval(a.id, a.timeoutSec),
  },
  {
    name: "status",
    description: "Show browser settings: headless or windowed, panel address, profile, memory, allowed domains, confirmation policy.",
    schema: z.object({}),
    readOnly: true,
    run: (b) => b.status(),
  },
];

export const toolMap = new Map(tools.map((t) => [t.name, t]));

function stable(b: WindgateBrowser, name: string, args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...args };
  delete out.confirm;
  if (typeof out.ref === "string") {
    const t = b.describeTarget({ ref: out.ref });
    delete out.ref;
    if (t.ref) out.ref = t.ref;
    else {
      out.text = t.text;
      if (t.kind) out.kind = t.kind.replace(/\(.*\)$/, "");
      if (t.kind === "textbox(password)" && typeof out.value === "string") out.value = "{{password}}";
    }
  }
  if (name === "fill_form" && Array.isArray(out.fields)) {
    out.fields = (out.fields as Record<string, unknown>[]).map((f) => stable(b, "field", f));
  }
  return out;
}

export async function callTool(b: WindgateBrowser, name: string, args: unknown, actor: "ai" | "human" = "ai"): Promise<ActionResult> {
  const tool = toolMap.get(name);
  if (!tool) return { ok: false, status: "error", text: `Unknown tool "${name}". Available: ${tools.map((t) => t.name).join(", ")}` };
  const parsed = tool.schema.safeParse(args ?? {});
  if (!parsed.success) {
    return { ok: false, status: "error", text: `Invalid arguments for ${name}: ${parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ")}` };
  }
  const data = parsed.data as Record<string, unknown>;
  const replayArgs = tool.replay ? stable(b, name, data) : undefined;
  const started = Date.now();
  const result = await tool.run(b, data);
  const url = b.currentUrl();
  b.log({
    actor,
    tool: name,
    args: Object.fromEntries(Object.entries(data).filter(([k]) => k !== "steps")),
    status: result.status,
    summary: result.text.split("\n")[0].slice(0, 200),
    ms: Date.now() - started,
    url,
  });
  if (replayArgs && result.ok) b.record({ tool: name, args: replayArgs }, url);
  return result;
}

async function runSteps(b: WindgateBrowser, steps: Step[], continueOnError: boolean): Promise<ActionResult> {
  const lines: string[] = [];
  let last: ActionResult | undefined;
  let failed = 0;
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    if (s.tool === "run_steps" || s.tool === "memory_run") {
      lines.push(`${i + 1}. ${s.tool}: not allowed inside run_steps`);
      failed++;
      break;
    }
    const r = await callTool(b, s.tool, s.args ?? {});
    last = r;
    const first = r.text.split("\n").find((l) => l.trim()) ?? "";
    lines.push(`${i + 1}. ${s.tool}: ${r.status === "ok" ? first : `${r.status.toUpperCase()} ${r.text.split("\n").slice(0, 3).join(" ")}`}`);
    if (r.status !== "ok") {
      failed++;
      if (!continueOnError || r.status !== "error") {
        if (i + 1 < steps.length) lines.push(`Stopped. ${steps.length - i - 1} steps not run.`);
        break;
      }
    }
  }
  const tail = last && last.status === "ok" ? last.text.split("\n").slice(1).join("\n") : "";
  return {
    ok: failed === 0,
    status: failed === 0 ? "ok" : last?.status === "ok" ? "error" : last?.status ?? "error",
    text: `Ran ${lines.length} steps${failed ? `, ${failed} failed` : ""}\n${lines.join("\n")}${tail ? `\n${tail}` : ""}`,
    image: last?.image,
    data: last?.data,
  };
}

async function runRecipe(b: WindgateBrowser, id: string, host: string | undefined, params: Record<string, string>): Promise<ActionResult> {
  const h = b.resolveHost(host) || b.memory.hosts().find((x) => b.memory.get(x, id)) || "";
  const recipe = h ? b.memory.get(h, id) : undefined;
  if (!recipe) return { ok: false, status: "error", text: `Error: no recipe ${id}${h ? ` for ${h}` : ""}. Call memory_recall to list recipes.` };
  const missing = new Set<string>();
  const steps = substitute(recipe.steps, params, missing) as Step[];
  if (missing.size) return { ok: false, status: "error", text: `Error: recipe ${id} needs params: ${[...missing].join(", ")}.` };
  const r = await runSteps(b, steps, false);
  b.memory.mark(hostOf(`https://${h}`) || h, id, r.ok ? "ok" : "failed");
  return { ...r, text: `Recipe ${id} ${JSON.stringify(recipe.task)}: ${r.ok ? "done" : "did not finish. Continue by hand from the current page, then memory_save the task again to update it"}\n${r.text}` };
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

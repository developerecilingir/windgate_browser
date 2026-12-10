import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface Step {
  tool: string;
  args: Record<string, unknown>;
}

export interface Recipe {
  id: string;
  task: string;
  startUrl: string;
  steps: Step[];
  params: string[];
  savedAt: string;
  uses: number;
  lastResult?: "ok" | "failed";
}

export interface SiteMemory {
  host: string;
  notes: string[];
  recipes: Recipe[];
}

export function hostOf(url: string): string {
  try {
    return new URL(url).host.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

export class Memory {
  constructor(private dir: string) {}

  private file(host: string): string {
    return join(this.dir, `${host.replace(/[^a-z0-9.-]/gi, "_")}.json`);
  }

  load(host: string): SiteMemory {
    const f = this.file(host);
    if (!host || !existsSync(f)) return { host, notes: [], recipes: [] };
    try {
      const m = JSON.parse(readFileSync(f, "utf8")) as SiteMemory;
      return { host, notes: m.notes ?? [], recipes: m.recipes ?? [] };
    } catch {
      return { host, notes: [], recipes: [] };
    }
  }

  private store(m: SiteMemory) {
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(this.file(m.host), JSON.stringify(m, null, 2));
  }

  hosts(): string[] {
    if (!existsSync(this.dir)) return [];
    return readdirSync(this.dir).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5));
  }

  addNote(host: string, note: string): SiteMemory {
    const m = this.load(host);
    if (!m.notes.includes(note)) m.notes.push(note);
    if (m.notes.length > 20) m.notes = m.notes.slice(-20);
    this.store(m);
    return m;
  }

  addRecipe(host: string, r: Omit<Recipe, "id" | "savedAt" | "uses">): Recipe {
    const m = this.load(host);
    const same = m.recipes.find((x) => x.task.toLowerCase() === r.task.toLowerCase());
    let n = 1;
    while (m.recipes.some((x) => x.id === `r${n}`)) n++;
    const recipe: Recipe = { ...r, id: same?.id ?? `r${n}`, savedAt: new Date().toISOString(), uses: same?.uses ?? 0 };
    m.recipes = m.recipes.filter((x) => x.id !== recipe.id);
    m.recipes.push(recipe);
    this.store(m);
    return recipe;
  }

  get(host: string, id: string): Recipe | undefined {
    return this.load(host).recipes.find((r) => r.id === id);
  }

  mark(host: string, id: string, result: "ok" | "failed") {
    const m = this.load(host);
    const r = m.recipes.find((x) => x.id === id);
    if (!r) return;
    r.uses++;
    r.lastResult = result;
    this.store(m);
  }

  remove(host: string, id?: string): boolean {
    const m = this.load(host);
    if (!id) {
      m.notes = [];
      m.recipes = [];
      this.store(m);
      return true;
    }
    const before = m.recipes.length;
    m.recipes = m.recipes.filter((r) => r.id !== id);
    this.store(m);
    return m.recipes.length < before;
  }

  summary(host: string): string {
    const m = this.load(host);
    if (!m.notes.length && !m.recipes.length) return "";
    const out: string[] = [];
    if (m.notes.length) out.push(`Site notes for ${host}: ${m.notes.map((n) => n.slice(0, 200)).join(" / ")}`);
    if (m.recipes.length) {
      out.push(
        `Saved recipes for ${host}: ${m.recipes
          .map((r) => `${r.id} ${JSON.stringify(r.task)}${r.params.length ? ` (params: ${r.params.join(", ")})` : ""}${r.lastResult === "failed" ? " [failed last time]" : ""}`)
          .join("; ")}. Run one with memory_run.`,
      );
    }
    return out.join("\n");
  }
}

export function substitute(value: unknown, params: Record<string, string>, missing: Set<string>): unknown {
  if (typeof value === "string") {
    return value.replace(/\{\{(\w+)\}\}/g, (_, k: string) => {
      if (params[k] === undefined) {
        missing.add(k);
        return "";
      }
      return params[k];
    });
  }
  if (Array.isArray(value)) return value.map((v) => substitute(v, params, missing));
  if (value && typeof value === "object") {
    const o: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) o[k] = substitute(v, params, missing);
    return o;
  }
  return value;
}

export function parameterize(value: unknown, params: Record<string, string>): unknown {
  if (typeof value === "string") {
    let s = value;
    for (const [name, literal] of Object.entries(params)) {
      if (literal) s = s.split(literal).join(`{{${name}}}`);
    }
    return s;
  }
  if (Array.isArray(value)) return value.map((v) => parameterize(v, params));
  if (value && typeof value === "object") {
    const o: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) o[k] = parameterize(v, params);
    return o;
  }
  return value;
}

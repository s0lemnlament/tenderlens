import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PERSONA_IDS } from "../agents/personas.ts";
import { CATEGORIES } from "../agents/prediction.ts";

const DIR = join(process.cwd(), "supabase", "migrations");
const files = readdirSync(DIR).filter((f) => f.endsWith(".sql"));
const sql = files.map((f) => readFileSync(join(DIR, f), "utf8")).join("\n");
// Strip -- comments so they can't satisfy or break the checks.
const code = sql.replace(/--.*$/gm, "");

const quoted = (list: string) => [...list.matchAll(/'([^']+)'/g)].map((m) => m[1]);

describe("migrations", () => {
  it("finds migration files", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it("enables RLS on every created table", () => {
    const tables = [...code.matchAll(/create\s+table\s+public\.(\w+)/gi)].map((m) => m[1]);
    expect(tables).toEqual(expect.arrayContaining(["questions", "dossiers", "ai_predictions"]));
    for (const t of tables) {
      expect(code).toMatch(
        new RegExp(`alter\\s+table\\s+public\\.${t}\\s+enable\\s+row\\s+level\\s+security`, "i"),
      );
    }
  });

  it("has no write policies on questions, dossiers or ai_predictions", () => {
    const policies = code.split(/create\s+policy/i).slice(1);
    expect(policies.length).toBeGreaterThan(0);
    for (const p of policies) {
      const stmt = p.split(";")[0];
      const table = /\son\s+public\.(\w+)/i.exec(stmt)?.[1];
      if (table && ["questions", "dossiers", "ai_predictions"].includes(table)) {
        expect(stmt).not.toMatch(/\bfor\s+(insert|update|delete|all)\b/i);
        expect(stmt).toMatch(/\bfor\s+select\b/i);
      }
    }
  });

  it("does not grant write privileges on those tables to public roles", () => {
    for (const m of code.matchAll(/grant\s+([^;]*?)\s+on\s+([^;]*?)\s+to\s+([^;]*)/gi)) {
      // service_role is the server's secret key; it is meant to write.
      if (!/\b(anon|authenticated|public)\b/i.test(m[3])) continue;
      if (/questions|dossiers|ai_predictions/.test(m[2]) && !/\(/.test(m[1])) {
        expect(m[1]).not.toMatch(/insert|update|delete|all/i);
      }
    }
  });

  it("SQL category list equals CATEGORIES", () => {
    const m = /category\s+in\s*\(([^)]*)\)/i.exec(code);
    expect(m).not.toBeNull();
    expect(quoted(m![1]).sort()).toEqual([...CATEGORIES].sort());
  });

  it("SQL persona_id list equals PERSONA_IDS", () => {
    const m = /persona_id\s+in\s*\(([^)]*)\)/i.exec(code);
    expect(m).not.toBeNull();
    expect(quoted(m![1]).sort()).toEqual([...PERSONA_IDS].sort());
  });
});

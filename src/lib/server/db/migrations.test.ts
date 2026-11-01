import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AGGREGATION_METHODS } from "../agents/ensemble.ts";
import { PERSONA_IDS } from "../agents/personas.ts";
import { CATEGORIES } from "../agents/prediction.ts";

const DIR = join(process.cwd(), "supabase", "migrations");
const files = readdirSync(DIR)
  .filter((f) => f.endsWith(".sql"))
  .sort();
const sql = files.map((f) => readFileSync(join(DIR, f), "utf8")).join("\n");
// Strip -- comments so they can't satisfy or break the checks.
const code = sql.replace(/--.*$/gm, "");

const quoted = (list: string) => [...list.matchAll(/'([^']+)'/g)].map((m) => m[1]);
/** The sorted quoted values of every `<column> in (...)` list across all migrations. */
const inLists = (column: string) =>
  [...code.matchAll(new RegExp(`\\b${column}\\s+in\\s*\\(([^)]*)\\)`, "gi"))].map((m) =>
    quoted(m[1]).sort(),
  );

const READ_ONLY_TABLES = ["questions", "dossiers", "ai_predictions", "ai_forecasts"];

// The first migration is already applied to the hosted DB. NEVER edit that file: change the
// schema with a new migration. If this test fails, revert the file instead of updating the hash.
const INITIAL_MIGRATION = "20261028000000_initial_schema.sql";
const INITIAL_MIGRATION_SHA256 = "4e99bf7d660c4f13bc56b5dbcb0e407415c6fb566ee469c0e9ca395cf7286c79";

describe("migrations", () => {
  it("finds migration files", () => {
    expect(files.length).toBeGreaterThan(1);
  });

  it("never changes the initial migration", () => {
    const bytes = readFileSync(join(DIR, INITIAL_MIGRATION));
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(INITIAL_MIGRATION_SHA256);
  });

  it("enables RLS on every created table", () => {
    const tables = [...code.matchAll(/create\s+table\s+public\.(\w+)/gi)].map((m) => m[1]);
    expect(tables).toEqual(expect.arrayContaining(READ_ONLY_TABLES));
    for (const t of tables) {
      expect(code).toMatch(
        new RegExp(`alter\\s+table\\s+public\\.${t}\\s+enable\\s+row\\s+level\\s+security`, "i"),
      );
    }
  });

  it("has only select policies on the read-only tables", () => {
    const policies = code.split(/create\s+policy/i).slice(1);
    const seen = new Set<string>();
    for (const p of policies) {
      const stmt = p.split(";")[0];
      const table = /\son\s+public\.(\w+)/i.exec(stmt)?.[1];
      if (table && READ_ONLY_TABLES.includes(table)) {
        seen.add(table);
        expect(stmt).not.toMatch(/\bfor\s+(insert|update|delete|all)\b/i);
        expect(stmt).toMatch(/\bfor\s+select\b/i);
      }
    }
    expect([...seen].sort()).toEqual([...READ_ONLY_TABLES].sort());
  });

  it("hides fake AI forecasts from public reads", () => {
    expect(code).toMatch(
      /create\s+policy\s+"[^"]+"\s+on\s+public\.ai_forecasts\s+for\s+select\s+to\s+anon,\s*authenticated\s+using\s*\(\s*not\s+is_fake\s*\)/i,
    );
  });

  it("does not grant write privileges on those tables to public roles", () => {
    const grants = [...code.matchAll(/grant\s+([^;]*?)\s+on\s+([^;]*?)\s+to\s+([^;]*)/gi)];
    for (const m of grants) {
      // service_role is the server's secret key; it is meant to write.
      if (!/\b(anon|authenticated|public)\b/i.test(m[3])) continue;
      if (READ_ONLY_TABLES.some((t) => m[2].includes(t)) && !/\(/.test(m[1])) {
        expect(m[1]).not.toMatch(/insert|update|delete|all/i);
      }
    }
    const forecastGrants = grants.filter((m) => m[2].includes("ai_forecasts"));
    expect(forecastGrants.map((m) => [m[1].trim(), m[3].trim()])).toEqual([
      ["select", "anon, authenticated"],
      ["all", "service_role"],
    ]);
    expect(code).toMatch(
      /revoke\s+all\s+on\s+public\.ai_forecasts\s+from\s+anon,\s*authenticated/i,
    );
  });

  it("every SQL category list equals CATEGORIES", () => {
    const lists = inLists("category");
    expect(lists.length).toBeGreaterThan(0);
    for (const list of lists) expect(list).toEqual([...CATEGORIES].sort());
  });

  it("every SQL persona_id list equals PERSONA_IDS", () => {
    const lists = inLists("persona_id");
    expect(lists.length).toBeGreaterThanOrEqual(2);
    for (const list of lists) expect(list).toEqual([...PERSONA_IDS].sort());
  });

  it("every SQL method list equals AGGREGATION_METHODS", () => {
    const lists = inLists("method");
    expect(lists.length).toBeGreaterThan(0);
    for (const list of lists) expect(list).toEqual([...AGGREGATION_METHODS].sort());
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { DbError } from "./repository.ts";
import { createServerDb, dbHost, missingDbEnv, supabaseRunStore } from "./supabase.ts";

const URL_VALUE = "https://abc.supabase.co";
const KEY = "sb_secret_TOPSECRET_123";

afterEach(() => vi.unstubAllGlobals());

describe("missingDbEnv", () => {
  it("lists missing and blank variables", () => {
    expect(missingDbEnv({})).toEqual(["SUPABASE_URL", "SUPABASE_SECRET_KEY"]);
    expect(missingDbEnv({ SUPABASE_URL: URL_VALUE, SUPABASE_SECRET_KEY: "  " })).toEqual([
      "SUPABASE_SECRET_KEY",
    ]);
    expect(missingDbEnv({ SUPABASE_URL: URL_VALUE, SUPABASE_SECRET_KEY: KEY })).toEqual([]);
  });
});

describe("createServerDb", () => {
  it("throws naming both missing variables", () => {
    expect(() => createServerDb({})).toThrow(DbError);
    expect(() => createServerDb({})).toThrow(/SUPABASE_URL.*SUPABASE_SECRET_KEY/);
  });

  it("names only the missing variable and leaks no values", () => {
    let message = "";
    try {
      createServerDb({ SUPABASE_URL: URL_VALUE });
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toContain("SUPABASE_SECRET_KEY");
    expect(message).not.toContain("SUPABASE_URL");
    expect(message).not.toContain(URL_VALUE);
  });

  it("builds a client without any network call", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const db = createServerDb({ SUPABASE_URL: URL_VALUE, SUPABASE_SECRET_KEY: KEY });
    expect(typeof db.from).toBe("function");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("dbHost", () => {
  it("returns the host only", () => {
    expect(dbHost({ SUPABASE_URL: "https://abc.supabase.co/rest", SUPABASE_SECRET_KEY: KEY })).toBe(
      "abc.supabase.co",
    );
    expect(dbHost({ SUPABASE_URL: "http://127.0.0.1:54321" })).toBe("127.0.0.1:54321");
  });
  it("handles missing or malformed URLs without echoing them", () => {
    expect(dbHost({})).toBe("invalid SUPABASE_URL");
    expect(dbHost({ SUPABASE_URL: "garbage-secret" })).toBe("invalid SUPABASE_URL");
  });
  it("never contains the key", () => {
    expect(dbHost({ SUPABASE_URL: URL_VALUE, SUPABASE_SECRET_KEY: KEY })).not.toContain(KEY);
  });
});

describe("supabaseRunStore", () => {
  it("turns a Supabase error into DbError", async () => {
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "eq", "limit"]) chain[m] = () => chain;
    chain.maybeSingle = async () => ({ data: null, error: { message: "bad", code: "42" } });
    const store = supabaseRunStore({ from: () => chain } as never);
    await expect(store.findQuestion("t", "2026-01-01")).rejects.toThrow(DbError);
    await expect(store.findQuestion("t", "2026-01-01")).rejects.toThrow(/bad \(42\)/);
  });
  it("bulk-inserts forecasts into ai_forecasts and returns their ids", async () => {
    const calls: [string, unknown[]][] = [];
    const db = {
      from: (table: string) => (
        calls.push(["from", [table]]),
        {
          insert: (rows: unknown) => (
            calls.push(["insert", [rows]]),
            {
              select: async (cols: string) => (
                calls.push(["select", [cols]]),
                { data: [{ id: "f1" }, { id: "f2" }], error: null }
              ),
            }
          ),
        }
      ),
    };
    const rows = [{ id: "f1" }, { id: "f2" }] as never;
    expect(await supabaseRunStore(db as never).insertForecasts(rows)).toEqual([
      { id: "f1" },
      { id: "f2" },
    ]);
    expect(calls).toEqual([
      ["from", ["ai_forecasts"]],
      ["insert", [rows]],
      ["select", ["id"]],
    ]);
  });

  it("turns a forecast insert error into DbError", async () => {
    const db = {
      from: () => ({
        insert: () => ({
          select: async () => ({ data: null, error: { message: "nope", code: "23514" } }),
        }),
      }),
    };
    await expect(supabaseRunStore(db as never).insertForecasts([])).rejects.toThrow(
      /Saving the forecasts failed: nope \(23514\)/,
    );
  });

  it("looks a question up by exact lower-cased title_key, never a LIKE pattern", async () => {
    const calls: [string, unknown[]][] = [];
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "eq", "limit", "ilike", "like"]) {
      chain[m] = (...args: unknown[]) => (calls.push([m, args]), chain);
    }
    chain.maybeSingle = async () => ({ data: { id: "q1" }, error: null });
    const store = supabaseRunStore({ from: () => chain } as never);
    expect(await store.findQuestion("Will AI* ship 100%?", "2026-12-31")).toEqual({ id: "q1" });
    expect(calls).toContainEqual(["eq", ["title_key", "will ai* ship 100%?"]]);
    expect(calls).toContainEqual(["eq", ["deadline", "2026-12-31"]]);
    expect(calls.some(([m]) => m === "ilike" || m === "like")).toBe(false);
  });
});

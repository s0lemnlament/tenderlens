import { describe, expect, it } from "vitest";
import { PERSONAS } from "../agents/personas.ts";
import type { PredictionResult } from "../agents/predict.ts";
import type { ResearchResult } from "../agents/research.ts";
import {
  canStoreFake,
  promptHash,
  toDossierInsert,
  toPredictionInserts,
  toQuestionInsert,
} from "./rows.ts";

const QID = "11111111-1111-4111-8111-111111111111";
const DID = "22222222-2222-4222-8222-222222222222";

const prediction = (over: Partial<PredictionResult> = {}): PredictionResult => ({
  personaId: "skeptic",
  model: "x-ai/grok-4.3",
  fake: false,
  probability: 0.42,
  reasoning: "Because.",
  sources: ["https://example.com/a"],
  usage: { inputTokens: 100, outputTokens: 50, costUsd: 0.001 },
  latencyMs: 1234,
  ...over,
});

const research = (over: Partial<ResearchResult> = {}): ResearchResult => ({
  dossier: {
    summary: "Summary.",
    facts: [{ text: "Fact", url: "https://example.com/f", date: null }],
  },
  evidence: "rendered",
  citationsVerified: true,
  droppedFacts: 1,
  clearedDates: 2,
  model: "perplexity/sonar",
  fake: false,
  usage: { inputTokens: 10, outputTokens: 20, costUsd: 0.5 },
  searches: 3,
  latencyMs: 900,
  ...over,
});

describe("toPredictionInserts", () => {
  it("maps a result to a row", () => {
    const [row] = toPredictionInserts(QID, DID, [prediction()]);
    expect(row).toEqual({
      question_id: QID,
      dossier_id: DID,
      persona_id: "skeptic",
      prompt_hash: promptHash(PERSONAS.skeptic.systemPrompt),
      probability: 0.42,
      reasoning: "Because.",
      sources: ["https://example.com/a"],
      model: "x-ai/grok-4.3",
      is_fake: false,
      input_tokens: 100,
      output_tokens: 50,
      cost_usd: 0.001,
      latency_ms: 1234,
    });
  });

  it("defaults missing sources to [] and keeps null cost and null dossier", () => {
    const [row] = toPredictionInserts(QID, null, [
      prediction({ sources: undefined, usage: { inputTokens: 1, outputTokens: 1, costUsd: null } }),
    ]);
    expect(row.sources).toEqual([]);
    expect(row.cost_usd).toBeNull();
    expect(row.dossier_id).toBeNull();
  });

  it("accepts the 0 and 1 boundaries", () => {
    const rows = toPredictionInserts(QID, null, [
      prediction({ probability: 0 }),
      prediction({ probability: 1 }),
    ]);
    expect(rows.map((r) => r.probability)).toEqual([0, 1]);
  });

  it("returns [] for no results", () => {
    expect(toPredictionInserts(QID, null, [])).toEqual([]);
  });

  it("rejects out-of-range probabilities", () => {
    expect(() => toPredictionInserts(QID, null, [prediction({ probability: 1.01 })])).toThrow();
    expect(() => toPredictionInserts(QID, null, [prediction({ probability: -0.1 })])).toThrow();
    expect(() => toPredictionInserts(QID, null, [prediction({ probability: 42 })])).toThrow();
  });

  it("rejects an unknown persona id", () => {
    expect(() =>
      toPredictionInserts(QID, null, [prediction({ personaId: "nope" as never })]),
    ).toThrow();
  });
});

describe("toDossierInsert", () => {
  it("maps a result to a row", () => {
    expect(toDossierInsert(QID, research())).toEqual({
      question_id: QID,
      summary: "Summary.",
      facts: [{ text: "Fact", url: "https://example.com/f", date: null }],
      citations_verified: true,
      dropped_facts: 1,
      cleared_dates: 2,
      searches: 3,
      model: "perplexity/sonar",
      is_fake: false,
      input_tokens: 10,
      output_tokens: 20,
      cost_usd: 0.5,
      latency_ms: 900,
    });
  });

  it("stores undefined searches as null and fake flag", () => {
    const row = toDossierInsert(QID, research({ searches: undefined, fake: true }));
    expect(row.searches).toBeNull();
    expect(row.is_fake).toBe(true);
  });

  it("rejects a non-uuid question id", () => {
    expect(() => toDossierInsert("nope", research())).toThrow();
  });
});

describe("toQuestionInsert", () => {
  const q = { title: "T?", resolutionCriteria: "C", deadline: "2026-12-31" };

  it("maps a question with a category", () => {
    expect(toQuestionInsert({ ...q, category: "games" })).toEqual({
      title: "T?",
      resolution_criteria: "C",
      category: "games",
      deadline: "2026-12-31",
    });
  });

  it("throws when the category is missing", () => {
    expect(() => toQuestionInsert(q)).toThrow();
  });
});

describe("promptHash", () => {
  it("is stable, short and differs per prompt", () => {
    expect(promptHash("a")).toBe(promptHash("a"));
    expect(promptHash("a")).not.toBe(promptHash("b"));
    expect(promptHash("a")).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe("canStoreFake", () => {
  it("allows local URLs outside production", () => {
    for (const url of ["http://127.0.0.1:54321", "http://localhost:54321"]) {
      expect(canStoreFake({ SUPABASE_URL: url })).toBe(true);
      expect(canStoreFake({ SUPABASE_URL: url, NODE_ENV: "development" })).toBe(true);
    }
  });

  it("refuses hosted URLs", () => {
    expect(canStoreFake({ SUPABASE_URL: "https://abc.supabase.co" })).toBe(false);
  });

  it("refuses everything in production", () => {
    expect(canStoreFake({ SUPABASE_URL: "http://127.0.0.1:54321", NODE_ENV: "production" })).toBe(
      false,
    );
  });

  it("refuses missing or malformed URLs", () => {
    expect(canStoreFake({})).toBe(false);
    expect(canStoreFake({ SUPABASE_URL: "" })).toBe(false);
    expect(canStoreFake({ SUPABASE_URL: "not a url" })).toBe(false);
  });

  it("refuses look-alike hosts", () => {
    expect(canStoreFake({ SUPABASE_URL: "https://localhost.evil.com" })).toBe(false);
    expect(canStoreFake({ SUPABASE_URL: "http://127.0.0.1.evil.com" })).toBe(false);
  });
});

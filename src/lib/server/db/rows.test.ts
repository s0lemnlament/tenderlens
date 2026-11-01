import { describe, expect, it } from "vitest";
import { combineSamples, type EnsembleResult, type SampleResult } from "../agents/ensemble.ts";
import { PERSONAS } from "../agents/personas.ts";
import type { ResearchResult } from "../agents/research.ts";
import {
  canStoreFake,
  promptHash,
  toDossierInsert,
  toForecastInsert,
  toQuestionInsert,
  toSampleInserts,
} from "./rows.ts";

const QID = "11111111-1111-4111-8111-111111111111";
const DID = "22222222-2222-4222-8222-222222222222";
const FID = "33333333-3333-4333-8333-333333333333";

const prediction = (over: Partial<SampleResult> = {}): SampleResult => ({
  sampleIndex: 0,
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

const ensemble = (samples: SampleResult[], requested = samples.length): EnsembleResult =>
  combineSamples(samples[0]?.personaId ?? "skeptic", samples, [], requested);

/** One sample per probability, with sampleIndex 0.. */
const ensembleOf = (probabilities: number[], over: Partial<SampleResult> = {}) =>
  ensemble(
    probabilities.map((probability, sampleIndex) =>
      prediction({ probability, sampleIndex, ...over }),
    ),
  );

describe("toForecastInsert", () => {
  it("maps an ensemble to a forecast row", () => {
    const e = ensemble(
      [
        prediction({ sampleIndex: 0, probability: 0.2 }),
        prediction({ sampleIndex: 2, probability: 0.5, model: "rep-model" }),
      ],
      3,
    );
    const row = toForecastInsert(FID, QID, DID, { ...e, method: "mean", probability: 0.35 });
    expect(row).toEqual({
      id: FID,
      question_id: QID,
      dossier_id: DID,
      persona_id: "skeptic",
      prompt_hash: promptHash(PERSONAS.skeptic.systemPrompt),
      probability: 0.35,
      method: "mean",
      samples_requested: 3,
      samples_ok: 2,
      representative_sample: e.representativeSample,
      prob_min: 0.2,
      prob_max: 0.5,
      prob_sd: 0.15,
      model: e.model,
      is_fake: false,
      input_tokens: 200,
      output_tokens: 100,
      cost_usd: 0.002,
      latency_ms: 1234,
    });
  });

  it("uses the median and the representative sample's model by default", () => {
    const e = ensemble([
      prediction({ sampleIndex: 0, probability: 0.1, model: "a" }),
      prediction({ sampleIndex: 1, probability: 0.4, model: "b" }),
      prediction({ sampleIndex: 2, probability: 0.9, model: "c" }),
    ]);
    const row = toForecastInsert(FID, QID, null, e);
    expect(row.probability).toBe(0.4);
    expect(row.method).toBe("median");
    expect(row.model).toBe("b");
    expect(row.representative_sample).toBe(1);
    expect(row.dossier_id).toBeNull();
  });

  it("keeps a null cost and the fake flag", () => {
    const row = toForecastInsert(
      FID,
      QID,
      null,
      ensembleOf([0.5], { fake: true, usage: { inputTokens: 1, outputTokens: 1, costUsd: null } }),
    );
    expect(row.cost_usd).toBeNull();
    expect(row.is_fake).toBe(true);
  });

  it("rejects bad ids, probabilities, methods and sample counts", () => {
    const e = ensembleOf([0.5, 0.6]);
    expect(() => toForecastInsert("nope", QID, null, e)).toThrow();
    expect(() => toForecastInsert(FID, QID, null, { ...e, probability: 1.01 })).toThrow();
    expect(() => toForecastInsert(FID, QID, null, { ...e, method: "max" as never })).toThrow();
    expect(() => toForecastInsert(FID, QID, null, { ...e, samplesRequested: 1 })).toThrow();
    expect(() => toForecastInsert(FID, QID, null, { ...e, samples: [] })).toThrow();
    expect(() =>
      toForecastInsert(FID, QID, null, { ...e, spread: { min: 0, max: 1, sd: -1 } }),
    ).toThrow();
    expect(() => toForecastInsert(FID, QID, null, { ...e, personaId: "nope" as never })).toThrow();
  });
});

describe("toSampleInserts", () => {
  it("maps each sample to a row linked to the forecast", () => {
    const rows = toSampleInserts(FID, QID, DID, ensembleOf([0.1, 0.42, 0.9]));
    expect(rows).toHaveLength(3);
    expect(rows[1]).toEqual({
      question_id: QID,
      dossier_id: DID,
      persona_id: "skeptic",
      prompt_hash: promptHash(PERSONAS.skeptic.systemPrompt),
      probability: 0.42,
      reasoning: "Because.",
      sources: ["https://example.com/a"],
      forecast_id: FID,
      sample_index: 1,
      model: "x-ai/grok-4.3",
      is_fake: false,
      input_tokens: 100,
      output_tokens: 50,
      cost_usd: 0.001,
      latency_ms: 1234,
    });
    expect(rows.map((r) => r.sample_index)).toEqual([0, 1, 2]);
    expect(rows.every((r) => r.forecast_id === FID)).toBe(true);
  });

  it("keeps gaps left by failed samples", () => {
    const e = ensemble(
      [prediction({ sampleIndex: 0 }), prediction({ sampleIndex: 2, probability: 0.6 })],
      3,
    );
    expect(toSampleInserts(FID, QID, null, e).map((r) => r.sample_index)).toEqual([0, 2]);
  });

  it("defaults missing sources to [] and keeps null cost and null dossier", () => {
    const [row] = toSampleInserts(
      FID,
      QID,
      null,
      ensembleOf([0.5], {
        sources: undefined,
        usage: { inputTokens: 1, outputTokens: 1, costUsd: null },
      }),
    );
    expect(row.sources).toEqual([]);
    expect(row.cost_usd).toBeNull();
    expect(row.dossier_id).toBeNull();
  });

  it("accepts the 0 and 1 boundaries", () => {
    const rows = toSampleInserts(FID, QID, null, ensembleOf([0, 1]));
    expect(rows.map((r) => r.probability)).toEqual([0, 1]);
  });

  it("rejects out-of-range probabilities", () => {
    for (const probability of [1.01, -0.1, 42]) {
      const e = ensembleOf([0.5]);
      e.samples[0] = { ...e.samples[0], probability };
      expect(() => toSampleInserts(FID, QID, null, e)).toThrow();
    }
  });

  it("rejects an unknown persona id, a foreign sample and a bad forecast id", () => {
    expect(() =>
      toSampleInserts(FID, QID, null, ensembleOf([0.5], { personaId: "nope" as never })),
    ).toThrow();
    const e = ensembleOf([0.5, 0.6]);
    e.samples[1] = { ...e.samples[1], personaId: "stats-nerd" };
    expect(() => toSampleInserts(FID, QID, null, e)).toThrow(/another persona/);
    expect(() => toSampleInserts("nope", QID, null, ensembleOf([0.5]))).toThrow();
  });

  it("rejects no samples, duplicate or negative indexes and a missing representative", () => {
    const e = ensembleOf([0.5, 0.6]);
    expect(() => toSampleInserts(FID, QID, null, { ...e, samples: [] })).toThrow();
    const dup = { ...e, samples: e.samples.map((s) => ({ ...s, sampleIndex: 0 })) };
    expect(() => toSampleInserts(FID, QID, null, dup)).toThrow(/duplicate/);
    expect(() => toSampleInserts(FID, QID, null, { ...e, representativeSample: 7 })).toThrow(
      /representative/,
    );
    const neg = { ...e, representativeSample: -1, samples: [{ ...e.samples[0], sampleIndex: -1 }] };
    expect(() => toSampleInserts(FID, QID, null, neg)).toThrow();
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

import { describe, expect, it } from "vitest";
import { combineSamples, type EnsembleResult, type SampleResult } from "../agents/ensemble.ts";
import type { PersonaId } from "../agents/personas.ts";
import type { Question } from "../agents/prediction.ts";
import type { ResearchResult } from "../agents/research.ts";
import { DbError, isFakeRun, saveRun, type RunStore } from "./repository.ts";
import type { DossierInsert, ForecastInsert, PredictionInsert, QuestionInsert } from "./rows.ts";

const QID = "11111111-1111-4111-8111-111111111111";
const DID = "22222222-2222-4222-8222-222222222222";
const SECRET = "sb_secret_TOPSECRET_123";
const LOCAL = { SUPABASE_URL: "http://127.0.0.1:54321", SUPABASE_SECRET_KEY: SECRET };
const HOSTED = { SUPABASE_URL: "https://abc.supabase.co", SUPABASE_SECRET_KEY: SECRET };

const question: Question = {
  title: "Will it?",
  resolutionCriteria: "It does",
  deadline: "2026-12-31",
  category: "games",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const sample = (personaId: PersonaId, sampleIndex: number, fake = false): SampleResult => ({
  sampleIndex,
  personaId,
  model: "m",
  fake,
  probability: 0.4 + sampleIndex / 10,
  reasoning: "r",
  usage: { inputTokens: 1, outputTokens: 1, costUsd: null },
  latencyMs: 1,
});

/** A persona's ensemble of `n` samples; `fakeSample` marks one sample as fake. */
const pred = (personaId: PersonaId, fake = false, n = 1, fakeSample?: number): EnsembleResult =>
  combineSamples(
    personaId,
    Array.from({ length: n }, (_, i) => sample(personaId, i, fake || i === fakeSample)),
    [],
    n,
  );

const research = (fake = false): ResearchResult => ({
  dossier: { summary: "s", facts: [{ text: "f", url: "https://example.com", date: null }] },
  evidence: "e",
  citationsVerified: true,
  droppedFacts: 0,
  clearedDates: 0,
  model: "m",
  fake,
  usage: { inputTokens: 1, outputTokens: 1, costUsd: 0 },
  searches: undefined,
  latencyMs: 1,
});

function memoryStore(opts: { existing?: boolean; failOn?: keyof RunStore; error?: Error } = {}) {
  const writes = {
    questions: [] as QuestionInsert[],
    dossiers: [] as DossierInsert[],
    forecasts: [] as ForecastInsert[],
    predictions: [] as PredictionInsert[],
  };
  const order: string[] = [];
  const maybeFail = (name: keyof RunStore) => {
    if (opts.failOn === name) throw opts.error ?? new Error("boom");
  };
  const store: RunStore = {
    async findQuestion() {
      maybeFail("findQuestion");
      return opts.existing ? { id: QID } : null;
    },
    async insertQuestion(row) {
      maybeFail("insertQuestion");
      order.push("question");
      writes.questions.push(row);
      return { id: QID };
    },
    async insertDossier(row) {
      maybeFail("insertDossier");
      order.push("dossier");
      writes.dossiers.push(row);
      return { id: DID };
    },
    async insertForecasts(rows) {
      maybeFail("insertForecasts");
      order.push("forecasts");
      writes.forecasts.push(...rows);
      return rows.map((r) => ({ id: r.id }));
    },
    async insertPredictions(rows) {
      maybeFail("insertPredictions");
      order.push("predictions");
      writes.predictions.push(...rows);
      return rows.map((_, i) => ({ id: `p${i}` }));
    },
  };
  return { store, writes, order };
}

const nothingWritten = (w: ReturnType<typeof memoryStore>["writes"]) =>
  w.questions.length + w.dossiers.length + w.forecasts.length + w.predictions.length === 0;

describe("saveRun", () => {
  it("writes question, dossier, 3 forecasts, then 9 samples linked to their forecasts", async () => {
    const { store, writes, order } = memoryStore();
    const personas: PersonaId[] = ["stats-nerd", "hype-believer", "skeptic"];
    const saved = await saveRun(
      store,
      { question, research: research(), predictions: personas.map((p) => pred(p, false, 3)) },
      LOCAL,
    );
    expect(order).toEqual(["question", "dossier", "forecasts", "predictions"]);
    expect(writes.dossiers[0].question_id).toBe(QID);

    expect(writes.forecasts).toHaveLength(3);
    expect(writes.forecasts.map((f) => f.persona_id)).toEqual(personas);
    expect(new Set(writes.forecasts.map((f) => f.id)).size).toBe(3);
    for (const f of writes.forecasts) {
      expect(f.id).toMatch(UUID);
      expect(f).toMatchObject({ question_id: QID, dossier_id: DID, samples_ok: 3 });
      expect(f.probability).toBeCloseTo(0.5);
    }

    expect(writes.predictions).toHaveLength(9);
    for (const f of writes.forecasts) {
      const own = writes.predictions.filter((p) => p.forecast_id === f.id);
      expect(own.map((p) => p.sample_index)).toEqual([0, 1, 2]);
      expect(own.every((p) => p.persona_id === f.persona_id)).toBe(true);
    }
    expect(writes.predictions.every((p) => p.question_id === QID && p.dossier_id === DID)).toBe(
      true,
    );

    expect(saved).toEqual({
      questionId: QID,
      questionCreated: true,
      dossierId: DID,
      forecastIds: writes.forecasts.map((f) => f.id),
      predictionIds: Array.from({ length: 9 }, (_, i) => `p${i}`),
    });
  });

  it("validates every row before the first write", async () => {
    const bad = pred("skeptic", false, 3);
    bad.samples[2] = { ...bad.samples[2], probability: 1.5 };
    const badResearch = research();
    badResearch.dossier = { ...badResearch.dossier, summary: "x".repeat(601) };
    const badForecast = { ...pred("stats-nerd"), method: "max" as never };
    for (const run of [
      { question, research: research(), predictions: [pred("stats-nerd", false, 3), bad] },
      { question, research: badResearch, predictions: [pred("skeptic")] },
      { question, predictions: [badForecast] },
    ]) {
      const { store, writes, order } = memoryStore();
      await expect(saveRun(store, run, LOCAL)).rejects.toThrow();
      expect(nothingWritten(writes)).toBe(true);
      expect(order).toEqual([]);
    }
  });

  it("leaves forecasts without samples when the sample insert fails", async () => {
    const { store, writes } = memoryStore({ failOn: "insertPredictions" });
    await expect(
      saveRun(store, { question, predictions: [pred("skeptic", false, 3)] }, LOCAL),
    ).rejects.toBeInstanceOf(DbError);
    expect(writes.forecasts).toHaveLength(1);
    expect(writes.predictions).toHaveLength(0);
  });

  it("reuses an existing question", async () => {
    const { store, writes } = memoryStore({ existing: true });
    const saved = await saveRun(store, { question, predictions: [pred("skeptic")] }, HOSTED);
    expect(saved.questionCreated).toBe(false);
    expect(saved.questionId).toBe(QID);
    expect(writes.questions).toHaveLength(0);
  });

  it("uses a null dossier_id when research is undefined", async () => {
    const { store, writes } = memoryStore();
    const saved = await saveRun(store, { question, predictions: [pred("skeptic")] }, HOSTED);
    expect(saved.dossierId).toBeNull();
    expect(writes.dossiers).toHaveLength(0);
    expect(writes.predictions[0].dossier_id).toBeNull();
    expect(writes.forecasts[0].dossier_id).toBeNull();
  });

  it("throws DbError and writes nothing with zero predictions", async () => {
    const { store, writes } = memoryStore();
    await expect(saveRun(store, { question, predictions: [] }, LOCAL)).rejects.toBeInstanceOf(
      DbError,
    );
    expect(nothingWritten(writes)).toBe(true);
  });

  it("refuses a fake run on a hosted DB without writing", async () => {
    const { store, writes } = memoryStore();
    await expect(
      saveRun(store, { question, predictions: [pred("skeptic", true)] }, HOSTED),
    ).rejects.toBeInstanceOf(DbError);
    await expect(
      saveRun(
        store,
        { question, research: research(true), predictions: [pred("skeptic")] },
        HOSTED,
      ),
    ).rejects.toBeInstanceOf(DbError);
    // Only one sample is fake and the forecast flag is cleared, so only the sample check catches it.
    const oneFake = pred("skeptic", false, 3, 1);
    await expect(
      saveRun(store, { question, predictions: [{ ...oneFake, fake: false }] }, HOSTED),
    ).rejects.toBeInstanceOf(DbError);
    expect(nothingWritten(writes)).toBe(true);
  });

  it("allows a fake run on a local DB", async () => {
    const { store } = memoryStore();
    await expect(
      saveRun(store, { question, predictions: [pred("skeptic", true)] }, LOCAL),
    ).resolves.toBeDefined();
  });

  it("writes nothing when the question has no category", async () => {
    const { store, writes } = memoryStore();
    const noCat: Question = { ...question, category: undefined };
    await expect(
      saveRun(store, { question: noCat, predictions: [pred("skeptic")] }, LOCAL),
    ).rejects.toThrow();
    expect(nothingWritten(writes)).toBe(true);
  });

  it("wraps store errors in DbError without leaking the secret key", async () => {
    const { store } = memoryStore({ failOn: "insertDossier", error: new Error("db exploded") });
    const err = await saveRun(
      store,
      { question, research: research(), predictions: [pred("skeptic")] },
      LOCAL,
    ).catch((e) => e);
    expect(err).toBeInstanceOf(DbError);
    expect(err.message).toContain("db exploded");
    expect(err.message).not.toContain(SECRET);
    expect(String(err.stack)).not.toContain(SECRET);
  });
});

describe("isFakeRun", () => {
  it("is true when any sample is fake, even if the forecast is not marked fake", () => {
    const e = pred("skeptic", false, 3, 2);
    expect(isFakeRun({ question, predictions: [{ ...e, fake: false }] })).toBe(true);
    expect(isFakeRun({ question, predictions: [pred("skeptic", false, 3)] })).toBe(false);
  });

  it("is true when research or any prediction is fake", () => {
    expect(isFakeRun({ question, predictions: [pred("skeptic")] })).toBe(false);
    expect(isFakeRun({ question, predictions: [pred("skeptic", true)] })).toBe(true);
    expect(isFakeRun({ question, research: research(true), predictions: [pred("skeptic")] })).toBe(
      true,
    );
  });
});

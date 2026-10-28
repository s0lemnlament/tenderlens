import { describe, expect, it } from "vitest";
import type { PredictionResult } from "../agents/predict.ts";
import type { Question } from "../agents/prediction.ts";
import type { ResearchResult } from "../agents/research.ts";
import { DbError, isFakeRun, saveRun, type RunStore } from "./repository.ts";
import type { DossierInsert, PredictionInsert, QuestionInsert } from "./rows.ts";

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

const pred = (personaId: PredictionResult["personaId"], fake = false): PredictionResult => ({
  personaId,
  model: "m",
  fake,
  probability: 0.5,
  reasoning: "r",
  usage: { inputTokens: 1, outputTokens: 1, costUsd: null },
  latencyMs: 1,
});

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
  w.questions.length + w.dossiers.length + w.predictions.length === 0;

describe("saveRun", () => {
  it("creates a question, then dossier, then predictions linked to the dossier", async () => {
    const { store, writes, order } = memoryStore();
    const saved = await saveRun(
      store,
      { question, research: research(), predictions: [pred("skeptic"), pred("stats-nerd")] },
      LOCAL,
    );
    expect(saved).toEqual({
      questionId: QID,
      questionCreated: true,
      dossierId: DID,
      predictionIds: ["p0", "p1"],
    });
    expect(order).toEqual(["question", "dossier", "predictions"]);
    expect(writes.dossiers[0].question_id).toBe(QID);
    expect(writes.predictions.map((p) => p.dossier_id)).toEqual([DID, DID]);
    expect(writes.predictions.every((p) => p.question_id === QID)).toBe(true);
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
  it("is true when research or any prediction is fake", () => {
    expect(isFakeRun({ question, predictions: [pred("skeptic")] })).toBe(false);
    expect(isFakeRun({ question, predictions: [pred("skeptic", true)] })).toBe(true);
    expect(isFakeRun({ question, research: research(true), predictions: [pred("skeptic")] })).toBe(
      true,
    );
  });
});

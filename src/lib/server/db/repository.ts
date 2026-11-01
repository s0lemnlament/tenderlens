/**
 * Saves one agent run (question + dossier + per-persona forecast ensembles and their samples). I/O
 * goes through the narrow RunStore interface, so tests use an in-memory store and the Supabase
 * adapter stays thin.
 */
import { randomUUID } from "node:crypto";
import type { EnsembleResult } from "../agents/ensemble.ts";
import type { Question } from "../agents/prediction.ts";
import type { ResearchResult } from "../agents/research.ts";
import {
  canStoreFake,
  toDossierInsert,
  toForecastInsert,
  toQuestionInsert,
  toSampleInserts,
  type DossierInsert,
  type ForecastInsert,
  type PredictionInsert,
  type QuestionInsert,
} from "./rows.ts";

export interface RunStore {
  /** Finds a question by title (case-insensitive, exact) and deadline. */
  findQuestion(title: string, deadline: string): Promise<{ id: string } | null>;
  insertQuestion(row: QuestionInsert): Promise<{ id: string }>;
  insertDossier(row: DossierInsert): Promise<{ id: string }>;
  /** One bulk insert of the run's forecasts (ids are set by the caller). */
  insertForecasts(rows: ForecastInsert[]): Promise<{ id: string }[]>;
  /**
   * One bulk insert of every sample of the run. Each bulk insert is all or nothing, but the run as
   * a whole is not atomic: if a later step fails, earlier rows stay. That can leave an orphan
   * dossier (harmless, it's history) or forecasts without samples (if this insert fails); readers
   * must not assume a forecast has sample rows.
   */
  insertPredictions(rows: PredictionInsert[]): Promise<{ id: string }[]>;
}

export class DbError extends Error {
  override name = "DbError";
}

export interface Run {
  question: Question;
  /** Undefined when research was skipped or failed. */
  research?: ResearchResult;
  /** One combined forecast per persona that succeeded, each with its successful samples. */
  predictions: EnsembleResult[];
}

export interface SavedRun {
  questionId: string;
  questionCreated: boolean;
  dossierId: string | null;
  /** ai_forecasts ids, in the order of run.predictions. */
  forecastIds: string[];
  /** ai_predictions ids of the samples, forecast by forecast. */
  predictionIds: string[];
}

/** True when any part of the run (research, forecast or sample) came from fake mode. */
export function isFakeRun(run: Run): boolean {
  return (
    (run.research?.fake ?? false) ||
    run.predictions.some((p) => p.fake || p.samples.some((s) => s.fake))
  );
}

// Stand-in ids for validating rows before the real question and dossier ids exist.
const PLACEHOLDER_QUESTION_ID = "00000000-0000-4000-8000-000000000000";
const PLACEHOLDER_DOSSIER_ID = "00000000-0000-4000-8000-000000000001";

function buildRows(run: Run, forecastIds: string[], questionId: string, dossierId: string | null) {
  const forecasts = run.predictions.map((e, i) =>
    toForecastInsert(forecastIds[i], questionId, dossierId, e),
  );
  const samples = run.predictions.flatMap((e, i) =>
    toSampleInserts(forecastIds[i], questionId, dossierId, e),
  );
  return { forecasts, samples };
}

/**
 * Writes the run in order: question (found or inserted), dossier, forecasts, samples. Re-running a
 * question appends a new dossier and forecasts (history is kept). Fake runs are refused before the
 * first write unless the DB is a local dev one.
 */
export async function saveRun(
  store: RunStore,
  run: Run,
  env: Record<string, string | undefined>,
): Promise<SavedRun> {
  if (run.predictions.length === 0) throw new DbError("Nothing to save: no successful predictions");
  if (isFakeRun(run) && !canStoreFake(env)) {
    throw new DbError("Refusing to store fake results outside a local development database");
  }
  // Map and validate everything before writing, so a validation error can't leave a half-saved
  // run. Question and dossier ids are only known after their inserts, so the rows are checked with
  // placeholders first and rebuilt with the real ids below.
  const questionRow = toQuestionInsert(run.question);
  if (run.research) toDossierInsert(PLACEHOLDER_QUESTION_ID, run.research);
  const forecastIds = run.predictions.map(() => randomUUID());
  buildRows(
    run,
    forecastIds,
    PLACEHOLDER_QUESTION_ID,
    run.research ? PLACEHOLDER_DOSSIER_ID : null,
  );

  try {
    const existing = await store.findQuestion(questionRow.title, questionRow.deadline);
    const question = existing ?? (await store.insertQuestion(questionRow));
    const dossier = run.research
      ? await store.insertDossier(toDossierInsert(question.id, run.research))
      : null;
    const rows = buildRows(run, forecastIds, question.id, dossier?.id ?? null);
    const forecasts = await store.insertForecasts(rows.forecasts);
    const samples = await store.insertPredictions(rows.samples);
    return {
      questionId: question.id,
      questionCreated: !existing,
      dossierId: dossier?.id ?? null,
      forecastIds: forecasts.map((f) => f.id),
      predictionIds: samples.map((p) => p.id),
    };
  } catch (err) {
    if (err instanceof DbError) throw err;
    throw new DbError(`Saving the run failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

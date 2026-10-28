/**
 * Saves one agent run (question + dossier + predictions). I/O goes through the narrow RunStore
 * interface, so tests use an in-memory store and the Supabase adapter stays thin.
 */
import type { PredictionResult } from "../agents/predict.ts";
import type { Question } from "../agents/prediction.ts";
import type { ResearchResult } from "../agents/research.ts";
import {
  canStoreFake,
  toDossierInsert,
  toPredictionInserts,
  toQuestionInsert,
  type DossierInsert,
  type PredictionInsert,
  type QuestionInsert,
} from "./rows.ts";

export interface RunStore {
  /** Finds a question by title (case-insensitive, exact) and deadline. */
  findQuestion(title: string, deadline: string): Promise<{ id: string } | null>;
  insertQuestion(row: QuestionInsert): Promise<{ id: string }>;
  insertDossier(row: DossierInsert): Promise<{ id: string }>;
  /**
   * One bulk insert, so a run's predictions are saved all or nothing. The run as a whole is not
   * atomic: if this fails, the dossier just written stays as an orphan (harmless, it's history).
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
  /** Successful predictions only. */
  predictions: PredictionResult[];
}

export interface SavedRun {
  questionId: string;
  questionCreated: boolean;
  dossierId: string | null;
  predictionIds: string[];
}

/** True when any part of the run came from fake mode. */
export function isFakeRun(run: Run): boolean {
  return (run.research?.fake ?? false) || run.predictions.some((p) => p.fake);
}

/**
 * Writes the run. Re-running a question appends a new dossier and predictions (history is kept).
 * Fake runs are refused before the first write unless the DB is a local dev one.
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
  // Map everything before writing, so a validation error can't leave a half-saved run.
  const questionRow = toQuestionInsert(run.question);

  try {
    const existing = await store.findQuestion(questionRow.title, questionRow.deadline);
    const question = existing ?? (await store.insertQuestion(questionRow));
    const dossier = run.research
      ? await store.insertDossier(toDossierInsert(question.id, run.research))
      : null;
    const rows = toPredictionInserts(question.id, dossier?.id ?? null, run.predictions);
    const predictions = await store.insertPredictions(rows);
    return {
      questionId: question.id,
      questionCreated: !existing,
      dossierId: dossier?.id ?? null,
      predictionIds: predictions.map((p) => p.id),
    };
  } catch (err) {
    if (err instanceof DbError) throw err;
    throw new DbError(`Saving the run failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

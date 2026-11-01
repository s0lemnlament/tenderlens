/**
 * Pure mapping from agent results to database rows, plus the "may we store fake data here?"
 * guard. No network or I/O here. Probabilities stay 0..1 in the DB.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { DossierFactSchema } from "../agents/dossier.ts";
import { AGGREGATION_METHODS, type EnsembleResult } from "../agents/ensemble.ts";
import { PERSONA_IDS, PERSONAS, type PersonaId } from "../agents/personas.ts";
import { CATEGORIES, PredictionSchema, type Question } from "../agents/prediction.ts";
import type { ResearchResult } from "../agents/research.ts";

const Count = z.number().int().min(0);
const Probability = PredictionSchema.shape.probability;
const PersonaIdSchema = z.enum(PERSONA_IDS as [PersonaId, ...PersonaId[]]);
const Cost = z.number().min(0).nullable();

const RunInfo = {
  model: z.string().min(1),
  is_fake: z.boolean(),
  input_tokens: Count,
  output_tokens: Count,
  cost_usd: Cost,
  latency_ms: Count,
};

export const QuestionInsertSchema = z.object({
  title: z.string().trim().min(1).max(300),
  resolution_criteria: z.string().trim().min(1).max(1000),
  category: z.enum(CATEGORIES),
  deadline: z.iso.date(),
});
export type QuestionInsert = z.infer<typeof QuestionInsertSchema>;

export const DossierInsertSchema = z.object({
  question_id: z.uuid(),
  summary: z.string().min(1).max(600),
  facts: z.array(DossierFactSchema).min(1).max(8),
  citations_verified: z.boolean(),
  dropped_facts: Count,
  cleared_dates: Count,
  searches: Count.nullable(),
  ...RunInfo,
});
export type DossierInsert = z.infer<typeof DossierInsertSchema>;

export const PredictionInsertSchema = z.object({
  question_id: z.uuid(),
  dossier_id: z.uuid().nullable(),
  persona_id: PersonaIdSchema,
  prompt_hash: z.string().nullable(),
  probability: Probability,
  reasoning: PredictionSchema.shape.reasoning,
  sources: z.array(z.string()),
  /** Set for ensemble samples; null on rows saved before ensembles existed. */
  forecast_id: z.uuid().nullable(),
  sample_index: Count.nullable(),
  ...RunInfo,
});
export type PredictionInsert = z.infer<typeof PredictionInsertSchema>;

export const ForecastInsertSchema = z
  .object({
    id: z.uuid(),
    question_id: z.uuid(),
    dossier_id: z.uuid().nullable(),
    persona_id: PersonaIdSchema,
    prompt_hash: z.string().nullable(),
    probability: Probability,
    method: z.enum(AGGREGATION_METHODS),
    samples_requested: z.number().int().min(1),
    samples_ok: z.number().int().min(1),
    representative_sample: Count,
    prob_min: Probability,
    prob_max: Probability,
    prob_sd: z.number().min(0),
    ...RunInfo,
  })
  .refine((r) => r.samples_ok <= r.samples_requested, {
    message: "samples_ok exceeds samples_requested",
    path: ["samples_ok"],
  });
export type ForecastInsert = z.infer<typeof ForecastInsertSchema>;

/** Questions need a category once stored; the CLI requires --category with --save. */
export function toQuestionInsert(question: Question): QuestionInsert {
  return QuestionInsertSchema.parse({
    title: question.title,
    resolution_criteria: question.resolutionCriteria,
    category: question.category,
    deadline: question.deadline,
  });
}

export function toDossierInsert(questionId: string, r: ResearchResult): DossierInsert {
  return DossierInsertSchema.parse({
    question_id: questionId,
    summary: r.dossier.summary,
    facts: r.dossier.facts,
    citations_verified: r.citationsVerified,
    dropped_facts: r.droppedFacts,
    cleared_dates: r.clearedDates,
    searches: r.searches ?? null,
    model: r.model,
    is_fake: r.fake,
    input_tokens: r.usage.inputTokens,
    output_tokens: r.usage.outputTokens,
    cost_usd: r.usage.costUsd,
    latency_ms: r.latencyMs,
  });
}

function personaPromptHash(personaId: PersonaId): string | null {
  return PERSONAS[personaId] ? promptHash(PERSONAS[personaId].systemPrompt) : null;
}

/** Maps one persona's ensemble to its ai_forecasts row. `id` comes from crypto.randomUUID(). */
export function toForecastInsert(
  id: string,
  questionId: string,
  dossierId: string | null,
  e: EnsembleResult,
): ForecastInsert {
  return ForecastInsertSchema.parse({
    id,
    question_id: questionId,
    dossier_id: dossierId,
    persona_id: e.personaId,
    prompt_hash: personaPromptHash(e.personaId),
    probability: e.probability,
    method: e.method,
    samples_requested: e.samplesRequested,
    samples_ok: e.samples.length,
    representative_sample: e.representativeSample,
    prob_min: e.spread.min,
    prob_max: e.spread.max,
    prob_sd: e.spread.sd,
    model: e.model,
    is_fake: e.fake,
    input_tokens: e.usage.inputTokens,
    output_tokens: e.usage.outputTokens,
    cost_usd: e.usage.costUsd,
    latency_ms: e.latencyMs,
  });
}

/**
 * Maps an ensemble's samples to ai_predictions rows linked to its forecast. Throws when a sample
 * belongs to another persona, sample indexes repeat, or the representative sample is missing.
 */
export function toSampleInserts(
  forecastId: string,
  questionId: string,
  dossierId: string | null,
  e: EnsembleResult,
): PredictionInsert[] {
  if (e.samples.length === 0) throw new RangeError(`${e.personaId}: ensemble has no samples`);
  const indexes = new Set(e.samples.map((s) => s.sampleIndex));
  if (indexes.size !== e.samples.length) {
    throw new RangeError(`${e.personaId}: duplicate sample indexes`);
  }
  if (!indexes.has(e.representativeSample)) {
    throw new RangeError(`${e.personaId}: representative sample is not among the samples`);
  }
  if (e.samples.some((s) => s.personaId !== e.personaId)) {
    throw new RangeError(`${e.personaId}: sample from another persona`);
  }
  return e.samples.map((p) =>
    PredictionInsertSchema.parse({
      question_id: questionId,
      dossier_id: dossierId,
      persona_id: p.personaId,
      prompt_hash: personaPromptHash(p.personaId),
      probability: p.probability,
      reasoning: p.reasoning,
      sources: p.sources ?? [],
      forecast_id: forecastId,
      sample_index: p.sampleIndex,
      model: p.model,
      is_fake: p.fake,
      input_tokens: p.usage.inputTokens,
      output_tokens: p.usage.outputTokens,
      cost_usd: p.usage.costUsd,
      latency_ms: p.latencyMs,
    }),
  );
}

/** Short hash of a system prompt, so evals can tell prompt versions apart. */
export function promptHash(systemPrompt: string): string {
  return createHash("sha256").update(systemPrompt).digest("hex").slice(0, 16);
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Fake results may only go to a local Supabase outside production. Scripts don't set NODE_ENV,
 * so the URL check is the main guard there; RLS also hides is_fake rows from public reads.
 */
export function canStoreFake(env: Record<string, string | undefined>): boolean {
  if (env.NODE_ENV === "production") return false;
  try {
    return LOCAL_HOSTS.has(new URL(env.SUPABASE_URL ?? "").hostname);
  } catch {
    return false;
  }
}

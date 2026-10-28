/**
 * Pure mapping from agent results to database rows, plus the "may we store fake data here?"
 * guard. No network or I/O here. Probabilities stay 0..1 in the DB.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { DossierFactSchema } from "../agents/dossier.ts";
import { PERSONA_IDS, PERSONAS, type PersonaId } from "../agents/personas.ts";
import type { PredictionResult } from "../agents/predict.ts";
import { CATEGORIES, PredictionSchema, type Question } from "../agents/prediction.ts";
import type { ResearchResult } from "../agents/research.ts";

const Count = z.number().int().min(0);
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
  persona_id: z.enum(PERSONA_IDS as [PersonaId, ...PersonaId[]]),
  prompt_hash: z.string().nullable(),
  probability: PredictionSchema.shape.probability,
  reasoning: PredictionSchema.shape.reasoning,
  sources: z.array(z.string()),
  ...RunInfo,
});
export type PredictionInsert = z.infer<typeof PredictionInsertSchema>;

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

export function toPredictionInserts(
  questionId: string,
  dossierId: string | null,
  results: PredictionResult[],
): PredictionInsert[] {
  return results.map((p) =>
    PredictionInsertSchema.parse({
      question_id: questionId,
      dossier_id: dossierId,
      persona_id: p.personaId,
      prompt_hash: PERSONAS[p.personaId] ? promptHash(PERSONAS[p.personaId].systemPrompt) : null,
      probability: p.probability,
      reasoning: p.reasoning,
      sources: p.sources ?? [],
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

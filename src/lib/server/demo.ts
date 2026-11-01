import { DEFAULT_SAMPLES, resolveSamples, type EnsembleResult } from "./agents/ensemble.ts";
import { PERSONA_IDS, PERSONAS, type PersonaId } from "./agents/personas.ts";
import { createOpenRouterClient, predictEnsemble } from "./agents/predict.ts";
import { isFakeMode, type Question } from "./agents/prediction.ts";
import { research, type ResearchResult } from "./agents/research.ts";
import { domainOf } from "../format.ts";
import type { DeckAgent, DeckQuestion } from "../deck.ts";

export interface DemoQuestion extends Question {
  /** Stable id: answers saved in the browser are keyed by it. */
  id: string;
}

// Demo questions until questions live in the database.
export const DEMO_QUESTIONS: DemoQuestion[] = [
  {
    id: "gta6-before-2027",
    title: "Will Grand Theft Auto VI be released before January 1, 2027?",
    resolutionCriteria: "Rockstar Games releases GTA VI to the public on any platform before 2027.",
    deadline: "2026-12-31",
    category: "games",
  },
  {
    id: "fed-cut-dec-2026",
    title: "Will the US Federal Reserve cut interest rates at its December 2026 meeting?",
    resolutionCriteria:
      "The FOMC lowers the target range for the federal funds rate at its December 2026 meeting.",
    deadline: "2026-12-31",
    category: "economy",
  },
  {
    id: "gpt6-before-2027",
    title: "Will OpenAI release a model named GPT-6 before January 1, 2027?",
    resolutionCriteria:
      "OpenAI makes a model officially named GPT-6 publicly available before 2027.",
    deadline: "2026-12-31",
    category: "tech",
  },
  {
    id: "ucl-2027-europe",
    title: "Will a European club win the 2026–27 UEFA Champions League?",
    resolutionCriteria: "The 2026–27 UEFA Champions League final is won by a club from Europe.",
    deadline: "2027-06-30",
    category: "sports",
  },
];

/**
 * Live predictions cost money on every page load, so they run only locally with DEMO_LIVE=1.
 * Everywhere else the page uses fake mode, whatever keys are set.
 */
function demoEnv(): Record<string, string | undefined> {
  const live = process.env.NODE_ENV === "development" && process.env.DEMO_LIVE === "1";
  return live && demoSamples(process.env) !== null
    ? process.env
    : { ...process.env, AGENTS_FAKE: "1" };
}

/** Samples per agent from AGENT_SAMPLES, or null when the value is invalid. */
function demoSamples(env: Record<string, string | undefined>): number | null {
  try {
    return resolveSamples(env);
  } catch (err) {
    console.error(
      `${err instanceof Error ? err.message : String(err)}; the demo stays in fake mode`,
    );
    return null;
  }
}

type Outcome = EnsembleResult | { personaId: PersonaId; error: string };

interface QuestionResult {
  dossier?: ResearchResult;
  outcomes: Outcome[];
}

/** Researches the question once, then runs all three forecasters on the same dossier. */
async function predictAll(question: Question): Promise<QuestionResult> {
  const env = demoEnv();
  const client = isFakeMode(env) ? undefined : createOpenRouterClient(env.OPENROUTER_API_KEY!);
  // An invalid AGENT_SAMPLES already forced fake mode in demoEnv(), so the default is free here.
  const samples = demoSamples(env) ?? DEFAULT_SAMPLES;
  // A failed research step must not hide the predictions: forecast without evidence instead.
  const dossier = await research(question, { env, client }).catch(() => undefined);
  const settled = await Promise.allSettled(
    PERSONA_IDS.map((id) =>
      predictEnsemble(question, id, { env, client, evidence: dossier?.evidence, samples }),
    ),
  );
  return {
    dossier,
    outcomes: settled.map((r, i) =>
      r.status === "fulfilled"
        ? r.value
        : { personaId: PERSONA_IDS[i], error: "This agent could not answer right now." },
    ),
  };
}

/** True when the demo shows placeholder predictions instead of calling models. */
export function isDemoFake(): boolean {
  return isFakeMode(demoEnv());
}

/** Forecasts for every demo question, shaped for the client: plain data, no prompts or keys. */
export async function loadDemoDeck(): Promise<DeckQuestion[]> {
  const results = await Promise.all(DEMO_QUESTIONS.map(predictAll));
  return DEMO_QUESTIONS.map((q, i) => toDeckQuestion(q, results[i]));
}

function toDeckQuestion(q: DemoQuestion, result: QuestionResult): DeckQuestion {
  const agents: DeckAgent[] = result.outcomes.map((r) => {
    const name = PERSONAS[r.personaId].name;
    if ("error" in r) return { personaId: r.personaId, name, error: r.error };
    return {
      personaId: r.personaId,
      name,
      model: r.fake ? "demo" : r.model,
      probability: r.probability,
      reasoning: r.reasoning,
      runs:
        r.samplesRequested > 1
          ? { count: r.samples.length, min: r.spread.min, max: r.spread.max }
          : undefined,
    };
  });
  const dossier = result.dossier;
  const showSources = dossier && (dossier.citationsVerified || dossier.fake);
  return {
    id: q.id,
    title: q.title,
    resolutionCriteria: q.resolutionCriteria,
    deadline: q.deadline,
    category: q.category,
    agents,
    sources: showSources
      ? dossier.dossier.facts.map((f) => ({
          url: f.url,
          domain: domainOf(f.url),
          date: f.date,
          text: f.text,
        }))
      : [],
    sourcesHidden: Boolean(dossier && !showSources),
  };
}

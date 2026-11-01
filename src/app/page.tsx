import {
  DEFAULT_SAMPLES,
  resolveSamples,
  type EnsembleResult,
} from "../lib/server/agents/ensemble.ts";
import { PERSONA_IDS, PERSONAS, type PersonaId } from "../lib/server/agents/personas.ts";
import { createOpenRouterClient, predictEnsemble } from "../lib/server/agents/predict.ts";
import { isFakeMode, type Question } from "../lib/server/agents/prediction.ts";
import { research, type ResearchResult } from "../lib/server/agents/research.ts";
import { domainOf, toPercent } from "../lib/format.ts";
import { AgentForecastRow } from "../components/AgentForecast.tsx";
import { QuestionCard } from "../components/QuestionCard.tsx";
import { AppHeader, Pill } from "../components/ui.tsx";

// Demo questions until questions live in the database.
const QUESTIONS: Question[] = [
  {
    title: "Will Grand Theft Auto VI be released before January 1, 2027?",
    resolutionCriteria: "Rockstar Games releases GTA VI to the public on any platform before 2027.",
    deadline: "2026-12-31",
    category: "games",
  },
  {
    title: "Will the US Federal Reserve cut interest rates at its December 2026 meeting?",
    resolutionCriteria:
      "The FOMC lowers the target range for the federal funds rate at its December 2026 meeting.",
    deadline: "2026-12-31",
    category: "economy",
  },
  {
    title: "Will OpenAI release a model named GPT-6 before January 1, 2027?",
    resolutionCriteria:
      "OpenAI makes a model officially named GPT-6 publicly available before 2027.",
    deadline: "2026-12-31",
    category: "tech",
  },
  {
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

export default async function Home() {
  const fake = isFakeMode(demoEnv());
  const results = await Promise.all(QUESTIONS.map(predictAll));

  return (
    <main className="mx-auto flex w-full max-w-xl flex-col gap-8 px-[18px] pt-5 pb-16 sm:pt-8">
      <AppHeader aside={fake ? <Pill>Demo mode</Pill> : undefined} />

      <section className="flex flex-col gap-3">
        <h1 className="font-display text-[40px] leading-[1.02] font-extrabold tracking-tight sm:text-5xl">
          Can you out-predict <span className="text-sun">the AI?</span>
        </h1>
        <p className="text-[15px] leading-normal text-muted">
          Three AI forecasters from three different labs answer the same question. Soon you&apos;ll
          lock in your own number and see who was closer.
        </p>
        {fake && (
          <p className="text-[13px] text-muted">
            These are placeholder predictions. No AI model was called.
          </p>
        )}
      </section>

      <div className="flex flex-col gap-10">
        {QUESTIONS.map((q, qi) => (
          <QuestionBlock key={q.title} question={q} result={results[qi]} />
        ))}
      </div>
    </main>
  );
}

function QuestionBlock({ question, result }: { question: Question; result: QuestionResult }) {
  const ok = result.outcomes.filter((r): r is EnsembleResult => !("error" in r));
  const consensus = ok.length
    ? toPercent(ok.reduce((sum, r) => sum + r.probability, 0) / ok.length)
    : null;
  const dossier = result.dossier;

  return (
    <article className="flex flex-col gap-3">
      <QuestionCard question={question} />

      <section className="flex flex-col gap-4 rounded-card bg-card p-[18px]">
        <div className="flex items-center justify-between gap-3">
          <h3 className="font-display text-lg font-extrabold">What the AIs say</h3>
          {consensus !== null && <Pill tone="sun">AI avg {consensus}%</Pill>}
        </div>

        <ul className="flex flex-col gap-5">
          {result.outcomes.map((r) => {
            const name = PERSONAS[r.personaId].name;
            if ("error" in r) {
              return (
                <AgentForecastRow
                  key={r.personaId}
                  personaId={r.personaId}
                  name={name}
                  percent={null}
                >
                  <p className="text-sm text-muted">{r.error}</p>
                </AgentForecastRow>
              );
            }
            return (
              <AgentForecastRow
                key={r.personaId}
                personaId={r.personaId}
                name={name}
                note={r.fake ? "demo" : r.model}
                percent={toPercent(r.probability)}
              >
                {r.samplesRequested > 1 && (
                  <p className="text-xs font-semibold text-muted">
                    Middle of {r.samples.length} runs, range {toPercent(r.spread.min)}–
                    {toPercent(r.spread.max)}%
                  </p>
                )}
                <p className="text-sm leading-normal text-muted">{r.reasoning}</p>
              </AgentForecastRow>
            );
          })}
        </ul>

        {dossier && !(dossier.citationsVerified || dossier.fake) && (
          <p className="border-t border-line pt-3 text-xs text-muted">
            The AI used web research, but its sources could not be verified, so they are not shown.
          </p>
        )}
        {dossier && (dossier.citationsVerified || dossier.fake) && (
          <div className="flex flex-col gap-2 border-t border-line pt-4">
            <p className="text-xs font-semibold text-muted">Sources the AI read</p>
            <ul className="flex flex-wrap gap-2">
              {dossier.dossier.facts.map((f, fi) => (
                <li key={`${fi}-${f.url}`} className="max-w-full">
                  <a
                    href={f.url}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    className="flex max-w-full items-center gap-1.5 rounded-full bg-raised px-3 py-1.5 text-xs font-semibold text-ink hover:text-sun-soft"
                  >
                    <span className="truncate">{domainOf(f.url)}</span>
                    <span className="flex-none font-medium text-muted">{f.date ?? "no date"}</span>
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </article>
  );
}

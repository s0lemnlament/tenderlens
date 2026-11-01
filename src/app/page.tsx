import {
  DEFAULT_SAMPLES,
  resolveSamples,
  type EnsembleResult,
} from "../lib/server/agents/ensemble.ts";
import { PERSONA_IDS, PERSONAS, type PersonaId } from "../lib/server/agents/personas.ts";
import { createOpenRouterClient, predictEnsemble } from "../lib/server/agents/predict.ts";
import { isFakeMode, type Question } from "../lib/server/agents/prediction.ts";
import { research, type ResearchResult } from "../lib/server/agents/research.ts";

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

const PERSONA_STYLE: Record<PersonaId, { emoji: string; bar: string }> = {
  "stats-nerd": { emoji: "📊", bar: "bg-sky-500" },
  "hype-believer": { emoji: "🔥", bar: "bg-orange-500" },
  skeptic: { emoji: "🧊", bar: "bg-violet-500" },
};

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

function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export default async function Home() {
  const fake = isFakeMode(demoEnv());
  const results = await Promise.all(QUESTIONS.map(predictAll));

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-12 sm:py-16">
      <header className="mb-10">
        <h1 className="text-4xl font-bold tracking-tight">Outpredict</h1>
        <p className="mt-2 text-lg text-zinc-600 dark:text-zinc-400">
          Can you out-predict the AI? Three AI forecasters, three different labs, one question.
        </p>
        {fake && (
          <p className="mt-4 rounded-md bg-amber-100 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
            Demo mode: these are placeholder predictions. No AI model was called.
          </p>
        )}
      </header>

      <div className="flex flex-col gap-6">
        {QUESTIONS.map((q, qi) => {
          const ok = results[qi].outcomes.filter((r): r is EnsembleResult => !("error" in r));
          const consensus = ok.length
            ? Math.round((ok.reduce((sum, r) => sum + r.probability, 0) / ok.length) * 100)
            : null;
          return (
            <article
              key={q.title}
              className="rounded-xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900"
            >
              <div className="mb-2 flex items-center gap-2 text-xs uppercase tracking-wide text-zinc-500">
                <span className="rounded bg-zinc-100 px-2 py-0.5 dark:bg-zinc-800">
                  {q.category}
                </span>
                <span>resolves by {q.deadline}</span>
              </div>
              <h2 className="text-lg font-semibold leading-snug">{q.title}</h2>
              {consensus !== null && (
                <p className="mt-1 text-sm text-zinc-500">
                  AI consensus:{" "}
                  <strong className="text-zinc-900 dark:text-zinc-100">{consensus}%</strong> chance
                  of YES
                </p>
              )}

              <ul className="mt-4 flex flex-col gap-4">
                {results[qi].outcomes.map((r) => {
                  const persona = PERSONAS[r.personaId];
                  const style = PERSONA_STYLE[r.personaId];
                  if ("error" in r) {
                    return (
                      <li key={r.personaId} className="text-sm text-zinc-500">
                        {style.emoji} {persona.name}: {r.error}
                      </li>
                    );
                  }
                  const pct = Math.round(r.probability * 100);
                  return (
                    <li key={r.personaId}>
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="font-medium">
                          {style.emoji} {persona.name}
                          <span className="ml-2 text-xs font-normal text-zinc-500">
                            {r.fake ? "demo" : r.model}
                          </span>
                        </span>
                        <span className="font-mono text-lg font-semibold">{pct}%</span>
                      </div>
                      <div className="mt-1 h-2 w-full rounded-full bg-zinc-100 dark:bg-zinc-800">
                        <div
                          className={`h-2 rounded-full ${style.bar}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      {r.samplesRequested > 1 && (
                        <p className="mt-1 text-xs text-zinc-500">
                          Middle of {r.samples.length} runs, range {Math.round(r.spread.min * 100)}–
                          {Math.round(r.spread.max * 100)}%
                        </p>
                      )}
                      <p className="mt-1.5 text-sm text-zinc-600 dark:text-zinc-400">
                        {r.reasoning}
                      </p>
                    </li>
                  );
                })}
              </ul>

              {results[qi].dossier &&
                !(results[qi].dossier.citationsVerified || results[qi].dossier.fake) && (
                  <p className="mt-5 border-t border-zinc-100 pt-3 text-xs text-zinc-500 dark:border-zinc-800">
                    The AI used web research, but its sources could not be verified, so they are not
                    shown.
                  </p>
                )}
              {results[qi].dossier &&
                (results[qi].dossier.citationsVerified || results[qi].dossier.fake) && (
                  <div className="mt-5 border-t border-zinc-100 pt-3 dark:border-zinc-800">
                    <p className="text-xs font-medium uppercase tracking-wide text-zinc-500">
                      Sources the AI read
                    </p>
                    <ul className="mt-1.5 flex flex-col gap-1 text-sm">
                      {results[qi].dossier.dossier.facts.map((f, fi) => (
                        <li key={`${fi}-${f.url}`} className="truncate">
                          <a
                            href={f.url}
                            target="_blank"
                            rel="noopener noreferrer nofollow"
                            className="text-sky-700 underline-offset-2 hover:underline dark:text-sky-400"
                          >
                            {domainOf(f.url)}
                          </a>
                          <span className="text-zinc-500"> · {f.date ?? "date unknown"}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
            </article>
          );
        })}
      </div>
    </main>
  );
}

/**
 * Run all prediction agents on one question:
 *   npm run predict -- "Will GTA VI release before 2027?" [--criteria "..."] [--deadline YYYY-MM-DD] [--category politics|economy|sports|tech|games|culture|world] [--no-research] [--samples N] [--save]
 * Researches the question once with web search, then runs the three forecasters on that dossier,
 * each N times (AGENT_SAMPLES or --samples, default 3), and shows the median.
 * --save (needs --category) writes the question, dossier and predictions to Supabase.
 * Loads .env.local via node --env-file-if-exists; never prints secret values.
 */
import { parseArgs } from "node:util";
import { PERSONA_IDS, PERSONAS } from "../src/lib/server/agents/personas.ts";
import {
  describeEnsemble,
  parseSamples,
  resolveSamples,
  SamplesConfigError,
} from "../src/lib/server/agents/ensemble.ts";
import { createOpenRouterClient, predictEnsemble } from "../src/lib/server/agents/predict.ts";
import { isFakeMode, QuestionSchema } from "../src/lib/server/agents/prediction.ts";
import { research, type ResearchResult } from "../src/lib/server/agents/research.ts";
import { isFakeRun, saveRun } from "../src/lib/server/db/repository.ts";
import { canStoreFake } from "../src/lib/server/db/rows.ts";
import {
  createServerDb,
  dbHost,
  missingDbEnv,
  supabaseRunStore,
} from "../src/lib/server/db/supabase.ts";

// Fixed default, not "today + N", so fake runs give the same output on any day.
const DEFAULT_DEADLINE = "2026-12-31";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  allowNegative: true,
  options: {
    criteria: { type: "string" },
    category: { type: "string" },
    deadline: { type: "string", default: DEFAULT_DEADLINE },
    research: { type: "boolean", default: true },
    samples: { type: "string" },
    save: { type: "boolean", default: false },
  },
});

const USAGE =
  'Usage: npm run predict -- "<question>" [--criteria "..."] [--deadline YYYY-MM-DD] [--category politics|economy|sports|tech|games|culture|world] [--no-research] [--samples 1-5] [--save]\n--save needs --category.';

const title = positionals.join(" ").trim();
if (!title || (values.save && !values.category)) {
  console.error(USAGE);
  process.exit(2);
}

const question = QuestionSchema.safeParse({
  title,
  resolutionCriteria: values.criteria ?? `The answer to "${title}" is clearly yes by the deadline.`,
  deadline: values.deadline,
  category: values.category,
});
if (!question.success) {
  console.error(`Invalid question: ${question.error.issues.map((i) => i.message).join("; ")}`);
  process.exit(2);
}

const env = process.env;
let samples: number;
try {
  samples =
    values.samples === undefined ? resolveSamples(env) : parseSamples(values.samples, "--samples");
} catch (err) {
  if (!(err instanceof SamplesConfigError)) throw err;
  console.error(`${err.message}\n${USAGE}`);
  process.exit(2);
}
const fake = isFakeMode(env);
const mode = !fake
  ? "LIVE (OpenRouter)"
  : env.AGENTS_FAKE === "1"
    ? "FAKE (AGENTS_FAKE=1)"
    : "FAKE (no OPENROUTER_API_KEY)";

// Check the DB setup before any AI call, so a bad --save costs nothing.
if (values.save) {
  const missing = missingDbEnv(env);
  if (missing.length) {
    console.error(`Can't --save: ${missing.join(" / ")} not set (see .env.example).`);
    process.exit(1);
  }
  if (fake && !canStoreFake(env)) {
    console.error(
      `Can't --save in fake mode to ${dbHost(env)}: fake results go only to a local Supabase.`,
    );
    process.exit(1);
  }
}

const client = fake ? undefined : createOpenRouterClient(env.OPENROUTER_API_KEY!);

console.log(`Mode: ${mode}`);
console.log(`Question: ${question.data.title}  (deadline ${question.data.deadline})`);
console.log(`Samples per agent: ${samples}\n`);

let failed = 0;
let totalCost = 0;
let costKnown = true;

let dossier: ResearchResult | undefined;
if (values.research) {
  try {
    dossier = await research(question.data, { env, client });
    if (dossier.usage.costUsd === null) costKnown = false;
    else totalCost += dossier.usage.costUsd;
    const cost = dossier.usage.costUsd === null ? "cost ?" : `$${dossier.usage.costUsd.toFixed(5)}`;
    const searches = dossier.searches === undefined ? "" : `  ${dossier.searches} searches`;
    console.log(`Research  ${dossier.model}  ${cost}${searches}  ${dossier.latencyMs}ms`);
    console.log(`  ${dossier.dossier.summary}`);
    for (const f of dossier.dossier.facts) {
      console.log(`  - [${f.date ?? "date unknown"}] ${f.text}\n    ↳ ${f.url}`);
    }
    if (!dossier.fake && !dossier.citationsVerified) {
      console.log(
        "  ⚠ The search provider returned no citations, so fact URLs could not be verified.",
      );
    }
    if (dossier.droppedFacts > 0) {
      console.log(
        `  (${dossier.droppedFacts} facts dropped: their URLs were not in the search results)`,
      );
    }
    if (dossier.clearedDates > 0) {
      console.log(`  (${dossier.clearedDates} fact dates cleared: today or in the future)`);
    }
    console.log();
  } catch (err) {
    failed++;
    console.log(
      `✗ Research failed, forecasting without it: ${err instanceof Error ? err.message : String(err)}\n`,
    );
  }
}

const results = await Promise.allSettled(
  PERSONA_IDS.map((id) =>
    predictEnsemble(question.data, id, { env, client, evidence: dossier?.evidence, samples }),
  ),
);

const succeeded = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));

results.forEach((r, i) => {
  const persona = PERSONAS[PERSONA_IDS[i]];
  if (r.status === "rejected") {
    failed++;
    console.log(
      `✗ ${persona.name.padEnd(14)} ${r.reason instanceof Error ? r.reason.message : String(r.reason)}\n`,
    );
    return;
  }
  const p = r.value;
  if (p.usage.costUsd === null) costKnown = false;
  else totalCost += p.usage.costUsd;
  const cost = p.usage.costUsd === null ? "cost ?" : `$${p.usage.costUsd.toFixed(5)}`;
  console.log(
    `${persona.name.padEnd(14)} ${String(Math.round(p.probability * 100)).padStart(3)}%  ${describeEnsemble(p)}  ${p.model}  ${cost}  ${p.latencyMs}ms`,
  );
  for (const f of p.failures) console.log(`  ⚠ failed sample: ${f}`);
  console.log(`  ${p.reasoning}`);
  for (const s of p.sources ?? []) console.log(`  ↳ ${s}`);
  console.log();
});

if (!fake) console.log(`Total cost: ${costKnown ? `$${totalCost.toFixed(5)}` : "unknown"}`);

if (values.save) {
  const run = { question: question.data, research: dossier, predictions: succeeded };
  try {
    const saved = await saveRun(supabaseRunStore(createServerDb(env)), run, env);
    console.log(
      `Saved to ${dbHost(env)}${isFakeRun(run) ? " (fake)" : ""}: question ${saved.questionId}` +
        `${saved.questionCreated ? " (new)" : ""}, dossier ${saved.dossierId ?? "none"}, ` +
        `${saved.forecastIds.length} forecasts, ${saved.predictionIds.length} samples`,
    );
  } catch (err) {
    failed++;
    console.log(`✗ Save failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}
process.exitCode = failed ? 1 : 0;

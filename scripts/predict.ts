/**
 * Run all prediction agents on one question:
 *   npm run predict -- "Will GTA VI release before 2027?" [--criteria "..."] [--deadline YYYY-MM-DD] [--category politics|economy|sports|tech|games|culture|world]
 * Loads .env.local via node --env-file-if-exists; never prints secret values.
 */
import { parseArgs } from "node:util";
import { PERSONA_IDS, PERSONAS } from "../src/lib/server/agents/personas.ts";
import { createOpenRouterClient, predict } from "../src/lib/server/agents/predict.ts";
import { isFakeMode, QuestionSchema } from "../src/lib/server/agents/prediction.ts";

// Fixed default, not "today + N", so fake runs give the same output on any day.
const DEFAULT_DEADLINE = "2026-12-31";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    criteria: { type: "string" },
    category: { type: "string" },
    deadline: { type: "string", default: DEFAULT_DEADLINE },
  },
});

const title = positionals.join(" ").trim();
if (!title) {
  console.error(
    'Usage: npm run predict -- "<question>" [--criteria "..."] [--deadline YYYY-MM-DD] [--category politics|economy|sports|tech|games|culture|world]',
  );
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
const fake = isFakeMode(env);
const mode = !fake
  ? "LIVE (OpenRouter)"
  : env.AGENTS_FAKE === "1"
    ? "FAKE (AGENTS_FAKE=1)"
    : "FAKE (no OPENROUTER_API_KEY)";
const client = fake ? undefined : createOpenRouterClient(env.OPENROUTER_API_KEY!);

console.log(`Mode: ${mode}`);
console.log(`Question: ${question.data.title}  (deadline ${question.data.deadline})\n`);

const results = await Promise.allSettled(
  PERSONA_IDS.map((id) => predict(question.data, id, { env, client })),
);

let failed = 0;
let totalCost = 0;
let costKnown = true;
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
    `${persona.name.padEnd(14)} ${String(Math.round(p.probability * 100)).padStart(3)}%  ${p.model}  ${cost}  ${p.latencyMs}ms`,
  );
  console.log(`  ${p.reasoning}`);
  for (const s of p.sources ?? []) console.log(`  ↳ ${s}`);
  console.log();
});

if (!fake) console.log(`Total cost: ${costKnown ? `$${totalCost.toFixed(5)}` : "unknown"}`);
process.exitCode = failed ? 1 : 0;

/**
 * Measures run-to-run forecast noise: researches once, then repeats every persona's ensemble
 * `--reps` times on that same dossier and compares single-sample spread with aggregate spread.
 *   npm run noise -- "<question>" [--reps 5] [--samples N] [--category ...] [--deadline YYYY-MM-DD]
 *   npm run noise -- "<question>" --live --max-cost 0.20   (paid; estimate is printed first)
 * Fake by default, so it never spends money unless --live and a big enough --max-cost are given.
 */
import { parseArgs } from "node:util";
import {
  aggregate,
  AGGREGATION_METHODS,
  COST_BOUNDS,
  estimateMaxCostUsd,
  maxRoundCostUsd,
  parseSamples,
  resolveSamples,
  SamplesConfigError,
  spread,
} from "../src/lib/server/agents/ensemble.ts";
import { PERSONA_IDS, PERSONAS, type PersonaId } from "../src/lib/server/agents/personas.ts";
import {
  consoleLogger,
  createOpenRouterClient,
  predictEnsemble,
  type Logger,
} from "../src/lib/server/agents/predict.ts";
import { QuestionSchema } from "../src/lib/server/agents/prediction.ts";
import { research } from "../src/lib/server/agents/research.ts";

const USAGE =
  'Usage: npm run noise -- "<question>" [--reps 1-20] [--samples 1-5] [--category ...] [--deadline YYYY-MM-DD] [--no-research] [--live --max-cost USD]';
const MAX_REPS = 20;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  allowNegative: true,
  options: {
    reps: { type: "string", default: "5" },
    samples: { type: "string" },
    category: { type: "string" },
    deadline: { type: "string", default: "2026-12-31" },
    research: { type: "boolean", default: true },
    live: { type: "boolean", default: false },
    "max-cost": { type: "string" },
  },
});

function fail(message: string): never {
  console.error(`${message}\n${USAGE}`);
  process.exit(2);
}

const title = positionals.join(" ").trim();
if (!title) fail("Missing question.");
const reps = Number(values.reps);
if (!Number.isInteger(reps) || reps < 1 || reps > MAX_REPS) fail(`--reps must be 1 to ${MAX_REPS}`);

const question = QuestionSchema.safeParse({
  title,
  resolutionCriteria: `The answer to "${title}" is clearly yes by the deadline.`,
  deadline: values.deadline,
  category: values.category,
});
if (!question.success)
  fail(`Invalid question: ${question.error.issues.map((i) => i.message).join("; ")}`);

// Fake unless --live: AGENTS_FAKE=1 overrides any key in the environment.
const env = values.live ? process.env : { ...process.env, AGENTS_FAKE: "1" };
let samples: number;
try {
  samples =
    values.samples === undefined ? resolveSamples(env) : parseSamples(values.samples, "--samples");
} catch (err) {
  if (err instanceof SamplesConfigError) fail(err.message);
  throw err;
}

const estimate = estimateMaxCostUsd({
  reps,
  samples,
  personas: PERSONA_IDS.length,
  research: values.research,
});
let cap = Infinity;
if (values.live) {
  if (!env.OPENROUTER_API_KEY?.trim()) fail("--live needs OPENROUTER_API_KEY in .env.local.");
  cap = Number(values["max-cost"]);
  if (!Number.isFinite(cap) || cap < estimate) {
    fail(
      `Live run estimate: up to $${estimate.toFixed(3)}. Pass --max-cost ${estimate.toFixed(2)} or more to confirm.`,
    );
  }
  console.log(`LIVE: up to $${estimate.toFixed(3)} (cap $${cap.toFixed(3)})`);
} else {
  console.log("FAKE mode (pass --live --max-cost USD for a paid run)");
}
console.log(`${title}\nreps=${reps} samples=${samples} research=${values.research}\n`);

const client = values.live ? createOpenRouterClient(env.OPENROUTER_API_KEY!) : undefined;
let spent = 0;
/**
 * Counts every call, failed samples and retries included, from the per-call logs. An unknown cost
 * counts at the upper bound, so the cap stays a real cap. Live runs keep the usual log lines.
 */
const logger: Logger = (e) => {
  if (values.live) consoleLogger(e);
  spent +=
    e.costUsd ?? (e.persona === "researcher" ? COST_BOUNDS.research : COST_BOUNDS.forecasterCall);
};

let evidence: string | undefined;
if (values.research) {
  const r = await research(question.data, { env, client, logger });
  evidence = r.evidence;
}

const singles: Record<PersonaId, number[]> = { "stats-nerd": [], "hype-believer": [], skeptic: [] };
const perRep: Record<PersonaId, number[][]> = {
  "stats-nerd": [],
  "hype-believer": [],
  skeptic: [],
};
let done = 0;
for (let rep = 0; rep < reps; rep++) {
  // Stop before a worst-case round (every sample retrying) could break the cap.
  if (spent + maxRoundCostUsd(samples, PERSONA_IDS.length) > cap) {
    console.log(`Stopping after ${done} reps: the next one could exceed the cap.`);
    break;
  }
  const results = await Promise.allSettled(
    PERSONA_IDS.map((id) =>
      predictEnsemble(question.data, id, { env, client, evidence, samples, logger }),
    ),
  );
  results.forEach((r, i) => {
    const id = PERSONA_IDS[i];
    if (r.status === "rejected") {
      console.log(
        `rep ${rep + 1} ✗ ${PERSONAS[id].name}: ${r.reason instanceof Error ? r.reason.message : r.reason}`,
      );
      return;
    }
    const probs = r.value.samples.map((s) => s.probability);
    singles[id].push(...probs);
    perRep[id].push(probs);
  });
  done++;
}

const pp = (x: number) => `${(x * 100).toFixed(1)}pp`;
console.log(`\nSpread across ${done} reps (sd, lower is steadier):`);
console.log(
  `${"Agent".padEnd(14)} ${"single".padStart(8)} ${AGGREGATION_METHODS.map((m) => m.padStart(13)).join("")}`,
);
for (const id of PERSONA_IDS) {
  if (perRep[id].length === 0) continue;
  const single = spread(singles[id]).sd;
  const aggs = AGGREGATION_METHODS.map(
    (m) => spread(perRep[id].map((probs) => aggregate(probs, m))).sd,
  );
  console.log(
    `${PERSONAS[id].name.padEnd(14)} ${pp(single).padStart(8)} ${aggs.map((s) => pp(s).padStart(13)).join("")}`,
  );
}
if (values.live) console.log(`\nSpent: about $${spent.toFixed(4)}`);

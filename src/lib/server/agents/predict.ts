/**
 * The network edge of prediction agents: one OpenRouter call per attempt, with a timeout,
 * a token cap, one corrective retry on invalid output, and a log line per attempt.
 */
import OpenAI from "openai";
import type {
  ChatCompletion,
  ChatCompletionCreateParamsNonStreaming,
  ChatCompletionMessageParam,
} from "openai/resources/chat/completions";
import {
  combineSamples,
  DEFAULT_METHOD,
  MAX_SAMPLES,
  minSuccesses,
  type AggregationMethod,
  type EnsembleResult,
  type SampleResult,
} from "./ensemble.ts";
import { PERSONAS, resolveModel, type PersonaId } from "./personas.ts";
import {
  buildMessages,
  fakePrediction,
  isFakeMode,
  parsePredictionOutput,
  parseUsage,
  type Prediction,
  type Question,
  type Usage,
} from "./prediction.ts";

/** Thinking models (e.g. Gemini 3.6 Flash) spend part of this on hidden reasoning; 600 was too small. */
export const MAX_TOKENS = 2_000;
export const TIMEOUT_MS = 30_000;
/**
 * Attempts per persona: one call plus one corrective retry on invalid output. The SDK makes no
 * retries of its own, so the worst case is 2 HTTP calls and about 60 seconds per persona.
 */
const MAX_ATTEMPTS = 2;

/** OpenRouter's web search server tool; not part of the openai SDK types. */
export interface OpenRouterWebSearchTool {
  type: "openrouter:web_search";
  parameters?: Record<string, unknown>;
}

/** Chat completion body plus OpenRouter extensions (server tools, max_tool_calls). */
export type OpenRouterChatBody = Omit<ChatCompletionCreateParamsNonStreaming, "tools"> & {
  tools?: (
    NonNullable<ChatCompletionCreateParamsNonStreaming["tools"]>[number] | OpenRouterWebSearchTool
  )[];
  max_tool_calls?: number;
};

/** The slice of the OpenAI client we use, so tests can pass a mock. */
export interface ChatClient {
  chat: {
    completions: {
      create(body: OpenRouterChatBody, options?: { timeout?: number }): Promise<ChatCompletion>;
    };
  };
}

export function createOpenRouterClient(apiKey: string): ChatClient {
  const client = new OpenAI({
    apiKey, // passed explicitly so the SDK never falls back to OPENAI_API_KEY
    baseURL: "https://openrouter.ai/api/v1",
    timeout: TIMEOUT_MS,
    maxRetries: 0, // our own attempt loop is the only retry, so cost stays bounded
  });
  return {
    chat: {
      completions: {
        // The SDK forwards unknown body fields, so OpenRouter extensions pass through.
        create: (body, options) =>
          client.chat.completions.create(body as ChatCompletionCreateParamsNonStreaming, options),
      },
    },
  };
}

export interface CallLog {
  persona: PersonaId | "researcher";
  /** Web searches made in this call (researcher only), when the provider reports them. */
  searches?: number;
  model: string;
  /** Sample index within an ensemble run; absent for single forecasts. */
  sample?: number;
  attempt: number;
  status: "ok" | "invalid" | "error";
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number | null;
  finishReason?: string;
  /** Validation reason or error message. Never contains request headers or keys. */
  detail?: string;
}

export type Logger = (entry: CallLog) => void;

export const consoleLogger: Logger = (e) => {
  const cost = e.costUsd === null ? "unknown" : `$${e.costUsd.toFixed(6)}`;
  console.error(
    `[agent] ${e.persona} model=${e.model}` +
      (e.sample !== undefined ? ` sample=${e.sample}` : "") +
      ` attempt=${e.attempt} status=${e.status} ` +
      `tokens=${e.inputTokens}/${e.outputTokens} cost=${cost} latency=${e.latencyMs}ms` +
      (e.searches !== undefined ? ` searches=${e.searches}` : "") +
      (e.finishReason ? ` finish=${e.finishReason}` : "") +
      (e.detail ? ` detail=${JSON.stringify(e.detail)}` : ""),
  );
};

export class PredictionError extends Error {
  override name = "PredictionError";
}

export interface PredictionResult extends Prediction {
  personaId: PersonaId;
  model: string;
  fake: boolean;
  usage: Usage;
  latencyMs: number;
}

export interface PredictDeps {
  env: Record<string, string | undefined>;
  /** Required in live mode. Never created implicitly, so tests can't reach the network. */
  client?: ChatClient;
  logger?: Logger;
  now?: Date;
  /** Research dossier for the question (empty until web search exists). */
  evidence?: string;
  /** Sample index within an ensemble run; tags log lines and varies fake output. */
  sampleIndex?: number;
}

export async function predict(
  question: Question,
  personaId: PersonaId,
  deps: PredictDeps,
): Promise<PredictionResult> {
  const persona = PERSONAS[personaId];
  const sample = deps.sampleIndex;
  const baseLogger = deps.logger ?? consoleLogger;
  const logger: Logger = (entry) => baseLogger(sample === undefined ? entry : { ...entry, sample });

  if (isFakeMode(deps.env)) {
    return {
      ...fakePrediction(question, personaId, sample ?? 0),
      personaId,
      model: "fake",
      fake: true,
      usage: { inputTokens: 0, outputTokens: 0, costUsd: null },
      latencyMs: 0,
    };
  }
  if (!deps.client) throw new PredictionError("Live mode needs an OpenRouter client");

  const model = resolveModel(persona, deps.env);
  const messages: ChatCompletionMessageParam[] = buildMessages(
    question,
    persona,
    deps.now ?? new Date(),
    deps.evidence,
  );
  const total: Usage = { inputTokens: 0, outputTokens: 0, costUsd: 0 };
  let totalLatency = 0;
  let lastReason = "";

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const started = Date.now();
    let response: ChatCompletion;
    try {
      response = await deps.client.chat.completions.create(
        { model, messages: [...messages], max_tokens: MAX_TOKENS },
        { timeout: TIMEOUT_MS },
      );
    } catch (err) {
      const latencyMs = Date.now() - started;
      const status = err instanceof OpenAI.APIError ? ` (HTTP ${err.status})` : "";
      const message = `${err instanceof Error ? err.name : "Error"}${status}: ${err instanceof Error ? err.message : String(err)}`;
      logger({
        persona: personaId,
        model,
        attempt,
        status: "error",
        latencyMs,
        inputTokens: 0,
        outputTokens: 0,
        costUsd: null,
        detail: message,
      });
      throw new PredictionError(`${persona.name} (${model}) request failed: ${message}`);
    }

    const latencyMs = Date.now() - started;
    totalLatency += latencyMs;
    const usage = parseUsage(response.usage);
    total.inputTokens += usage.inputTokens;
    total.outputTokens += usage.outputTokens;
    total.costUsd =
      total.costUsd === null || usage.costUsd === null ? null : total.costUsd + usage.costUsd;

    const choice = response.choices[0];
    const content = choice?.message?.content;
    const parsed = parsePredictionOutput(content);
    logger({
      persona: personaId,
      model,
      attempt,
      status: parsed.ok ? "ok" : "invalid",
      latencyMs,
      ...usage,
      finishReason: choice?.finish_reason ?? undefined,
      detail: parsed.ok ? undefined : parsed.reason,
    });

    if (parsed.ok) {
      return {
        ...parsed.prediction,
        personaId,
        model,
        fake: false,
        usage: total,
        latencyMs: totalLatency,
      };
    }

    lastReason = parsed.reason;
    messages.push(
      { role: "assistant", content: content ?? "" },
      {
        role: "user",
        content: `Your answer was invalid: ${parsed.reason}\nReply again with only the JSON object described above.`,
      },
    );
  }

  throw new PredictionError(
    `${persona.name} (${model}) returned invalid output after ${MAX_ATTEMPTS} attempts: ${lastReason}`,
  );
}

export interface EnsembleDeps extends Omit<PredictDeps, "sampleIndex"> {
  /** Samples to run, from resolveSamples() or --samples. */
  samples: number;
  method?: AggregationMethod;
}

/**
 * Runs `samples` independent forecasts in parallel on the same question and evidence and combines
 * them. Each sample keeps predict()'s token cap, timeout, retry and logging. Fails unless a
 * majority of samples succeed.
 */
export async function predictEnsemble(
  question: Question,
  personaId: PersonaId,
  deps: EnsembleDeps,
): Promise<EnsembleResult> {
  const { samples: n, method = DEFAULT_METHOD, ...predictDeps } = deps;
  // Callers validate with parseSamples(); this guard keeps a direct caller from fanning out.
  if (!Number.isInteger(n) || n < 1 || n > MAX_SAMPLES) {
    throw new PredictionError(`samples must be a whole number from 1 to ${MAX_SAMPLES}`);
  }
  const settled = await Promise.allSettled(
    Array.from({ length: n }, (_, i) =>
      // N=1 is the old single forecast, so its log lines carry no sample index.
      predict(question, personaId, { ...predictDeps, sampleIndex: n === 1 ? undefined : i }),
    ),
  );
  const ok: SampleResult[] = [];
  const failures: string[] = [];
  settled.forEach((r, i) => {
    if (r.status === "fulfilled") ok.push({ ...r.value, sampleIndex: i });
    else failures.push(r.reason instanceof Error ? r.reason.message : String(r.reason));
  });
  if (ok.length < minSuccesses(n)) {
    throw new PredictionError(
      `${PERSONAS[personaId].name}: only ${ok.length} of ${n} samples succeeded: ${failures.join("; ")}`,
    );
  }
  return combineSamples(personaId, ok, failures, n, method);
}

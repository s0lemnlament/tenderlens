/**
 * The researcher: one web-search call per question builds a dossier that all three forecasters
 * read ("one searches, three think"). Same reliability rules as predict(): token cap, timeout,
 * one corrective retry, a log line per attempt.
 */
import OpenAI from "openai";
import type { ChatCompletion, ChatCompletionMessageParam } from "openai/resources/chat/completions";
import {
  buildResearchMessages,
  clearSuspectDates,
  fakeDossier,
  filterByCitations,
  parseDossierOutput,
  parseSearchUsage,
  renderDossier,
  type Dossier,
} from "./dossier.ts";
import { RESEARCHER, resolveModel } from "./personas.ts";
import { consoleLogger, type ChatClient, type Logger, type OpenRouterChatBody } from "./predict.ts";
import { isFakeMode, parseUsage, type Question, type Usage } from "./prediction.ts";

export const RESEARCH_MAX_TOKENS = 2_000;
export const RESEARCH_TIMEOUT_MS = 60_000;
const MAX_ATTEMPTS = 2;

/** Search limits. With Exa at $0.007 per search, the cap of 3 keeps search under ~$0.03. */
export const WEB_SEARCH = {
  engine: "exa",
  maxResults: 5,
  maxTotalResults: 15,
  maxUses: 3,
  maxToolCalls: 3,
} as const;

/**
 * The swappable search seam: given messages, run one model call, with or without web search.
 * Today it is OpenRouter's `openrouter:web_search` server tool; Gemini grounding or a search API
 * like Tavily could implement the same signature later.
 */
export type ResearchBackend = (args: {
  model: string;
  messages: ChatCompletionMessageParam[];
  withSearch: boolean;
}) => Promise<ChatCompletion>;

export function openRouterWebSearchBackend(client: ChatClient): ResearchBackend {
  return ({ model, messages, withSearch }) => {
    const body: OpenRouterChatBody = { model, messages, max_tokens: RESEARCH_MAX_TOKENS };
    if (withSearch) {
      body.tools = [
        {
          type: "openrouter:web_search",
          parameters: {
            engine: WEB_SEARCH.engine,
            max_results: WEB_SEARCH.maxResults,
            max_total_results: WEB_SEARCH.maxTotalResults,
            max_uses: WEB_SEARCH.maxUses,
          },
        },
      ];
      body.max_tool_calls = WEB_SEARCH.maxToolCalls;
    }
    return client.chat.completions.create(body, { timeout: RESEARCH_TIMEOUT_MS });
  };
}

export class ResearchError extends Error {
  override name = "ResearchError";
}

export interface ResearchResult {
  dossier: Dossier;
  /** Rendered dossier, ready to pass to predict() as `evidence`. */
  evidence: string;
  /** False when the provider returned no citations to check fact URLs against. */
  citationsVerified: boolean;
  /** Facts removed because their URL was not among the search citations. */
  droppedFacts: number;
  /** Fact dates set to null because they were today or in the future. */
  clearedDates: number;
  model: string;
  fake: boolean;
  usage: Usage;
  searches: number | undefined;
  latencyMs: number;
}

export interface ResearchDeps {
  env: Record<string, string | undefined>;
  /** Required in live mode; never created implicitly. */
  client?: ChatClient;
  /** Overrides the backend built from `client` (tests, or a future search provider). */
  backend?: ResearchBackend;
  logger?: Logger;
  now?: Date;
}

function citedUrls(response: ChatCompletion): string[] {
  const annotations = response.choices[0]?.message?.annotations ?? [];
  return annotations.filter((a) => a.type === "url_citation").map((a) => a.url_citation.url);
}

export async function research(question: Question, deps: ResearchDeps): Promise<ResearchResult> {
  const logger = deps.logger ?? consoleLogger;

  if (isFakeMode(deps.env)) {
    const dossier = fakeDossier(question);
    return {
      dossier,
      evidence: renderDossier(dossier),
      citationsVerified: false,
      droppedFacts: 0,
      clearedDates: 0,
      model: "fake",
      fake: true,
      usage: { inputTokens: 0, outputTokens: 0, costUsd: null },
      searches: undefined,
      latencyMs: 0,
    };
  }
  const backend = deps.backend ?? (deps.client ? openRouterWebSearchBackend(deps.client) : null);
  if (!backend) throw new ResearchError("Live mode needs an OpenRouter client");

  const model = resolveModel(RESEARCHER, deps.env);
  const now = deps.now ?? new Date();
  const messages = buildResearchMessages(question, now);
  const total: Usage = { inputTokens: 0, outputTokens: 0, costUsd: 0 };
  const citations: string[] = [];
  let searches: number | undefined;
  let totalLatency = 0;
  let lastReason = "";

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    // Only the first attempt searches; the corrective retry reuses what was found.
    const withSearch = attempt === 1;
    const started = Date.now();
    let response: ChatCompletion;
    try {
      response = await backend({ model, messages: [...messages], withSearch });
    } catch (err) {
      const status = err instanceof OpenAI.APIError ? ` (HTTP ${err.status})` : "";
      const message = `${err instanceof Error ? err.name : "Error"}${status}: ${err instanceof Error ? err.message : String(err)}`;
      logger({
        persona: "researcher",
        model,
        attempt,
        status: "error",
        latencyMs: Date.now() - started,
        inputTokens: 0,
        outputTokens: 0,
        costUsd: null,
        detail: message,
      });
      throw new ResearchError(`${RESEARCHER.name} (${model}) request failed: ${message}`);
    }

    const latencyMs = Date.now() - started;
    totalLatency += latencyMs;
    const usage = parseUsage(response.usage);
    total.inputTokens += usage.inputTokens;
    total.outputTokens += usage.outputTokens;
    total.costUsd =
      total.costUsd === null || usage.costUsd === null ? null : total.costUsd + usage.costUsd;
    const attemptSearches = parseSearchUsage(response.usage);
    if (attemptSearches !== undefined) searches = (searches ?? 0) + attemptSearches;
    // Only the search attempt may add citations; a retry must not widen the allowed sources.
    if (withSearch) citations.push(...citedUrls(response));

    const choice = response.choices[0];
    const content = choice?.message?.content;
    const parsed = parseDossierOutput(content);
    let result: ReturnType<typeof filterByCitations> | null = null;
    let reason = parsed.ok ? "" : parsed.reason;
    if (parsed.ok) {
      result = filterByCitations(parsed.dossier, citations);
      if (result.dossier.facts.length === 0) {
        reason = "no fact URL matches the search results; use only URLs from your search";
        result = null;
      }
    }

    logger({
      persona: "researcher",
      model,
      attempt,
      status: result ? "ok" : "invalid",
      latencyMs,
      ...usage,
      searches: attemptSearches,
      finishReason: choice?.finish_reason ?? undefined,
      detail: result ? undefined : reason,
    });

    if (result) {
      const { dossier, cleared } = clearSuspectDates(result.dossier, now);
      return {
        dossier,
        evidence: renderDossier(dossier),
        clearedDates: cleared,
        citationsVerified: result.citationsVerified,
        droppedFacts: result.dropped,
        model,
        fake: false,
        usage: total,
        searches,
        latencyMs: totalLatency,
      };
    }

    lastReason = reason;
    messages.push(
      { role: "assistant", content: content ?? "" },
      {
        role: "user",
        content: `Your answer was invalid: ${reason}\nReply again with only the JSON object described above, using only the sources you already found.`,
      },
    );
  }

  throw new ResearchError(
    `${RESEARCHER.name} (${model}) returned an unusable dossier after ${MAX_ATTEMPTS} attempts: ${lastReason}`,
  );
}

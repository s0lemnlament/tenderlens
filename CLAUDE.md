@AGENTS.md

# Outpredict

A game where people try to out-predict AI agents on yes/no questions about everything: politics, economy, sports, tech, games, culture and world events. Product plan and goals: `PLAN.md`. Learning log: `AI_JOURNAL.md`.

## Stack

- Next.js 16 (App Router, `src/` dir) + TypeScript + Tailwind 4
- Vitest for tests, Prettier for formatting, ESLint
- AI agents call models through **OpenRouter** with the `openai` client (`baseURL: https://openrouter.ai/api/v1`). Model ids look like `google/gemini-3.6-flash` or `openai/gpt-5.6-luna` — keep them in config, never hard-code them in logic.
- Zod validates every AI response before it is used or stored.

## Commands

- `npm run dev` — dev server on http://localhost:3000
- `npm run check` — typecheck + lint + tests. Run before every commit.
- `npm test` — Vitest
- `npm run typecheck` — generates Next.js route types, then `tsc --noEmit`
- `npm run format` — Prettier on everything

## Workflow

- Start of a session: read section "0. Статус" in `PLAN.md` (Russian) to see what is done and what is next. After finishing a feature, update that section.
- For any feature bigger than one file, use `/feature` (plan → build → test → review → commit).
- Work on a branch, never directly on `main`. Small commits, each one passing `npm run check`.
- Commit messages are one short line (`feat: ...`, `fix: ...`), no body. No `Co-Authored-By` trailers and no "Generated with Claude Code" lines in commits or PR descriptions.
- Hooks in `.claude/settings.json` format every edited file and run the typecheck before a turn ends. Don't fight them; fix the errors they report.

## Rules

- Secrets live in `.env.local` (git-ignored). Add every new variable to `.env.example` with an empty value. Never read, print or log secret values.
- Server-only code (anything using API keys) stays in server components, route handlers or `src/lib/server/`. API keys must never reach the browser.
- Every AI call sets `max_tokens`, has a timeout, and logs model, tokens and cost.
- Tests never call real AI APIs; mock the client.
- Probabilities are numbers from 0 to 1 in code and percentages only in the UI.

## Gotchas

- Agent models are chosen from forecasting benchmarks (Metaculus FutureEval, ForecastBench), not coding ones, and are deliberately non-Chinese: Chinese models censor China-related politics in their weights, and the product covers politics. Chinese models are fine later as extra agents for non-political categories only.
- Next.js 16 is newer than most training data: check `node_modules/next/dist/docs/` before using an API you are unsure about.
- npm 11+ blocks install scripts by default; if a package needs one, run `npm install-scripts ls` and ask before approving.

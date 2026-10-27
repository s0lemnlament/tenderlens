---
name: feature
description: Build a feature end to end through the agent pipeline - plan, build, test, review, commit. Use when the user asks for a new feature or a change bigger than one file in Outpredict, or types /feature.
---

# Feature pipeline

Run these stages in order for the feature described in the arguments. Before each stage, tell the user in one line which stage is starting and what it does.

## 1. Branch

Create a branch from `main`: `git switch -c feat/<short-slug>`. If there are uncommitted changes, stop and ask what to do with them.

## 2. Plan — `planner` agent

Start the `planner` subagent with the feature request. Show the user its spec and acceptance criteria in a short summary.

- If the user asked to run without stopping, continue.
- Otherwise ask for approval before building, and apply any corrections.

## 3. Build — you, in this session

Implement the plan step by step. After each step, run `npm run check` and fix failures before moving on. Follow `CLAUDE.md`. Do not write tests for the acceptance criteria here — that is the tester's job — but keep the code testable (pure functions for logic, side effects at the edges).

## 4. Test — `tester` agent

Start the `tester` subagent with the acceptance criteria and a list of the files you changed. If it reports failures:

- A bug in the code → fix it in this session, then run the tester again (at most 2 rounds; after that, report to the user).
- A wrong test → say why, fix the test, run `npm test`.

## 5. Review — `reviewer` agent

Start the `reviewer` subagent with the spec and acceptance criteria only — not your reasoning, so it judges the code with fresh eyes. Then:

- Fix every high and medium finding you agree with. For any you disagree with, say why in one line.
- Run `npm run check` again.

## 6. Visual check (UI changes only)

Start the dev server through the browser preview (`preview_start` with the `dev` configuration in `.claude/launch.json`), open the changed page, take a screenshot, and check the layout at desktop and mobile width. Fix what is broken.

## 7. Commit

Stage the changed files by name and commit with a message in the form `feat: <what changed>` plus a short body. Do not push unless the user asks.

## 8. Report

Tell the user, briefly:

- what was built (one or two sentences),
- tester result (criteria passed),
- reviewer findings and what you did about them,
- the branch name and how to see the diff,
- one line for `AI_JOURNAL.md` if this feature taught something new — append it there.

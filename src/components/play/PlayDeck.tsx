"use client";

import { useState } from "react";
import type { DeckQuestion } from "../../lib/deck.ts";
import { AppHeader, Pill } from "../ui.tsx";
import { clearAnswers, lockAnswer, unlockAnswer, useAnswers } from "./answers.ts";
import { AnswerStage } from "./AnswerStage.tsx";
import { DeckSummary } from "./DeckSummary.tsx";
import { ResultCard } from "./ResultCard.tsx";
import { RevealStage } from "./RevealStage.tsx";

const START_P = 0.5;

/**
 * The game loop on one screen: answer → lock → reveal the AIs → preview the score,
 * one question at a time, then a summary. Answers persist in this browser.
 */
export function PlayDeck({ deck }: { deck: DeckQuestion[] }) {
  const answers = useAnswers();
  const [index, setIndex] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, number>>({});
  const [scoring, setScoring] = useState(false);
  const [outcome, setOutcome] = useState(true);

  const locked = deck.filter((q) => answers[q.id]).length;
  const question = index < deck.length ? deck[index] : null;
  const saved = question ? answers[question.id] : undefined;
  const nextLabel = index + 1 < deck.length ? "Next question" : "Finish";

  function go(i: number) {
    setIndex(i);
    setScoring(false);
    setOutcome(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  return (
    <div className="flex flex-col gap-5">
      <AppHeader
        aside={
          <Pill tone={locked === deck.length ? "sun" : "raised"}>
            {locked}/{deck.length} locked
          </Pill>
        }
      />

      <nav aria-label="Questions" className="flex gap-1.5">
        {deck.map((q, i) => (
          <button
            key={q.id}
            type="button"
            onClick={() => go(i)}
            aria-label={`Question ${i + 1}${answers[q.id] ? ", locked" : ""}`}
            aria-current={i === index ? "step" : undefined}
            className="group flex h-6 flex-1 cursor-pointer items-center"
          >
            <span
              className={`h-2 w-full rounded-full transition-colors ${
                answers[q.id] ? "bg-sun" : "bg-raised group-hover:bg-line"
              } ${i === index ? "ring-2 ring-ink ring-offset-2 ring-offset-night" : ""}`}
            />
          </button>
        ))}
      </nav>

      {question === null ? (
        <DeckSummary
          deck={deck}
          answers={answers}
          onOpen={go}
          onRestart={() => {
            clearAnswers();
            setDrafts({});
            go(0);
          }}
        />
      ) : !saved ? (
        <AnswerStage
          key={question.id}
          question={question}
          p={drafts[question.id] ?? START_P}
          onChange={(p) => setDrafts((d) => ({ ...d, [question.id]: p }))}
          onLock={() => lockAnswer(question.id, drafts[question.id] ?? START_P)}
        />
      ) : scoring ? (
        <ResultCard
          key={`${question.id}-result`}
          question={question}
          player={saved.p}
          outcome={outcome}
          onOutcome={setOutcome}
          onBack={() => setScoring(false)}
          onNext={() => go(index + 1)}
          nextLabel={nextLabel}
        />
      ) : (
        <RevealStage
          key={`${question.id}-reveal`}
          question={question}
          player={saved.p}
          onScore={() => setScoring(true)}
          onUnlock={() => {
            setDrafts((d) => ({ ...d, [question.id]: saved.p }));
            unlockAnswer(question.id);
          }}
          onNext={() => go(index + 1)}
          nextLabel={nextLabel}
        />
      )}
    </div>
  );
}

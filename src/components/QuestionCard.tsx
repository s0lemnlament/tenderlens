import type { Question } from "../lib/server/agents/prediction.ts";
import { closesLabel } from "../lib/format.ts";
import { Pill } from "./ui.tsx";

/** The question itself: category, time left, title and how it resolves. */
export function QuestionCard({ question }: { question: Question }) {
  return (
    <section className="flex flex-col gap-3 rounded-card bg-card p-5">
      <div className="flex flex-wrap gap-2">
        {question.category && (
          <Pill tone="mint">
            <span className="capitalize">{question.category}</span>
          </Pill>
        )}
        <Pill>{closesLabel(question.deadline)}</Pill>
      </div>
      <h2 className="font-display text-[26px] leading-[1.1] font-extrabold tracking-tight sm:text-[28px]">
        {question.title}
      </h2>
      <p className="text-[13px] leading-normal text-muted">
        <span className="font-semibold text-ink">YES if:</span> {question.resolutionCriteria}
      </p>
    </section>
  );
}

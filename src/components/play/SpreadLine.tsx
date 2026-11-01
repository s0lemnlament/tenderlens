import { answeredAgents, type DeckQuestion } from "../../lib/deck.ts";
import { toPercent } from "../../lib/format.ts";
import { AGENT_STYLE } from "../agent-style.ts";

/** Where everyone sits on one 0–100 line: AI dots, the AI average tick and you. */
export function SpreadLine({
  question,
  player,
  aiAverage,
}: {
  question: DeckQuestion;
  player: number;
  aiAverage: number | null;
}) {
  const at = (p: number) => `${Math.min(97, Math.max(3, toPercent(p)))}%`;
  return (
    <figure
      className="flex flex-col gap-1"
      aria-label="Your forecast against the AIs on a 0 to 100 line"
    >
      <div className="relative h-[72px]">
        <div className="absolute inset-x-0 top-[34px] h-1.5 rounded-full bg-night" />
        {answeredAgents(question).map((a, i) => (
          <span
            key={a.personaId}
            title={`${a.name}: ${toPercent(a.probability)}%`}
            className={`absolute top-[29px] size-4 -translate-x-1/2 animate-pop rounded-full ring-4 ring-card ${AGENT_STYLE[a.personaId].bg}`}
            style={{ left: at(a.probability), animationDelay: `${200 + i * 120}ms` }}
          />
        ))}
        {aiAverage !== null && (
          <span
            className="absolute top-[26px] flex -translate-x-1/2 animate-pop flex-col items-center"
            style={{ left: at(aiAverage), animationDelay: "650ms" }}
          >
            <span className="h-[22px] w-1 rounded-full bg-ink" />
            <span className="mt-1 text-[11px] font-bold whitespace-nowrap text-muted">
              AI {toPercent(aiAverage)}%
            </span>
          </span>
        )}
        <span
          className="absolute top-0 flex -translate-x-1/2 animate-pop flex-col items-center"
          style={{ left: at(player) }}
        >
          <span className="rounded-full bg-sun px-2 py-0.5 text-[11px] font-extrabold whitespace-nowrap text-night">
            You {toPercent(player)}%
          </span>
          <span className="mt-0.5 size-5 rounded-full border-4 border-sun bg-ink" />
        </span>
      </div>
      <div className="flex justify-between text-[11px] font-bold text-muted">
        <span>0%</span>
        <span>50%</span>
        <span>100%</span>
      </div>
    </figure>
  );
}

import type { Metadata } from "next";
import { AppHeader } from "../../components/ui.tsx";
import { YouView } from "../../components/you/YouView.tsx";
import { DEMO_QUESTIONS } from "../../lib/server/demo.ts";

export const metadata: Metadata = { title: "You — Outpredict" };

export default function You() {
  const questions = DEMO_QUESTIONS.map(({ id, title }) => ({ id, title }));
  return (
    <main className="mx-auto flex w-full max-w-xl flex-col gap-6 px-[18px] pt-5 pb-32 sm:pt-8">
      <AppHeader />
      <YouView questions={questions} />
    </main>
  );
}

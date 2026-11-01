import { PlayDeck } from "../components/play/PlayDeck.tsx";
import { isDemoFake, loadDemoDeck } from "../lib/server/demo.ts";

export default async function Play() {
  const deck = await loadDemoDeck();
  return (
    <main className="mx-auto flex w-full max-w-xl flex-col gap-4 px-[18px] pt-5 pb-32 sm:pt-8">
      <PlayDeck deck={deck} />
      {isDemoFake() && (
        <p className="pt-4 text-center text-xs text-muted">
          Demo mode: placeholder predictions, no AI model was called.
        </p>
      )}
    </main>
  );
}

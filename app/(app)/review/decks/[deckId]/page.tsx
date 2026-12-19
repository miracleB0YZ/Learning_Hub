import type { Metadata } from "next";
import { Suspense } from "react";
import { DeckView } from "@/components/review/deck-view";

export const metadata: Metadata = { title: "Deck" };

export default function DeckPage({ params }: PageProps<"/review/decks/[deckId]">) {
  return (
    <Suspense fallback={null}>
      <DeckParams params={params} />
    </Suspense>
  );
}

async function DeckParams({ params }: { params: PageProps<"/review/decks/[deckId]">["params"] }) {
  const { deckId } = await params;
  return <DeckView deckId={deckId} />;
}

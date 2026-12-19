import type { Metadata } from "next";
import { Suspense } from "react";
import { NewCard } from "@/components/review/new-card";

export const metadata: Metadata = { title: "New flashcard" };

export default function NewCardPage() {
  return (
    <Suspense fallback={null}>
      <NewCard />
    </Suspense>
  );
}

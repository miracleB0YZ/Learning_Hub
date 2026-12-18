"use client";

import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";

export default function ErrorBoundary({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="mx-auto max-w-xl px-4 py-16">
    <EmptyState
      icon={AlertTriangle}
      title="Something went wrong"
      description={`${error.message || "An unexpected error occurred."} Your saved data has not been changed.`}
    >
      <Button size="sm" onClick={reset}>Try again</Button>
    </EmptyState>
    </main>
  );
}

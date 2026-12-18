import { Compass } from "lucide-react";
import { LinkButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";

export default function NotFound() {
  return (
    <main className="mx-auto max-w-xl px-4 py-16">
    <EmptyState icon={Compass} title="Page not found" description="This page does not exist or has moved.">
      <LinkButton href="/" size="sm">Back to Dashboard</LinkButton>
    </EmptyState>
    </main>
  );
}

import { FileUp, Library } from "lucide-react";
import type { Metadata } from "next";
import { Button, LinkButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";

export const metadata: Metadata = { title: "My Library" };

export default function LibraryPage() {
  return (
    <div>
      <PageHeader title="My Library" description="Your private cloud library for textbooks, slides, and lecture notes." />
      <EmptyState
        icon={Library}
        title="No textbooks have been uploaded yet"
        description="Upload your first PDF to start reading it on any device. You can organise documents by subject, collection, and tag. PDF upload arrives with sign-in and private cloud storage in phase 2."
      >
          <Button size="sm" disabled title="Available in a later phase">
            <FileUp className="size-4" aria-hidden /> Upload PDF (phase 2)
          </Button>
          <LinkButton href="/learn/engineering" variant="secondary" size="sm">Browse engineering subjects</LinkButton>
          <LinkButton href="/learn/languages" variant="secondary" size="sm">Browse languages</LinkButton>
      </EmptyState>
    </div>
  );
}

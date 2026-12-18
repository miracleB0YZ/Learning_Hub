import { BookOpen, FileUp, NotebookPen, Repeat2, Share2 } from "lucide-react";
import { LearningAreasSummary } from "@/components/dashboard/learning-areas";
import { LearningOverview } from "@/components/dashboard/learning-overview";
import { Welcome } from "@/components/dashboard/welcome";
import { LinkButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Section } from "@/components/ui/section";

export default function DashboardPage() {
  return (
    <div className="flex flex-col gap-6">
      <Welcome />

      <div className="grid gap-6 lg:grid-cols-3">
        <Section
          title="Continue Reading"
          description="Your recently opened documents"
          className="lg:col-span-2"
          action={{ href: "/library", label: "Open library" }}
        >
          <EmptyState
            icon={BookOpen}
            title="Nothing to continue yet"
            description="Books you open in the Study Reader appear here with your last-read page, so you can resume on any device."
            compact
          >
            <LinkButton href="/library" size="sm">
              <FileUp className="size-4" aria-hidden /> Upload your first PDF
            </LinkButton>
          </EmptyState>
        </Section>

        <Section title="Due Reviews" description="Flashcards scheduled for today" action={{ href: "/review", label: "Review Center" }}>
          <EmptyState
            icon={Repeat2}
            title="No cards due"
            description="Create flashcards from your notes or books and they will be scheduled for review here."
            compact
          />
        </Section>
      </div>

      <Section title="Learning Areas" description="Your engineering subjects and languages">
        <LearningAreasSummary />
      </Section>

      <div className="grid gap-6 md:grid-cols-3">
        <Section title="Recently Added" description="New materials in your library">
          <EmptyState
            icon={FileUp}
            title="No materials yet"
            description="Uploaded textbooks, slides, and lecture notes appear here."
            compact
          />
        </Section>
        <Section title="Recent Notes" action={{ href: "/notes", label: "All notes" }}>
          <EmptyState
            icon={NotebookPen}
            title="No notes yet"
            description="Notes you create or edit appear here."
            compact
          />
        </Section>
        <Section title="Recent Knowledge Connections" action={{ href: "/knowledge", label: "Workspace" }}>
          <EmptyState
            icon={Share2}
            title="No connections yet"
            description="Linked concepts and updated mind maps appear here."
            compact
          />
        </Section>
      </div>

      <Section title="Learning Overview" description="Based only on data you have saved" action={{ href: "/progress", label: "Learning Progress" }}>
        <LearningOverview />
      </Section>
    </div>
  );
}

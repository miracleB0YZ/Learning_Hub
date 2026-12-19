import { KnowledgeTabs } from "@/components/knowledge/knowledge-tabs";
import { PageHeader } from "@/components/ui/page-header";

export default function KnowledgeLayout({ children }: LayoutProps<"/knowledge">) {
  return (
    <div>
      <PageHeader title="Knowledge Workspace" description="See how your knowledge connects, map ideas on canvas boards, and keep formulas and vocabulary together." />
      <KnowledgeTabs />
      {children}
    </div>
  );
}

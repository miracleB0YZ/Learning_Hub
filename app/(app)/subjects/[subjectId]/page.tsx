import { Suspense } from "react";
import { SubjectWorkspace } from "@/components/subjects/subject-workspace";

async function SubjectFromParams({ params }: { params: PageProps<"/subjects/[subjectId]">["params"] }) {
  const { subjectId } = await params;
  return <SubjectWorkspace subjectId={subjectId} />;
}

export default function SubjectPage({ params }: PageProps<"/subjects/[subjectId]">) {
  return (
    <Suspense fallback={<div className="h-40 animate-pulse rounded-[var(--radius-card)] bg-surface" aria-busy="true" />}>
      <SubjectFromParams params={params} />
    </Suspense>
  );
}

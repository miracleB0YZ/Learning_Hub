import { Suspense } from "react";
import { LoadingBlock } from "@/components/data/states";
import { DocumentDetail } from "@/components/library/document-detail";

async function FromParams({ params }: { params: PageProps<"/library/[documentId]">["params"] }) {
  const { documentId } = await params;
  return <DocumentDetail documentId={documentId} />;
}

export default function DocumentPage({ params }: PageProps<"/library/[documentId]">) {
  return (
    <Suspense fallback={<LoadingBlock rows={3} />}>
      <FromParams params={params} />
    </Suspense>
  );
}

import type { Metadata } from "next";
import { Suspense } from "react";
import { ReaderView } from "@/components/reader/reader-view";

export const metadata: Metadata = { title: "Study Reader" };

export default function ReaderDocumentPage({ params }: PageProps<"/reader/[documentId]">) {
  return (
    <Suspense fallback={null}>
      <ReaderParams params={params} />
    </Suspense>
  );
}

async function ReaderParams({ params }: { params: PageProps<"/reader/[documentId]">["params"] }) {
  const { documentId } = await params;
  return <ReaderView documentId={documentId} />;
}

import type { Metadata } from "next";
import { Suspense } from "react";
import { StudySession } from "@/components/review/study-session";

export const metadata: Metadata = { title: "Study" };

export default function StudyPage() {
  return (
    <Suspense fallback={null}>
      <StudySession />
    </Suspense>
  );
}

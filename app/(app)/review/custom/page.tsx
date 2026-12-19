import type { Metadata } from "next";
import { Suspense } from "react";
import { CustomStudy } from "@/components/review/custom-study";

export const metadata: Metadata = { title: "Custom Study" };

export default function CustomPage() {
  return (
    <Suspense fallback={null}>
      <CustomStudy />
    </Suspense>
  );
}

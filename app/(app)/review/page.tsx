import type { Metadata } from "next";
import { ReviewCenter } from "@/components/review/review-center";

export const metadata: Metadata = { title: "Review Center" };

export default function ReviewPage() {
  return <ReviewCenter />;
}

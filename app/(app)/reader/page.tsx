import type { Metadata } from "next";
import { ReaderHome } from "@/components/reader/reader-home";

export const metadata: Metadata = { title: "Study Reader" };

export default function ReaderPage() {
  return <ReaderHome />;
}

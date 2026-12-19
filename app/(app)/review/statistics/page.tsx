import type { Metadata } from "next";
import { StatisticsView } from "@/components/review/statistics-view";

export const metadata: Metadata = { title: "Review Statistics" };

export default function StatisticsPage() {
  return <StatisticsView />;
}

import type { Metadata } from "next";
import { ForecastView } from "@/components/review/forecast-view";

export const metadata: Metadata = { title: "Review Forecast" };

export default function ForecastPage() {
  return <ForecastView />;
}

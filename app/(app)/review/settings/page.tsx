import type { Metadata } from "next";
import { ReviewSettingsView } from "@/components/review/review-settings";

export const metadata: Metadata = { title: "Review Settings" };

export default function SettingsPage() {
  return <ReviewSettingsView />;
}

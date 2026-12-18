import type { Metadata } from "next";
import { AreaView } from "@/components/subjects/area-view";

export const metadata: Metadata = { title: "Languages" };

export default function LanguagesPage() {
  return <AreaView areaId="languages" />;
}

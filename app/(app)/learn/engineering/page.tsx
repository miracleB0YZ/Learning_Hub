import type { Metadata } from "next";
import { AreaView } from "@/components/subjects/area-view";

export const metadata: Metadata = { title: "Engineering" };

export default function EngineeringPage() {
  return <AreaView areaId="engineering" />;
}

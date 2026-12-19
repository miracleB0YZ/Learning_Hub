import type { Metadata } from "next";
import { FormulasView } from "@/components/knowledge/collections";

export const metadata: Metadata = { title: "Formulas" };

export default function FormulasPage() {
  return <FormulasView />;
}

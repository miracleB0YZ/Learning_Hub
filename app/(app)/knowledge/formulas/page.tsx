import type { Metadata } from "next";
import { FormulasView } from "@/components/knowledge/collections";
import { WorkspacePage } from "@/components/knowledge/workspace";

export const metadata: Metadata = { title: "Formulas" };

export default function FormulasPage() {
  return (
    <WorkspacePage view="formulas">
      <FormulasView />
    </WorkspacePage>
  );
}

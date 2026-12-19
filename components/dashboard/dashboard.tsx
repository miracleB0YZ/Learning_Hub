"use client";

import { LearningAreasSummary } from "@/components/dashboard/learning-areas";
import { LearningOverview } from "@/components/dashboard/learning-overview";
import { Welcome } from "@/components/dashboard/welcome";
import { Section } from "@/components/ui/section";
import { useDb } from "@/lib/hooks/use-db";
import { DashboardBottom, DashboardTop, OverviewStats, useDashboardData } from "./dashboard-live";

export function Dashboard() {
  const db = useDb();
  const data = useDashboardData();
  return (
    <div className="flex flex-col gap-6">
      <Welcome />
      {db && <DashboardTop data={data} />}
      <Section title="Learning Areas" description="Your engineering subjects and languages">
        <LearningAreasSummary />
      </Section>
      {db && <DashboardBottom data={data} />}
      <Section title="Learning Overview" description="Based only on data you have saved" action={{ href: "/progress", label: "Learning Progress" }}>
        {db ? <OverviewStats data={data} /> : <LearningOverview />}
      </Section>
    </div>
  );
}

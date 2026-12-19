"use client";
import { use } from "react";
import { InsightsView } from "@/features/ai/insights-view";

export default function InsightsPage({ params }: { params: Promise<{ id: string }> }) {
  return <InsightsView id={use(params).id} />;
}

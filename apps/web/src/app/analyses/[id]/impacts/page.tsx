"use client";
import { use } from "react";
import { ImpactExplorer } from "@/features/analysis/impact-explorer";

export default function ImpactsPage({ params }: { params: Promise<{ id: string }> }) {
  return <ImpactExplorer id={use(params).id} />;
}

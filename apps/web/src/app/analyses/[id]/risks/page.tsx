"use client";
import { use } from "react";
import { RiskCenter } from "@/features/risk/risk-center";

export default function RisksPage({ params }: { params: Promise<{ id: string }> }) {
  return <RiskCenter id={use(params).id} />;
}

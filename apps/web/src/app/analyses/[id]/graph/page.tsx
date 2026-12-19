"use client";
import { use } from "react";
import { GraphExplorer } from "@/features/graph/graph-explorer";

export default function GraphPage({ params }: { params: Promise<{ id: string }> }) {
  return <GraphExplorer id={use(params).id} />;
}

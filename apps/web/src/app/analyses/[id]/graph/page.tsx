"use client";
import { use } from "react";
import { GraphExplorer } from "@/features/graph/graph-explorer";

export default function GraphPage(p: { params: Promise<{ id: string }>; searchParams: Promise<{ center?: string }> }) {
  return <GraphExplorer id={use(p.params).id} start={use(p.searchParams).center} />;
}

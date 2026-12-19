"use client";
import { use } from "react";
import { DiffViewer } from "@/features/diff/diff-viewer";

export default function DiffPage({ params }: { params: Promise<{ id: string }> }) {
  return <DiffViewer id={use(params).id} />;
}

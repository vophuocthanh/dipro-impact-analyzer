"use client";
import { use } from "react";
import { DiffViewer } from "@/features/diff/diff-viewer";

export default function DiffPage(p: { params: Promise<{ id: string }>; searchParams: Promise<{ file?: string }> }) {
  return <DiffViewer id={use(p.params).id} file={use(p.searchParams).file} />;
}

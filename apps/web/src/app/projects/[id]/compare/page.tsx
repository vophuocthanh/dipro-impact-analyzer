"use client";
import Link from "next/link";
import { use } from "react";
import { Comparison } from "@/features/history/comparison";

export default function ComparePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ a?: string; b?: string }>;
}) {
  const { id } = use(params);
  const { a, b } = use(searchParams);
  return (
    <div className="max-w-6xl">
      <Link href={`/projects/${id}`} className="text-sm text-muted underline-offset-4 hover:underline">
        Về dự án
      </Link>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">So sánh hai lần phân tích</h1>
      <div className="mt-6">
        {a && b ? <Comparison a={a} b={b} /> : <p className="text-muted">Chọn 2 lần phân tích ở trang dự án.</p>}
      </div>
    </div>
  );
}

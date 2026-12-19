"use client";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";

const FINAL = new Set(["completed", "failed", "cancelled", "interrupted"]);

export const useAnalysis = (id: string) => useQuery({ queryKey: ["analysis", id], queryFn: () => api.analysis(id) });

/** The full result of a completed run; it never changes, so it is fetched once. */
export function useResult(id: string) {
  const run = useAnalysis(id);
  return useQuery({
    queryKey: ["result", id],
    queryFn: () => api.result(id),
    enabled: run.data?.status === "completed",
    staleTime: Infinity,
  });
}

export const isFinal = (s: string | undefined) => !!s && FINAL.has(s);

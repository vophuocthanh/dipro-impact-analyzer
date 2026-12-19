import { describe, expect, it } from "vitest";
import type { AnalysisResult } from "@dipro/domain";
import { saveAnalysis, type StoragePort } from "../src/index.ts";

const result = {
  changedSymbols: [
    {
      symbolId: "a.ts#login",
      name: "login",
      kind: "function",
      filePath: "a.ts",
      changes: ["signature_changed"],
      before: { startLine: 1, endLine: 3, signature: "function login(secretToken: string)" },
      after: { startLine: 1, endLine: 4, signature: "function login(secretToken: string, retry: boolean)" },
    },
  ],
} as unknown as AnalysisResult;

const capture = () => {
  const saved: AnalysisResult[] = [];
  const storage: StoragePort = {
    saveAnalysis: async (r) => (saved.push(r), "run-1"),
    saveProject: async () => "project-1",
  };
  return { storage, saved };
};

describe("saveAnalysis", () => {
  it("redacts source fragments by default", async () => {
    const { storage, saved } = capture();
    expect(await saveAnalysis(storage, result)).toBe("run-1");
    expect(JSON.stringify(saved[0])).not.toContain("secretToken");
    expect(saved[0]!.changedSymbols[0]!.after).toEqual({ startLine: 1, endLine: 4 });
  });

  it("keeps signatures only when explicitly allowed", async () => {
    const { storage, saved } = capture();
    await saveAnalysis(storage, result, { redactSource: false });
    expect(JSON.stringify(saved[0])).toContain("secretToken");
  });
});

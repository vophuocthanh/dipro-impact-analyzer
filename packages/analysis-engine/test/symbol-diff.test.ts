import { describe, expect, it } from "vitest";
import { diffSymbols, extractSymbolsFromText } from "../src/index.ts";

const changes = (before: string, after: string, name: string) => {
  const f = "src/a.ts";
  return diffSymbols(extractSymbolsFromText(f, before), extractSymbolsFromText(f, after), f).find(
    (c) => c.name === name,
  )?.changes;
};

describe("diffSymbols shape changes", () => {
  it("a pure extension is members_added, separators are not shape", () => {
    expect(changes("export interface U { a: string }", "export interface U { a: string; b: number; }", "U")).toEqual([
      "members_added",
    ]);
    expect(changes("export const en = { common }", "export const en = { common, extra }", "en")).toEqual([
      "members_added",
    ]);
  });

  it("removing or changing a member is breaking", () => {
    expect(changes("export interface U { a: string; b: number }", "export interface U { a: string }", "U")).toEqual([
      "signature_changed",
    ]);
    expect(changes("export type U = { a: string }", "export type U = { a: number; b: 1 }", "U")).toEqual([
      "signature_changed",
    ]);
  });
});

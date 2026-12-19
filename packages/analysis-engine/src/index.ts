export { analyze, type AnalyzeInput } from "./pipeline.ts";
export { toMarkdown } from "./report/markdown.ts";
export { GitRepository } from "./git/git.ts";
export { ANALYZER_VERSION, buildIndex, extractSymbols, extractSymbolsFromText } from "./code-intelligence/indexer.ts";
export { diffSymbols } from "./code-intelligence/symbol-diff.ts";
export { detectRoutes } from "./code-intelligence/routes.ts";
export { traceImpact, affectedRoutes, findCycles } from "./impact/traverse.ts";

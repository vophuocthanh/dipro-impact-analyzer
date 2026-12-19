/**
 * Differential check of dependency edges on a real repository (plan §5.2), read-only.
 * Oracle: TypeScript LanguageService `findReferences` for exported top-level symbols.
 * For each symbol: oracle consumer files vs files the engine links to it. File-level precision / recall.
 *
 * Usage: pnpm oracle <projectPath> [maxSymbols=150]
 */
import { existsSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { Node, Project, ts } from "ts-morph";
import { buildIndex } from "@dipro/analysis-engine";

const root = process.argv[2];
if (!root) throw new Error("usage: oracle <projectPath> [maxSymbols]");
const max = Number(process.argv[3] ?? 150);

const t0 = Date.now();
const index = buildIndex(root);
const indexMs = Date.now() - t0;

const config = ["tsconfig.json", "jsconfig.json"].map((f) => join(root, f)).find(existsSync);
const project = config
  ? new Project({ tsConfigFilePath: config, compilerOptions: { allowJs: true } })
  : new Project({ compilerOptions: { allowJs: true, jsx: ts.JsxEmit.Preserve } });
const rel = (p: string) => relative(root, p).split(sep).join("/");
const analyzed = new Set(index.files);

const candidates = [...index.symbols.values()]
  .filter((s) => s.exported && s.kind !== "module" && !s.name.includes(".") && s.name !== "default")
  .sort((a, b) => a.id.localeCompare(b.id));
const step = Math.max(1, candidates.length / max);
const sample = Array.from({ length: Math.min(max, candidates.length) }, (_, i) => candidates[Math.floor(i * step)]!);

const consumersByTarget = new Map<string, Set<string>>();
for (const e of index.edges) {
  const target = e.to.split("#")[0] + "#" + e.to.split("#")[1]!.split(".")[0];
  const fromFile = e.from.slice(0, e.from.lastIndexOf("#"));
  if (!consumersByTarget.has(target)) consumersByTarget.set(target, new Set());
  consumersByTarget.get(target)!.add(fromFile);
}

let tp = 0;
let fp = 0;
// Extra edges whose consumer never names the symbol come through a property / JSX prop / destructured value
// (`container.task`, `state.tasks`, `<Button variant>`): real structural dependencies that findReferences ignores.
let structural = 0;
let fn = 0;
const misses: string[] = [];
for (const s of sample) {
  const sf = project.getSourceFile(join(root, s.filePath));
  const decl =
    sf?.getFunction(s.name) ??
    sf?.getClass(s.name) ??
    sf?.getInterface(s.name) ??
    sf?.getTypeAlias(s.name) ??
    sf?.getEnum(s.name) ??
    sf?.getVariableDeclaration(s.name);
  const nameNode = decl && "getNameNode" in decl ? (decl.getNameNode() as Node) : undefined;
  if (!nameNode || !Node.isReferenceFindable(nameNode)) continue;
  const oracle = new Set<string>();
  for (const ref of nameNode.findReferencesAsNodes()) {
    const file = rel(ref.getSourceFile().getFilePath());
    if (file === s.filePath || !analyzed.has(file)) continue;
    if (ref.getFirstAncestor((a) => Node.isImportDeclaration(a) || Node.isExportDeclaration(a))) continue;
    oracle.add(file);
  }
  const engine = new Set([...(consumersByTarget.get(s.id) ?? [])].filter((f) => f !== s.filePath));
  for (const f of engine) {
    if (oracle.has(f)) tp++;
    else if (
      !project
        .getSourceFile(join(root, f))
        ?.getFullText()
        .match(new RegExp(`\\b${s.name}\\b`))
    )
      structural++;
    else {
      fp++;
      misses.push(`extra  ${s.id} <- ${f}`);
    }
  }
  for (const f of oracle) {
    if (engine.has(f)) continue;
    fn++;
    misses.push(`missed ${s.id} <- ${f}`);
  }
}

const p = tp + fp ? tp / (tp + fp) : 1;
const r = tp + fn ? tp / (tp + fn) : 1;
console.log(
  JSON.stringify({
    root,
    files: index.files.length,
    symbols: index.symbols.size,
    edges: index.edges.length,
    indexMs,
    sampled: sample.length,
    tp,
    fp,
    fn,
    structural,
    precision: Number(p.toFixed(3)),
    recall: Number(r.toFixed(3)),
    limits: index.limits.length,
  }),
);
for (const m of misses.slice(0, 25)) console.log("  " + m);

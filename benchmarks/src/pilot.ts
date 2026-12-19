/**
 * Gate V1 pilot (plan §5.3): run the analyzer on real commits and compare its affected components and routes
 * with an independent oracle, then write one labeling sheet per commit. Read-only on the repositories.
 *
 * Oracle: TypeScript LanguageService `findReferences`, walked transitively from the top-level declarations the
 * diff hunks touch. It shares no code with the engine's edge extraction or traversal. Where the two disagree a
 * reviewer decides (`truth`), see `pilot-score.ts`.
 *
 * Usage: pnpm pilot <corpus.json>   (corpus: [{ "name", "path", "commits": [sha...] }])
 */
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, posix, relative, sep } from "node:path";
import { Node, Project, SyntaxKind, ts, type SourceFile } from "ts-morph";
import { analyze, detectRoutes, GitRepository, loadGraph, usedWorkspacePackages } from "@dipro/analysis-engine";
import type { AnalysisResult, Route } from "@dipro/domain";

export interface SheetItem {
  /** `component:<symbolId>` or `route:<path> <file>` */
  key: string;
  kind: "component" | "route";
  tool: boolean;
  oracle: boolean;
  /** Ground truth; prefilled when tool and oracle agree, otherwise decided by a reviewer. */
  truth: boolean | null;
  /** Why, for every reviewed item. */
  note?: string;
  /** Oracle chain from a changed declaration, to help the reviewer. */
  oraclePath?: string[];
}

export interface Sheet {
  project: string;
  commit: string;
  subject: string;
  files: number;
  labeler: string | null;
  crash?: string;
  metrics: {
    coldMs: number;
    warmMs: number;
    rssPeakMB: number;
    indexedFiles: number;
    changedFilesMissing: string[];
    changedFilesExtra: string[];
    findings: number;
    findingsWithoutEvidence: number;
    unsupportedConstructs: number;
    unsupportedNotInLimits: string[];
  };
  items: SheetItem[];
}

const sh = (cwd: string, args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 << 20 });
const SOURCE = /\.(tsx?|jsx?|mts|cts)$/;

// ---------------------------------------------------------------- oracle

interface Decl {
  id: string;
  /** Node to ask findReferences about. */
  ref: Node;
  /** Where inside an object-literal declaration the node sits (`["og", "image"]`); undefined = the whole. */
  member?: string[];
}

const relTo = (root: string, p: string) => relative(root, p).split(sep).join("/");

/** Top-level statement that contains `node`, named the way the engine names symbols. */
function owner(node: Node, root: string): Decl | null {
  let n: Node = node;
  while (n.getParent() && !Node.isSourceFile(n.getParent()!)) n = n.getParent()!;
  const file = relTo(root, n.getSourceFile().getFilePath());
  if (Node.isImportDeclaration(n) || Node.isExportDeclaration(n)) return null;
  if (Node.isVariableStatement(n)) {
    const d =
      n.getDeclarations().find((v) => v.getStart() <= node.getStart() && node.getEnd() <= v.getEnd()) ??
      n.getDeclarations()[0];
    if (!d) return null;
    const name = d.getNameNode();
    if (!Node.isIdentifier(name)) return { id: `${file}#*`, ref: d };
    const member: string[] = [];
    const root = unwrap(d.getInitializer());
    if (root && Node.isObjectLiteralExpression(root) && root.getStart() <= node.getStart()) {
      for (let a: Node | undefined = node; a && a !== root; a = a.getParent()) {
        if (Node.isPropertyAssignment(a) || Node.isMethodDeclaration(a) || Node.isShorthandPropertyAssignment(a)) {
          const pn = propName(a);
          if (pn) member.unshift(pn);
        }
      }
    }
    return { id: `${file}#${d.getName()}`, ref: name, member: member.length ? member : undefined };
  }
  if (
    Node.isFunctionDeclaration(n) ||
    Node.isClassDeclaration(n) ||
    Node.isInterfaceDeclaration(n) ||
    Node.isTypeAliasDeclaration(n) ||
    Node.isEnumDeclaration(n)
  ) {
    const name = n.getName();
    const ref = n.getNameNode() ?? n.getFirstChildByKind(SyntaxKind.DefaultKeyword) ?? n;
    return { id: `${file}#${name ?? "default"}`, ref };
  }
  if (Node.isExportAssignment(n))
    return { id: `${file}#default`, ref: n.getFirstChildByKind(SyntaxKind.DefaultKeyword) ?? n };
  return { id: `${file}#*`, ref: n };
}

/** Head-side line ranges a diff touches, per file (`git diff -U0`). */
interface Hunks {
  head: [number, number][];
  base: [number, number][];
  /** Head ranges of hunks that only insert lines. */
  insertOnly: [number, number][];
}

function hunks(cwd: string, base: string, head: string, path: string): Hunks {
  const out: Hunks = { head: [], base: [], insertOnly: [] };
  for (const m of sh(cwd, ["diff", "-U0", "-M", base, head, "--", path]).matchAll(
    /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm,
  )) {
    const [bs, bn, hs, hn] = [Number(m[1]), Number(m[2] ?? 1), Number(m[3]), Number(m[4] ?? 1)];
    out.head.push(hn === 0 ? [hs, hs] : [hs, hs + hn - 1]);
    if (bn === 0) out.insertOnly.push([hs, hs + hn - 1]);
    if (bn > 0) out.base.push([bs, bs + bn - 1]);
  }
  return out;
}

const overlaps = (s: Node, ranges: [number, number][]) =>
  ranges.some(([a, b]) => s.getStartLineNumber() <= b && s.getEndLineNumber() >= a);

// ---------------------------------------------------------------- rubric (docs/plan/gate-v1.md)
// A component or route is affected when a chain of real uses links it to a part of a declaration the PR changed:
//  - adding to a data shape (object literal, interface, type) affects no existing user;
//  - in an object literal only the changed members count: `queryKeys.a.x` users are not affected by `queryKeys.b`;
//  - translation objects are read by string key at runtime (`t("ns.key")`): a modified or removed key affects the
//    code that looks that key up, not everything that mentions the `Messages` type.

const unwrap = (n: Node | undefined): Node | undefined => {
  while (n && (Node.isAsExpression(n) || Node.isSatisfiesExpression(n) || Node.isParenthesizedExpression(n)))
    n = n.getExpression();
  return n;
};

const propName = (p: Node) =>
  "getName" in p && typeof p.getName === "function" ? String(p.getName()).replace(/^['"]|['"]$/g, "") : null;

const related = (a: string[], b: string[]) => a.slice(0, Math.min(a.length, b.length)).every((x, i) => x === b[i]);

/** `X.a.b` → ["a", "b"] for the identifier X. */
function accessPath(id: Node): string[] {
  const out: string[] = [];
  let n: Node = id;
  for (let p = n.getParent(); p; p = n.getParent()) {
    if (Node.isPropertyAccessExpression(p) && p.getExpression() === n) out.push(p.getName());
    else if (Node.isElementAccessExpression(p) && p.getExpression() === n) {
      const arg = p.getArgumentExpression();
      if (!arg || !Node.isStringLiteral(arg)) break;
      out.push(arg.getLiteralText());
    } else break;
    n = p;
  }
  return out;
}

const MESSAGES = /(^|\/)(messages|locales?|i18n|translations)\//;

const printer = ts.createPrinter({ removeComments: true });
/** Text of a node with formatting, comments, semicolons and trailing commas normalized away. */
export function normalized(n: Node): string {
  return printer
    .printNode(ts.EmitHint.Unspecified, n.compilerNode, n.getSourceFile().compilerNode)
    .replace(/,(\s*[)\]}>])/g, "$1")
    .replace(/\s+/g, " ")
    .replace(/'/g, '"');
}

function memberNode(obj: Node, path: string[]): Node | undefined {
  let cur: Node | undefined = obj;
  for (const name of path) {
    if (!cur || !Node.isObjectLiteralExpression(cur)) return undefined;
    const p: Node | undefined = cur.getProperties().find((x) => propName(x) === name);
    if (!p) return undefined;
    cur = Node.isPropertyAssignment(p) ? unwrap(p.getInitializer()) : p;
  }
  return cur;
}

interface SeedChange {
  /** Nothing an existing user can see changed: additions to a data shape. */
  additive: boolean;
  /** New declaration: whoever uses it is new code of the same PR. */
  added?: boolean;
  /** Changed (modified or removed) member paths of an object literal, when the change stays inside members. */
  members?: string[][];
}

function seedChange(decl: Node, baseDecl: Node | undefined, h: Hunks, existed: boolean): SeedChange {
  if (!existed) return { additive: false, added: true };
  // Reformatting or editing comments changes nothing a user of the declaration can see.
  if (baseDecl && normalized(decl) === normalized(baseDecl)) return { additive: true };
  const insertsOnly = h.head
    .filter(([a, b]) => decl.getStartLineNumber() <= b && decl.getEndLineNumber() >= a)
    .every((r) => h.insertOnly.some(([a, b]) => a === r[0] && b === r[1]));
  const shape =
    Node.isInterfaceDeclaration(decl) ||
    Node.isTypeAliasDeclaration(decl) ||
    (Node.isVariableDeclaration(decl) && Node.isObjectLiteralExpression(unwrap(decl.getInitializer())));
  if (!shape || !baseDecl) return { additive: false };
  if (insertsOnly) return { additive: true };
  if (!Node.isVariableDeclaration(decl) || !Node.isVariableDeclaration(baseDecl)) return { additive: false };
  const obj = unwrap(decl.getInitializer())!;
  const baseObj = unwrap(baseDecl.getInitializer());
  if (!baseObj || !Node.isObjectLiteralExpression(baseObj) || !Node.isObjectLiteralExpression(obj))
    return { additive: false };
  // Anything besides named members (type annotation, spreads, computed keys) changed: the whole object changed.
  const outside = (d: Node, o: Node) =>
    [
      Node.isVariableDeclaration(d) && d.getTypeNode() ? normalized(d.getTypeNode()!) : "",
      ...(Node.isObjectLiteralExpression(o)
        ? o
            .getProperties()
            .filter((p) => !propName(p))
            .map(normalized)
        : []),
    ].join("|");
  if (outside(decl, obj) !== outside(baseDecl, baseObj)) return { additive: false };
  const members: string[][] = [];
  const walk = (a: Node, b: Node, path: string[]) => {
    if (!Node.isObjectLiteralExpression(a) || !Node.isObjectLiteralExpression(b)) return;
    const names = new Set([...a.getProperties(), ...b.getProperties()].map(propName).filter((n): n is string => !!n));
    for (const n of names) {
      const x = memberNode(a, [n]);
      const y = memberNode(b, [n]);
      if (!y) continue; // added member: no existing user
      if (!x) {
        members.push([...path, n]); // removed
        continue;
      }
      if (normalized(x) === normalized(y)) continue;
      if (Node.isObjectLiteralExpression(x) && Node.isObjectLiteralExpression(y)) walk(x, y, [...path, n]);
      else members.push([...path, n]);
    }
  };
  walk(obj, baseObj, []);
  return members.length ? { additive: false, members } : { additive: true };
}

interface OracleResult {
  seeds: Set<string>;
  affected: Map<string, string[]>;
  files: Set<string>;
}

function runOracle(o: {
  root: string;
  treeDir: string;
  gitRoot: string;
  prefix: string;
  base: string;
  head: string;
  changed: { path: string; gitPath: string; status: string }[];
}): OracleResult {
  const ws = usedWorkspacePackages(o.root, o.treeDir);
  // Point workspace imports at the exported tree, not at the working tree behind node_modules symlinks.
  const paths: Record<string, string[]> = {};
  for (const w of ws) {
    if (w.sourceEntry) paths[w.name] = [w.sourceEntry];
    paths[`${w.name}/*`] = [join(w.dir, "*"), join(w.dir, "src", "*")];
  }
  const config = ["tsconfig.json", "jsconfig.json"].map((f) => join(o.root, f)).find(existsSync);
  const project = config
    ? new Project({ tsConfigFilePath: config, compilerOptions: { allowJs: true } })
    : new Project({ compilerOptions: { allowJs: true, jsx: ts.JsxEmit.Preserve } });
  if (!config) project.addSourceFilesAtPaths(join(o.root, "src/**/*.{ts,tsx,js,jsx}"));
  const merged = { ...(project.getCompilerOptions().paths ?? {}), ...paths };
  project.compilerOptions.set({ paths: merged, baseUrl: project.getCompilerOptions().baseUrl ?? o.root });
  for (const w of ws) project.addSourceFilesAtPaths(join(w.dir, "src/**/*.{ts,tsx}"));
  project.resolveSourceFileDependencies();
  const ls = project.getLanguageService();
  const inScope = (sf: SourceFile) => !sf.getFilePath().includes("/node_modules/");

  const seeds = new Map<string, Decl>();
  const change = new Map<string, SeedChange>();
  const i18n: { ns: string; members: string[][] }[] = [];
  const removed: { name: string; file: string }[] = [];
  for (const f of o.changed) {
    if (!SOURCE.test(f.path)) continue;
    const h = hunks(o.gitRoot, o.base, o.head, f.gitPath);
    const baseSf =
      f.status === "added"
        ? undefined
        : project.createSourceFile(`/__base__/${f.path}`, sh(o.gitRoot, ["show", `${o.base}:${f.gitPath}`]), {
            overwrite: true,
          });
    const baseDecl = (name: string) =>
      baseSf?.getVariableDeclaration(name) ??
      baseSf?.getInterface(name) ??
      baseSf?.getTypeAlias(name) ??
      baseSf?.getFunction(name) ??
      baseSf?.getClass(name) ??
      baseSf?.getEnum(name);
    // Names the base revision declares (same naming as owner()): anything else in head is new.
    const baseNames = new Set(
      (baseSf?.getStatements() ?? []).flatMap((x) => {
        const d = owner(x.getFirstDescendant() ?? x, o.root);
        return d ? [d.id.slice(d.id.lastIndexOf("#") + 1)] : [];
      }),
    );
    if (f.status !== "deleted") {
      const sf = project.getSourceFile(join(o.root, f.path));
      if (sf)
        for (const s of sf.getStatements()) {
          if (Node.isImportDeclaration(s) || !overlaps(s, h.head)) continue;
          const d = owner(s.getFirstDescendant() ?? s, o.root);
          if (!d) continue;
          seeds.set(d.id, d);
          const name = d.id.slice(d.id.lastIndexOf("#") + 1);
          const decl = Node.isVariableStatement(s) ? sf.getVariableDeclaration(name) : s;
          if (!decl) continue;
          const c = seedChange(decl, baseDecl(name), h, baseNames.has(name));
          change.set(d.id, c);
          if (MESSAGES.test(f.path) && Node.isVariableDeclaration(decl) && !c.additive)
            i18n.push({ ns: name, members: c.members ?? [[]] });
        }
    }
    if (baseSf) project.removeSourceFile(baseSf);
    // Declarations that exist only on the base side: their former users are found by name.
    if (f.status !== "added" && h.base.length) {
      const before = sh(o.gitRoot, ["show", `${o.base}:${f.gitPath}`]);
      const tmp = project.createSourceFile(`/__base__/${f.path}`, before, { overwrite: true });
      for (const s of tmp.getStatements()) {
        if (!overlaps(s, h.base)) continue;
        const names = Node.isVariableStatement(s)
          ? s.getDeclarations().map((d) => d.getName())
          : "getName" in s && typeof s.getName === "function"
            ? [(s.getName() as string | undefined) ?? ""]
            : [];
        const headFile = project.getSourceFile(join(o.root, f.path));
        for (const n of names)
          if (
            n &&
            !headFile?.getStatements().some((x) => owner(x.getFirstDescendant() ?? x, o.root)?.id.endsWith(`#${n}`))
          )
            removed.push({ name: n, file: f.path });
      }
      project.removeSourceFile(tmp);
    }
  }

  const affected = new Map<string, string[]>();
  // Filter of a queued propagation: undefined = every reference; otherwise only references reading these members.
  type Item = { d: Decl; path: string[]; members?: string[][] };
  const queue: Item[] = [];
  for (const d of seeds.values()) {
    const c = change.get(d.id);
    if (c?.additive || c?.added) continue; // nothing an existing user can see
    queue.push({ d, path: [d.id], members: c?.members });
  }
  // What of each declaration is known to be affected: "whole", or member paths.
  const reached = new Map<string, "whole" | string[][]>();
  for (const d of seeds.values()) reached.set(d.id, change.get(d.id)?.members ?? "whole");
  const visit = (node: Node, path: string[]) => {
    const d = owner(node, o.root);
    if (!d || d.id === path[path.length - 1]) return;
    const prev = reached.get(d.id);
    if (prev === "whole") return;
    if (d.member && prev?.some((m) => related(m, d.member!))) return;
    reached.set(d.id, d.member ? [...(prev ?? []), d.member] : "whole");
    if (!seeds.has(d.id) && !affected.has(d.id)) affected.set(d.id, [...path, d.id]);
    queue.push({ d, path: [...path, d.id], members: d.member ? [d.member] : undefined });
  };
  for (const r of removed) {
    const stem = r.file.replace(SOURCE, "").replace(/\/index$/, "");
    for (const sf of project.getSourceFiles()) {
      if (!inScope(sf) || sf.getFilePath().startsWith("/__base__/")) continue;
      const imports = sf.getImportDeclarations().some(
        (i) =>
          i.getNamedImports().some((n) => n.getName() === r.name) &&
          stem.endsWith(
            i
              .getModuleSpecifierValue()
              .replace(/^[@~]\//, "")
              .replace(/^\.+\//, ""),
          ),
      );
      if (!imports) continue;
      for (const id of sf.getDescendantsOfKind(SyntaxKind.Identifier))
        if (id.getText() === r.name && !id.getFirstAncestorByKind(SyntaxKind.ImportDeclaration))
          visit(id, [`${r.file}#${r.name}`]);
    }
  }
  // Translation lookups: `useTranslations("ns")` / `getTranslations("ns")` plus `t("key")` in the same file.
  if (i18n.length)
    for (const sf of project.getSourceFiles()) {
      const file = relTo(o.root, sf.getFilePath());
      if (!inScope(sf) || MESSAGES.test(file) || file.startsWith("..")) continue;
      const literals = sf.getDescendantsOfKind(SyntaxKind.CallExpression).flatMap((c) => {
        const a = c.getArguments()[0];
        if (a && (Node.isStringLiteral(a) || Node.isNoSubstitutionTemplateLiteral(a)))
          return [{ c, text: a.getLiteralText() }];
        // A computed key matches by its static prefix; with no prefix it says nothing.
        if (a && Node.isTemplateExpression(a) && a.getHead().getLiteralText())
          return [{ c, text: a.getHead().getLiteralText() + "*" }];
        return [];
      });
      const namespaces = literals.filter((l) => /(use|get)Translations$/.test(l.c.getExpression().getText()));
      if (!namespaces.length) continue; // shortcut: a translator passed in as a prop is not followed
      for (const l of literals) {
        if (namespaces.includes(l)) continue;
        const keys = namespaces.map((n) => `${n.text}.${l.text}`);
        const hit = keys.some((k) =>
          i18n.some((x) =>
            x.members.some((m) => {
              const full = [x.ns, ...m].join(".");
              return k.endsWith("*")
                ? full.startsWith(k.slice(0, -1)) || k.slice(0, -1).startsWith(full)
                : related(k.split("."), full.split("."));
            }),
          ),
        );
        if (hit) visit(l.c, [`i18n:${l.text}`]);
      }
    }

  for (let item = queue.shift(); item; item = queue.shift()) {
    if (item.path.length > 12) continue; // same depth bound as the engine
    if (MESSAGES.test(item.d.id) && seeds.has(item.d.id) && item.path.length === 1) continue; // read by key, handled above
    // Module-level code (`'use client'`, side effects) has no references of its own: users come in through the
    // file's named exports, which are declarations of their own.
    const r = item.d.ref;
    if (!Node.isIdentifier(r) && r.getKind() !== SyntaxKind.DefaultKeyword) continue;
    let refs: Node[] = [];
    try {
      refs = ls.findReferencesAsNodes(r);
    } catch {
      continue; // e.g. a `*` owner with nothing referable
    }
    for (const ref of refs) {
      if (!inScope(ref.getSourceFile())) continue;
      if (item.members && !item.members.some((m) => related(accessPath(ref), m))) continue;
      visit(ref, item.path);
    }
  }
  const files = new Set([...seeds.keys(), ...affected.keys()].map((id) => id.slice(0, id.lastIndexOf("#"))));
  return { seeds: new Set(seeds.keys()), affected, files };
}

// ---------------------------------------------------------------- per commit

function routesTouched(routes: Route[], files: Set<string>): Set<string> {
  const out = new Set<string>();
  for (const r of routes) if (files.has(r.filePath)) out.add(`${r.path} ${r.filePath}`);
  for (const r of routes)
    if ((r.kind === "layout" || r.kind === "template") && files.has(r.filePath)) {
      // By folder: route groups share the URL `/`, but a group's layout wraps only its own folder.
      const dir = r.filePath.slice(0, r.filePath.lastIndexOf("/") + 1);
      for (const c of routes) if (c.filePath.startsWith(dir)) out.add(`${c.path} ${c.filePath}`);
    }
  return out;
}

const DYNAMIC = /\bimport\(\s*[^'"`\s)]|\brequire\(\s*[^'"`\s)]/;

async function pilotCommit(name: string, projectPath: string, commit: string): Promise<Sheet> {
  const gitRoot = realpathSync(sh(projectPath, ["rev-parse", "--show-toplevel"]).trim());
  const prefix = relTo(gitRoot, realpathSync(projectPath));
  const base = sh(gitRoot, ["rev-parse", `${commit}^`]).trim();
  const subject = sh(gitRoot, ["log", "-1", "--format=%s", commit]).trim();
  const sheet: Sheet = {
    project: name,
    commit: commit.slice(0, 10),
    subject,
    files: 0,
    labeler: null,
    metrics: {
      coldMs: 0,
      warmMs: 0,
      rssPeakMB: 0,
      indexedFiles: 0,
      changedFilesMissing: [],
      changedFilesExtra: [],
      findings: 0,
      findingsWithoutEvidence: 0,
      unsupportedConstructs: 0,
      unsupportedNotInLimits: [],
    },
    items: [],
  };
  const cacheDir = mkdtempSync(join(tmpdir(), "dipro-pilot-cache-"));
  let result: AnalysisResult;
  try {
    result = await analyze({ projectPath, base, head: commit, cacheDir });
    const warm = await analyze({ projectPath, base, head: commit, cacheDir });
    sheet.metrics.coldMs = result.stats.durationMs;
    sheet.metrics.warmMs = warm.stats.durationMs;
    sheet.metrics.rssPeakMB = Math.max(result.stats.rssPeakMB ?? 0, warm.stats.rssPeakMB ?? 0);
    sheet.metrics.indexedFiles = result.stats.files;
  } catch (e) {
    sheet.crash = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    return sheet;
  } finally {
    rmSync(cacheDir, { recursive: true, force: true });
  }

  // Changed-file detection: what git reports inside the analyzed scope vs what the tool listed.
  const toGit = (p: string) => (prefix ? posix.normalize(posix.join(prefix, p)) : p);
  const wsDirs = usedWorkspacePackages(projectPath, gitRoot).map((w) => relTo(gitRoot, w.dir) + "/");
  const expected = sh(gitRoot, ["diff", "--name-only", "-M", base, commit])
    .split("\n")
    .filter((p) => p && (!prefix || p.startsWith(prefix + "/") || wsDirs.some((d) => p.startsWith(d))));
  const listed = new Set(result.changedFiles.map((f) => toGit(f.path)));
  sheet.metrics.changedFilesMissing = expected.filter((p) => !listed.has(p));
  sheet.metrics.changedFilesExtra = [...listed].filter((p) => !expected.includes(p));
  sheet.files = expected.length;

  sheet.metrics.findings = result.impactFindings.length;
  sheet.metrics.findingsWithoutEvidence = result.impactFindings.filter(
    (f) => f.evidence.length !== f.dependencyPath.length - 1 || f.evidence.some((e) => !e.filePath || !(e.line >= 1)),
  ).length;

  const tree = await new GitRepository(gitRoot).exportTree(commit);
  try {
    const treeDir = realpathSync(tree.dir);
    const root = join(treeDir, prefix);
    for (const level of new Set([prefix, ""])) {
      const src = join(gitRoot, level, "node_modules");
      const dst = join(treeDir, level, "node_modules");
      if (existsSync(src) && existsSync(join(treeDir, level)) && !existsSync(dst)) symlinkSync(src, dst, "dir");
    }

    // Unsupported constructs in the impact zone must show up in the limits (no silent gaps).
    const zone = new Set([
      ...result.changedFiles.map((f) => f.path),
      ...result.impactFindings.map((f) => f.affectedFile),
    ]);
    for (const file of zone) {
      const abs = join(root, file);
      if (!SOURCE.test(file) || !existsSync(abs)) continue;
      if (!DYNAMIC.test(readFileSync(abs, "utf8"))) continue;
      sheet.metrics.unsupportedConstructs++;
      if (!result.limits.some((l) => l.filePath === file)) sheet.metrics.unsupportedNotInLimits.push(file);
    }

    const changed = result.changedFiles.map((f) => ({ path: f.path, gitPath: toGit(f.path), status: f.status }));
    const oracle = runOracle({ root, treeDir, gitRoot, prefix, base, head: commit, changed });

    // Components: classify with the engine's symbol kinds (the same rule for both sides).
    const graph = await loadGraph({ projectPath, ref: commit, cacheDir: false });
    const kind = new Map(graph.symbols.map((s) => [s.id, s.kind]));
    const isComponent = (id: string) => kind.get(id) === "component";
    const toolComp = new Set(
      result.impactFindings.filter((f) => f.affectedKind === "component").map((f) => f.affectedSymbolId),
    );
    const oracleComp = new Set([...oracle.affected.keys()].filter((id) => isComponent(id) && !oracle.seeds.has(id)));
    // A component the PR edits itself is "changed", not "impacted", on both sides.
    const changedIds = new Set([...result.changedSymbols.map((c) => c.symbolId), ...oracle.seeds]);
    for (const id of new Set([...toolComp, ...oracleComp])) {
      if (changedIds.has(id)) continue;
      const t = toolComp.has(id);
      const or = oracleComp.has(id);
      sheet.items.push({
        key: `component:${id}`,
        kind: "component",
        tool: t,
        oracle: or,
        truth: t && or ? true : null,
        oraclePath: oracle.affected.get(id),
      });
    }
    const routes = detectRoutes(graph.symbols.filter((s) => s.kind === "module").map((s) => s.filePath));
    const toolRoutes = new Set(result.affectedRoutes.map((r) => `${r.path} ${r.filePath}`));
    const oracleRoutes = routesTouched(routes, oracle.files);
    for (const key of new Set([...toolRoutes, ...oracleRoutes])) {
      const t = toolRoutes.has(key);
      const or = oracleRoutes.has(key);
      const file = key.slice(key.indexOf(" ") + 1);
      const via = [...oracle.affected].find(([id]) => id.startsWith(file + "#"))?.[1];
      sheet.items.push({
        key: `route:${key}`,
        kind: "route",
        tool: t,
        oracle: or,
        truth: t && or ? true : null,
        oraclePath: via,
      });
    }
    sheet.items.sort((a, b) => a.key.localeCompare(b.key));
  } catch (e) {
    sheet.crash = `oracle: ${e instanceof Error ? e.message : String(e)}`;
  } finally {
    await tree.cleanup();
  }
  return sheet;
}

// ---------------------------------------------------------------- main

if (import.meta.url === `file://${process.argv[1]}`) {
  const corpusPath = process.argv[2];
  if (!corpusPath) throw new Error("usage: pilot <corpus.json>");
  const corpus = JSON.parse(readFileSync(corpusPath, "utf8")) as { name: string; path: string; commits: string[] }[];
  const outDir = join(import.meta.dirname, "..", "pilot", "sheets");
  mkdirSync(outDir, { recursive: true });
  for (const p of corpus)
    for (const c of p.commits) {
      const file = join(outDir, `${p.name}-${c.slice(0, 7)}.json`);
      if (existsSync(file)) {
        // Keep reviewer labels: only rerun when asked.
        if (!process.env.PILOT_RERUN) continue;
      }
      const t = Date.now();
      const sheet = await pilotCommit(p.name, p.path, c);
      if (existsSync(file)) {
        const old = JSON.parse(readFileSync(file, "utf8")) as Sheet;
        const prev = new Map(old.items.map((i) => [i.key, i]));
        for (const i of sheet.items) {
          const o = prev.get(i.key);
          if (o && i.truth === null && o.truth !== null) Object.assign(i, { truth: o.truth, note: o.note });
        }
        sheet.labeler = old.labeler;
      }
      writeFileSync(file, JSON.stringify(sheet, null, 2) + "\n");
      const open = sheet.items.filter((i) => i.truth === null).length;
      console.log(
        `${p.name} ${c.slice(0, 7)} ${sheet.crash ? "CRASH " + sheet.crash : `items=${sheet.items.length} toReview=${open} cold=${sheet.metrics.coldMs}ms warm=${sheet.metrics.warmMs}ms`} (${Date.now() - t}ms)`,
      );
    }
}

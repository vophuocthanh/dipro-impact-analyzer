import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { matchesAny } from "../project/config.ts";
import { detectState } from "./state.ts";
import {
  Node,
  Project,
  SyntaxKind,
  ts,
  type ArrowFunction,
  type ClassDeclaration,
  type FunctionExpression,
  type Identifier,
  type ObjectLiteralExpression,
  type SourceFile,
  type Symbol as MorphSymbol,
} from "ts-morph";
import type {
  AnalysisLimit,
  ApiCall,
  DiproConfig,
  CodeSymbol,
  DependencyEdge,
  DependencyKind,
  MiddlewareInfo,
  StateStore,
  SymbolKind,
} from "@dipro/domain";

/** Bump whenever extraction output changes: invalidates cached indexes. */
export const ANALYZER_VERSION = "0.5.4";
export const IGNORED_DIRS = ["node_modules", "dist", "build", ".next", "out", "coverage", ".turbo", ".vercel"];
const SOURCE_GLOB = "**/*.{ts,tsx,js,jsx,mts,cts,mjs,cjs}";
const GENERATED = /(\.min\.(js|mjs|cjs)$|\.generated\.|\.gen\.(ts|js)$|(^|\/)__generated__\/|(^|\/)generated\/)/;
const ASSET =
  /\.(css|scss|sass|less|styl|svg|png|jpe?g|gif|webp|avif|ico|bmp|json|md|mdx|txt|html|wasm|woff2?|ttf|otf|eot|mp3|mp4|webm|wav|glsl|graphql|gql|ya?ml)$/i;

export interface CodeIndex {
  symbols: Map<string, CodeSymbol>;
  edges: DependencyEdge[];
  files: string[];
  limits: AnalysisLimit[];
  middleware: MiddlewareInfo[];
  /** compilerOptions.paths resolved to project-relative targets, for matching unresolved imports. */
  aliases: { prefix: string; targets: string[] }[];
  /** HTTP requests found in analyzable files (handlers are matched later, in the pipeline). */
  apiCalls: ApiCall[];
  /** M04.6 shared state and its readers / writers. */
  state: StateStore[];
}

export interface IndexOptions {
  maxFileBytes?: number;
  /** Called between files; throw to cancel (abort signal or deadline). */
  checkpoint?: () => void;
  config?: DiproConfig;
  /**
   * Monorepo packages (absolute dirs inside the tree being indexed). Their source is analyzed too, with ids
   * relative to the project (`../../packages/ui/src/button.tsx`), and imports of them are pointed at `src/`.
   */
  workspace?: { name: string; dir: string; sourceEntry?: string }[];
}

const hash = (s: string) => createHash("sha1").update(s).digest("hex");
const norm = (s: string) => s.replace(/\s+/g, " ").trim();
const printer = ts.createPrinter({ removeComments: true });
/**
 * Text of a node with layout removed: whitespace, comments, semicolons and trailing commas. Reformatting a file
 * (or editing a comment) must not read as a code change.
 */
const printed = (node: Node) =>
  printer.printNode(ts.EmitHint.Unspecified, node.compilerNode, node.getSourceFile().compilerNode);
/** What is hashed: see `tokensOf`. */
const canon = (node: Node) => tokensOf(node.compilerNode, node.getSourceFile().compilerNode);
/** Readable one-line text for a declaration shown as a signature (types, interfaces, enums). */
const display = (node: Node) => norm(sameQuotes(printed(node)).replace(/,(\s*[)\]}>])/g, "$1"));
const CLOSERS = new Set([")", "]", "}", ">"]);
/**
 * The code as a token sequence read from the syntax tree, so JSX text, regexes and templates are never mistaken for
 * comments or layout. Dropped: comments, whitespace between tokens, trailing commas, optional semicolons (each
 * statement and member ends with one instead). Strings compare by value, JSX text by what React renders.
 */
function tokensOf(root: ts.Node, sf: ts.SourceFile): string {
  const K = ts.SyntaxKind;
  const out: string[] = [];
  const visit = (n: ts.Node, parent?: ts.Node) => {
    if (n.kind >= K.FirstJSDocNode && n.kind <= K.LastJSDocNode) return;
    if (ts.isEmptyStatement(n) && parent?.kind === K.SyntaxList) return; // `;[1].map()` style, not a loop body
    if (ts.isJsxExpression(n) && !n.expression) return; // `{/* comment */}`
    if (ts.isJsxText(n)) {
      const text = renderedJsxText(n.text);
      if (text) out.push(JSON.stringify(text));
      return;
    }
    const member = ts.isTypeElement(n) || ts.isClassElement(n);
    if (ts.isStringLiteral(n)) out.push(JSON.stringify(n.text));
    else if (n.kind === K.SemicolonToken) {
      if (parent && ts.isForStatement(parent)) out.push(";");
    } else {
      const children = n.getChildren(sf);
      if (!children.length) {
        const tok = n.getText(sf);
        if (CLOSERS.has(tok) && out.at(-1) === ",") out.pop();
        if (tok) out.push(tok);
      }
      for (const c of children) visit(c, n);
    }
    if (member && out.at(-1) === ",") out.pop(); // `{ a: string, b: string }` type members
    if (ts.isStatement(n) || member) out.push(";");
  };
  visit(root);
  return out.join(" ");
}
/** JSX whitespace rule: line breaks and the indentation around them vanish, other spaces are rendered. */
function renderedJsxText(text: string): string {
  const lines = text.split(/\r?\n/);
  return lines
    .map((l, i) => {
      const start = i ? l.trimStart() : l;
      return i < lines.length - 1 ? start.trimEnd() : start;
    })
    .filter(Boolean)
    .join(" ");
}
const scanner = ts.createScanner(ts.ScriptTarget.Latest, false);
/** `'a'` and `"a"` are the same string: rewrite every string literal by its value. */
function sameQuotes(text: string): string {
  scanner.setText(text);
  let out = "";
  for (let t = scanner.scan(); t !== ts.SyntaxKind.EndOfFileToken; t = scanner.scan())
    out += t === ts.SyntaxKind.StringLiteral ? JSON.stringify(scanner.getTokenValue()) : scanner.getTokenText();
  return out;
}
/** Shape entry of one member: separators (`;` / `,`) are layout, not shape. */
const member = (s: string) => norm(s).replace(/[;,]$/, "");
export const moduleId = (file: string) => `${file}#*`;

/** Top-level declarations, members of classes / exported object literals, plus a `#*` module symbol. */
export function extractSymbols(sf: SourceFile, relPath: string, owners?: Map<ts.Node, string>): CodeSymbol[] {
  const byId = new Map<string, CodeSymbol>();
  const isJsxFile = /\.(t|j)sx$/.test(relPath);
  const localExports = new Set<string>();
  for (const ed of sf.getExportDeclarations()) {
    if (!ed.getModuleSpecifier()) for (const s of ed.getNamedExports()) localExports.add(s.getNameNode().getText());
  }
  const moduleText: string[] = [];

  const add = (
    node: Node,
    name: string,
    kind: SymbolKind,
    exported: boolean,
    signature?: string,
    hashText?: string,
    shape?: string[],
  ) => {
    const id = `${relPath}#${name}`;
    owners?.set(node.compilerNode, id);
    const existing = byId.get(id);
    if (existing) {
      // Overloads / declaration merging: one symbol spanning all declarations.
      existing.startLine = Math.min(existing.startLine, node.getStartLineNumber());
      existing.endLine = Math.max(existing.endLine, node.getEndLineNumber());
      existing.contentHash = hash(existing.contentHash + (hashText === undefined ? canon(node) : norm(hashText)));
      if (signature) existing.signature = existing.signature ? `${existing.signature} | ${signature}` : signature;
      return;
    }
    byId.set(id, {
      id,
      name,
      kind,
      filePath: relPath,
      startLine: node.getStartLineNumber(),
      endLine: node.getEndLineNumber(),
      exported: exported || localExports.has(name.split(".")[0]!),
      signature,
      shape,
      contentHash: hash(hashText === undefined ? canon(node) : norm(hashText)),
    });
  };

  const fnKind = (name: string, node: Node): SymbolKind => {
    if (/^use[A-Z0-9]/.test(name)) return "hook";
    if (/^[A-Z]/.test(name) && (isJsxFile || hasJsx(node))) return "component";
    return "function";
  };

  const addClass = (cls: ClassDeclaration, name: string, exported: boolean) => {
    const memberSigs: string[] = [];
    for (const m of cls.getMembers()) {
      const mName = Node.isConstructorDeclaration(m) ? "constructor" : (m as { getName?: () => string }).getName?.();
      if (!mName) continue;
      const isFn =
        Node.isMethodDeclaration(m) ||
        Node.isConstructorDeclaration(m) ||
        Node.isGetAccessorDeclaration(m) ||
        Node.isSetAccessorDeclaration(m);
      const sig = isFn
        ? headerOf(m, (m as { getBody?: () => Node | undefined }).getBody?.())
        : Node.isPropertyDeclaration(m)
          ? norm(m.getTypeNode()?.getText() ?? "")
          : undefined;
      memberSigs.push(`${mName}:${isFn ? "fn" : "value"}`);
      add(m, `${name}.${mName}`, isFn ? "method" : "property", exported, sig);
    }
    const heritage = cls.getHeritageClauses().map((h) => h.getText());
    const decorators = cls.getDecorators().map((d) => d.getText());
    // Class signature = its shape (member names and kinds). Member signatures and bodies live on member symbols,
    // so changing one member doesn't touch users of the others.
    const shape = norm([...decorators, ...heritage, ...memberSigs].join(" "));
    add(cls, name, /^[A-Z]/.test(name) && hasJsx(cls) ? "component" : "class", exported, shape, shape);
  };

  const addObjectMembers = (obj: ObjectLiteralExpression, name: string, exported: boolean): string[] => {
    const shape: string[] = [];
    for (const p of obj.getProperties()) {
      if (Node.isSpreadAssignment(p)) {
        shape.push(p.getText());
        continue;
      }
      const nameNode = p.getNameNode();
      if (!Node.isIdentifier(nameNode) && !Node.isStringLiteral(nameNode)) {
        shape.push(p.getText()); // computed key: part of the object's own hash
        continue;
      }
      const mName = Node.isStringLiteral(nameNode) ? nameNode.getLiteralValue() : nameNode.getText();
      const fn = Node.isMethodDeclaration(p)
        ? p
        : Node.isPropertyAssignment(p)
          ? functionOf(p.getInitializer())
          : undefined;
      const nested = Node.isPropertyAssignment(p) ? objectOf(p.getInitializer()) : undefined;
      if (nested) {
        // `queryKeys.vocabulary.list`: adding a key to a nested group is an extension of that group only.
        const inner = addObjectMembers(nested, `${name}.${mName}`, exported);
        const text = inner.join(" ");
        add(p, `${name}.${mName}`, "property", exported, text, text, inner);
        shape.push(`${mName}:object`);
        continue;
      }
      const sig = fn ? headerOf(fn, fn.getBody()) : undefined;
      // The parent's shape lists names and kinds only: a member's own signature change stays on that member.
      shape.push(`${mName}:${fn ? "fn" : "value"}`);
      add(p, `${name}.${mName}`, fn ? (/^use[A-Z0-9]/.test(mName) ? "hook" : "method") : "property", exported, sig);
    }
    return shape.map(norm);
  };

  for (const stmt of sf.getStatements()) {
    if (Node.isFunctionDeclaration(stmt)) {
      const name = stmt.getName() ?? "default";
      add(stmt, name, fnKind(name, stmt), stmt.isExported(), headerOf(stmt, stmt.getBody()));
    } else if (Node.isClassDeclaration(stmt)) {
      addClass(stmt, stmt.getName() ?? "default", stmt.isExported());
    } else if (Node.isInterfaceDeclaration(stmt)) {
      const shape = [
        ...stmt.getTypeParameters().map((t) => `<${norm(t.getText())}>`),
        ...stmt.getHeritageClauses().map((h) => norm(h.getText())),
        ...stmt.getMembers().flatMap((m) => shapeEntries(m)),
      ];
      add(stmt, stmt.getName(), "interface", stmt.isExported(), display(stmt), undefined, shape);
    } else if (Node.isTypeAliasDeclaration(stmt)) {
      const typeNode = stmt.getTypeNode();
      const shape =
        typeNode && Node.isTypeLiteral(typeNode)
          ? [
              ...stmt.getTypeParameters().map((t) => `<${norm(t.getText())}>`),
              ...typeNode.getMembers().flatMap((m) => shapeEntries(m)),
            ]
          : undefined;
      add(stmt, stmt.getName(), "type", stmt.isExported(), display(stmt), undefined, shape);
    } else if (Node.isEnumDeclaration(stmt)) {
      add(stmt, stmt.getName(), "enum", stmt.isExported(), display(stmt));
    } else if (Node.isVariableStatement(stmt)) {
      for (const decl of stmt.getDeclarations()) {
        const nameNode = decl.getNameNode();
        if (!Node.isIdentifier(nameNode)) {
          moduleText.push(canon(decl)); // destructuring: tracked as module-level code
          continue;
        }
        const name = nameNode.getText();
        const init = decl.getInitializer();
        const fn = functionOf(init);
        const obj = objectOf(init);
        const typeText = decl.getTypeNode() ? norm(decl.getTypeNode()!.getText()) : "";
        if (fn) add(decl, name, fnKind(name, decl), stmt.isExported(), headerOf(fn, fn.getBody()));
        else if (obj) {
          const shape = [...(typeText ? [`: ${typeText}`] : []), ...addObjectMembers(obj, name, stmt.isExported())];
          const text = shape.join(" ");
          add(decl, name, "variable", stmt.isExported(), text, text, shape);
        } else add(decl, name, "variable", stmt.isExported(), typeText || undefined);
      }
    } else if (Node.isExportAssignment(stmt)) {
      const expr = stmt.getExpression();
      const inner = Node.isIdentifier(expr)
        ? expr
        : Node.isCallExpression(expr)
          ? expr.getArguments().find((a) => Node.isIdentifier(a))
          : undefined;
      const kind: SymbolKind = functionOf(expr)
        ? fnKind("default", stmt)
        : inner && /^[A-Z]/.test(inner.getText()) && isJsxFile
          ? "component"
          : "variable";
      add(stmt, "default", kind, true);
    } else {
      moduleText.push(canon(stmt));
    }
  }

  const id = moduleId(relPath);
  owners?.set(sf.compilerNode, id);
  byId.set(id, {
    id,
    name: "*",
    kind: "module",
    filePath: relPath,
    startLine: 1,
    endLine: sf.getEndLineNumber(),
    exported: false,
    contentHash: hash(norm(moduleText.join("\n"))),
  });
  return [...byId.values()];
}

function hasJsx(node: Node): boolean {
  return !!node.getFirstDescendant(
    (d) => Node.isJsxElement(d) || Node.isJsxSelfClosingElement(d) || Node.isJsxFragment(d),
  );
}

const unwrap = (n: Node | undefined): Node | undefined =>
  n && (Node.isAsExpression(n) || Node.isSatisfiesExpression(n) || Node.isParenthesizedExpression(n))
    ? unwrap(n.getExpression())
    : n;

/** Arrow/function expression, also when wrapped: memo(() => ...), forwardRef(function X() {...}). */
function functionOf(init: Node | undefined): ArrowFunction | FunctionExpression | undefined {
  const n = unwrap(init);
  if (!n) return undefined;
  if (Node.isArrowFunction(n) || Node.isFunctionExpression(n)) return n;
  if (Node.isCallExpression(n)) return n.getArguments().map(functionOf).find(Boolean);
  return undefined;
}

function objectOf(init: Node | undefined): ObjectLiteralExpression | undefined {
  const n = unwrap(init);
  return n && Node.isObjectLiteralExpression(n) ? n : undefined;
}

/** Shape entries of a type member; a nested `{ ... }` type contributes one entry per nested member. */
function shapeEntries(m: Node, prefix = ""): string[] {
  const type = Node.isPropertySignature(m) ? m.getTypeNode() : undefined;
  if (type && Node.isTypeLiteral(type) && Node.isPropertySignature(m)) {
    const head = `${prefix}${m.getName()}${m.hasQuestionToken() ? "?" : ""}.`;
    return [`${head}{}`, ...type.getMembers().flatMap((x) => shapeEntries(x, head))];
  }
  return [prefix + member(m.getText())];
}

function headerOf(node: Node, body: Node | undefined): string {
  const text = node.getText();
  const header = body ? text.slice(0, body.getStart() - node.getStart()) : text;
  return (
    sameQuotes(norm(header.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "")))
      .replace(/[;,](\s*[)\]}>])/g, "$1")
      // Space next to brackets and separators is layout: a formatter wrapping parameters over lines changes nothing.
      .replace(/\s*([()[\]{}<>,;:])\s*/g, "$1")
      .replace(/\s+/g, " ")
      .trim()
  );
}

let scratch: Project | undefined;

/** Parse a single file's text in isolation (used for the base revision of changed files). Syntax only. */
export function extractSymbolsFromText(relPath: string, text: string): CodeSymbol[] {
  // One shared in-memory project: creating a Project per file dominated symbol_diff time.
  scratch ??= new Project({
    useInMemoryFileSystem: true,
    compilerOptions: { allowJs: true, jsx: ts.JsxEmit.Preserve },
  });
  const sf = scratch.createSourceFile(relPath, text, { overwrite: true });
  try {
    return extractSymbols(sf, relPath);
  } finally {
    scratch.removeSourceFile(sf);
  }
}

/** tsconfig.json, else jsconfig.json; a solution-style tsconfig (`files: []` + references) uses its app reference. */
function findConfig(root: string, limits: AnalysisLimit[]): string | undefined {
  for (const name of ["tsconfig.json", "jsconfig.json"]) {
    const path = join(root, name);
    if (!existsSync(path)) continue;
    const { config, error } = ts.readConfigFile(path, ts.sys.readFile);
    if (error || !config) {
      limits.push({ kind: "config", filePath: name, detail: "unreadable config, using defaults" });
      return undefined;
    }
    const refs: { path: string }[] = config.references ?? [];
    if (Array.isArray(config.files) && config.files.length === 0 && refs.length) {
      const pick = refs.find((r) => /app/.test(r.path)) ?? refs[0]!;
      const refPath = join(root, pick.path.endsWith(".json") ? pick.path : join(pick.path, "tsconfig.json"));
      if (existsSync(refPath)) return refPath;
    }
    return path;
  }
  return undefined;
}

const DEFAULT_OPTIONS: ts.CompilerOptions = { allowJs: true, jsx: ts.JsxEmit.Preserve };

/** Load the project rooted at `root` (a checkout or exported tree) and build the symbol dependency index. */
export function buildIndex(root: string, opts: IndexOptions = {}): CodeIndex {
  const maxFileBytes = opts.maxFileBytes ?? 1_000_000;
  const limits: AnalysisLimit[] = [];
  const configPath = findConfig(root, limits);
  let project: Project;
  try {
    project = configPath
      ? new Project({ tsConfigFilePath: configPath, compilerOptions: { allowJs: true } })
      : new Project({ compilerOptions: DEFAULT_OPTIONS });
  } catch (e) {
    limits.push({ kind: "config", filePath: relative(root, configPath ?? root), detail: String(e).split("\n")[0]! });
    project = new Project({ compilerOptions: DEFAULT_OPTIONS });
  }
  project.addSourceFilesAtPaths([join(root, SOURCE_GLOB), ...IGNORED_DIRS.map((d) => `!${join(root, "**", d, "**")}`)]);

  // Point workspace packages at their source: their `exports` often name build output (`dist/*.d.ts`).
  const workspace = opts.workspace ?? [];
  const wsPaths: Record<string, string[]> = {};
  for (const w of workspace)
    if (w.sourceEntry) {
      wsPaths[w.name] = [w.sourceEntry];
      wsPaths[`${w.name}/*`] = [join(w.dir, "src", "*")];
    }
  if (Object.keys(wsPaths).length) {
    project.compilerOptions.set({ paths: { ...project.getCompilerOptions().paths, ...wsPaths } });
    project.resolveSourceFileDependencies(); // pull in the package files the project imports
  }
  const wsDirs = workspace.map((w) => relative(root, w.dir).split(sep).join("/") + "/");

  const rel = (sf: SourceFile) => relative(root, sf.getFilePath()).split(sep).join("/");
  const config = opts.config;
  const inRoot = (sf: SourceFile) => {
    const r = rel(sf);
    if (sf.isDeclarationFile() || r.split("/").some((p) => IGNORED_DIRS.includes(p))) return false;
    if (r.startsWith("..")) return wsDirs.some((d) => r.startsWith(d));
    if (config && matchesAny(r, config.ignore)) return false;
    if (config?.sourceDirs.length && !matchesAny(r, [...config.sourceDirs, ...config.testDirs])) return false;
    return true;
  };

  // Skipped files stay in the program (types still resolve) but get no symbols or edges.
  const analyzable = new Set<SourceFile>();
  for (const sf of project.getSourceFiles()) {
    if (!inRoot(sf)) continue;
    const r = rel(sf);
    if (GENERATED.test(r))
      limits.push({ kind: "generated-skipped", filePath: r, detail: "generated or minified file" });
    else if (sf.getFullText().length > maxFileBytes)
      limits.push({ kind: "file-too-large", filePath: r, detail: `larger than ${maxFileBytes} bytes` });
    else analyzable.add(sf);
  }
  const files = [...analyzable];
  const inProject = (sf: SourceFile) => analyzable.has(sf);

  const options = project.getCompilerOptions();
  const aliasBase = options.baseUrl ?? (configPath ? dirname(configPath) : root);
  const aliases = Object.entries(options.paths ?? {}).map(([key, targets]) => ({
    prefix: key.replace(/\*$/, ""),
    targets: targets.map((t) =>
      relative(root, join(aliasBase, t.replace(/\*$/, "")))
        .split(sep)
        .join("/"),
    ),
  }));
  for (const w of workspace) aliases.push({ prefix: w.name, targets: [relative(root, w.dir).split(sep).join("/")] });
  const looksLocal = (spec: string) =>
    !ASSET.test(spec.split("?")[0]!) &&
    (spec.startsWith(".") || spec.startsWith("/") || aliases.some((a) => a.prefix && spec.startsWith(a.prefix)));
  // An import that lands on a workspace package's declaration file: its source was not found.
  const buildOutput = (target: SourceFile) =>
    target.isDeclarationFile() && wsDirs.some((d) => rel(target).startsWith(d));
  const apiCalls: ApiCall[] = [];
  const sites: (HttpSite & { call: Node; file: string })[] = [];
  const calls: { call: Node; file: string }[] = [];

  const owners = new Map<ts.Node, string>();
  const symbols = new Map<string, CodeSymbol>();
  for (const sf of files) {
    opts.checkpoint?.();
    try {
      for (const s of extractSymbols(sf, rel(sf), owners)) symbols.set(s.id, s);
    } catch (e) {
      if (isCancellation(e)) throw e;
      limits.push({ kind: "parse-error", filePath: rel(sf), detail: String(e).split("\n")[0]! });
    }
  }

  // Members (any depth) of each object symbol, built on first use: the symbol table is complete by then.
  let members: Map<string, string[]> | undefined;
  const membersOf = (id: string): string[] => {
    if (!members) {
      members = new Map();
      for (const sid of symbols.keys()) {
        const hash = sid.lastIndexOf("#");
        const name = sid.slice(hash + 1);
        for (let i = name.indexOf("."); i > 0; i = name.indexOf(".", i + 1)) {
          const parent = sid.slice(0, hash + 1) + name.slice(0, i);
          const list = members.get(parent);
          if (list) list.push(sid);
          else members.set(parent, [sid]);
        }
      }
    }
    return members.get(id) ?? [];
  };

  const ownerOf = (node: Node, file: string): string => {
    for (let n: Node | undefined = node; n; n = n.getParent()) {
      const id = owners.get(n.compilerNode);
      if (id) return id;
    }
    return moduleId(file);
  };

  const RANK: Record<DependencyKind, number> = {
    type_ref: 0,
    implements: 1,
    references: 2,
    imports: 3,
    calls: 4,
    renders: 4,
    uses_hook: 4,
    http: 4,
    state: 2,
  };
  const edges = new Map<string, DependencyEdge>();
  const addEdge = (e: DependencyEdge) => {
    if (e.from === e.to) return;
    // Per pair keep the strongest type-level edge and the strongest value-level edge: traversal treats them
    // differently (e.g. `makeUser(): User { return { name } }` both conforms to and reads User).
    const typeLevel = e.kind === "type_ref" || e.kind === "implements";
    const key = `${e.from}|${e.to}|${typeLevel ? "t" : "v"}`;
    const prev = edges.get(key);
    if (!prev || RANK[e.kind] > RANK[prev.kind]) edges.set(key, e);
  };

  const resolveModule = (spec: string, from: SourceFile) => {
    const resolved = ts.resolveModuleName(spec, from.getFilePath(), options, project.getModuleResolutionHost())
      .resolvedModule?.resolvedFileName;
    return resolved ? project.getSourceFile(resolved) : undefined;
  };

  for (const sf of files) {
    opts.checkpoint?.();
    const file = rel(sf);
    try {
      for (const imp of sf.getImportDeclarations()) {
        const spec = imp.getModuleSpecifierValue();
        const target = imp.getModuleSpecifierSourceFile();
        if (!target) {
          if (looksLocal(spec))
            limits.push({
              kind: "unresolved-import",
              filePath: file,
              line: imp.getStartLineNumber(),
              detail: spec,
              specifier: spec,
            });
        } else if (buildOutput(target)) {
          limits.push({
            kind: "workspace-build-output",
            filePath: file,
            line: imp.getStartLineNumber(),
            detail: `${spec} resolves to ${rel(target)}; package source (src/index.*) not found`,
            specifier: spec,
          });
        } else if (inProject(target) && !imp.getImportClause()) {
          // Side-effect import: `import "./setup"`.
          addEdge({
            from: moduleId(file),
            to: moduleId(rel(target)),
            kind: "imports",
            confidence: 1,
            evidence: { filePath: file, line: imp.getStartLineNumber(), extractionMethod: "typechecker" },
          });
        }
      }

      for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
        const callee = call.getExpression();
        const site = httpCall(call);
        if (site) sites.push({ ...site, call, file });
        else calls.push({ call, file });
        const isImport = callee.getKind() === SyntaxKind.ImportKeyword;
        if (!isImport && !(Node.isIdentifier(callee) && callee.getText() === "require")) continue;
        const arg = call.getArguments()[0];
        const line = call.getStartLineNumber();
        const spec =
          arg && (Node.isStringLiteral(arg) || Node.isNoSubstitutionTemplateLiteral(arg))
            ? arg.getLiteralValue()
            : undefined;
        if (spec === undefined) {
          limits.push({ kind: "dynamic-import", filePath: file, line, detail: `non-literal ${arg?.getText() ?? "?"}` });
          continue;
        }
        const target = resolveModule(spec, sf);
        if (!target) {
          if (looksLocal(spec))
            limits.push({ kind: "unresolved-import", filePath: file, line, detail: spec, specifier: spec });
          continue;
        }
        if (!inProject(target)) continue;
        const defaultDecl = target.getDefaultExportSymbol()?.getDeclarations()[0];
        addEdge({
          from: ownerOf(call, file),
          to: defaultDecl ? ownerOf(defaultDecl, rel(target)) : moduleId(rel(target)),
          kind: "imports",
          confidence: 0.8, // module resolved; which of its exports get used is not known
          evidence: { filePath: file, line, extractionMethod: "dynamic-import" },
        });
      }

      for (const id of sf.getDescendantsOfKind(SyntaxKind.Identifier)) {
        if (id.getFirstAncestor((a) => Node.isImportDeclaration(a) || Node.isExportDeclaration(a))) continue;
        const target = resolveIdentifier(id, inProject, rel);
        if (!target) continue;
        const to = target.decl ? ownerOf(target.decl, target.file) : `${target.file}#${target.name}`;
        const from = ownerOf(id, file);
        const memberOf = (n: Identifier) => {
          const t = resolveIdentifier(n, inProject, rel);
          return t?.decl ? ownerOf(t.decl, t.file) : undefined;
        };
        const p = id.getParent();
        if (Node.isPropertyAccessExpression(p) && p.getExpression() === id && symbols.has(`${to}.${p.getName()}`)) {
          // `P.x` reads the member `P.x`, not P as a whole. When P is typed (`P: Metadata`) the checker resolves
          // `x` to the type's property: link the member of the literal by name instead.
          const member = `${to}.${p.getName()}`;
          if (memberOf(p.getNameNode()) !== member)
            addEdge({
              from,
              to: member,
              kind: edgeKind(p.getNameNode(), symbols.get(member)?.kind === "hook"),
              confidence: 0.9,
              evidence: { filePath: file, line: id.getStartLineNumber(), extractionMethod: "member-name" },
            });
          continue;
        }
        if (usesOnlyMembers(id, to, memberOf)) continue;
        // `new C().m()`: the instance never escapes, so this code depends on `C.m` (its own edge), not on all of C.
        const created = Node.isNewExpression(p) && p.getExpression() === id ? p.getParent() : undefined;
        if (
          created &&
          Node.isPropertyAccessExpression(created) &&
          memberOf(created.getNameNode()) === `${to}.${created.getName()}`
        )
          continue;
        if (p && (Node.isSpreadAssignment(p) || Node.isSpreadElement(p) || Node.isJsxSpreadAttribute(p)))
          // `{ ...P }` copies every member: a change to any of them reaches this code.
          for (const m of membersOf(to))
            addEdge({
              from,
              to: m,
              kind: "references",
              confidence: 1,
              evidence: { filePath: file, line: id.getStartLineNumber(), extractionMethod: "typechecker" },
            });
        const toKind = symbols.get(to)?.kind;
        addEdge({
          from,
          to,
          kind: edgeKind(id, toKind === "hook"),
          confidence: target.decl ? 1 : 0.7,
          evidence: {
            filePath: file,
            line: id.getStartLineNumber(),
            extractionMethod: target.decl ? "typechecker" : "module-fallback",
          },
        });
      }
    } catch (e) {
      if (isCancellation(e)) throw e;
      limits.push({ kind: "parse-error", filePath: file, detail: String(e).split("\n")[0]! });
    }
  }

  // A nested group contains its members: `P.og` changes when `P.og.image` does, so readers of `P.og` are reached.
  // Not applied to a top-level object: its readers link to the members they read (see usesOnlyMembers).
  for (const sym of symbols.values()) {
    const parent = sym.id.slice(0, sym.id.lastIndexOf("."));
    if (sym.name.split(".").length < 3 || !symbols.has(parent)) continue;
    addEdge({
      from: parent,
      to: sym.id,
      kind: "references",
      confidence: 1,
      evidence: { filePath: sym.filePath, line: sym.startLine, extractionMethod: "typechecker" },
    });
  }

  let state: StateStore[] = [];
  try {
    const found = detectState(files, {
      file: rel,
      ownerOf,
      declOf: (id) => {
        if (!Node.isIdentifier(id)) return undefined;
        const t = resolveIdentifier(id, inProject, rel);
        return t?.decl;
      },
      libraryOf: (id) =>
        id
          .getSymbol()
          ?.getDeclarations()[0]
          ?.getFirstAncestorByKind(SyntaxKind.ImportDeclaration)
          ?.getModuleSpecifierValue(),
    });
    state = found.stores;
    for (const e of found.edges) addEdge(e);
  } catch (e) {
    if (isCancellation(e)) throw e;
    limits.push({ kind: "parse-error", filePath: ".", detail: `state detection: ${String(e).split("\n")[0]}` });
  }

  for (const s of traceHttpWrappers(sites, calls)) {
    const { url, baseDropped } = urlPattern(s.urlNode);
    apiCalls.push({
      client: s.client,
      method: s.method,
      url,
      baseDropped: baseDropped || s.baseDropped,
      symbolId: ownerOf(s.call, s.file),
      filePath: s.file,
      line: s.call.getStartLineNumber(),
    });
  }

  return {
    symbols,
    edges: [...edges.values()],
    files: files.map(rel),
    limits,
    middleware: findMiddleware(files, rel),
    aliases,
    apiCalls,
    state,
  };
}

const HTTP_METHODS = new Set(["get", "post", "put", "patch", "delete", "head", "options"]);

/** Library that declares `node`'s symbol: `fetch` from the DOM/Node libs, methods of axios / ky (instances too). */
function clientOf(node: Node): ApiCall["client"] | undefined {
  let sym = node.getSymbol();
  if (sym?.isAlias()) sym = sym.getAliasedSymbol() ?? sym;
  const file = sym?.getDeclarations()[0]?.getSourceFile().getFilePath() ?? "";
  if (/\/node_modules\/axios\//.test(file)) return "axios";
  if (/\/node_modules\/ky\//.test(file)) return "ky";
  if (node.getText() === "fetch" && /\/(typescript\/lib\/lib\.[\w.]*d\.ts|@types\/node\/|undici)/.test(file))
    return "fetch";
  return undefined;
}

interface HttpSite {
  client: ApiCall["client"];
  method: string;
  /** Argument holding the method when it is not a literal (`fetch(url, { method })`). */
  methodNode?: Node;
  urlNode?: Node;
  /** The URL is built from more than the forwarded value (base URL, query): host unknown. */
  baseDropped: boolean;
}

/** `fetch(url, { method })`, `axios.get(url)`, `api.post(url)` (axios/ky instance), `ky.get(url)`. */
function httpCall(call: Node): HttpSite | undefined {
  if (!Node.isCallExpression(call)) return undefined;
  const callee = call.getExpression();
  const [urlNode, optsArg] = call.getArguments();
  if (Node.isIdentifier(callee) && callee.getText() === "fetch") {
    if (clientOf(callee) !== "fetch") return undefined;
    const opts = unwrap(optsArg);
    const m = opts && Node.isObjectLiteralExpression(opts) ? opts.getProperty("method") : undefined;
    if (!m) return { client: "fetch", method: "GET", urlNode, baseDropped: false };
    const mv = Node.isPropertyAssignment(m)
      ? unwrap(m.getInitializer())
      : Node.isShorthandPropertyAssignment(m)
        ? m.getNameNode()
        : undefined;
    if (mv && Node.isStringLiteral(mv))
      return { client: "fetch", method: mv.getLiteralValue().toUpperCase(), urlNode, baseDropped: false };
    return { client: "fetch", method: "UNKNOWN", methodNode: mv, urlNode, baseDropped: false };
  }
  if (!Node.isPropertyAccessExpression(callee) || !HTTP_METHODS.has(callee.getName())) return undefined;
  const client = clientOf(callee.getNameNode());
  if (client !== "axios" && client !== "ky") return undefined;
  return { client, method: callee.getName().toUpperCase(), urlNode, baseDropped: false };
}

type Fn = Node; // function-like declaration or arrow / function expression
const isFn = (n: Node) =>
  Node.isFunctionDeclaration(n) ||
  Node.isMethodDeclaration(n) ||
  Node.isArrowFunction(n) ||
  Node.isFunctionExpression(n);

/** The function a call invokes, when it is declared in source: `request(...)`, `httpClient.get(...)`. */
function calleeFunction(call: Node): Fn | undefined {
  if (!Node.isCallExpression(call)) return undefined;
  const e = call.getExpression();
  const nameNode = Node.isPropertyAccessExpression(e) ? e.getNameNode() : Node.isIdentifier(e) ? e : undefined;
  let sym = nameNode?.getSymbol();
  if (sym?.isAlias()) sym = sym.getAliasedSymbol() ?? sym;
  const decl = sym?.getDeclarations()[0];
  if (!decl || decl.getSourceFile().isDeclarationFile()) return undefined;
  if (isFn(decl)) return decl;
  const init =
    Node.isVariableDeclaration(decl) || Node.isPropertyAssignment(decl) ? unwrap(decl.getInitializer()) : undefined;
  return init && isFn(init) ? init : undefined;
}

/** Index of `fn`'s parameter that `expr` is, or is built from (template part, `a + b`, call argument). */
function paramSource(expr: Node | undefined, fn: Fn, depth = 0): { index: number; whole: boolean } | undefined {
  const n = unwrap(expr);
  if (!n || depth > 3 || !Node.isFunctionLikeDeclaration(fn)) return undefined;
  if (Node.isIdentifier(n)) {
    const parent = n.getParent();
    // `{ method }`: the shorthand's own symbol is the property; the value is the variable it names.
    const sym = Node.isShorthandPropertyAssignment(parent) ? parent.getValueSymbol() : n.getSymbol();
    const decl = sym?.getDeclarations()[0];
    const index = fn.getParameters().findIndex((p) => p === decl);
    if (index >= 0) return { index, whole: true };
    // `const url = build(path)` inside the function.
    if (decl && Node.isVariableDeclaration(decl) && decl.getFirstAncestor((a) => a === fn)) {
      const r = paramSource(decl.getInitializer(), fn, depth + 1);
      return r && { index: r.index, whole: false };
    }
    return undefined;
  }
  // Only a value that starts the path forwards it: `${base}${path}` does, `/api/users/${id}` is an endpoint.
  const isPathText = (t: string) => t.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, "").replace(/\//g, "") !== "";
  if (Node.isTemplateExpression(n)) {
    let text = n.getHead().getLiteralText();
    for (const sp of n.getTemplateSpans()) {
      const r = paramSource(sp.getExpression(), fn, depth + 1);
      if (r) return isPathText(text) ? undefined : { index: r.index, whole: false };
      text += sp.getLiteral().getLiteralText();
    }
    return undefined;
  }
  if (Node.isBinaryExpression(n)) {
    const left = unwrap(n.getLeft());
    const r = paramSource(n.getRight(), fn, depth + 1);
    if (r && left && Node.isStringLiteral(left) && isPathText(left.getLiteralValue())) return undefined;
    const l = paramSource(left, fn, depth + 1);
    return (l ?? r) && { index: (l ?? r)!.index, whole: false };
  }
  if (Node.isCallExpression(n))
    for (const a of n.getArguments()) {
      const r = paramSource(a, fn, depth + 1);
      if (r) return { index: r.index, whole: false };
    }
  return undefined;
}

/**
 * House HTTP wrappers (`httpClient.get(path)` → `request("GET", path)` → `fetch(buildUrl(path))`): a function whose
 * HTTP call takes its URL from one of its parameters forwards that parameter; the request is reported where the
 * URL is finally given, with the method from a literal argument or the wrapper. Wrapper-internal calls are dropped.
 */
function traceHttpWrappers<T extends { call: Node; file: string }>(
  direct: (HttpSite & T)[],
  calls: T[],
): (HttpSite & T)[] {
  type Fwd = {
    client: ApiCall["client"];
    urlParam: number;
    methodParam?: number;
    method: string;
    baseDropped: boolean;
  };
  const forwarders = new Map<ts.Node, Fwd>();
  const out: (HttpSite & T)[] = [];
  const settle = (site: HttpSite & T) => {
    const fn = site.call.getFirstAncestor(isFn);
    const url = fn && paramSource(site.urlNode, fn);
    if (!fn || !url) return void out.push(site);
    const m = site.methodNode ? paramSource(site.methodNode, fn) : undefined;
    forwarders.set(fn.compilerNode, {
      client: site.client,
      urlParam: url.index,
      methodParam: m?.whole ? m.index : undefined,
      method: site.method,
      baseDropped: site.baseDropped || !url.whole,
    });
  };
  direct.forEach(settle);
  const pending = calls.map((c) => ({ ...c, fn: calleeFunction(c.call) })).filter((c) => c.fn);
  for (let round = 0, grew = true; grew && round < 5; round++) {
    grew = false;
    for (let i = pending.length - 1; i >= 0; i--) {
      const c = pending[i]!;
      const fwd = forwarders.get(c.fn!.compilerNode);
      if (!fwd || !Node.isCallExpression(c.call)) continue;
      pending.splice(i, 1);
      const args = c.call.getArguments();
      const mArg = fwd.methodParam === undefined ? undefined : unwrap(args[fwd.methodParam]);
      const literal = mArg && Node.isStringLiteral(mArg) ? mArg.getLiteralValue().toUpperCase() : undefined;
      const before = forwarders.size;
      settle({
        ...c,
        client: fwd.client,
        method: fwd.methodParam === undefined ? fwd.method : (literal ?? "UNKNOWN"),
        methodNode: literal ? undefined : mArg,
        urlNode: args[fwd.urlParam],
        baseDropped: fwd.baseDropped,
      });
      if (forwarders.size > before) grew = true;
    }
  }
  return out;
}

/**
 * Normalized path of a URL argument: literals as is; in templates each `${x}` becomes `:x`, and a leading
 * `${base}` or an absolute origin is dropped (host unknown). Query and hash are removed. Anything else → null.
 */
export function urlPattern(arg: Node | undefined): { url: string | null; baseDropped: boolean } {
  const n = unwrap(arg);
  let text: string | undefined;
  let baseDropped = false;
  if (n && (Node.isStringLiteral(n) || Node.isNoSubstitutionTemplateLiteral(n))) text = n.getLiteralValue();
  else if (n && Node.isTemplateExpression(n)) {
    const spans = n.getTemplateSpans();
    text = n.getHead().getLiteralText();
    spans.forEach((span, i) => {
      const e = span.getExpression();
      if (i === 0 && text === "") baseDropped = true;
      else {
        const name = Node.isIdentifier(e) ? e.getText() : Node.isPropertyAccessExpression(e) ? e.getName() : "param";
        text += `:${name}`;
      }
      text += span.getLiteral().getLiteralText();
    });
  } else if (n && Node.isIdentifier(n)) {
    const decl = n.getSymbol()?.getDeclarations()[0];
    const isConst =
      decl && Node.isVariableDeclaration(decl) && decl.getVariableStatement()?.getDeclarationKind() === "const";
    const init = isConst ? decl.getInitializer() : undefined;
    if (init && (Node.isStringLiteral(init) || Node.isNoSubstitutionTemplateLiteral(init)))
      text = init.getLiteralValue();
  }
  if (text === undefined) return { url: null, baseDropped: false };
  const origin = /^[a-z][a-z0-9+.-]*:\/\/[^/]*/i.exec(text);
  if (origin) {
    text = text.slice(origin[0].length);
    baseDropped = true;
  }
  text = text.split(/[?#]/)[0]!;
  return { url: text.startsWith("/") ? text : `/${text}`, baseDropped };
}

const isCancellation = (e: unknown) => e instanceof Error && (e.name === "AbortError" || e.name === "TimeoutError");

/** How the identifier uses its target. */
function edgeKind(id: Identifier, targetIsHook: boolean): DependencyKind {
  if (isTypePosition(id)) return isConformingPosition(id) ? "implements" : "type_ref";
  const p = id.getParent();
  // `a.b.c()` — the call/JSX applies to the whole access expression, whose name is this identifier.
  const n = p && Node.isPropertyAccessExpression(p) && p.getNameNode() === id ? p : id;
  const parent = n.getParent();
  if (
    parent &&
    (Node.isJsxOpeningElement(parent) || Node.isJsxSelfClosingElement(parent) || Node.isJsxClosingElement(parent)) &&
    parent.getTagNameNode() === n
  )
    return "renders";
  if (parent && (Node.isCallExpression(parent) || Node.isNewExpression(parent)) && parent.getExpression() === n)
    return targetIsHook ? "uses_hook" : "calls";
  return "references";
}

/**
 * `const { a, b } = P` where every name is a member of P: the code uses those members, which get their own
 * edges, not `P` as a whole.
 */
function usesOnlyMembers(id: Identifier, to: string, memberOf: (n: Identifier) => string | undefined): boolean {
  const p = id.getParent();
  if (Node.isVariableDeclaration(p) && p.getInitializer() === id) {
    const pattern = p.getNameNode();
    if (!Node.isObjectBindingPattern(pattern)) return false;
    const els = pattern.getElements();
    return (
      els.length > 0 &&
      els.every((e) => {
        if (e.getDotDotDotToken()) return false;
        const n = e.getPropertyNameNode() ?? e.getNameNode();
        return Node.isIdentifier(n) && !!memberOf(n)?.startsWith(`${to}.`);
      })
    );
  }
  return false;
}

function isTypePosition(id: Node): boolean {
  return !!id.getFirstAncestor((a) => {
    if (!Node.isTypeNode(a)) return false;
    // `class X extends Base` is a runtime dependency; `implements` / interface `extends` are types.
    if (Node.isExpressionWithTypeArguments(a)) {
      const clause = a.getParentIfKind(SyntaxKind.HeritageClause);
      return !(
        clause &&
        clause.getToken() === SyntaxKind.ExtendsKeyword &&
        Node.isClassDeclaration(clause.getParent())
      );
    }
    return true;
  });
}

/** A type the consumer's own value must satisfy: adding required members to it breaks the consumer. */
function isConformingPosition(id: Node): boolean {
  let outer: Node | undefined;
  for (let a = id.getParent(); a && (Node.isTypeNode(a) || Node.isQualifiedName(a)); a = a.getParent()) outer = a;
  const holder = outer?.getParent();
  if (!outer || !holder) return false;
  // `class X implements T` conforms; `interface X extends T` just inherits the shape (stays a type_ref chain).
  if (Node.isExpressionWithTypeArguments(outer))
    return Node.isHeritageClause(holder) && holder.getToken() === SyntaxKind.ImplementsKeyword;
  if (Node.isVariableDeclaration(holder)) {
    const init = unwrap(holder.getInitializer());
    if (!init || holder.getTypeNode() !== outer) return false;
    // `Record<K, T> = { en, vi }`: T sits inside a generic and the values are existing references, each
    // checked against T where it is declared. Only a literal that spells out T's members has to conform here.
    const nested = id.getParent() !== outer;
    return !(nested && composesReferences(init));
  }
  if (Node.isSatisfiesExpression(holder)) return true;
  if (Node.isFunctionLikeDeclaration(holder) || Node.isArrowFunction(holder))
    return holder.getReturnTypeNode?.() === outer;
  return false;
}

function composesReferences(init: Node): boolean {
  const parts = Node.isObjectLiteralExpression(init)
    ? init.getProperties().map((p) => (Node.isPropertyAssignment(p) ? unwrap(p.getInitializer()) : p))
    : Node.isArrayLiteralExpression(init)
      ? init.getElements().map(unwrap)
      : [init];
  return parts.every(
    (p) => !!p && (Node.isShorthandPropertyAssignment(p) || Node.isIdentifier(p) || Node.isPropertyAccessExpression(p)),
  );
}

type Target = { file: string; decl?: Node; name: string };

/** Resolves an identifier to the project declaration it refers to, following import aliases and barrels. */
function resolveIdentifier(
  id: Identifier,
  inProject: (sf: SourceFile) => boolean,
  rel: (sf: SourceFile) => string,
): Target | undefined {
  const parent = id.getParent();
  let sym: MorphSymbol | undefined;
  if (Node.isShorthandPropertyAssignment(parent) && parent.getNameNode() === id) {
    // `{ login }` — the identifier's own symbol is the property; we want the value it refers to.
    sym = parent.getValueSymbol();
  } else if (Node.isBindingElement(parent) && Node.isObjectBindingPattern(parent.getParent())) {
    // `const { login } = authService` — link to the property of the destructured value, not the local binding.
    // In `{ login: doLogin }` only `login` names the property; `doLogin` is the local binding.
    const propNode = parent.getPropertyNameNode() ?? parent.getNameNode();
    if (propNode !== id) return undefined;
    sym = parent.getParent().getType().getProperty(propNode.getText());
  } else {
    sym = id.getSymbol();
  }
  if (!sym) return undefined;
  let resolved = sym;
  if (sym.isAlias()) {
    const aliased = sym.getAliasedSymbol();
    if (aliased && aliased.getDeclarations().length) resolved = aliased;
    else {
      // Alias that no longer resolves (e.g. the export was removed): fall back to module + imported name.
      const spec = sym.getDeclarations()[0];
      const imp = spec?.getFirstAncestorByKind(SyntaxKind.ImportDeclaration);
      const targetFile = imp?.getModuleSpecifierSourceFile();
      if (!spec || !targetFile || !inProject(targetFile)) return undefined;
      const name = Node.isImportSpecifier(spec) ? spec.getName() : Node.isImportClause(spec) ? "default" : "*";
      return { file: rel(targetFile), name };
    }
  }
  const decl = resolved.getDeclarations()[0];
  if (!decl) return undefined;
  const sf = decl.getSourceFile();
  if (!inProject(sf)) return undefined;
  // Locals resolve to their own owner symbol and are dropped as self-edges.
  return { file: rel(sf), decl, name: resolved.getName() };
}

/** Next.js `middleware.ts` / `proxy.ts` (root or src/) and its `config.matcher`. */
function findMiddleware(files: SourceFile[], rel: (sf: SourceFile) => string): MiddlewareInfo[] {
  const out: MiddlewareInfo[] = [];
  for (const sf of files) {
    const r = rel(sf);
    if (!/^(src\/)?(middleware|proxy)\.(ts|js|mjs|tsx|jsx)$/.test(r)) continue;
    const config = sf.getVariableDeclaration("config")?.getInitializer();
    const matcher =
      config && Node.isObjectLiteralExpression(unwrap(config)!)
        ? (unwrap(config) as ObjectLiteralExpression).getProperty("matcher")
        : undefined;
    const value = matcher && Node.isPropertyAssignment(matcher) ? unwrap(matcher.getInitializer()) : undefined;
    const literals = (n: Node | undefined): string[] | null => {
      if (!n) return null;
      if (Node.isStringLiteral(n) || Node.isNoSubstitutionTemplateLiteral(n)) return [n.getLiteralValue()];
      if (Node.isArrayLiteralExpression(n)) {
        const parts = n.getElements().map((e) => {
          const el = unwrap(e);
          if (el && Node.isObjectLiteralExpression(el)) {
            const src = el.getProperty("source");
            return src && Node.isPropertyAssignment(src) ? literals(unwrap(src.getInitializer())) : null;
          }
          return literals(el);
        });
        return parts.some((p) => p === null) ? null : (parts.flat() as string[]);
      }
      return null; // computed matcher: assume it applies everywhere
    };
    out.push({ filePath: r, matchers: literals(value) });
  }
  return out;
}

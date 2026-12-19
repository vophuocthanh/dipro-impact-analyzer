import { Node, SyntaxKind, type CallExpression, type SourceFile } from "ts-morph";
import type { DependencyEdge, StateAccess, StateStore } from "@dipro/domain";

/**
 * M04.6 shared state: Redux Toolkit slices, Zustand stores, React contexts and TanStack Query keys.
 *
 * The TypeChecker links most of it already (a component calling `useStore` or `useAuth` has an edge to it). What
 * it cannot see is a read that reaches a writer through a runtime key:
 * - `useSelector((s: RootState) => s.user.name)` reads the slice mounted at `user`, not any symbol;
 * - `useContext(AuthContext)` reads what the nearest `<AuthContext.Provider value>` puts there;
 * - `useQuery({ queryKey: ["todos"] })` reads the cache entry that `invalidateQueries({ queryKey: ["todos"] })` resets.
 * Those become `state` edges (reader → writer, confidence < 1, `state-key` evidence).
 */
export interface StateContext {
  file: (sf: SourceFile) => string;
  ownerOf: (node: Node, file: string) => string;
  /** Declaration of the value an identifier names (aliases followed), when it is project code. */
  declOf: (id: Node) => Node | undefined;
  /** Module an identifier is imported from (to tell `create` of zustand from any other `create`). */
  libraryOf: (id: Node) => string | undefined;
}

const QUERY_READ = new Set([
  "useQuery",
  "useSuspenseQuery",
  "useInfiniteQuery",
  "useSuspenseInfiniteQuery",
  "queryOptions",
  "infiniteQueryOptions",
  "prefetchQuery",
  "prefetchInfiniteQuery",
  "fetchQuery",
  "fetchInfiniteQuery",
  "ensureQueryData",
]);
const QUERY_WRITE = new Set([
  "invalidateQueries",
  "refetchQueries",
  "resetQueries",
  "removeQueries",
  "setQueryData",
  "setQueriesData",
]);
const STATE_PARAM_TYPE = /\b(RootState|AppState|StoreState|ReduxState)\b/;

const calleeName = (call: CallExpression): string | undefined => {
  const c = call.getExpression();
  if (Node.isIdentifier(c)) return c.getText();
  if (Node.isPropertyAccessExpression(c)) return c.getName();
  return undefined;
};
const unwrap = (n: Node | undefined): Node | undefined =>
  n &&
  (Node.isAsExpression(n) ||
    Node.isSatisfiesExpression(n) ||
    Node.isParenthesizedExpression(n) ||
    Node.isNonNullExpression(n))
    ? unwrap(n.getExpression())
    : n;
const prop = (obj: Node | undefined, name: string): Node | undefined => {
  const o = unwrap(obj);
  if (!o || !Node.isObjectLiteralExpression(o)) return undefined;
  const p = o.getProperty(name);
  if (p && Node.isPropertyAssignment(p)) return p.getInitializer();
  if (p && Node.isShorthandPropertyAssignment(p)) return p.getNameNode();
  return undefined;
};

/** Query key as its literal leading parts. `open`: more parts follow that are not literals. */
export interface KeyParts {
  parts: string[];
  open: boolean;
}

export function detectState(files: SourceFile[], ctx: StateContext): { stores: StateStore[]; edges: DependencyEdge[] } {
  const stores = new Map<string, StateStore>();
  const edges: DependencyEdge[] = [];
  const access = (node: Node, file: string, fields?: string[]): StateAccess => ({
    symbolId: ctx.ownerOf(node, file),
    filePath: file,
    line: node.getStartLineNumber(),
    ...(fields?.length ? { fields } : {}),
  });
  const store = (id: string, init: () => StateStore) => {
    let s = stores.get(id);
    if (!s) stores.set(id, (s = init()));
    return s;
  };
  const stateEdge = (from: StateAccess, to: string, confidence: number) => {
    if (from.symbolId !== to)
      edges.push({
        from: from.symbolId,
        to,
        kind: "state",
        confidence,
        evidence: { filePath: from.filePath, line: from.line, extractionMethod: "state-key" },
      });
  };

  // Declarations first: slices, stores and contexts are found by the call that creates them.
  const slices = new Map<Node, string>(); // createSlice() call -> slice symbol
  const sliceByName = new Map<string, string>();
  const contexts = new Map<Node, string>(); // declaration of the context variable -> context symbol
  const zustand = new Map<Node, string>(); // declaration of the store variable -> store symbol
  for (const sf of files) {
    const file = ctx.file(sf);
    for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
      const name = calleeName(call);
      const decl = call.getFirstAncestorByKind(SyntaxKind.VariableDeclaration);
      if (!decl) continue;
      const owner = ctx.ownerOf(call, file);
      if (name === "createSlice") {
        const sliceName = prop(call.getArguments()[0], "name");
        const key = sliceName && Node.isStringLiteral(sliceName) ? sliceName.getLiteralValue() : decl.getName();
        slices.set(decl, owner);
        sliceByName.set(key, owner);
        store(`redux:${owner}`, () => ({
          id: `redux:${owner}`,
          kind: "redux_slice",
          name: key,
          symbolId: owner,
          filePath: file,
          line: call.getStartLineNumber(),
          readers: [],
          writers: [access(call, file)],
        }));
      } else if (name === "createContext") {
        contexts.set(decl, owner);
        store(`context:${owner}`, () => ({
          id: `context:${owner}`,
          kind: "react_context",
          name: decl.getName(),
          symbolId: owner,
          filePath: file,
          line: call.getStartLineNumber(),
          readers: [],
          writers: [],
        }));
      } else if (
        (name === "create" || name === "createStore") &&
        /^zustand(\/|$)/.test(ctx.libraryOf(call.getExpression()) ?? "")
      ) {
        zustand.set(decl, owner);
        store(`zustand:${owner}`, () => ({
          id: `zustand:${owner}`,
          kind: "zustand_store",
          name: decl.getName(),
          symbolId: owner,
          filePath: file,
          line: call.getStartLineNumber(),
          readers: [],
          writers: [access(call, file)],
        }));
      }
    }
  }

  // Store keys: `configureStore({ reducer: { user: userSlice.reducer } })`, `combineReducers({ user })`.
  const mounted = new Map<string, string>(sliceByName);
  const explicit = new Set<string>(); // keys read from configureStore / combineReducers, not from the slice name
  const sliceOf = (n: Node | undefined, depth = 0): string | undefined => {
    const e = unwrap(n);
    if (!e || depth > 5) return undefined;
    if (Node.isPropertyAccessExpression(e)) return sliceOf(e.getExpression(), depth + 1);
    if (!Node.isIdentifier(e)) return undefined;
    const d = ctx.declOf(e);
    if (!d) return undefined;
    if (slices.has(d)) return slices.get(d);
    if (Node.isVariableDeclaration(d)) return sliceOf(d.getInitializer(), depth + 1);
    if (Node.isExportAssignment(d)) return sliceOf(d.getExpression(), depth + 1);
    return undefined;
  };
  if (slices.size)
    for (const sf of files)
      for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
        const name = calleeName(call);
        const map =
          name === "configureStore"
            ? prop(call.getArguments()[0], "reducer")
            : name === "combineReducers"
              ? call.getArguments()[0]
              : undefined;
        const obj = unwrap(map);
        if (!obj || !Node.isObjectLiteralExpression(obj)) continue;
        for (const p of obj.getProperties()) {
          const value = Node.isPropertyAssignment(p)
            ? p.getInitializer()
            : Node.isShorthandPropertyAssignment(p)
              ? p.getNameNode()
              : undefined;
          const slice = sliceOf(value);
          if (slice && (Node.isPropertyAssignment(p) || Node.isShorthandPropertyAssignment(p))) {
            mounted.set(p.getName(), slice);
            explicit.add(p.getName());
          }
        }
      }

  const seen = new Set<Node>();
  const queryReads: { at: StateAccess; key: KeyParts }[] = [];
  const queryWrites: { at: StateAccess; key: KeyParts }[] = [];
  for (const sf of files) {
    const file = ctx.file(sf);
    for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
      const name = calleeName(call);
      const arg = call.getArguments()[0];
      if (!name) continue;

      // Redux readers: `useSelector((s) => s.user.x)`, `(state: RootState) => state.user.x` selectors.
      if (slices.size && /^use\w*Selector$/.test(name)) readSlices(arg, file);

      if (QUERY_READ.has(name)) {
        const key = keyParts(prop(arg, "queryKey"), ctx);
        if (key) queryReads.push({ at: access(call, file, [keyText(key)]), key });
      } else if (QUERY_WRITE.has(name) && Node.isPropertyAccessExpression(call.getExpression())) {
        const a = unwrap(arg);
        const key = keyParts(a && Node.isObjectLiteralExpression(a) ? prop(a, "queryKey") : a, ctx);
        if (key)
          queryWrites.push({ at: { ...access(call, file, [keyText(key)]), endLine: call.getEndLineNumber() }, key });
      }

      // Context readers: `useContext(Ctx)`, React 19 `use(Ctx)`.
      if ((name === "useContext" || name === "use") && arg && Node.isIdentifier(arg)) {
        const c = contextOf(arg);
        if (c) stores.get(`context:${c}`)!.readers.push(access(call, file));
      }
      // Zustand readers: `useStore((s) => s.count)`.
      const callee = call.getExpression();
      if (zustand.size && Node.isIdentifier(callee)) {
        const d = ctx.declOf(callee);
        const z = d && zustand.get(d);
        if (z) stores.get(`zustand:${z}`)!.readers.push(access(call, file, fieldsRead(arg)));
      }
    }
    if (slices.size)
      for (const fn of [
        ...sf.getDescendantsOfKind(SyntaxKind.ArrowFunction),
        ...sf.getDescendantsOfKind(SyntaxKind.FunctionExpression),
        ...sf.getDescendantsOfKind(SyntaxKind.FunctionDeclaration),
      ]) {
        const type = fn.getParameters()[0]?.getTypeNode()?.getText();
        if (type && STATE_PARAM_TYPE.test(type)) readSlices(fn, file);
      }

    // Context writers: `<Ctx.Provider value={...}>` and React 19 `<Ctx value={...}>`.
    if (contexts.size)
      for (const el of [
        ...sf.getDescendantsOfKind(SyntaxKind.JsxOpeningElement),
        ...sf.getDescendantsOfKind(SyntaxKind.JsxSelfClosingElement),
      ]) {
        if (!el.getAttribute("value")) continue;
        const tag = el.getTagNameNode();
        const base = Node.isPropertyAccessExpression(tag) && tag.getName() === "Provider" ? tag.getExpression() : tag;
        if (!Node.isIdentifier(base)) continue;
        const c = contextOf(base);
        if (!c) continue;
        const w = access(el, file);
        stores.get(`context:${c}`)!.writers.push(w);
        // The context carries what its providers put in: a provider's change reaches every reader.
        edges.push({
          from: c,
          to: w.symbolId,
          kind: "state",
          confidence: 0.8,
          evidence: { filePath: w.filePath, line: w.line, extractionMethod: "state-key" },
        });
      }
  }

  // Query cache: a reader depends on every writer whose key can address its entry.
  for (const r of queryReads) {
    const s = queryStore(r.key);
    s.readers.push(r.at);
  }
  for (const w of queryWrites) {
    queryStore(w.key).writers.push(w.at);
    for (const r of queryReads) {
      const m = keysMatch(w.key, r.key);
      if (m) stateEdge(r.at, w.at.symbolId, m);
    }
  }

  return { stores: [...stores.values()].filter((s) => s.readers.length || s.writers.length || s.symbolId), edges };

  function queryStore(key: KeyParts) {
    const root = key.parts[0]!;
    return store(`query:${root}`, () => ({
      id: `query:${root}`,
      kind: "query_key",
      name: root,
      filePath: "",
      line: 0,
      readers: [],
      writers: [],
    }));
  }

  function contextOf(id: Node): string | undefined {
    const d = ctx.declOf(id);
    return d && contexts.get(d);
  }

  /** `(s) => s.user.name` or `({ user }) => user.name`: slice mount keys read, with the field below each. */
  function readSlices(fn: Node | undefined, file: string) {
    const f = unwrap(fn);
    if (!f || !(Node.isArrowFunction(f) || Node.isFunctionExpression(f) || Node.isFunctionDeclaration(f))) return;
    if (seen.has(f)) return; // a typed selector passed inline to useSelector
    seen.add(f);
    const param = f.getParameters()[0]?.getNameNode();
    if (!param) return;
    const reads = new Map<string, { node: Node; fields: Set<string> }>();
    const hit = (key: string, node: Node, field?: string) => {
      if (!mounted.has(key)) return;
      const r = reads.get(key) ?? { node, fields: new Set<string>() };
      if (field) r.fields.add(field);
      reads.set(key, r);
    };
    if (Node.isIdentifier(param)) {
      const p = param.getText();
      for (const pa of f.getDescendantsOfKind(SyntaxKind.PropertyAccessExpression)) {
        const e = pa.getExpression();
        if (!Node.isIdentifier(e) || e.getText() !== p) continue;
        const up = pa.getParent();
        hit(
          pa.getName(),
          pa,
          Node.isPropertyAccessExpression(up) && up.getExpression() === pa ? up.getName() : undefined,
        );
      }
    } else if (Node.isObjectBindingPattern(param)) {
      for (const el of param.getElements()) hit((el.getPropertyNameNode() ?? el.getNameNode()).getText(), el);
    }
    for (const [key, r] of reads) {
      const slice = mounted.get(key)!;
      const at = access(
        r.node,
        file,
        [...r.fields].map((x) => `${key}.${x}`),
      );
      stores.get(`redux:${slice}`)!.readers.push(at);
      // Store key → slice by the slice's `name` is a convention when no configureStore mapping was found.
      stateEdge(at, slice, explicit.has(key) ? 0.9 : 0.8);
    }
  }
}

/** `(s) => s.count` → `["count"]`. */
function fieldsRead(fn: Node | undefined): string[] | undefined {
  const f = unwrap(fn);
  if (!f || !(Node.isArrowFunction(f) || Node.isFunctionExpression(f))) return undefined;
  const p = f.getParameters()[0]?.getNameNode();
  if (!p || !Node.isIdentifier(p)) return undefined;
  const out = new Set<string>();
  for (const pa of f.getDescendantsOfKind(SyntaxKind.PropertyAccessExpression)) {
    const e = pa.getExpression();
    if (Node.isIdentifier(e) && e.getText() === p.getText()) out.add(pa.getName());
  }
  return out.size ? [...out] : undefined;
}

const keyText = (k: KeyParts) => [...k.parts, ...(k.open ? ["…"] : [])].join("/");

/**
 * Literal leading parts of a query key, following key factories: `queryKeys.vocabulary.list(f)` →
 * `["vocabulary", "list"]` open. Undefined when not even the first part is a literal.
 */
export function keyParts(expr: Node | undefined, ctx: Pick<StateContext, "declOf">, depth = 0): KeyParts | undefined {
  const r = parts(expr, depth);
  return r && r.parts.length ? r : undefined;

  function parts(n: Node | undefined, d: number): KeyParts | undefined {
    const e = unwrap(n);
    if (!e || d > 8) return undefined;
    if (Node.isArrayLiteralExpression(e)) {
      const out: string[] = [];
      for (const el of e.getElements()) {
        if (Node.isStringLiteral(el) || Node.isNoSubstitutionTemplateLiteral(el)) {
          out.push(el.getLiteralValue());
          continue;
        }
        const inner = Node.isSpreadElement(el) ? parts(el.getExpression(), d + 1) : undefined;
        if (!inner) return { parts: out, open: true };
        out.push(...inner.parts);
        if (inner.open) return { parts: out, open: true };
      }
      return { parts: out, open: false };
    }
    if (Node.isCallExpression(e)) {
      const body = returned(declOfExpr(e.getExpression()));
      return body ? parts(body, d + 1) : undefined;
    }
    const decl = declOfExpr(e);
    if (!decl) return undefined;
    if (Node.isPropertyAssignment(decl) || Node.isVariableDeclaration(decl)) return parts(decl.getInitializer(), d + 1);
    return undefined;
  }

  function declOfExpr(e: Node): Node | undefined {
    if (Node.isIdentifier(e)) return ctx.declOf(e);
    if (Node.isPropertyAccessExpression(e)) return ctx.declOf(e.getNameNode());
    return undefined;
  }
}

/** The expression a key factory returns: `(x) => [...]`, `list(x) { return [...] }`. */
function returned(decl: Node | undefined): Node | undefined {
  let fn: Node | undefined = decl;
  if (fn && (Node.isPropertyAssignment(fn) || Node.isVariableDeclaration(fn))) fn = unwrap(fn.getInitializer());
  if (
    !fn ||
    !(
      Node.isArrowFunction(fn) ||
      Node.isFunctionExpression(fn) ||
      Node.isFunctionDeclaration(fn) ||
      Node.isMethodDeclaration(fn)
    )
  )
    return undefined;
  const body = fn.getBody();
  if (!body) return undefined;
  if (!Node.isBlock(body)) return body;
  const ret = body.getStatements().find((s) => Node.isReturnStatement(s));
  return ret && Node.isReturnStatement(ret) ? ret.getExpression() : undefined;
}

/**
 * Can the writer's key address the reader's cache entry? TanStack matches by prefix: invalidating `["todos"]` hits
 * `["todos", "list", f]`. 0.9 when the literal parts prove it, 0.7 when a non-literal part could still match, 0 when not.
 */
export function keysMatch(w: KeyParts, r: KeyParts): number {
  const n = Math.min(w.parts.length, r.parts.length);
  for (let i = 0; i < n; i++) if (w.parts[i] !== r.parts[i]) return 0;
  if (w.parts.length <= r.parts.length) {
    if (!w.open) return 0.9; // the writer's key is a prefix of the reader's
    return w.parts.length < r.parts.length || r.open ? 0.7 : 0;
  }
  return r.open ? 0.7 : 0; // the writer is more specific; only an unknown tail of the reader could match
}

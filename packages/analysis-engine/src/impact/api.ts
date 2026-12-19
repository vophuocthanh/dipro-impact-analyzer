import type { ApiCall, CodeSymbol, DependencyEdge, Route } from "@dipro/domain";

/** `/api/users/[id]` → segments; `[x]` one segment, `[...x]` one or more, `[[...x]]` zero or more. */
function matchRoute(urlSegs: string[], routeSegs: string[]): boolean {
  if (!routeSegs.length) return !urlSegs.length;
  const [r, ...rest] = routeSegs;
  if (/^\[\[\.\.\..+\]\]$/.test(r!)) return true;
  if (/^\[\.\.\..+\]$/.test(r!)) return urlSegs.length > 0;
  if (!urlSegs.length) return false;
  const u = urlSegs[0]!;
  const ok = /^\[.+\]$/.test(r!) || u.startsWith(":") || u === r;
  return ok && matchRoute(urlSegs.slice(1), rest);
}

const segs = (p: string) => p.split("/").filter(Boolean);
/** How specific a match is: literal = literal 2, `[param]` route segment 1, `:param` call vs literal route 0. */
const specificity = (urlSegs: string[], routePath: string) =>
  segs(routePath).reduce((n, r, i) => {
    const u = urlSegs[i];
    if (u === undefined || r.startsWith("[")) return n + 1;
    return n + (u === r ? 2 : 0);
  }, 0);

/**
 * M04.5 link HTTP calls to Next.js route handlers (`app/api/** /route.ts` exporting GET/POST/...) in the same
 * project. A literal relative URL is a strong match (0.9); a URL whose base was dropped may be another host (0.6).
 * Returns the calls with `handlerSymbolId` set and the `http` edges caller → handler.
 */
export function linkApiCalls(
  calls: ApiCall[],
  routes: Route[],
  symbols: Map<string, CodeSymbol>,
): { calls: ApiCall[]; edges: DependencyEdge[] } {
  const handlers = routes.filter((r) => r.kind === "route");
  const edges: DependencyEdge[] = [];
  const out = calls.map((c) => {
    if (!c.url) return c;
    const urlSegs = segs(c.url);
    // `/api/users/me` goes to `users/me/route.ts`; `/api/users/:id` to `users/[id]`, not `users/me`.
    const hit = handlers
      .filter((h) => matchRoute(urlSegs, segs(h.path)))
      .sort((a, b) => specificity(urlSegs, b.path) - specificity(urlSegs, a.path))[0];
    const handlerSymbolId = hit && `${hit.filePath}#${c.method}`;
    if (!handlerSymbolId || !symbols.has(handlerSymbolId)) return c;
    edges.push({
      from: c.symbolId,
      to: handlerSymbolId,
      kind: "http",
      confidence: c.baseDropped ? 0.6 : 0.9,
      evidence: { filePath: c.filePath, line: c.line, extractionMethod: "url-match" },
    });
    return { ...c, handlerSymbolId };
  });
  return { calls: out, edges };
}

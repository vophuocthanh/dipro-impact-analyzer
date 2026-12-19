import type { ChangedSymbol, CodeSymbol, SymbolChangeType } from "@dipro/domain";

/** Compares one file's symbols before/after by name. `after` ids are used (new path on rename). */
export function diffSymbols(before: CodeSymbol[], after: CodeSymbol[], filePath: string): ChangedSymbol[] {
  const prev = new Map(before.map((s) => [s.name, s]));
  const next = new Map(after.map((s) => [s.name, s]));
  const out: ChangedSymbol[] = [];
  const loc = (s: CodeSymbol) => ({ startLine: s.startLine, endLine: s.endLine, signature: s.signature });

  for (const [name, a] of next) {
    const b = prev.get(name);
    const changes: SymbolChangeType[] = [];
    if (!b) changes.push("added");
    else {
      if (b.signature !== a.signature) changes.push(isExtension(b, a) ? "members_added" : "signature_changed");
      else if (b.contentHash !== a.contentHash) changes.push("body_changed");
      if (b.exported !== a.exported) changes.push("export_changed");
    }
    if (changes.length)
      out.push({ symbolId: a.id, name, kind: a.kind, filePath, changes, before: b && loc(b), after: loc(a) });
  }
  for (const [name, b] of prev) {
    if (!next.has(name))
      out.push({ symbolId: `${filePath}#${name}`, name, kind: b.kind, filePath, changes: ["removed"], before: loc(b) });
  }
  return out;
}

/** Every old member still present, unchanged, and something new: a pure extension of the shape. */
function isExtension(before: CodeSymbol, after: CodeSymbol): boolean {
  if (!before.shape || !after.shape) return false;
  const next = new Set(after.shape);
  return after.shape.length > before.shape.length && before.shape.every((m) => next.has(m));
}

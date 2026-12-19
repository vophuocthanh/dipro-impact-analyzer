import type { AnalysisLimit, AnalysisResult, Classification, ImpactFinding } from "@dipro/domain";

const name = (id: string) => {
  const file = id.slice(0, id.lastIndexOf("#"));
  const n = id.slice(id.lastIndexOf("#") + 1);
  return n === "*" ? `${file} (module)` : `\`${n}\``;
};
const pct = (n: number) => `${Math.round(n * 100)}%`;
const MAX_LIMITS = 40;
const cats = (c?: Classification[]) =>
  c?.length ? c.map((x) => `${x.category.replace("_", " ")} ${pct(x.confidence)}`).join(", ") : "";

export function toMarkdown(r: AnalysisResult): string {
  const out: string[] = [];
  const findings = [...r.impactFindings].sort(
    (a, b) => a.depth - b.depth || a.affectedFile.localeCompare(b.affectedFile),
  );
  const byKind = (k: ImpactFinding["affectedKind"]) => findings.filter((f) => f.affectedKind === k);

  out.push(`# DIPRO Impact Report`, "");
  out.push(`- **Project:** \`${r.projectPath}\``);
  out.push(
    `- **Compare:** \`${r.baseRef}\` (${r.baseCommit.slice(0, 8)}) → \`${r.headRef}\`${r.headCommit === "WORKING_TREE" ? "" : ` (${r.headCommit.slice(0, 8)})`}`,
  );
  const st = r.stats;
  out.push(
    `- **Indexed:** ${st.files} files, ${st.symbols} symbols, ${st.edges} edges in ${st.durationMs} ms` +
      ` (${Object.entries(st.stages)
        .map(([k, v]) => `${k} ${v}`)
        .join(", ")}; peak ${st.rssPeakMB} MB${st.cacheHit ? "; index cache hit" : ""})`,
    "",
  );

  out.push(`## Summary`, "");
  out.push(
    `| Changed files | Changed symbols | Affected components | Affected hooks | Affected routes | All affected symbols | Limits |`,
  );
  out.push(`|---|---|---|---|---|---|---|`);
  out.push(
    `| ${r.changedFiles.length} | ${r.changedSymbols.length} | ${byKind("component").length} | ${byKind("hook").length} | ${r.affectedRoutes.length} | ${findings.length} | ${r.limits.length} |`,
    "",
  );

  if (r.hotspots?.length) {
    out.push(`## Review first`, "");
    out.push("_Risk score: an internal review priority from fixed rules, not a probability of a bug._", "");
    r.hotspots.forEach((h, i) =>
      out.push(`${i + 1}. \`${h.filePath}:${h.line}\` **${h.level}** (${h.score}/100): ${h.reasons.join("; ")}`),
    );
    out.push("");
  }

  out.push(`## 1. Changed files`, "");
  for (const f of r.changedFiles)
    out.push(
      `- **${f.status}** \`${f.path}\`${f.oldPath ? ` ← \`${f.oldPath}\`` : ""}${f.categories ? ` — ${cats(f.categories)}` : ""}`,
    );
  out.push("");

  out.push(`## 2. Changed symbols`, "");
  if (!r.changedSymbols.length) out.push("_No symbol-level changes in supported source files._");
  else {
    out.push(`| Symbol | Kind | File | Change | Category | Lines |`, `|---|---|---|---|---|---|`);
    for (const c of r.changedSymbols) {
      const l = c.after ?? c.before;
      out.push(
        `| ${name(c.symbolId)} | ${c.kind} | \`${c.filePath}\` | ${c.changes.join(", ")} | ${cats(c.categories)} | ${l ? `${l.startLine}–${l.endLine}` : ""} |`,
      );
    }
  }
  out.push("");

  out.push(`## 3. Affected routes`, "");
  if (!r.affectedRoutes.length) out.push("_No detected Next.js route is reached._");
  for (const rt of r.affectedRoutes)
    out.push(
      `- \`${rt.path}\` (${rt.kind}, \`${rt.filePath}\`) via ${name(rt.viaSymbolId)}${rt.viaLayout ? ` through \`${rt.viaLayout}\`` : ""}`,
    );
  out.push("");

  const section = (title: string, list: ImpactFinding[]) => {
    out.push(`## ${title}`, "");
    if (!list.length) return out.push("_None._", "");
    out.push(`| Symbol | File | Impact | Depth | Confidence |`, `|---|---|---|---|---|`);
    for (const f of list)
      out.push(
        `| ${name(f.affectedSymbolId)} | \`${f.affectedFile}\` | ${f.impactType} | ${f.depth} | ${pct(f.confidence)} |`,
      );
    out.push("");
  };
  section("4. Affected components", byKind("component"));
  section("5. Affected hooks", byKind("hook"));

  out.push(`## 6. API calls in the impact zone`, "");
  if (!r.apiCalls.length) out.push("_None found._");
  for (const c of r.apiCalls)
    out.push(
      `- \`${c.method} ${c.url ?? "(dynamic URL)"}\`${c.baseDropped ? " (base URL not literal)" : ""} — ${c.client} in ${name(c.symbolId)} \`${c.filePath}:${c.line}\`${c.handlerSymbolId ? ` → handler ${name(c.handlerSymbolId)} \`${c.handlerSymbolId.split("#")[0]}\`` : ""}`,
    );
  out.push("");

  out.push(`## 7. Related tests`, "");
  if (!r.relatedTests.length) out.push("_No related test found._");
  for (const t of r.relatedTests)
    out.push(`- \`${t.filePath}\` (${t.kind}, via ${t.via}) covers ${t.covers.map(name).join(", ")}`);
  if (r.untestedSymbols.length)
    out.push("", `No related test found for: ${r.untestedSymbols.map(name).join(", ")} (not proof that none exists)`);
  if (r.testInventory)
    out.push(
      "",
      `Test files in the project: ${r.testInventory.files} (${Object.entries(r.testInventory.byKind)
        .map(([k, n]) => `${n} ${k}`)
        .join(", ")})`,
    );
  out.push("");

  if (r.affectedState?.length) {
    out.push(`## Affected state`, "");
    for (const st of r.affectedState)
      out.push(
        `- **${st.store.name}** (${st.store.kind.replace("_", " ")}) written by ${st.changedBy.map(name).join(", ")}` +
          (st.readers.length
            ? `; read by ${st.readers.map((x) => `${name(x.symbolId)} at ${x.filePath}:${x.line}`).join(", ")}`
            : ""),
      );
    out.push("");
  }

  if (r.risks?.length) {
    out.push(`## Risks`, "");
    for (const k of r.risks.filter((x) => x.level !== "info")) {
      out.push(`### ${name(k.symbolId)}: ${k.level}, ${k.category.replace("_", " ")} (${k.score}/100)`, "");
      for (const f of k.factors)
        out.push(
          `- +${f.contribution} \`${f.rule}\`: ${f.reason} (${f.evidence.map((e) => `${e.filePath}:${e.line}`).join(", ")})`,
        );
      out.push(`- Check: ${k.suggestion}`, "");
    }
  }

  out.push(`## 8. Impact paths (evidence)`, "");
  if (!findings.length) out.push("_No consumers found._");
  for (const f of findings) {
    out.push(`- **${name(f.affectedSymbolId)}** — ${f.impactType}, confidence ${pct(f.confidence)}`);
    out.push(`  - Path: ${f.dependencyPath.map(name).join(" → ")}`);
    out.push(`  - Why: ${f.reason}`);
  }
  out.push("");

  out.push(`## 9. Import cycles`, "");
  if (!r.cycles.length) out.push("_None._");
  for (const c of r.cycles.slice(0, 20)) out.push(`- ${c.map((f) => `\`${f}\``).join(" ↔ ")}`);
  if (r.cycles.length > 20) out.push(`- … ${r.cycles.length - 20} more`);
  out.push("");

  out.push(`## 10. Analysis limits`, "");
  out.push(`Not traced statically (review manually):`, "");
  if (!r.limits.length) out.push("_None detected._");
  const counts = new Map<AnalysisLimit["kind"], number>();
  for (const l of r.limits) counts.set(l.kind, (counts.get(l.kind) ?? 0) + 1);
  if (r.limits.length) out.push([...counts].map(([k, n]) => `${k}: ${n}`).join(" · "), "");
  for (const l of r.limits.slice(0, MAX_LIMITS))
    out.push(`- \`${l.filePath}${l.line ? `:${l.line}` : ""}\` — ${l.kind}: ${l.detail}`);
  if (r.limits.length > MAX_LIMITS) out.push(`- … ${r.limits.length - MAX_LIMITS} more (see JSON output)`);
  out.push("");
  return out.join("\n");
}

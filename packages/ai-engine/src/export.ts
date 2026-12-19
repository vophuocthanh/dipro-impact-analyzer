import type { AiInsights } from "@dipro/domain";

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");
const refs = (i: AiInsights, ids: string[]) =>
  ids
    .map((id) => i.evidence.find((e) => e.id === id))
    .filter((e) => e !== undefined)
    .map((e) => `${e.filePath}:${e.startLine}`)
    .join(", ");

/** P6.6 Test Planner export. */
export function testPlanMarkdown(i: AiInsights, title = "Test plan"): string {
  const out = [
    `# ${title}`,
    "",
    `> AI-inferred (${i.model}, ${i.promptVersion}, ${i.generatedAt}). Review before use; every scenario cites the analysis evidence it is based on.`,
    "",
    "| ID | Scenario | Priority | Related source |",
    "| --- | --- | --- | --- |",
    ...i.testScenarios.map((t) => `| ${t.id} | ${cell(t.title)} | ${t.priority} | ${cell(refs(i, t.evidence))} |`),
    "",
  ];
  for (const t of i.testScenarios)
    out.push(
      `## ${t.id}: ${t.title}`,
      "",
      `**Objective:** ${t.objective}`,
      "",
      ...(t.preconditions.length ? ["**Preconditions:**", ...t.preconditions.map((p) => `- ${p}`), ""] : []),
      "**Steps:**",
      ...t.steps.map((s, n) => `${n + 1}. ${s}`),
      "",
      `**Expected:** ${t.expected}`,
      "",
      `**Priority:** ${t.priority} · **Related source:** ${refs(i, t.evidence)}`,
      "",
    );
  return out.join("\n");
}

const csv = (s: string) => `"${s.replace(/"/g, '""')}"`;

export function testPlanCsv(i: AiInsights): string {
  const rows = [["ID", "Title", "Objective", "Preconditions", "Steps", "Expected", "Priority", "Related source"]];
  for (const t of i.testScenarios)
    rows.push([
      t.id,
      t.title,
      t.objective,
      t.preconditions.join("\n"),
      t.steps.map((s, n) => `${n + 1}. ${s}`).join("\n"),
      t.expected,
      t.priority,
      refs(i, t.evidence),
    ]);
  return rows.map((r) => r.map(csv).join(",")).join("\n") + "\n";
}

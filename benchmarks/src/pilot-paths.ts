// Reviewer aid: print the tool's dependency path for every disputed item of the pilot sheets.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { analyze } from "@dipro/analysis-engine";
import type { Sheet } from "./pilot.ts";

const corpus = JSON.parse(readFileSync(process.argv[2]!, "utf8")) as {
  name: string;
  path: string;
  commits: string[];
}[];
const dir = join(import.meta.dirname, "..", "pilot", "sheets");
const short = (id: string) => id.replace(/^.*\/([^/]+#)/, "$1");
for (const f of readdirSync(dir)) {
  const s = JSON.parse(readFileSync(join(dir, f), "utf8")) as Sheet;
  const open = s.items.filter((i) => i.truth === null);
  if (!open.length) continue;
  const p = corpus.find((c) => c.name === s.project)!;
  const commit = p.commits.find((c) => c.startsWith(s.commit))!;
  const r = await analyze({ projectPath: p.path, base: `${commit}^`, head: commit, cacheDir: process.env.CACHE });
  console.log(`\n## ${s.project}@${s.commit} ${s.subject}`);
  for (const i of open) {
    if (!i.tool) {
      console.log(`  ORACLE-ONLY ${i.key}\n     oracle: ${(i.oraclePath ?? []).map(short).join(" > ")}`);
      continue;
    }
    if (i.kind === "component") {
      const fd = r.impactFindings.find((x) => `component:${x.affectedSymbolId}` === i.key)!;
      console.log(
        `  TOOL-ONLY ${i.key}\n     tool: ${fd.dependencyPath.map(short).join(" > ")}  [${fd.evidence.map((e) => `${e.filePath.split("/").pop()}:${e.line}`).join(", ")}]`,
      );
    } else {
      const rt = r.affectedRoutes.find((x) => i.key === `route:${x.path} ${x.filePath}`)!;
      console.log(
        `  TOOL-ONLY ${i.key}\n     via ${short(rt.viaSymbolId)}${rt.viaLayout ? " layout " + rt.viaLayout : ""}`,
      );
    }
  }
}

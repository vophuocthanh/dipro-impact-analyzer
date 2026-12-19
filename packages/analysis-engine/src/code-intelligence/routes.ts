import type { Route } from "@dipro/domain";

const APP_FILES = new Set(["page", "layout", "route", "loading", "error", "template", "not-found", "default"]);
const EXT = /\.(tsx?|jsx?|mdx)$/;

/** Next.js App Router and Pages Router conventions, from project-relative paths. */
export function detectRoutes(files: string[]): Route[] {
  const routes: Route[] = [];
  for (const filePath of files) {
    const parts = filePath.split("/");
    const rootIdx = parts[0] === "src" ? 1 : 0;
    const root = parts[rootIdx];
    const rest = parts.slice(rootIdx + 1);
    const base = rest.at(-1)?.replace(EXT, "");
    if (!base || !EXT.test(filePath)) continue;

    if (root === "app" && APP_FILES.has(base)) {
      const segs = rest.slice(0, -1).filter((s) => !/^\(.*\)$/.test(s) && !s.startsWith("@"));
      if (rest.slice(0, -1).some((s) => s.startsWith("_"))) continue; // private folder
      routes.push({ path: "/" + segs.join("/"), kind: base, filePath });
    } else if (root === "pages" && !["_document", "_error"].includes(base)) {
      const segs = [...rest.slice(0, -1), base === "index" ? "" : base].filter(Boolean);
      routes.push({
        path: base === "_app" ? "/*" : "/" + segs.join("/"),
        kind: base === "_app" ? "layout" : "pages-router",
        filePath,
      });
    }
  }
  return routes;
}

// P7.7: one self-contained npm package for CI. The workspace packages (@dipro/*) are TypeScript sources that Node
// will not strip types for inside node_modules, so they are bundled; npm dependencies stay real dependencies.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync, copyFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { stdout } from "node:process";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const cli = join(dirname(fileURLToPath(import.meta.url)), "..");
const root = join(cli, "..", "..");
const out = join(cli, "dist", "package");
const json = (p) => JSON.parse(readFileSync(p, "utf8"));
const self = json(join(cli, "package.json"));

// npm dependencies of the CLI and of every workspace package it pulls in, with the ranges they declare.
const deps = {};
const visit = (pkg) => {
  for (const [name, range] of Object.entries(pkg.dependencies ?? {})) {
    if (name.startsWith("@dipro/")) visit(json(join(root, "packages", name.slice("@dipro/".length), "package.json")));
    else deps[name] = range;
  }
};
visit(self);

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
await build({
  entryPoints: [join(cli, "src", "index.ts")],
  outfile: join(out, "index.js"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  external: Object.keys(deps).flatMap((d) => [d, `${d}/*`]),
  logLevel: "warning",
});
// esbuild keeps the source shebang, which runs tsx; the package runs plain Node.
const file = join(out, "index.js");
const code = readFileSync(file, "utf8");
writeFileSync(file, `#!/usr/bin/env node\n${code.startsWith("#!") ? code.slice(code.indexOf("\n") + 1) : code}`);

writeFileSync(
  join(out, "package.json"),
  JSON.stringify(
    {
      name: "@dipro/impact-cli",
      version: self.version,
      description: "DIPRO Impact Analyzer CLI: evidence-based change impact for TS/JS projects, locally and in CI",
      type: "module",
      bin: { "dipro-impact": "index.js" },
      license: "MIT",
      files: ["index.js", "ci.md", "LICENSE"],
      engines: json(join(root, "package.json")).engines,
      dependencies: Object.fromEntries(Object.entries(deps).sort()),
    },
    null,
    2,
  ) + "\n",
);
copyFileSync(join(root, "docs", "ci.md"), join(out, "ci.md"));
copyFileSync(join(root, "LICENSE"), join(out, "LICENSE"));
execFileSync("npm", ["pack", "--pack-destination", join(cli, "dist")], {
  cwd: out,
  stdio: ["ignore", "ignore", "inherit"],
});
stdout.write(`dist/dipro-impact-cli-${self.version}.tgz\n`);

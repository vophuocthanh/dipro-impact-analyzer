import type { AnalysisLimit, SymbolChangeType } from "@dipro/domain";

/**
 * Benchmark case: a tiny git repo (base commit -> head commit or working tree) and hand-labelled ground truth.
 * Expectations are written from the code's semantics, not copied from engine output.
 *
 * Scoring (see run.ts): `changed` and `affected` are complete sets. Module (`file#*`) symbols are ignored on both
 * sides unless `includeModules` is set, because module-level code changes with every import edit.
 */
export interface BenchCase {
  name: string;
  /** What it checks, and the plan task it covers. */
  covers: string;
  files: Record<string, string>;
  /** Applied on top of `files` for head. `null` deletes. */
  change: Record<string, string | null>;
  renames?: [from: string, to: string][];
  /** Analyze uncommitted working-tree changes instead of a head commit. */
  local?: boolean;
  /** Project folder inside the repo (monorepo). */
  projectDir?: string;
  includeModules?: boolean;
  expect: {
    changed: Record<string, SymbolChangeType[]>;
    affected: string[];
    /** Route files expected in the impact zone. */
    routes?: string[];
    cycles?: string[][];
    limits?: Pick<AnalysisLimit, "kind" | "filePath">[];
  };
}

const TSCONFIG = JSON.stringify({
  compilerOptions: { jsx: "preserve", strict: true, baseUrl: ".", paths: { "@/*": ["src/*"] } },
});

const component = (name: string, body = "<div />") => `export function ${name}() { return ${body}; }\n`;

export const CASES: BenchCase[] = [
  {
    name: "01-hook-used-by-5-components",
    covers: "custom hook -> 5 components -> pages/routes (plan §5.1 #1)",
    files: {
      "tsconfig.json": TSCONFIG,
      "src/hooks/useCounter.ts": `export function useCounter(start: number) {\n  let n = start;\n  return { n, inc: () => n++ };\n}\n`,
      ...Object.fromEntries(
        ["A", "B", "C", "D", "E"].map((c) => [
          `src/components/${c}.tsx`,
          `import { useCounter } from "@/hooks/useCounter";\nexport function ${c}() { const c = useCounter(0); return <div>{c.n}</div>; }\n`,
        ]),
      ),
      "src/components/Other.tsx": component("Other"),
      "src/app/a/page.tsx": `import { A } from "@/components/A";\nimport { B } from "@/components/B";\nexport default function APage() { return <><A /><B /></>; }\n`,
      "src/app/c/page.tsx": `import { C } from "@/components/C";\nexport default function CPage() { return <C />; }\n`,
      "src/app/other/page.tsx": `import { Other } from "@/components/Other";\nexport default function OtherPage() { return <Other />; }\n`,
    },
    change: {
      "src/hooks/useCounter.ts": `export function useCounter(start: number) {\n  let n = start * 2;\n  return { n, inc: () => n++ };\n}\n`,
    },
    expect: {
      changed: { "src/hooks/useCounter.ts#useCounter": ["body_changed"] },
      affected: [
        ...["A", "B", "C", "D", "E"].map((c) => `src/components/${c}.tsx#${c}`),
        "src/app/a/page.tsx#APage",
        "src/app/c/page.tsx#CPage",
      ],
      routes: ["src/app/a/page.tsx", "src/app/c/page.tsx"],
    },
  },
  {
    name: "02-body-change-skips-type-only-consumers",
    covers: "P1.4: body-only change does not reach `typeof fn` consumers",
    files: {
      "tsconfig.json": TSCONFIG,
      "src/lib/format.ts": `export function format(x: number): string { return x.toFixed(2); }\n`,
      "src/lib/caller.ts": `import { format } from "./format";\nexport function price(n: number) { return "$" + format(n); }\n`,
      "src/lib/typed.ts": `import { format } from "./format";\nexport type Formatter = typeof format;\nexport function apply(f: Formatter, n: number) { return f(n); }\n`,
    },
    change: { "src/lib/format.ts": `export function format(x: number): string { return x.toFixed(3); }\n` },
    expect: {
      changed: { "src/lib/format.ts#format": ["body_changed"] },
      affected: ["src/lib/caller.ts#price"],
    },
  },
  {
    name: "03-signature-change-flows-through-types",
    covers: "signature change reaches callers and type consumers (ReturnType<typeof fn>)",
    files: {
      "tsconfig.json": TSCONFIG,
      "src/lib/total.ts": `export function total(items: number[]): number { return items.reduce((a, b) => a + b, 0); }\n`,
      "src/lib/types.ts": `import { total } from "./total";\nexport type Total = ReturnType<typeof total>;\n`,
      "src/lib/show.ts": `import type { Total } from "./types";\nexport function show(t: Total) { return String(t); }\n`,
      "src/lib/main.ts": `import { total } from "./total";\nimport { show } from "./show";\nexport function main() { return show(total([1, 2])); }\n`,
    },
    change: {
      "src/lib/total.ts": `export function total(items: number[], tax = 0): number { return items.reduce((a, b) => a + b, 0) + tax; }\n`,
    },
    expect: {
      changed: { "src/lib/total.ts#total": ["signature_changed"] },
      affected: ["src/lib/types.ts#Total", "src/lib/show.ts#show", "src/lib/main.ts#main"],
    },
  },
  {
    name: "04-removed-export-and-deleted-file",
    covers: "P1.8: removed export (fallback) and deleted file (broken import breaks the whole module)",
    files: {
      "tsconfig.json": TSCONFIG,
      "src/lib/utils.ts": `export function keep() { return 1; }\nexport function legacy() { return 2; }\n`,
      "src/lib/old.ts": `export function oldHelper() { return 3; }\n`,
      "src/features/a.ts": `import { keep, legacy } from "@/lib/utils";\nexport function runA() { return legacy(); }\nexport function fine() { return keep(); }\n`,
      "src/features/b.ts": `import { oldHelper } from "../lib/old";\nexport function runB() { return oldHelper(); }\nexport const B_CONST = 1;\n`,
      "src/features/c.ts": `import { runB } from "./b";\nexport function runC() { return runB(); }\n`,
    },
    change: { "src/lib/utils.ts": `export function keep() { return 1; }\n`, "src/lib/old.ts": null },
    expect: {
      changed: { "src/lib/utils.ts#legacy": ["removed"], "src/lib/old.ts#oldHelper": ["removed"] },
      affected: [
        "src/features/a.ts#runA",
        "src/features/b.ts#runB",
        "src/features/b.ts#B_CONST",
        "src/features/c.ts#runC",
      ],
    },
  },
  {
    name: "05-member-level-object-and-class",
    covers: "P1.3: only consumers of the changed method (object literal service, destructuring, class)",
    files: {
      "tsconfig.json": TSCONFIG,
      "src/services/auth.ts": `export const authService = {\n  login(user: string) { return "in:" + user; },\n  logout() { return "out"; },\n};\n`,
      "src/services/api.ts": `export class Api {\n  get(url: string) { return "GET " + url; }\n  post(url: string) { return "POST " + url; }\n}\n`,
      "src/components/LoginButton.tsx": `import { authService } from "@/services/auth";\nexport function LoginButton() { return <button onClick={() => authService.login("a")} />; }\n`,
      "src/components/LogoutButton.tsx": `import { authService } from "@/services/auth";\nexport function LogoutButton() { const { logout } = authService; return <button onClick={logout} />; }\n`,
      "src/components/Fetcher.tsx": `import { Api } from "@/services/api";\nexport function Fetcher() { return <p>{new Api().get("/x")}</p>; }\n`,
      "src/components/Poster.tsx": `import { Api } from "@/services/api";\nexport function Poster() { return <p>{new Api().post("/y")}</p>; }\n`,
    },
    change: {
      "src/services/auth.ts": `export const authService = {\n  login(user: string) { return "in:" + user; },\n  logout() { return "bye"; },\n};\n`,
      "src/services/api.ts": `export class Api {\n  get(url: string) { return "GET " + url; }\n  post(url: string) { return "PUT " + url; }\n}\n`,
    },
    expect: {
      changed: {
        "src/services/auth.ts#authService.logout": ["body_changed"],
        "src/services/api.ts#Api.post": ["body_changed"],
      },
      affected: ["src/components/LogoutButton.tsx#LogoutButton", "src/components/Poster.tsx#Poster"],
    },
  },
  {
    name: "06-barrel-alias-export-as",
    covers: "P1.9: `export *` barrel, `export { Card as Panel }`, `@/` alias",
    files: {
      "tsconfig.json": TSCONFIG,
      "src/components/Button.tsx": component("Button", "<button />"),
      "src/components/Card.tsx": component("Card", `<div className="card" />`),
      "src/components/index.ts": `export * from "./Button";\nexport { Card as Panel } from "./Card";\n`,
      "src/app/x/page.tsx": `import { Panel } from "@/components";\nexport default function XPage() { return <Panel />; }\n`,
      "src/app/y/page.tsx": `import { Button } from "@/components";\nexport default function YPage() { return <Button />; }\n`,
    },
    change: { "src/components/Card.tsx": component("Card", `<div className="card2" />`) },
    expect: {
      changed: { "src/components/Card.tsx#Card": ["body_changed"] },
      affected: ["src/app/x/page.tsx#XPage"],
      routes: ["src/app/x/page.tsx"],
    },
  },
  {
    name: "07-side-effect-interceptor",
    covers: "shared interceptor module loaded by side-effect import (plan §5.1 #7)",
    includeModules: true,
    files: {
      "tsconfig.json": TSCONFIG,
      "src/lib/client.ts": `export const client = { headers: {} as Record<string, string> };\n`,
      "src/lib/interceptors.ts": `import { client } from "./client";\nclient.headers["x-app"] = "1";\n`,
      "src/app/layout.tsx": `import "@/lib/interceptors";\nexport default function RootLayout({ children }: { children: unknown }) { return <html>{children as never}</html>; }\n`,
      "src/app/page.tsx": `export default function Home() { return <main />; }\n`,
    },
    change: { "src/lib/interceptors.ts": `import { client } from "./client";\nclient.headers["x-app"] = "2";\n` },
    expect: {
      changed: { "src/lib/interceptors.ts#*": ["body_changed"] },
      affected: ["src/app/layout.tsx#*"],
      routes: ["src/app/layout.tsx", "src/app/page.tsx"],
    },
  },
  {
    name: "08-layout-and-middleware",
    covers: "P1.10: nested layout pulls its routes; middleware matcher limits routes",
    files: {
      "tsconfig.json": TSCONFIG,
      "src/app/layout.tsx": `export default function RootLayout({ children }: { children: unknown }) { return <html>{children as never}</html>; }\n`,
      "src/app/page.tsx": `export default function Home() { return <main />; }\n`,
      "src/app/dashboard/layout.tsx": `export default function DashboardLayout({ children }: { children: unknown }) { return <section>{children as never}</section>; }\n`,
      "src/app/dashboard/page.tsx": `export default function Dashboard() { return <h1 />; }\n`,
      "src/app/dashboard/settings/page.tsx": `export default function Settings() { return <h2 />; }\n`,
      "src/app/admin/page.tsx": `export default function Admin() { return <h1 />; }\n`,
      "src/app/admin/users/page.tsx": `export default function Users() { return <h2 />; }\n`,
      "src/middleware.ts": `export function middleware() { return 1; }\nexport const config = { matcher: ["/admin/:path*"] };\n`,
    },
    change: {
      "src/app/dashboard/layout.tsx": `export default function DashboardLayout({ children }: { children: unknown }) { return <article>{children as never}</article>; }\n`,
      "src/middleware.ts": `export function middleware() { return 2; }\nexport const config = { matcher: ["/admin/:path*"] };\n`,
    },
    expect: {
      changed: {
        "src/app/dashboard/layout.tsx#DashboardLayout": ["body_changed"],
        "src/middleware.ts#middleware": ["body_changed"],
      },
      affected: [],
      routes: [
        "src/app/dashboard/layout.tsx",
        "src/app/dashboard/page.tsx",
        "src/app/dashboard/settings/page.tsx",
        "src/app/admin/page.tsx",
        "src/app/admin/users/page.tsx",
      ],
    },
  },
  {
    name: "09-dynamic-import",
    covers: "P1.6: literal dynamic import is traced; template-literal import is listed as a limit",
    files: {
      "tsconfig.json": TSCONFIG,
      "src/components/Chart.tsx": `export default function Chart() { return <svg />; }\n`,
      "src/app/stats/page.tsx": `const lazy = <T,>(f: () => Promise<T>) => f;\nconst Chart = lazy(() => import("@/components/Chart"));\nexport default function StatsPage() { return <div>{String(Chart)}</div>; }\n`,
      "src/lib/i18n.ts": "export function load(lang: string) { return import(`./locales/${lang}`); }\n",
    },
    change: { "src/components/Chart.tsx": `export default function Chart() { return <canvas />; }\n` },
    expect: {
      changed: { "src/components/Chart.tsx#Chart": ["body_changed"] },
      affected: ["src/app/stats/page.tsx#Chart", "src/app/stats/page.tsx#StatsPage"],
      routes: ["src/app/stats/page.tsx"],
      limits: [{ kind: "dynamic-import", filePath: "src/lib/i18n.ts" }],
    },
  },
  {
    name: "10-dependency-cycle",
    covers: "P1.7: cycle detected, traversal terminates, unrelated export of the same file untouched",
    files: {
      "tsconfig.json": TSCONFIG,
      "src/a.ts": `import { b } from "./b";\nexport function a(n: number): number { return n <= 0 ? 0 : b(n - 1); }\nexport function aHelper() { return 1; }\n`,
      "src/b.ts": `import { a } from "./a";\nexport function b(n: number): number { return a(n) + 1; }\n`,
      "src/c.ts": `import { aHelper } from "./a";\nexport function c() { return aHelper(); }\n`,
    },
    change: {
      "src/a.ts": `import { b } from "./b";\nexport function a(n: number): number { return n < 0 ? 0 : b(n - 1); }\nexport function aHelper() { return 1; }\n`,
    },
    expect: {
      changed: { "src/a.ts#a": ["body_changed"] },
      affected: ["src/b.ts#b"],
      cycles: [["src/a.ts", "src/b.ts"]],
    },
  },
  {
    name: "11-javascript-jsconfig",
    covers: "P1.5: JS project, jsconfig.json `@/` alias, Pages Router",
    files: {
      "jsconfig.json": JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "@/*": ["src/*"] } } }),
      "src/utils/money.js": `export function money(n) { return "$" + n; }\n`,
      "src/components/Price.jsx": `import { money } from "@/utils/money";\nexport function Price({ n }) { return <b>{money(n)}</b>; }\n`,
      "src/pages/index.jsx": `import { Price } from "../components/Price";\nexport default function Home() { return <Price n={1} />; }\n`,
    },
    change: { "src/utils/money.js": `export function money(n) { return "USD " + n; }\n` },
    expect: {
      changed: { "src/utils/money.js#money": ["body_changed"] },
      affected: ["src/components/Price.jsx#Price", "src/pages/index.jsx#Home"],
      routes: ["src/pages/index.jsx"],
    },
  },
  {
    name: "12-monorepo-subfolder",
    covers: "project in apps/web: changes outside the project are ignored, git runs from repo root",
    projectDir: "apps/web",
    files: {
      "apps/web/tsconfig.json": TSCONFIG,
      "apps/web/src/lib/x.ts": `export function x() { return 1; }\n`,
      "apps/web/src/app/page.tsx": `import { x } from "@/lib/x";\nexport default function Home() { return <p>{x()}</p>; }\n`,
      "packages/shared/index.ts": `export const shared = 1;\n`,
    },
    change: {
      "apps/web/src/lib/x.ts": `export function x() { return 2; }\n`,
      "packages/shared/index.ts": `export const shared = 2;\n`,
    },
    expect: {
      changed: { "src/lib/x.ts#x": ["body_changed"] },
      affected: ["src/app/page.tsx#Home"],
      routes: ["src/app/page.tsx"],
    },
  },
  {
    name: "13-memo-default-and-overloads",
    covers: "P1.9: `export default memo(Card)`, overloads merged into one symbol",
    files: {
      "tsconfig.json": TSCONFIG,
      "src/components/Card.tsx": `function memo<T>(c: T): T { return c; }\nfunction Card() { return <div />; }\nexport default memo(Card);\n`,
      "src/app/page.tsx": `import Card from "@/components/Card";\nexport default function Home() { return <Card />; }\n`,
      "src/lib/parse.ts": `export function parse(a: string): string;\nexport function parse(a: number): number;\nexport function parse(a: string | number) { return a; }\n`,
      "src/lib/use-parse.ts": `import { parse } from "./parse";\nexport function run() { return parse("1"); }\n`,
    },
    change: {
      "src/components/Card.tsx": `function memo<T>(c: T): T { return c; }\nfunction Card() { return <span />; }\nexport default memo(Card);\n`,
      "src/lib/parse.ts": `export function parse(a: string): string | null;\nexport function parse(a: number): number;\nexport function parse(a: string | number) { return a; }\n`,
    },
    expect: {
      changed: { "src/components/Card.tsx#Card": ["body_changed"], "src/lib/parse.ts#parse": ["signature_changed"] },
      affected: ["src/components/Card.tsx#default", "src/app/page.tsx#Home", "src/lib/use-parse.ts#run"],
      routes: ["src/app/page.tsx"],
    },
  },
  {
    name: "14-renamed-file-stale-import",
    covers: "P1.8: file renamed but a consumer still imports the old path",
    files: {
      "tsconfig.json": TSCONFIG,
      "src/utils/date.ts": `export function fmt(d: number) {\n  const s = String(d);\n  return s.padStart(2, "0");\n}\n`,
      "src/components/When.tsx": `import { fmt } from "@/utils/date";\nexport function When() { return <i>{fmt(1)}</i>; }\n`,
      "src/app/page.tsx": `import { When } from "@/components/When";\nexport default function Home() { return <When />; }\n`,
    },
    change: {},
    renames: [["src/utils/date.ts", "src/utils/time.ts"]],
    expect: {
      changed: {},
      affected: ["src/components/When.tsx#When", "src/app/page.tsx#Home"],
      routes: ["src/app/page.tsx"],
    },
  },
  {
    name: "15-local-working-tree",
    covers: "local mode: modified + untracked files vs HEAD",
    local: true,
    files: {
      "tsconfig.json": TSCONFIG,
      "src/lib/a.ts": `export function a() { return 1; }\n`,
      "src/lib/b.ts": `import { a } from "./a";\nexport function b() { return a() + 1; }\n`,
    },
    change: { "src/lib/a.ts": `export function a() { return 10; }\n`, "src/lib/new.ts": `export const n = 1;\n` },
    expect: {
      changed: { "src/lib/a.ts#a": ["body_changed"], "src/lib/new.ts#n": ["added"] },
      affected: ["src/lib/b.ts#b"],
    },
  },
  {
    name: "16-i18n-additive-shape",
    covers: "members_added: new i18n namespace reaches only locales that must conform, not every t() reader",
    files: {
      "tsconfig.json": TSCONFIG,
      "src/messages/en/common.ts": `export const common = { hello: "Hello" };\n`,
      "src/messages/en/index.ts": `import { common } from "./common";\nexport const en = { common };\nexport type Messages = typeof en;\n`,
      "src/messages/vi.ts": `import type { Messages } from "./en";\nexport const vi: Messages = { common: { hello: "Xin chao" } };\n`,
      "src/messages/ja.ts": `import type { Messages } from "./en";\nexport const ja: Messages = { common: { hello: "Konnichiwa" } };\n`,
      "src/i18n.ts": `import { en, type Messages } from "@/messages/en";\nimport { vi } from "@/messages/vi";\nconst all: Record<string, Messages> = { en, vi };\nexport function useT(locale: string) { return all[locale] ?? en; }\n`,
      "src/components/Greeting.tsx": `import { useT } from "@/i18n";\nexport function Greeting() { return <p>{useT("en").common.hello}</p>; }\n`,
      "src/components/Footer.tsx": `import { useT } from "@/i18n";\nexport function Footer() { const t = useT("vi"); return <footer>{t.common.hello}</footer>; }\n`,
    },
    change: {
      "src/messages/en/practice.ts": `export const practice = { title: "Practice" };\n`,
      "src/messages/en/index.ts": `import { common } from "./common";\nimport { practice } from "./practice";\nexport const en = { common, practice };\nexport type Messages = typeof en;\n`,
      "src/messages/vi.ts": `import type { Messages } from "./en";\nexport const vi: Messages = { common: { hello: "Xin chao" }, practice: { title: "Luyen tap" } };\n`,
    },
    expect: {
      changed: {
        "src/messages/en/index.ts#en": ["members_added"],
        "src/messages/vi.ts#vi": ["members_added"],
        "src/messages/en/practice.ts#practice": ["added"],
        // Member-level symbols (P1.3) of the new namespace.
        "src/messages/en/index.ts#en.practice": ["added"],
        "src/messages/vi.ts#vi.practice": ["added"],
        "src/messages/en/practice.ts#practice.title": ["added"],
      },
      // Messages (derived type) gained a key; ja must add it. `all`, useT and the components only read.
      affected: ["src/messages/en/index.ts#Messages", "src/messages/ja.ts#ja"],
    },
  },
  {
    name: "17-interface-extension-readers-vs-conformers",
    covers: "members_added on an interface: readers untouched; return type, extends chain and typed literal affected",
    files: {
      "tsconfig.json": TSCONFIG,
      "src/types/user.ts": `export interface User { name: string }\n`,
      "src/lib/greet.ts": `import type { User } from "@/types/user";\nexport function greet(u: User) { return "Hi " + u.name; }\n`,
      "src/lib/make.ts": `import type { User } from "@/types/user";\nexport function makeUser(): User { return { name: "a" }; }\n`,
      "src/lib/admin.ts": `import type { User } from "@/types/user";\nexport interface Admin extends User { role: string }\nexport const root: Admin = { name: "r", role: "x" };\n`,
    },
    change: { "src/types/user.ts": `export interface User { name: string; email: string }\n` },
    expect: {
      changed: { "src/types/user.ts#User": ["members_added"] },
      affected: ["src/lib/make.ts#makeUser", "src/lib/admin.ts#Admin", "src/lib/admin.ts#root"],
    },
  },
  {
    name: "18-interface-member-removed",
    covers: "removing/changing a member is breaking: readers are affected",
    files: {
      "tsconfig.json": TSCONFIG,
      "src/types/user.ts": `export interface User { name: string; age: number }\n`,
      "src/lib/greet.ts": `import type { User } from "@/types/user";\nexport function greet(u: User) { return "Hi " + u.name; }\n`,
      "src/lib/view.ts": `import { greet } from "./greet";\nexport function view() { return greet({ name: "a", age: 1 }); }\n`,
    },
    change: { "src/types/user.ts": `export interface User { name: string }\n` },
    expect: {
      changed: { "src/types/user.ts#User": ["signature_changed"] },
      affected: ["src/lib/greet.ts#greet", "src/lib/view.ts#view"],
    },
  },
  {
    name: "19-large-and-generated-files",
    covers: "P1.13: >1MB and generated files are skipped with a limit, never crash the run",
    files: {
      "tsconfig.json": TSCONFIG,
      "src/data/huge.ts": `export const huge = ${JSON.stringify("x".repeat(1_100_000))};\n`,
      "src/api/__generated__/client.ts": `export function getUser() { return 1; }\n`,
      "src/lib/util.ts": `export function util() { return 1; }\n`,
      "src/view.ts": `import { util } from "./lib/util";\nimport { huge } from "./data/huge";\nimport { getUser } from "./api/__generated__/client";\nexport function view() { return util() + huge.length + getUser(); }\n`,
    },
    change: { "src/lib/util.ts": `export function util() { return 2; }\n` },
    expect: {
      changed: { "src/lib/util.ts#util": ["body_changed"] },
      affected: ["src/view.ts#view"],
      limits: [
        { kind: "file-too-large", filePath: "src/data/huge.ts" },
        { kind: "generated-skipped", filePath: "src/api/__generated__/client.ts" },
      ],
    },
  },
];

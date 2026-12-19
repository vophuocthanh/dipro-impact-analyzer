import type { RiskLevel, AnalysisLimit, ChangeCategory, SymbolChangeType } from "@dipro/domain";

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
  /** Committed symlinks (path -> target), e.g. a workspace package linked into node_modules. */
  symlinks?: Record<string, string>;
  expect: {
    changed: Record<string, SymbolChangeType[]>;
    affected: string[];
    /** Route files expected in the impact zone. */
    routes?: string[];
    cycles?: string[][];
    limits?: Pick<AnalysisLimit, "kind" | "filePath">[];
    /** Complete set: symbol id or (non-source) file path -> categories. */
    categories?: Record<string, ChangeCategory[]>;
    /** Complete set of API calls in the impact zone: `METHOD url @ symbolId[ -> handlerSymbolId]`. */
    api?: string[];
    /** Complete set: `testFile via`. */
    tests?: string[];
    untested?: string[];
    /** Complete set of affected state: `kind name -> readers in the zone (sorted, comma-separated)`. */
    state?: string[];
    /** Risk of these changed symbols: level and the exact set of rules that fired. */
    risks?: Record<string, { level: RiskLevel; rules: string[] }>;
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
        "src/messages/vi.ts#vi.practice.title": ["added"],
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
  {
    name: "20-change-classification",
    covers: "P2.4: UI / validation / API+auth / state / business logic / dependency / config / stylesheet / test / DB",
    files: {
      "tsconfig.json": TSCONFIG,
      "package.json": `{ "name": "shop", "dependencies": { "zod": "3.0.0" } }\n`,
      ".env.example": `API_URL=\n`,
      "src/styles.css": `.btn { color: red; }\n`,
      "prisma/schema.prisma": `model User { id Int @id }\n`,
      "src/components/Button.tsx": `export function Button() {\n  return <button className="btn">Buy</button>;\n}\n`,
      "src/lib/schema.ts": `import { z } from "zod";\nexport const userSchema = z.object({\n  name: z.string().min(1),\n});\n`,
      "src/lib/http.ts": `declare function refreshToken(): Promise<void>;\nexport async function request(url: string) {\n  const res = await fetch(url);\n  return res;\n}\n`,
      "src/store/cart.ts": `import { useQuery } from "@tanstack/react-query";\nexport function useCart() {\n  return useQuery({ queryKey: ["cart"], queryFn: () => 1 });\n}\n`,
      "src/lib/price.ts": `export function total(a: number, b: number) {\n  const sum = a + b;\n  return sum;\n}\n`,
      "src/lib/price.test.ts": `import { total } from "./price";\nconsole.assert(total(1, 2) === 3);\n`,
    },
    change: {
      "package.json": `{ "name": "shop", "dependencies": { "zod": "3.1.0" } }\n`,
      ".env.example": `API_URL=\nTIMEOUT=\n`,
      "src/styles.css": `.btn { color: blue; }\n`,
      "prisma/schema.prisma": `model User { id Int @id\n name String }\n`,
      "src/components/Button.tsx": `export function Button() {\n  return <button className="btn btn-primary">Buy</button>;\n}\n`,
      "src/lib/schema.ts": `import { z } from "zod";\nexport const userSchema = z.object({\n  name: z.string().min(3),\n});\n`,
      // Spec example (M03.2): refresh the token on 401 → Authentication + API request handling.
      "src/lib/http.ts": `declare function refreshToken(): Promise<void>;\nexport async function request(url: string) {\n  const res = await fetch(url);\n  if (res.status === 401) {\n    await refreshToken();\n  }\n  return res;\n}\n`,
      "src/store/cart.ts": `import { useQuery } from "@tanstack/react-query";\nexport function useCart() {\n  return useQuery({ queryKey: ["cart", "v2"], queryFn: () => 1 });\n}\n`,
      "src/lib/price.ts": `export function total(a: number, b: number) {\n  const sum = a + b;\n  if (sum < 0) return 0;\n  return sum;\n}\n`,
      "src/lib/price.test.ts": `import { total } from "./price";\nconsole.assert(total(1, 2) === 3);\nconsole.assert(total(-5, 1) === 0);\n`,
    },
    includeModules: true,
    expect: {
      changed: {
        "src/components/Button.tsx#Button": ["body_changed"],
        "src/lib/schema.ts#userSchema": ["body_changed"],
        "src/lib/http.ts#request": ["body_changed"],
        "src/store/cart.ts#useCart": ["body_changed"],
        "src/lib/price.ts#total": ["body_changed"],
        "src/lib/price.test.ts#*": ["body_changed"],
      },
      // The changed test module is a seed, not an affected symbol.
      affected: [],
      categories: {
        "src/components/Button.tsx#Button": ["ui"],
        "src/lib/schema.ts#userSchema": ["validation"],
        "src/lib/http.ts#request": ["api", "auth"],
        "src/store/cart.ts#useCart": ["state"],
        "src/lib/price.ts#total": ["business_logic"],
        "src/lib/price.test.ts#*": ["test"],
        "package.json": ["dependency"],
        ".env.example": ["config"],
        "src/styles.css": ["ui"],
        "prisma/schema.prisma": ["database"],
      },
    },
  },
  {
    name: "21-api-route-handler",
    covers: "P2.5: fetch URL templates → pattern; changing a Next.js route handler reaches the screen that calls it",
    files: {
      "tsconfig.json": TSCONFIG,
      "src/app/api/users/route.ts": `export async function GET() { return Response.json([]); }\n`,
      "src/app/api/users/[id]/route.ts": `export async function GET() { return Response.json({ id: 1 }); }\nexport async function DELETE() { return new Response(null); }\n`,
      "src/app/api/users/me/route.ts": `export async function GET() { return Response.json({ me: true }); }\n`,
      "src/services/user.ts": [
        `const API = "https://stats.example.com";`,
        `export function getUser(id: string) { return fetch(\`/api/users/\${id}?full=1\`); }`,
        `export function removeUser(id: string) { return fetch(\`/api/users/\${id}\`, { method: "DELETE" }); }`,
        `export function me() { return fetch("/api/users/me"); }`,
        `export function stats() { return fetch(\`\${API}/v1/stats\`); }`,
        ``,
      ].join("\n"),
      "src/app/users/[id]/page.tsx": `import { getUser, stats } from "@/services/user";\nexport default async function Page() { await stats(); await getUser("1"); return <div />; }\n`,
      "src/app/settings/page.tsx": `import { removeUser } from "@/services/user";\nexport default function Settings() { return <button onClick={() => removeUser("1")} />; }\n`,
    },
    change: {
      "src/app/api/users/[id]/route.ts": `export async function GET() { return Response.json({ id: 1, name: "a" }); }\nexport async function DELETE() { return new Response(null); }\n`,
    },
    expect: {
      changed: { "src/app/api/users/[id]/route.ts#GET": ["body_changed"] },
      // DELETE and /me callers are not reached; stats() is a different host.
      affected: ["src/services/user.ts#getUser", "src/app/users/[id]/page.tsx#Page"],
      routes: ["src/app/api/users/[id]/route.ts", "src/app/users/[id]/page.tsx"],
      api: ["GET /api/users/:id @ src/services/user.ts#getUser -> src/app/api/users/[id]/route.ts#GET"],
    },
  },
  {
    name: "22-axios-instance",
    covers: "P2.5: calls through an axios.create() instance are found and classified as API changes",
    files: {
      "tsconfig.json": TSCONFIG,
      "node_modules/axios/package.json": `{ "name": "axios", "types": "index.d.ts" }\n`,
      "node_modules/axios/index.d.ts": `export interface AxiosInstance { get(url: string): Promise<unknown>; post(url: string, body?: unknown): Promise<unknown>; }\ndeclare const axios: AxiosInstance & { create(): AxiosInstance };\nexport default axios;\n`,
      "src/lib/api.ts": `import axios from "axios";\nexport const api = axios.create();\n`,
      "src/services/posts.ts": `import { api } from "@/lib/api";\nimport axios from "axios";\nexport const fetchPosts = () => api.get("/posts");\nexport const createPost = (p: unknown) => axios.post("/posts", p);\n`,
      "src/components/Feed.tsx": `import { fetchPosts } from "@/services/posts";\nexport function Feed() { void fetchPosts(); return <ul />; }\n`,
    },
    change: {
      "src/services/posts.ts": `import { api } from "@/lib/api";\nimport axios from "axios";\nexport const fetchPosts = () => api.get("/posts?limit=10");\nexport const createPost = (p: unknown) => axios.post("/posts", p);\n`,
    },
    expect: {
      changed: { "src/services/posts.ts#fetchPosts": ["body_changed"] },
      affected: ["src/components/Feed.tsx#Feed"],
      categories: { "src/services/posts.ts#fetchPosts": ["api"] },
      api: ["GET /posts @ src/services/posts.ts#fetchPosts"],
    },
  },
  {
    name: "23-related-tests",
    covers: "P2.6: tests reached through imports, tests matched by name, changed symbols without tests",
    files: {
      "tsconfig.json": TSCONFIG,
      "src/lib/cart.ts": `export function total(xs: number[]) { return xs.reduce((a, b) => a + b, 0); }\n`,
      "src/lib/cart.test.ts": `import { total } from "./cart";\nconsole.assert(total([1]) === 1);\n`,
      "src/lib/format.ts": `export function money(n: number) { return "$" + n; }\n`,
      "src/lib/__tests__/format.test.ts": `console.assert(true);\n`,
      "src/lib/promo.ts": `export function discount(n: number) { return n * 0.9; }\n`,
      "e2e/checkout.spec.ts": `console.assert(true);\n`,
    },
    change: {
      "src/lib/cart.ts": `export function total(xs: number[]) { return xs.reduce((a, b) => a + b, 0) || 0; }\n`,
      "src/lib/format.ts": `export function money(n: number) { return "$" + n.toFixed(2); }\n`,
      "src/lib/promo.ts": `export function discount(n: number) { return n * 0.8; }\n`,
    },
    expect: {
      changed: {
        "src/lib/cart.ts#total": ["body_changed"],
        "src/lib/format.ts#money": ["body_changed"],
        "src/lib/promo.ts#discount": ["body_changed"],
      },
      affected: [],
      tests: ["src/lib/cart.test.ts import", "src/lib/__tests__/format.test.ts naming"],
      untested: ["src/lib/promo.ts#discount"],
    },
  },
  {
    name: "24-workspace-packages",
    covers: "P2.7: a change in packages/ui (exports point at dist) reaches apps/web; build-only package is a limit",
    projectDir: "apps/web",
    files: {
      "pnpm-workspace.yaml": `packages:\n  - "apps/*"\n  - "packages/*"\n`,
      "apps/web/package.json": `{ "name": "web", "dependencies": { "@repo/ui": "workspace:*", "@repo/legacy": "workspace:*" } }\n`,
      "apps/admin/package.json": `{ "name": "admin" }\n`,
      "apps/admin/src/x.ts": `export const x = 1;\n`,
      "apps/web/tsconfig.json": TSCONFIG,
      "apps/web/src/app/page.tsx": `import { Button } from "@repo/ui";\nimport { legacy } from "@repo/legacy";\nexport default function Home() { return <Button label={String(legacy)} />; }\n`,
      "apps/web/src/app/about/page.tsx": `export default function About() { return <p />; }\n`,
      "packages/ui/package.json": `{ "name": "@repo/ui", "exports": { ".": { "types": "./dist/index.d.ts", "default": "./dist/index.js" } } }\n`,
      "packages/ui/src/index.ts": `export * from "./button";\n`,
      "packages/ui/src/button.tsx": `export function Button(p: { label: string }) { return <button>{p.label}</button>; }\n`,
      "packages/legacy/package.json": `{ "name": "@repo/legacy", "types": "./dist/index.d.ts" }\n`,
      "packages/legacy/dist/index.d.ts": `export declare const legacy: number;\n`,
    },
    symlinks: { "apps/web/node_modules/@repo/legacy": "../../../../packages/legacy" },
    change: {
      "packages/ui/src/button.tsx": `export function Button(p: { label: string }) { return <button type="button">{p.label}</button>; }\n`,
      // Sibling app the project does not depend on: not part of this analysis.
      "apps/admin/src/x.ts": `export const x = 2;\n`,
    },
    expect: {
      changed: { "../../packages/ui/src/button.tsx#Button": ["body_changed"] },
      affected: ["src/app/page.tsx#Home"],
      routes: ["src/app/page.tsx"],
      limits: [{ kind: "workspace-build-output", filePath: "src/app/page.tsx" }],
    },
  },
  {
    name: "25-config-ignore",
    covers: "P2.2: `.dipro/config.json` ignore: the folder is listed as changed but not analyzed",
    files: {
      "tsconfig.json": TSCONFIG,
      ".dipro/config.json": `{ "ignore": ["src/legacy"] }\n`,
      "src/legacy/old.ts": `export function old() { return 1; }\n`,
      "src/lib/x.ts": `export function x() { return 1; }\n`,
      "src/app/page.tsx": `import { old } from "@/legacy/old";\nimport { x } from "@/lib/x";\nexport default function Home() { return <p>{old() + x()}</p>; }\n`,
    },
    change: {
      "src/legacy/old.ts": `export function old() { return 2; }\n`,
      "src/lib/x.ts": `export function x() { return 2; }\n`,
    },
    expect: {
      changed: { "src/lib/x.ts#x": ["body_changed"] },
      affected: ["src/app/page.tsx#Home"],
      routes: ["src/app/page.tsx"],
    },
  },
  {
    name: "26-house-http-wrapper",
    covers:
      "P2.5: httpClient.get(path) → request(method, path) → fetch(buildUrl(path)): endpoint reported at the service",
    files: {
      "tsconfig.json": TSCONFIG,
      "src/lib/http-client.ts": [
        `declare const API_BASE_URL: string;`,
        `function buildUrl(path: string, query?: Record<string, string>) {`,
        `  const url = \`\${API_BASE_URL}\${path}\`;`,
        `  return query ? \`\${url}?\${new URLSearchParams(query)}\` : url;`,
        `}`,
        `async function request<T>(method: string, path: string, options: { query?: Record<string, string>; body?: unknown } = {}): Promise<T> {`,
        `  const response = await fetch(buildUrl(path, options.query), { method, body: JSON.stringify(options.body) });`,
        `  return (await response.json()) as T;`,
        `}`,
        `export const httpClient = {`,
        `  get: <T>(path: string, query?: Record<string, string>) => request<T>("GET", path, { query }),`,
        `  post: <T>(path: string, body?: unknown) => request<T>("POST", path, { body }),`,
        `  delete: <T>(path: string) => request<T>("DELETE", path),`,
        `};`,
        ``,
      ].join("\n"),
      "src/features/journal/api.ts": [
        `import { httpClient } from "@/lib/http-client";`,
        `export const journalApi = {`,
        `  today: () => httpClient.get<string>("/journal/today"),`,
        `  create: (body: unknown) => httpClient.post<string>("/journal", body),`,
        `  remove: (id: string) => httpClient.delete<void>(\`/journal/\${id}\`),`,
        `};`,
        ``,
      ].join("\n"),
      "src/features/journal/DeleteButton.tsx": `import { journalApi } from "./api";\nexport function DeleteButton() { return <button onClick={() => journalApi.remove("1")} />; }\n`,
      "src/features/journal/Today.tsx": `import { journalApi } from "./api";\nexport function Today() { void journalApi.today(); return <p />; }\n`,
    },
    change: {
      "src/features/journal/api.ts": [
        `import { httpClient } from "@/lib/http-client";`,
        `export const journalApi = {`,
        `  today: () => httpClient.get<string>("/journal/today"),`,
        `  create: (body: unknown) => httpClient.post<string>("/journal", body),`,
        `  remove: (id: string) => httpClient.delete<void>(\`/journal/entries/\${id}\`),`,
        `};`,
        ``,
      ].join("\n"),
    },
    expect: {
      // Only the URL text changed: same type, so a body change of the member (P1.3 member symbols).
      changed: { "src/features/journal/api.ts#journalApi.remove": ["body_changed"] },
      affected: ["src/features/journal/DeleteButton.tsx#DeleteButton"],
      categories: { "src/features/journal/api.ts#journalApi.remove": ["api"] },
      api: ["DELETE /journal/entries/:id @ src/features/journal/api.ts#journalApi.remove"],
    },
  },
  {
    name: "27-member-signature-change",
    covers: "Gate V1: a member's new parameter changes that member only, not users of its siblings",
    files: {
      "tsconfig.json": TSCONFIG,
      "src/api/vocab.ts": `export const vocabApi = {\n  detail: (slug: string) => fetch("/v/" + slug),\n  review: (id: string) => fetch("/r/" + id),\n};\n`,
      "src/components/Detail.tsx": `import { vocabApi } from "@/api/vocab";\nexport function Detail() { void vocabApi.detail("a"); return <p />; }\n`,
      "src/components/Review.tsx": `import { vocabApi } from "@/api/vocab";\nexport function Review() { void vocabApi.review("1"); return <p />; }\n`,
    },
    change: {
      "src/api/vocab.ts": `export const vocabApi = {\n  detail: (slug: string, context = "") => fetch("/v/" + slug + context),\n  review: (id: string) => fetch("/r/" + id),\n};\n`,
    },
    expect: {
      changed: { "src/api/vocab.ts#vocabApi.detail": ["signature_changed"] },
      affected: ["src/components/Detail.tsx#Detail"],
    },
  },
  {
    name: "28-nested-object-key-added",
    covers: "Gate V1: a key added to a nested group (`queryKeys.vocabulary.x`) affects no existing reader",
    files: {
      "tsconfig.json": TSCONFIG,
      "src/lib/keys.ts": `export const queryKeys = {\n  vocabulary: {\n    all: ["vocabulary"] as const,\n    detail: (slug: string) => ["vocabulary", slug] as const,\n  },\n  user: { me: ["me"] as const },\n};\n`,
      "src/components/List.tsx": `import { queryKeys } from "@/lib/keys";\nexport function List() { return <p>{queryKeys.vocabulary.all.join()}</p>; }\n`,
      "src/components/Me.tsx": `import { queryKeys } from "@/lib/keys";\nexport function Me() { return <p>{queryKeys.user.me.join()}</p>; }\n`,
      "src/components/Detail.tsx": `import { queryKeys } from "@/lib/keys";\nexport function Detail() { return <p>{queryKeys.vocabulary.detail("a").join()}</p>; }\n`,
    },
    change: {
      "src/lib/keys.ts": `export const queryKeys = {\n  vocabulary: {\n    all: ["vocabulary"] as const,\n    detail: (slug: string) => ["vocabulary", "detail", slug] as const,\n    topics: ["vocabulary", "topics"] as const,\n  },\n  user: { me: ["me"] as const },\n};\n`,
    },
    expect: {
      changed: {
        "src/lib/keys.ts#queryKeys.vocabulary": ["members_added"],
        "src/lib/keys.ts#queryKeys.vocabulary.detail": ["body_changed"],
        "src/lib/keys.ts#queryKeys.vocabulary.topics": ["added"],
      },
      affected: ["src/components/Detail.tsx#Detail"],
    },
  },
  {
    name: "29-formatting-and-comments-only",
    covers: "Gate V1: dropping semicolons, quote style, reflowing and editing comments is not a code change",
    files: {
      "tsconfig.json": TSCONFIG,
      "src/lib/http.ts": `/** Client. */\nexport function request(url: string = "", o: { a?: number } = {}) {\n  const u = url.trim();\n  return fetch(u, { method: "GET", credentials: "include", });\n}\nexport interface Dto {\n  id: string;\n  title: string;\n}\n`,
      "src/components/Card.tsx": `import { request, type Dto } from "@/lib/http";\nexport function Card(p: { d: Dto }) { void request("/x"); return <p>{p.d.title}</p>; }\n`,
    },
    change: {
      "src/lib/http.ts": `// HTTP client (no semicolons now)\nexport function request(url: string = '', o: { a?: number; } = {}) {\n  const u = url.trim()\n  return fetch(u, {\n    method: 'GET',\n    credentials: 'include'\n  })\n}\nexport interface Dto {\n  /** Stable id */\n  id: string\n  /** English fallback */\n  title: string\n}\n`,
    },
    expect: { changed: {}, affected: [] },
  },
  {
    name: "30-typed-object-member-and-spread",
    covers:
      "Gate V1: `meta: Metadata` read as `meta.og` (checker resolves to the type) and `...meta` both see a member change",
    files: {
      "tsconfig.json": TSCONFIG,
      "src/config/meta.ts": `export interface Metadata { title?: string; og?: { image?: string } }\nexport const site = { og: "/og", name: "a" };\nexport const defaultMeta: Metadata = {\n  title: site.name,\n  og: { image: site.og },\n};\n`,
      "src/app/layout.tsx": `import { defaultMeta } from "@/config/meta";\nexport function generateMetadata() { return { ...defaultMeta, og: { ...defaultMeta.og } }; }\nexport default function Layout() { return <html />; }\n`,
      "src/app/page.tsx": `import { site } from "@/config/meta";\nexport default function Page() { return <h1>{site.name}</h1>; }\n`,
    },
    change: {
      "src/config/meta.ts": `export interface Metadata { title?: string; og?: { image?: string } }\nexport const site = { og: "/og?v=2", name: "a" };\nexport const defaultMeta: Metadata = {\n  title: site.name,\n  og: { image: site.og },\n};\n`,
    },
    expect: {
      changed: { "src/config/meta.ts#site.og": ["body_changed"] },
      affected: [
        "src/config/meta.ts#defaultMeta.og",
        "src/config/meta.ts#defaultMeta.og.image",
        "src/app/layout.tsx#generateMetadata",
      ],
      routes: ["src/app/layout.tsx", "src/app/page.tsx"],
    },
  },
  {
    name: "31-nested-interface-field-added",
    covers: "Gate V1: a field added inside a nested `{ ... }` of an interface is an extension; readers are unaffected",
    files: {
      "tsconfig.json": TSCONFIG,
      "src/types/settings.ts": `export interface Settings {\n  theme: string;\n  notifications: { email: boolean };\n}\n`,
      "src/components/Theme.tsx": `import type { Settings } from "@/types/settings";\nexport function Theme(p: { s: Settings }) { return <p>{p.s.theme}</p>; }\n`,
      "src/lib/defaults.ts": `import type { Settings } from "@/types/settings";\nexport const defaults: Settings = { theme: "light", notifications: { email: true } };\n`,
    },
    change: {
      "src/types/settings.ts": `export interface Settings {\n  theme: string;\n  notifications: { email: boolean; push: boolean };\n}\n`,
    },
    expect: {
      changed: { "src/types/settings.ts#Settings": ["members_added"] },
      // `defaults` spells out a Settings literal: it must add `push`. Theme only reads.
      affected: ["src/lib/defaults.ts#defaults"],
    },
  },
  {
    name: "32-method-called-through-interface",
    covers:
      "Gate V1: provider.speak() through an interface reaches the class only at runtime; the factory that hands out instances carries the change",
    files: {
      "tsconfig.json": TSCONFIG,
      "src/audio/provider.ts": [
        `export interface AudioProvider { speak(text: string): void; stop(): void }`,
        `export class TtsProvider implements AudioProvider {`,
        `  speak(text: string) { console.log(text); }`,
        `  stop() {}`,
        `}`,
        `export function getProvider(): AudioProvider { return new TtsProvider(); }`,
        `export function sayNow(text: string) { new TtsProvider().stop(); return text; }`,
        ``,
      ].join("\n"),
      "src/hooks/useSpeech.ts": `import { getProvider } from "@/audio/provider";\nexport function useSpeech() { return (t: string) => getProvider().speak(t); }\n`,
      "src/components/Speaker.tsx": `import { useSpeech } from "@/hooks/useSpeech";\nexport function Speaker() { const say = useSpeech(); return <button onClick={() => say("hi")} />; }\n`,
      "src/components/Quiet.tsx": `import { sayNow } from "@/audio/provider";\nexport function Quiet() { return <p>{sayNow("x")}</p>; }\n`,
    },
    change: {
      "src/audio/provider.ts": [
        `export interface AudioProvider { speak(text: string): void; stop(): void }`,
        `export class TtsProvider implements AudioProvider {`,
        `  speak(text: string) { console.log(text.toUpperCase()); }`,
        `  stop() {}`,
        `}`,
        `export function getProvider(): AudioProvider { return new TtsProvider(); }`,
        `export function sayNow(text: string) { new TtsProvider().stop(); return text; }`,
        ``,
      ].join("\n"),
    },
    expect: {
      changed: { "src/audio/provider.ts#TtsProvider.speak": ["body_changed"] },
      // getProvider hands out instances whose speak() changed; sayNow only calls stop() on its own instance.
      affected: [
        "src/audio/provider.ts#getProvider",
        "src/hooks/useSpeech.ts#useSpeech",
        "src/components/Speaker.tsx#Speaker",
      ],
    },
  },
  {
    name: "33-redux-slice-change",
    covers:
      "P5.1/P5.2: a reducer change reaches what reads the slice through useSelector / RootState selectors, by store key",
    files: {
      "tsconfig.json": TSCONFIG,
      "src/state/user-slice.ts": [
        `import { createSlice } from "@reduxjs/toolkit";`,
        `export const userSlice = createSlice({`,
        `  name: "user",`,
        `  initialState: { name: "", role: "guest" },`,
        `  reducers: { rename: (s, a: { payload: string }) => { s.name = a.payload; } },`,
        `});`,
        ``,
      ].join("\n"),
      "src/state/settings-slice.ts": `import { createSlice } from "@reduxjs/toolkit";\nexport const settingsSlice = createSlice({ name: "settings", initialState: { theme: "light" }, reducers: {} });\n`,
      "src/state/store.ts": [
        `import { configureStore } from "@reduxjs/toolkit";`,
        `import { userSlice } from "./user-slice";`,
        `import { settingsSlice } from "./settings-slice";`,
        `export const store = configureStore({ reducer: { user: userSlice.reducer, settings: settingsSlice.reducer } });`,
        `export type RootState = ReturnType<typeof store.getState>;`,
        ``,
      ].join("\n"),
      "src/state/selectors.ts": `import type { RootState } from "./store";\nexport const selectIsAdmin = (state: RootState) => state.user.role === "admin";\n`,
      "src/components/Header.tsx": `import { useSelector } from "react-redux";\nimport type { RootState } from "@/state/store";\nexport function Header() { const name = useSelector((s: RootState) => s.user.name); return <h1>{name}</h1>; }\n`,
      "src/components/AdminBadge.tsx": `import { useSelector } from "react-redux";\nimport { selectIsAdmin } from "@/state/selectors";\nexport function AdminBadge() { return useSelector(selectIsAdmin) ? <b>admin</b> : null; }\n`,
      "src/components/Footer.tsx": `import { useSelector } from "react-redux";\nimport type { RootState } from "@/state/store";\nexport function Footer() { const t = useSelector((s: RootState) => s.settings.theme); return <footer>{t}</footer>; }\n`,
    },
    change: {
      "src/state/user-slice.ts": [
        `import { createSlice } from "@reduxjs/toolkit";`,
        `export const userSlice = createSlice({`,
        `  name: "user",`,
        `  initialState: { name: "", role: "guest" },`,
        `  reducers: { rename: (s, a: { payload: string }) => { s.name = a.payload.trim(); } },`,
        `});`,
        ``,
      ].join("\n"),
    },
    expect: {
      changed: { "src/state/user-slice.ts#userSlice": ["body_changed"] },
      // Footer reads the settings slice only. The store references the slice's reducer directly.
      affected: [
        "src/state/store.ts#store",
        "src/state/selectors.ts#selectIsAdmin",
        "src/components/Header.tsx#Header",
        "src/components/AdminBadge.tsx#AdminBadge",
      ],
      state: ["redux_slice user -> src/components/Header.tsx#Header,src/state/selectors.ts#selectIsAdmin"],
      risks: {
        "src/state/user-slice.ts#userSlice": {
          level: "medium",
          rules: ["state-change", "wide-reach", "no-related-test"],
        },
      },
    },
  },
  {
    name: "34-context-provider-change",
    covers: "P5.1/P5.2: the value a context provider puts in reaches every useContext reader of that context",
    files: {
      "tsconfig.json": TSCONFIG,
      "src/auth/context.tsx": [
        `import { createContext, useContext, useState, type ReactNode } from "react";`,
        `export const AuthContext = createContext<{ user: string } | null>(null);`,
        `export function AuthProvider({ children }: { children: ReactNode }) {`,
        `  const [user] = useState("guest");`,
        `  return <AuthContext.Provider value={{ user }}>{children}</AuthContext.Provider>;`,
        `}`,
        `export const useAuth = () => useContext(AuthContext);`,
        ``,
      ].join("\n"),
      "src/components/Profile.tsx": `import { useAuth } from "@/auth/context";\nexport function Profile() { return <p>{useAuth()?.user}</p>; }\n`,
      "src/components/Nav.tsx": `import { useContext } from "react";\nimport { AuthContext } from "@/auth/context";\nexport function Nav() { return <nav>{useContext(AuthContext)?.user}</nav>; }\n`,
      "src/components/Plain.tsx": `export function Plain() { return <p>static</p>; }\n`,
    },
    change: {
      "src/auth/context.tsx": [
        `import { createContext, useContext, useState, type ReactNode } from "react";`,
        `export const AuthContext = createContext<{ user: string } | null>(null);`,
        `export function AuthProvider({ children }: { children: ReactNode }) {`,
        `  const [user] = useState(() => localStorage.getItem("user") ?? "guest");`,
        `  return <AuthContext.Provider value={{ user }}>{children}</AuthContext.Provider>;`,
        `}`,
        `export const useAuth = () => useContext(AuthContext);`,
        ``,
      ].join("\n"),
    },
    expect: {
      changed: { "src/auth/context.tsx#AuthProvider": ["body_changed"] },
      affected: [
        "src/auth/context.tsx#AuthContext",
        "src/auth/context.tsx#useAuth",
        "src/components/Profile.tsx#Profile",
        "src/components/Nav.tsx#Nav",
      ],
      state: ["react_context AuthContext -> src/auth/context.tsx#useAuth,src/components/Nav.tsx#Nav"],
    },
  },
  {
    name: "35-query-invalidation-precise",
    covers: "P5.1/P5.2: invalidateQueries reaches readers whose key it prefixes, through a key factory; not other keys",
    files: {
      "tsconfig.json": TSCONFIG,
      "src/query/keys.ts": [
        `export const todoKeys = {`,
        `  all: ["todos"] as const,`,
        `  list: (f: string) => [...todoKeys.all, "list", f] as const,`,
        `  detail: (id: string) => [...todoKeys.all, "detail", id] as const,`,
        `};`,
        ``,
      ].join("\n"),
      "src/query/mutations.ts": [
        `import { useMutation, useQueryClient } from "@tanstack/react-query";`,
        `import { todoKeys } from "./keys";`,
        `export function useAddTodo() {`,
        `  const qc = useQueryClient();`,
        `  return useMutation({ mutationFn: async (t: string) => t, onSuccess: () => qc.invalidateQueries({ queryKey: todoKeys.all }) });`,
        `}`,
        `export function useRenameTodo(id: string) {`,
        `  const qc = useQueryClient();`,
        `  return useMutation({`,
        `    mutationFn: async (t: string) => t,`,
        `    onSuccess: () => qc.invalidateQueries({ queryKey: todoKeys.detail(id) }),`,
        `  });`,
        `}`,
        ``,
      ].join("\n"),
      "src/components/TodoList.tsx": `import { useQuery } from "@tanstack/react-query";\nimport { todoKeys } from "@/query/keys";\nexport function TodoList() { const q = useQuery({ queryKey: todoKeys.list("open"), queryFn: async () => [] }); return <ul>{q.data?.length}</ul>; }\n`,
      "src/components/TodoDetail.tsx": `import { useQuery } from "@tanstack/react-query";\nimport { todoKeys } from "@/query/keys";\nexport function TodoDetail({ id }: { id: string }) { const q = useQuery({ queryKey: todoKeys.detail(id), queryFn: async () => id }); return <p>{q.data}</p>; }\n`,
      "src/components/Stats.tsx": `import { useQuery } from "@tanstack/react-query";\nexport function Stats() { const q = useQuery({ queryKey: ["stats"], queryFn: async () => 1 }); return <p>{q.data}</p>; }\n`,
      "src/components/RenameButton.tsx": `import { useRenameTodo } from "@/query/mutations";\nexport function RenameButton({ id }: { id: string }) { const m = useRenameTodo(id); return <button onClick={() => m.mutate("x")} />; }\n`,
    },
    change: {
      "src/query/mutations.ts": [
        `import { useMutation, useQueryClient } from "@tanstack/react-query";`,
        `import { todoKeys } from "./keys";`,
        `export function useAddTodo() {`,
        `  const qc = useQueryClient();`,
        `  return useMutation({ mutationFn: async (t: string) => t, onSuccess: () => qc.invalidateQueries({ queryKey: todoKeys.all }) });`,
        `}`,
        `export function useRenameTodo(id: string) {`,
        `  const qc = useQueryClient();`,
        `  return useMutation({`,
        `    mutationFn: async (t: string) => t,`,
        `    onSuccess: () => qc.invalidateQueries({ queryKey: todoKeys.detail(id), refetchType: "all" }),`,
        `  });`,
        `}`,
        ``,
      ].join("\n"),
    },
    expect: {
      changed: { "src/query/mutations.ts#useRenameTodo": ["body_changed"] },
      // ["todos","detail",id] cannot address ["todos","list",f] nor ["stats"].
      affected: ["src/components/RenameButton.tsx#RenameButton", "src/components/TodoDetail.tsx#TodoDetail"],
      state: ["query_key todos -> src/components/TodoDetail.tsx#TodoDetail"],
    },
  },
  {
    name: "36-zustand-store-change",
    covers: "P5.1: a Zustand store is listed with the components that select from it",
    files: {
      "tsconfig.json": TSCONFIG,
      "src/store/counter.ts": [
        `import { create } from "zustand";`,
        `type S = { count: number; inc: () => void };`,
        `export const useCounter = create<S>()((set) => ({ count: 0, inc: () => set((s) => ({ count: s.count + 1 })) }));`,
        ``,
      ].join("\n"),
      "src/components/Counter.tsx": `import { useCounter } from "@/store/counter";\nexport function Counter() { const n = useCounter((s) => s.count); return <p>{n}</p>; }\n`,
    },
    change: {
      "src/store/counter.ts": [
        `import { create } from "zustand";`,
        `type S = { count: number; inc: () => void };`,
        `export const useCounter = create<S>()((set) => ({ count: 0, inc: () => set((s) => ({ count: s.count + 2 })) }));`,
        ``,
      ].join("\n"),
    },
    expect: {
      changed: { "src/store/counter.ts#useCounter": ["body_changed"] },
      affected: ["src/components/Counter.tsx#Counter"],
      state: ["zustand_store useCounter -> src/components/Counter.tsx#Counter"],
    },
  },
  {
    name: "37-affected-writer-does-not-spread",
    covers: "P5.2: a writer reached only through a call still invalidates the same keys: its readers are not affected",
    files: {
      "tsconfig.json": TSCONFIG,
      "src/lib/title.ts": `export const title = (t: string) => t;\n`,
      "src/query/mutations.ts": [
        `import { useMutation, useQueryClient } from "@tanstack/react-query";`,
        `import { title } from "@/lib/title";`,
        `export function useAddTodo() {`,
        `  const qc = useQueryClient();`,
        `  return useMutation({ mutationFn: async (t: string) => title(t), onSuccess: () => qc.invalidateQueries({ queryKey: ["todos"] }) });`,
        `}`,
        ``,
      ].join("\n"),
      "src/components/TodoList.tsx": `import { useQuery } from "@tanstack/react-query";\nexport function TodoList() { const q = useQuery({ queryKey: ["todos", "list"], queryFn: async () => [] }); return <ul>{q.data?.length}</ul>; }\n`,
    },
    change: { "src/lib/title.ts": `export const title = (t: string) => t.trim();\n` },
    expect: {
      changed: { "src/lib/title.ts#title": ["body_changed"] },
      affected: ["src/query/mutations.ts#useAddTodo"],
      state: [],
    },
  },
  {
    name: "38-route-group-layout",
    covers: "P1 routes: a route group's layout wraps only the routes in its folder, though groups share the URL /",
    files: {
      "tsconfig.json": TSCONFIG,
      "src/components/Shell.tsx": `export function Shell({ children }: { children: React.ReactNode }) { return <main>{children}</main>; }\n`,
      "src/app/(app)/layout.tsx": `import { Shell } from "@/components/Shell";\nexport default function AppLayout({ children }: { children: React.ReactNode }) { return <Shell>{children}</Shell>; }\n`,
      "src/app/(app)/dashboard/page.tsx": `export default function Dashboard() { return <p>d</p>; }\n`,
      "src/app/(auth)/login/page.tsx": `export default function Login() { return <p>l</p>; }\n`,
    },
    change: {
      "src/components/Shell.tsx": `export function Shell({ children }: { children: React.ReactNode }) { return <main className="x">{children}</main>; }\n`,
    },
    expect: {
      changed: { "src/components/Shell.tsx#Shell": ["body_changed"] },
      affected: ["src/app/(app)/layout.tsx#AppLayout"],
      routes: ["src/app/(app)/layout.tsx", "src/app/(app)/dashboard/page.tsx"],
    },
  },
  {
    name: "39-mutation-payload-not-cache-write",
    covers: "P5.2: a changed mutation payload, with the invalidation untouched, does not reach the key's readers",
    files: {
      "tsconfig.json": TSCONFIG,
      "src/query/mutations.ts": [
        `import { useMutation, useQueryClient } from "@tanstack/react-query";`,
        `export function useReview() {`,
        `  const qc = useQueryClient();`,
        `  return useMutation({`,
        `    mutationFn: async (id: string) => id,`,
        `    onSuccess: () => qc.invalidateQueries({ queryKey: ["dashboard"] }),`,
        `  });`,
        `}`,
        ``,
      ].join("\n"),
      "src/components/Dashboard.tsx": `import { useQuery } from "@tanstack/react-query";\nexport function Dashboard() { const q = useQuery({ queryKey: ["dashboard"], queryFn: async () => 1 }); return <p>{q.data}</p>; }\n`,
    },
    change: {
      "src/query/mutations.ts": [
        `import { useMutation, useQueryClient } from "@tanstack/react-query";`,
        `export function useReview() {`,
        `  const qc = useQueryClient();`,
        `  return useMutation({`,
        `    mutationFn: async (id: string) => id.trim(),`,
        `    onSuccess: () => qc.invalidateQueries({ queryKey: ["dashboard"] }),`,
        `  });`,
        `}`,
        ``,
      ].join("\n"),
    },
    expect: {
      changed: { "src/query/mutations.ts#useReview": ["body_changed"] },
      affected: [],
      state: [],
    },
  },
  {
    name: "40-wrapped-signature-is-not-a-change",
    covers:
      "CI trial: a formatter wrapping parameters and a call chain over lines (trailing comma, no semicolons, JSDoc dropped) is not a change",
    files: {
      "tsconfig.json": TSCONFIG,
      "src/hooks/use-session.ts": [
        `import { useEffect } from "react";`,
        `/** Tracks study time. */`,
        `export function useSession(kind: string, ref?: string, enabled = true): void {`,
        `  useEffect(() => { if (!enabled) return; void Promise.resolve(kind).then(String).catch(() => ref); }, [kind, ref, enabled]);`,
        `}`,
        ``,
      ].join("\n"),
      "src/components/Lesson.tsx": `import { useSession } from "@/hooks/use-session";\nexport function Lesson() { useSession("lesson"); return <p />; }\n`,
    },
    change: {
      "src/hooks/use-session.ts": [
        `import { useEffect } from 'react'`,
        `export function useSession(`,
        `  kind: string,`,
        `  ref?: string,`,
        `  enabled = true,`,
        `): void {`,
        `  useEffect(() => {`,
        `    if (!enabled) return`,
        `    void Promise.resolve(kind)`,
        `      .then(String)`,
        `      .catch(() => ref)`,
        `  }, [kind, ref, enabled])`,
        `}`,
        ``,
      ].join("\n"),
    },
    expect: { changed: {}, affected: [] },
  },
];

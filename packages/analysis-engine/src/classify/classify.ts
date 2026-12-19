import type { ApiCall, ChangeCategory, ChangedSymbol, Classification } from "@dipro/domain";

/**
 * M03.2 rule-based change classification. Rules look only at the lines that changed inside a symbol plus the
 * file's imports and path; every label records the rule and line that fired. No source text is stored.
 */

const IS_TEST = /(\.(test|spec)\.[cm]?[jt]sx?$)|(^|\/)(__tests__|e2e|cypress|playwright)\//;
export const isTestFile = (path: string, testDirs: string[] = []) =>
  IS_TEST.test(path) || testDirs.some((d) => path.startsWith(d.replace(/\/?\*.*$/, "").replace(/\/$/, "") + "/"));

type Line = { n: number; text: string };
type Rule = {
  category: ChangeCategory;
  id: string;
  confidence: number;
  line: RegExp;
  /** Required import (module specifier regex) for the line rule to apply. */
  needsImport?: RegExp;
  kinds?: ChangedSymbol["kind"][];
};

const RULES: Rule[] = [
  {
    category: "validation",
    id: "validation:schema",
    confidence: 0.9,
    line: /\b(z|yup|v)\.\w+\(|\.(min|max|email|regex|refine|superRefine|nonempty|required|length|url|uuid)\(|useForm\b|register\(|zodResolver|yupResolver|\brules=\{/,
    needsImport: /^(zod|yup|valibot|react-hook-form|@hookform\/|joi)/,
  },
  {
    category: "api",
    id: "api:response-handling",
    confidence: 0.8,
    line: /\b(response|res|err(or)?)\.(status|data|ok|headers)\b|\bstatus\s*[!=]==?\s*[1-5]\d\d\b|interceptors\.|baseURL|\bheaders\s*:/,
  },
  {
    category: "auth",
    id: "auth:identifier",
    confidence: 0.8,
    // Auth-specific names only: plain `session`, `refresh`, `token` and `role` are common domain words
    // (a learning session, refreshXp, design tokens, ARIA role) and were wrong on real repos.
    line: /\b(access_?token|refresh_?token|id_?token|auth_?token|session_?token|jwt\w*|bearer|authorization|sign_?(in|out|up)\w*|log_?(in|out)\w*|password\w*|credentials?|csrf\w*|getSession|useSession|getServerSession|setCookie|\w*auth(?!or)\w*)\b|\b40[13]\b/i,
  },
  {
    category: "state",
    id: "state:store",
    confidence: 0.85,
    line: /\b(createSlice|configureStore|useSelector|useDispatch|useAppSelector|useAppDispatch|dispatch\(|createContext|useContext|useReducer|useStore|useQuery|useMutation|useInfiniteQuery|useSuspenseQuery|queryClient|invalidateQueries|setQueryData|queryKey|mutationFn|atom\(|useAtom)\b/,
  },
  {
    category: "database",
    id: "database:query",
    confidence: 0.85,
    line: /\b(prisma|db|tx)\.\w+|\$queryRaw|\bsql`|\.(findMany|findUnique|findFirst|upsert|insertInto|selectFrom)\(/,
    needsImport: /prisma|drizzle|kysely|knex|mongoose|typeorm|@supabase|postgres|pg$|mysql|sqlite/,
  },
  {
    category: "config",
    id: "config:env",
    confidence: 0.7,
    line: /\bprocess\.env\.|\bimport\.meta\.env\./,
  },
  {
    category: "ui",
    id: "ui:jsx",
    confidence: 0.9,
    // A tag starts after an operator/space/bracket; `Promise<Metadata>` (a generic) follows an identifier.
    line: /(^|[\s(={?:&|,])<\/?[A-Za-z][\w.]*(\s|>|\/>)|\/>|\bclassName=|\bstyle=\{|\bcn\(|\bclsx\(/,
    kinds: ["component", "variable", "function", "module"],
  },
];

// Decisions, not plumbing: `await`, `return`, `=>` and generics (`<T>`) are not business logic on their own.
const LOGIC =
  /\b(if|else|switch|case|throw)\b|[!=]==|\s[<>]=?\s|&&|\|\||\?\?|\?\s[^:]+:|\.(filter|reduce|sort|find|some|every)\(/;

/** Code of a line without comments and string contents: words in copy or data are not identifiers. */
const codeOnly = (l: string) =>
  /^(\*|\/\*)/.test(l) // inside a block / JSDoc comment (lines are trimmed)
    ? ""
    : l
        .replace(/\/\/.*$/, "")
        .replace(/\/\*.*?\*\//g, "")
        .replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\$]|\\.)*`/g, '""');

/** Lines present on one side only (multiset difference), with line numbers. Whitespace is ignored. */
function changedLines(before: string[], beforeStart: number, after: string[], afterStart: number): Line[] {
  const count = new Map<string, number>();
  for (const l of before) count.set(l.trim(), (count.get(l.trim()) ?? 0) + 1);
  const out: Line[] = [];
  after.forEach((l, i) => {
    const k = l.trim();
    const c = count.get(k) ?? 0;
    if (c > 0) count.set(k, c - 1);
    else if (k) out.push({ n: afterStart + i, text: k });
  });
  // Removed lines matter too (a deleted `if (status === 401)` is an auth/API change). Line = base revision.
  const left = new Map(count);
  before.forEach((l, i) => {
    const k = l.trim();
    const c = left.get(k) ?? 0;
    if (c > 0 && k) {
      left.set(k, c - 1);
      out.push({ n: beforeStart + i, text: k });
    }
  });
  return out;
}

const imports = (text: string | null) =>
  text ? [...text.matchAll(/(?:from\s+|import\s*\(\s*|require\(\s*)["']([^"']+)["']/g)].map((m) => m[1]!) : [];

function add(out: Map<ChangeCategory, Classification>, c: Classification) {
  const prev = out.get(c.category);
  if (!prev || c.confidence > prev.confidence) out.set(c.category, c);
}

export const CACHE_WRITE_RULE = "state:cache-write";

export interface ClassifyInput {
  symbol: ChangedSymbol;
  beforeText: string | null;
  afterText: string | null;
  apiCalls: ApiCall[];
  testDirs?: string[];
  /** Query cache writes (`invalidateQueries`, `setQueryData`) inside this symbol. */
  cacheWrites?: { line: number; endLine?: number }[];
}

export function classifySymbol({
  symbol,
  beforeText,
  afterText,
  apiCalls,
  testDirs,
  cacheWrites,
}: ClassifyInput): Classification[] {
  if (isTestFile(symbol.filePath, testDirs)) return [{ category: "test", confidence: 1, rule: "test:path" }];
  const slice = (text: string | null, r?: { startLine: number; endLine: number }) =>
    text && r ? text.split("\n").slice(r.startLine - 1, r.endLine) : [];
  const lines = changedLines(
    slice(beforeText, symbol.before),
    symbol.before?.startLine ?? 1,
    slice(afterText, symbol.after),
    symbol.after?.startLine ?? 1,
  );
  const deps = new Set([...imports(beforeText), ...imports(afterText)]);
  const out = new Map<ChangeCategory, Classification>();

  for (const call of apiCalls)
    if (call.symbolId === symbol.symbolId && lines.some((l) => l.n === call.line))
      add(out, { category: "api", confidence: 0.95, rule: "api:http-call", line: call.line });

  // A changed line inside the call that invalidates or sets a cached query: readers of that key see the change.
  for (const w of cacheWrites ?? [])
    if (lines.some((l) => l.n >= w.line && l.n <= (w.endLine ?? w.line)))
      add(out, { category: "state", confidence: 0.9, rule: CACHE_WRITE_RULE, line: w.line });

  for (const rule of RULES) {
    if (rule.kinds && !rule.kinds.includes(symbol.kind)) continue;
    if (rule.needsImport && ![...deps].some((d) => rule.needsImport!.test(d))) continue;
    const hit = lines.find((l) => rule.line.test(codeOnly(l.text)));
    if (hit) add(out, { category: rule.category, confidence: rule.confidence, rule: rule.id, line: hit.n });
  }
  if (/(^|\/)(auth|login|logout|sign-?in|sign-?up)[\w.-]*(\/|$)/i.test(symbol.filePath))
    add(out, { category: "auth", confidence: 0.6, rule: "auth:path" });
  const configFile = FILE_RULES.find(([, c, rule]) => c === "config" && rule === "config:file")![0];
  if (configFile.test(symbol.filePath)) add(out, { category: "config", confidence: 1, rule: "config:file" });
  if (/(^|\/)(services?|api)\//.test(symbol.filePath) && !out.has("api"))
    add(out, { category: "api", confidence: 0.5, rule: "api:path" });

  const specific = [...out.keys()].some((c) => c !== "ui" && c !== "config");
  if (!specific && symbol.kind !== "interface" && symbol.kind !== "type") {
    const hit = lines.find(
      (l) => LOGIC.test(codeOnly(l.text)) && !RULES.find((r) => r.category === "ui")!.line.test(codeOnly(l.text)),
    );
    if (hit) add(out, { category: "business_logic", confidence: 0.5, rule: "logic:control-flow", line: hit.n });
  }
  return [...out.values()].sort((a, b) => b.confidence - a.confidence);
}

const FILE_RULES: [RegExp, ChangeCategory, string][] = [
  [
    /(^|\/)package\.json$|(^|\/)(pnpm-lock\.yaml|yarn\.lock|package-lock\.json|bun\.lockb?)$/,
    "dependency",
    "dependency:manifest",
  ],
  [/(^|\/)\.env(\.[\w.-]+)?$/, "config", "config:env-file"], // path only: env files are never read
  [
    /(^|\/)([\w.-]+\.config\.[cm]?[jt]s|tsconfig[\w.-]*\.json|jsconfig\.json|\.eslintrc[\w.]*|\.prettierrc[\w.]*|vercel\.json|\.babelrc|Dockerfile|docker-compose[\w.-]*\.ya?ml)$/,
    "config",
    "config:file",
  ],
  [/\.(css|scss|sass|less|styl)$/, "ui", "ui:stylesheet"],
  [/(^|\/)(schema\.prisma|migrations\/.+|[\w-]+\.sql)$/, "database", "database:schema"],
];

/** Changed files that have no symbols (styles, manifests, env, config, schema). */
export function classifyFile(path: string, testDirs?: string[]): Classification[] | undefined {
  if (isTestFile(path, testDirs)) return [{ category: "test", confidence: 1, rule: "test:path" }];
  const hits = FILE_RULES.filter(([re]) => re.test(path)).map(([, category, rule]) => ({
    category,
    confidence: 1,
    rule,
  }));
  return hits.length ? hits : undefined;
}

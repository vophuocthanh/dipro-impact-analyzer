import { expect, it } from "vitest";
import { extractSymbolsFromText } from "../src/code-intelligence/indexer.ts";

const same = (a: string, b: string) => {
  const hash = (body: string) =>
    extractSymbolsFromText("x.tsx", `export function A() { ${body} }`).find((s) => s.name === "A")!.contentHash;
  return hash(a) === hash(b);
};

it.each([
  ["URL in JSX text", "return <p>see https://a.com now</p>", "return <p>see https://b.com later</p>"],
  ["space between inline JSX", "return <p><b>a</b> x</p>", "return <p><b>a</b>x</p>"],
  ["apostrophe in JSX text", "return <p>don't go</p>", "return <p>don't stay</p>"],
  ["regex containing //", "return /[//]a/.test(q)", "return /[//]b/.test(q)"],
  ["early return", "return; x()", "return x()"],
  ["empty loop body", "while (x()); y()", "while (x()) y()"],
  ["for header", "for (a; b; ) c()", "for (a; ; b) c()"],
  ["spaces in a template", "return `a  ${x} b`", "return `a ${x} b`"],
  ["spaces in a string", `return "a  b"`, `return "a b"`],
])("a code change is seen: %s", (_, a, b) => expect(same(a, b)).toBe(false));

it.each([
  ["semicolons and quotes", `const a = "x"; return a;`, `const a = 'x'\nreturn a`],
  ["wrapped chain", "return p.then(a).catch(b);", "return p\n  .then(a)\n  .catch(b)"],
  ["trailing comma", "return f(a, [b, c]);", "return f(\n a,\n [b, c,],\n)"],
  ["wrapped JSX text", "return <p>one two <b>x</b></p>", "return <p>\n  one\n  two <b>x</b>\n</p>"],
  ["comments", "return <p>a</p>", "// note\nreturn <p>a{/* note */}</p>"],
  ["leading semicolon", "f(); [1].map(g);", "f()\n;[1].map(g)"],
  ["type member separators", "let a: { b: string; c: number };", "let a: {\n b: string,\n c: number\n}"],
])("formatting is not a change: %s", (_, a, b) => expect(same(a, b)).toBe(true));

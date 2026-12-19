import { isSecretPath } from "@dipro/domain";

export { isSecretPath };

const PATTERNS: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bAKIA[0-9A-Z]{16}\b/, // AWS access key id
  /\b(sk|pk|rk)[-_](live|test|ant|proj)?[-_]?[A-Za-z0-9_-]{16,}/, // Stripe, Anthropic, OpenAI style
  /\bgh[pousr]_[A-Za-z0-9]{30,}\b/, // GitHub tokens
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/, // Slack
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, // JWT
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:[^\s@/]+@/i, // credentials in a URL
  /(pass(word|wd)?|secret|token|api[-_]?key|private[-_]?key|client[-_]?secret)["']?\s*[:=]\s*["'`][^"'`\s]{6,}["'`]/i,
];

/** Shannon entropy per character. */
function entropy(s: string): number {
  const n = new Map<string, number>();
  for (const c of s) n.set(c, (n.get(c) ?? 0) + 1);
  let h = 0;
  for (const k of n.values()) h -= (k / s.length) * Math.log2(k / s.length);
  return h;
}

/** A quoted literal of 20+ chars without spaces that looks random (a key, not a word or a path). */
const highEntropy = (line: string) =>
  [...line.matchAll(/["'`]([A-Za-z0-9+/=_-]{20,})["'`]/g)].some(
    ([, v]) => entropy(v!) > 4.2 && /\d/.test(v!) && /[a-z]/i.test(v!),
  );

/** Lines that may carry a secret become `[REDACTED]`. Returns the text and how many lines were dropped. */
export function scrubSecrets(text: string): { text: string; redacted: number } {
  let redacted = 0;
  const out = text.split("\n").map((l) => {
    if (PATTERNS.some((p) => p.test(l)) || highEntropy(l)) {
      redacted++;
      return `${l.match(/^\s*/)![0]}[REDACTED: possible secret]`;
    }
    return l;
  });
  return { text: out.join("\n"), redacted };
}

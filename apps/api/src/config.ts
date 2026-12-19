import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface ApiConfig {
  host: string;
  port: number;
  /** Bearer token every request must carry (P3.3 local token). */
  token: string;
  /** Real paths projects may be registered from (P3.8). */
  allowedRoots: string[];
  /** Exact origin allowed by CORS (the dashboard). */
  webOrigin: string;
  /** Analyses run at the same time. Each needs ~1–1.5 GB on a mid-size repo (measured, ADR-008). */
  concurrency: number;
  /** Waiting analyses beyond this get 503. */
  maxQueue: number;
  databaseUrl: string;
  /** Phase 6. Off unless DIPRO_AI=claude. */
  ai: { model?: string; effort?: "low" | "medium" | "high" | "xhigh" | "max"; language: string } | null;
}

const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;

/** Token from DIPRO_TOKEN, else a random one persisted in ~/.dipro/api-token (mode 600) for the dashboard/CLI. */
function localToken(): string {
  if (process.env.DIPRO_TOKEN) return process.env.DIPRO_TOKEN;
  const dir = join(homedir(), ".dipro");
  const file = join(dir, "api-token");
  if (existsSync(file)) return readFileSync(file, "utf8").trim();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const token = randomBytes(32).toString("base64url");
  writeFileSync(file, token, { mode: 0o600 });
  return token;
}

export function loadApiConfig(env = process.env): ApiConfig {
  if (!env.DATABASE_URL) throw new Error("DATABASE_URL is not set (see .env.example)");
  const roots = (env.DIPRO_ALLOWED_ROOTS ?? homedir())
    .split(",")
    .map((r) => r.trim())
    .filter(Boolean);
  return {
    // Never 0.0.0.0: the API reads source code on this machine (ADR-006).
    host: "127.0.0.1",
    port: Number(env.DIPRO_API_PORT ?? 4000),
    token: localToken(),
    allowedRoots: roots.filter(existsSync).map((r) => realpathSync(r)),
    webOrigin: env.DIPRO_WEB_ORIGIN ?? "http://localhost:3000",
    concurrency: Number(env.DIPRO_CONCURRENCY ?? 2),
    maxQueue: Number(env.DIPRO_MAX_QUEUE ?? 20),
    databaseUrl: env.DATABASE_URL,
    ai: aiConfig(env),
  };
}

function aiConfig(env: NodeJS.ProcessEnv): ApiConfig["ai"] {
  const which = env.DIPRO_AI?.trim().toLowerCase();
  if (!which || which === "off") return null;
  if (which !== "claude") throw new Error(`DIPRO_AI=${which}: only "claude" is supported (or "off")`);
  const effort = env.DIPRO_AI_EFFORT as (typeof EFFORTS)[number] | undefined;
  if (effort && !EFFORTS.includes(effort)) throw new Error(`DIPRO_AI_EFFORT must be one of ${EFFORTS.join(", ")}`);
  return { model: env.DIPRO_AI_MODEL || undefined, effort, language: env.DIPRO_AI_LANGUAGE || "Vietnamese" };
}

/**
 * Server-side proxy to the local API. The browser never sees the API token: it is read here, on the machine,
 * and added to each call. Same origin for the browser, so the API needs no CORS for the dashboard.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const API = process.env.DIPRO_API_URL ?? "http://127.0.0.1:4000";
let token: string | undefined;
const apiToken = () =>
  (token ??= process.env.DIPRO_TOKEN ?? readFileSync(join(homedir(), ".dipro", "api-token"), "utf8").trim());

async function proxy(req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const url = new URL(req.url);
  const target = `${API}/api/v1/${path.map(encodeURIComponent).join("/")}${url.search}`;
  let auth: string;
  try {
    auth = `Bearer ${apiToken()}`;
  } catch {
    return Response.json(
      { error: { code: "unavailable", message: "No API token: start the API once, or set DIPRO_TOKEN" } },
      { status: 503 },
    );
  }
  const headers = new Headers({ authorization: auth });
  const type = req.headers.get("content-type");
  if (type) headers.set("content-type", type);
  try {
    const res = await fetch(target, {
      method: req.method,
      headers,
      body: req.method === "GET" || req.method === "HEAD" ? undefined : await req.text(),
      signal: req.signal, // a closed EventSource closes the upstream stream too
      cache: "no-store",
    });
    // Body streamed through as is (SSE included).
    const out = new Headers();
    for (const h of ["content-type", "cache-control", "retry-after", "content-disposition"]) {
      const v = res.headers.get(h);
      if (v) out.set(h, v);
    }
    return new Response(res.body, { status: res.status, headers: out });
  } catch {
    return Response.json(
      {
        error: {
          code: "unavailable",
          message: `The API is not reachable at ${API}. Start it with: pnpm --filter @dipro/api dev`,
        },
      },
      { status: 502 },
    );
  }
}

export const dynamic = "force-dynamic";
export { proxy as GET, proxy as POST, proxy as PUT, proxy as PATCH, proxy as DELETE };

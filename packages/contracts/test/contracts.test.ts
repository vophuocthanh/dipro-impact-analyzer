import { describe, expect, it } from "vitest";
import { CreateAnalysisBody, GraphQuery, UpdateProjectBody } from "../src/index.ts";

describe("contracts", () => {
  it("rejects refs that git would read as options", () => {
    expect(CreateAnalysisBody.safeParse({ base: "--output=/tmp/x" }).success).toBe(false);
    expect(CreateAnalysisBody.safeParse({ base: "main bad" }).success).toBe(false);
    expect(CreateAnalysisBody.safeParse({ base: "HEAD~1", head: "feature/x" }).success).toBe(true);
  });
  it("coerces and caps graph queries", () => {
    expect(GraphQuery.parse({ depth: "3", kinds: "calls,renders" })).toMatchObject({
      depth: 3,
      limit: 100,
      kinds: ["calls", "renders"],
    });
    expect(GraphQuery.safeParse({ limit: "5000" }).success).toBe(false);
    expect(GraphQuery.safeParse({ kinds: "calls,bogus" }).success).toBe(false);
  });
  it("rejects unknown fields", () => {
    expect(UpdateProjectBody.safeParse({ config: { redact: true } }).success).toBe(false);
  });
});

describe("OpenAPI document", () => {
  it("is a valid OpenAPI 3.1 document whose refs all resolve", async () => {
    const { default: SwaggerParser } = await import("@apidevtools/swagger-parser");
    const { openApiDocument, ROUTES } = await import("../src/index.ts");
    const doc = openApiDocument({ version: "1.0.0" });
    await expect(SwaggerParser.validate(structuredClone(doc) as never)).resolves.toBeTruthy();
    const ops = Object.values(doc.paths).flatMap((p) => Object.keys(p));
    expect(ops).toHaveLength(ROUTES.length);
    expect(new Set(ROUTES.map((r) => `${r.method} ${r.path}`)).size).toBe(ROUTES.length);
  });
});

import { timingSafeEqual } from "node:crypto";
import {
  type ArgumentsHost,
  Catch,
  type CanActivate,
  type ExceptionFilter,
  type ExecutionContext,
  HttpException,
  Logger,
} from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { z } from "zod";
import { AppError } from "@dipro/application";
import type { ErrorResponse } from "@dipro/contracts";

export class ValidationError extends Error {
  readonly issues: { path: string; message: string }[];
  constructor(issues: { path: string; message: string }[]) {
    super("invalid request");
    this.issues = issues;
  }
}

/** Validates request input with a contracts schema (P3.2); controllers stay one line per route. */
export function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const r = schema.safeParse(input ?? {});
  if (!r.success)
    throw new ValidationError(r.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })));
  return r.data;
}

const STATUS: Record<AppError["code"], number> = {
  not_found: 404,
  forbidden: 403,
  conflict: 409,
  invalid: 400,
  unavailable: 503,
};
const RETRY_AFTER_S = "10";

/** One error shape for every failure; internals are logged, never returned. */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly log = new Logger("api");

  catch(e: unknown, host: ArgumentsHost): void {
    const reply = host.switchToHttp().getResponse<FastifyReply>();
    let status = 500;
    let body: ErrorResponse = { error: { code: "internal", message: "internal error" } };
    if (e instanceof ValidationError) {
      status = 400;
      body = { error: { code: "invalid", message: e.message, issues: e.issues } };
    } else if (e instanceof AppError) {
      status = STATUS[e.code];
      body = { error: { code: e.code, message: e.message } };
      if (status === 503) void reply.header("retry-after", RETRY_AFTER_S);
    } else if (e instanceof HttpException) {
      status = e.getStatus();
      const code = status === 404 ? "not_found" : status === 401 ? "unauthorized" : "http";
      body = { error: { code, message: e.message } };
    } else if (
      e instanceof Error &&
      /Invalid ref|unknown revision|bad revision|Needed a single revision/.test(e.message)
    ) {
      status = 400;
      body = { error: { code: "invalid", message: "unknown or invalid git ref" } };
    } else this.log.error(e instanceof Error ? (e.stack ?? e.message) : String(e));
    if (!reply.sent) void reply.status(status).send(body);
  }
}

/** Bearer token on every route but health. `?token=` is accepted for EventSource, which cannot set headers. */
export class TokenGuard implements CanActivate {
  private readonly token: Buffer;
  constructor(token: string) {
    this.token = Buffer.from(token);
  }

  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<FastifyRequest>();
    if (req.url === "/api/v1/health") return true;
    const header = req.headers.authorization?.replace(/^Bearer\s+/i, "");
    const query = (req.query as { token?: string } | undefined)?.token;
    const given = Buffer.from(header ?? query ?? "");
    const ok = given.length === this.token.length && timingSafeEqual(given, this.token);
    if (!ok) throw new HttpException("missing or invalid token", 401);
    return true;
  }
}

/** Application errors; HTTP adapters map `code` to a status. */
export class AppError extends Error {
  readonly code: "not_found" | "forbidden" | "conflict" | "invalid" | "unavailable";
  constructor(code: AppError["code"], message: string) {
    super(message);
    this.code = code;
    this.name = "AppError";
  }
}
export const notFound = (what: string) => new AppError("not_found", `${what} not found`);

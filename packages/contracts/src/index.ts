/**
 * HTTP contract of `/api/v1` (P3.2), shared by apps/api and the dashboard.
 * Modules import each other only one way (requests ← responses ← openapi): a cycle breaks ESM load order.
 */
export * from "./requests.ts";
export * from "./responses.ts";
export { openApiDocument, ROUTES, type RouteDoc } from "./openapi.ts";

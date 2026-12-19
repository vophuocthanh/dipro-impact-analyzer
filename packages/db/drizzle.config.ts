import { defineConfig } from "drizzle-kit";

try {
  process.loadEnvFile("../../.env"); // does not override variables already set
} catch {
  // no .env: rely on the environment
}

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema.ts",
  out: "./migrations",
  dbCredentials: { url: process.env.DATABASE_URL! },
});

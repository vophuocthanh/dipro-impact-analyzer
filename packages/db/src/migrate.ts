import { connect, migrate } from "./index.ts";

try {
  process.loadEnvFile("../../.env"); // does not override variables already set
} catch {
  // no .env: rely on the environment
}
const { db, close } = connect();
try {
  await migrate(db);
  console.log("migrations applied");
} finally {
  await close();
}

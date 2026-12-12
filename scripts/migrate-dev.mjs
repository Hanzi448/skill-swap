import { spawnSync } from "node:child_process";
import { config } from "dotenv";
import { databaseUrl, isolatedTestDatabaseUrl } from "../src/lib/database-url.ts";

config({ path: ".env.local", quiet: true });
config({ quiet: true });

let developmentUrl;
try {
  if (process.env.NODE_ENV === "production") throw new Error("Local development migrations are disabled in production.");
  // Reuse the test-target safety checks to require a local, unambiguous development URL.
  isolatedTestDatabaseUrl(process.env.DATABASE_URL);
  developmentUrl = databaseUrl(process.env.DATABASE_URL);
} catch (error) {
  console.error(error instanceof Error ? error.message : "Invalid development database configuration.");
  process.exit(1);
}

const result = spawnSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], {
  env: { ...process.env, DATABASE_URL: developmentUrl },
  stdio: "inherit",
});
if (result.error) {
  console.error("Unable to start the Prisma migration command.");
  process.exit(1);
}
process.exit(result.status ?? 1);

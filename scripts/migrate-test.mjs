import { spawnSync } from "node:child_process";
import { config } from "dotenv";
import { isolatedTestDatabaseUrl } from "../src/lib/database-url.ts";

config({ path: ".env.local", quiet: true });
config({ quiet: true });

let testUrl;
try {
  testUrl = isolatedTestDatabaseUrl(process.env.DATABASE_URL);
} catch (error) {
  console.error(error instanceof Error ? error.message : "Invalid test database configuration.");
  process.exit(1);
}

const result = spawnSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], {
  env: { ...process.env, DATABASE_URL: testUrl },
  stdio: "inherit",
});
if (result.error) {
  console.error("Unable to start the Prisma migration command.");
  process.exit(1);
}
process.exit(result.status ?? 1);

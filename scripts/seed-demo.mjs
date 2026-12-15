import { readFile } from "node:fs/promises";
import bcrypt from "bcrypt";
import { PrismaPg } from "@prisma/adapter-pg";
import { config } from "dotenv";
import { createServer } from "vite";
import { databaseUrl } from "../src/lib/database-url.ts";

config({ path: ".env.local", quiet: true });
config({ quiet: true });
let vite, db;
try {
  if (process.env.NODE_ENV === "production" || process.env.VERCEL) throw new Error("Demo seeding is disabled in production.");
  const connectionString = databaseUrl(process.env.DATABASE_URL);
  const url = new URL(connectionString);
  if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname.toLowerCase()) || [...url.searchParams.keys()].some((key) => key !== "sslmode")) throw new Error("A local database is required.");
  const password = process.env.DEMO_PASSWORD;
  if (!password || Array.from(password).length < 8 || Buffer.byteLength(password, "utf8") > 72) throw new Error("A demo password is required.");
  const approved = JSON.parse(await readFile(new URL("../prisma/approved-catalog.json", import.meta.url), "utf8"));
  const synthetic = JSON.parse(await readFile(new URL("../prisma/demo-catalog.json", import.meta.url), "utf8"));
  const passwordHash = await bcrypt.hash(password, 12);
  vite = await createServer({ configFile: "vitest.config.mts", server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
  const { PrismaClient } = await vite.ssrLoadModule("/src/generated/prisma/client.ts");
  const { seedDemo } = await vite.ssrLoadModule("/prisma/seed-demo.ts");
  db = new PrismaClient({ adapter: new PrismaPg({ options: "-c timezone=UTC", connectionString, max: 1, connectionTimeoutMillis: 5000 }) });
  await db.$transaction((tx) => seedDemo(tx, approved, synthetic, passwordHash), { timeout: 60000 });
  process.stdout.write("Local synthetic demo records added; existing records were not changed.\n");
} catch {
  process.stderr.write("Demo seed failed. Check the local database, demo password and catalog conflicts.\n");
  process.exitCode = 1;
} finally { await db?.$disconnect(); await vite?.close(); }

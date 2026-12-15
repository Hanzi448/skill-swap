import { readFile } from "node:fs/promises";
import { PrismaPg } from "@prisma/adapter-pg";
import { config } from "dotenv";
import { createServer } from "vite";
import { databaseUrl } from "../src/lib/database-url.ts";

config({ path: ".env.local", quiet: true }); config({ quiet: true });
let vite, db;
try {
  if (process.env.NODE_ENV === "production") throw new Error("Production seeding is disabled.");
  if (process.argv.length !== 3) throw new Error("Supply one catalog JSON file.");
  const connectionString = databaseUrl(process.env.DATABASE_URL);
  const url = new URL(connectionString);
  if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname.toLowerCase()) || [...url.searchParams.keys()].some((key) => key !== "sslmode")) throw new Error("A local database is required.");
  const content = await readFile(process.argv[2], "utf8");
  if (Buffer.byteLength(content) > 262_144) throw new Error("Catalog file is too large.");
  const catalog = JSON.parse(content);
  vite = await createServer({ configFile: "vitest.config.mts", server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
  const { PrismaClient } = await vite.ssrLoadModule("/src/generated/prisma/client.ts");
  const { approvedCatalogInput, seedApprovedCatalog } = await vite.ssrLoadModule("/prisma/seed-catalog.ts");
  approvedCatalogInput.parse(catalog);
  db = new PrismaClient({ adapter: new PrismaPg({ options: "-c timezone=UTC", connectionString, max: 1, connectionTimeoutMillis: 5000 }) });
  await db.$transaction((tx) => seedApprovedCatalog(tx, catalog));
  process.stdout.write("Approved local catalog entries added; existing records were not changed.\n");
} catch {
  process.stderr.write("Catalog seed failed. Check the local database and supplied catalog file.\n");
  process.exitCode = 1;
} finally { await db?.$disconnect(); await vite?.close(); }

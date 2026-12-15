import { PrismaPg } from "@prisma/adapter-pg";
import { config } from "dotenv";
import { createServer } from "vite";
import { databaseUrl } from "../src/lib/database-url.ts";

config({ path: ".env.local", quiet: true });
config({ quiet: true });

let vite;
let db;
try {
  if (process.env.NODE_ENV === "production") throw new Error("The admin seed is only available locally.");
  const connectionString = databaseUrl(process.env.DATABASE_URL);
  const url = new URL(connectionString);
  if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname.toLowerCase()) ||
      [...url.searchParams.keys()].some((key) => key !== "sslmode") ||
      !/^[a-z][a-z0-9_]{0,62}$/.test(decodeURIComponent(url.pathname.slice(1)))) {
    throw new Error("The admin seed requires an unambiguous local PostgreSQL database.");
  }
  if (Buffer.byteLength(process.env.JWT_SECRET ?? "", "utf8") < 32) throw new Error("JWT_SECRET must be at least 32 bytes.");

  // Use the same server-only alias and TypeScript resolution as the integration tests.
  vite = await createServer({ configFile: "vitest.config.mts", server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
  const { PrismaClient } = await vite.ssrLoadModule("/src/generated/prisma/client.ts");
  const { seedAdmin } = await vite.ssrLoadModule("/src/lib/server/auth/admin-seed.ts");
  db = new PrismaClient({ adapter: new PrismaPg({ options: "-c timezone=UTC", connectionString, max: 1, connectionTimeoutMillis: 5000 }) });
  const result = await seedAdmin(db, { name: "Administrator", email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD }, process.env.JWT_SECRET);
  if (result === "conflict") {
    process.stderr.write("Admin seed refused: the account already belongs to a member.\n");
    process.exitCode = 1;
  } else {
    process.stdout.write(result === "created" ? "Admin created; email verification is required.\n" : "Admin already exists; no changes made.\n");
  }
} catch {
  // Do not print database URLs, credentials, validation input, or provider errors.
  process.stderr.write("Admin seed failed. Check local database, ADMIN_EMAIL, ADMIN_PASSWORD, and JWT_SECRET configuration.\n");
  process.exitCode = 1;
} finally {
  await db?.$disconnect();
  await vite?.close();
}

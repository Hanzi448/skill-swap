import "server-only";

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { databaseUrl } from "@/lib/database-url";

const globalForPrisma = globalThis as typeof globalThis & { prisma?: PrismaClient };

export const db = globalForPrisma.prisma ?? new PrismaClient({
  adapter: new PrismaPg({ options: "-c timezone=UTC", connectionString: databaseUrl(process.env.DATABASE_URL), max: 5, connectionTimeoutMillis: 5000 }),
});

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db;

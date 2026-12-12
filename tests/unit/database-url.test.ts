import { describe, expect, it } from "vitest";
import { databaseUrl, isolatedTestDatabaseUrl } from "../../src/lib/database-url";

describe("database connection safety", () => {
  it("requires PostgreSQL and TLS for remote hosts", () => {
    expect(() => databaseUrl("mysql://user:pass@localhost/app")).toThrow();
    expect(() => databaseUrl("postgresql://user:pass@example.com/app")).toThrow("TLS");
    expect(() => databaseUrl("postgresql://user:pass@example.com/app?sslmode=require&sslmode=disable")).toThrow();
    expect(databaseUrl("postgresql://user:pass@example.com/app?sslmode=require")).toContain("sslmode=require");
  });

  it("derives a distinct local test database and rejects remote or ambiguous targets", () => {
    expect(new URL(isolatedTestDatabaseUrl("postgresql://user:pass@localhost/app")).pathname).toBe("/app_test");
    expect(() => isolatedTestDatabaseUrl("postgresql://user:pass@localhost/app_test")).toThrow();
    expect(() => isolatedTestDatabaseUrl("postgresql://user:pass@example.com/app?sslmode=require")).toThrow();
    expect(() => isolatedTestDatabaseUrl("postgresql://user:pass@localhost/app?host=example.com")).toThrow();
  });
});

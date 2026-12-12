/** Validate the connection without exposing credentials in errors. */
export function databaseUrl(value: string | undefined): string {
  if (!value) throw new Error("DATABASE_URL is required.");
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("DATABASE_URL is invalid.");
  }
  if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname || !url.pathname.slice(1)) {
    throw new Error("DATABASE_URL must be a PostgreSQL URL with a database name.");
  }
  if (url.searchParams.getAll("sslmode").length > 1) {
    throw new Error("DATABASE_URL must not repeat sslmode.");
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname.toLowerCase());
  const sslMode = url.searchParams.get("sslmode");
  if (!local && (!sslMode || !["require", "verify-ca", "verify-full"].includes(sslMode))) {
    throw new Error("Remote PostgreSQL connections require TLS via sslmode.");
  }
  return url.toString();
}

/** Test connections are restricted to a separate, locally hosted database. */
export function isolatedTestDatabaseUrl(developmentValue: string | undefined): string {
  const url = new URL(databaseUrl(developmentValue));
  if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname.toLowerCase())) {
    throw new Error("Integration tests require a local PostgreSQL DATABASE_URL.");
  }
  if ([...url.searchParams.keys()].some((key) => key !== "sslmode")) {
    throw new Error("The local test URL only supports the sslmode query option.");
  }
  const name = decodeURIComponent(url.pathname.slice(1));
  if (!/^[a-z][a-z0-9_]{0,56}$/.test(name) || name.endsWith("_test")) {
    throw new Error("The development database name must be lowercase, distinct from the test database, and at most 57 characters.");
  }
  url.pathname = `/${name}_test`;
  return url.toString();
}

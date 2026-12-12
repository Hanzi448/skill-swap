import "server-only";

/** Compare against configured APP_URL, never a request-controlled Host header. */
export function isAllowedMutationOrigin(origin: string | null, appUrl: string): boolean {
  let expected: URL;
  try {
    expected = new URL(appUrl);
  } catch {
    throw new Error("APP_URL must be a valid HTTP or HTTPS URL");
  }
  if (!(["http:", "https:"].includes(expected.protocol)) || expected.username || expected.password) {
    throw new Error("APP_URL must be a valid HTTP or HTTPS URL");
  }
  if (!origin || origin === "null") return false;
  try {
    const actual = new URL(origin);
    return actual.origin === origin && actual.origin === expected.origin;
  } catch {
    return false;
  }
}

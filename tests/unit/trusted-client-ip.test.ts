import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { trustedClientIp } from "../../src/lib/server/auth/request-handler";

afterEach(() => vi.unstubAllEnvs());

describe("trusted client IP", () => {
  it("only trusts Vercel's platform header in the Vercel production runtime", () => {
    const request = new Request("https://app.example.invalid/api/auth", { headers: { "x-vercel-forwarded-for": "192.0.2.3", "x-forwarded-for": "203.0.113.5" } });
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("NODE_ENV", "development");
    expect(trustedClientIp(request)).toBeNull();
    vi.stubEnv("NODE_ENV", "production");
    expect(trustedClientIp(request)).toBe("192.0.2.3");
    expect(trustedClientIp(new Request(request.url, { headers: { "x-vercel-forwarded-for": "192.0.2.3, 203.0.113.5" } }))).toBeNull();
    vi.stubEnv("VERCEL", "");
    expect(trustedClientIp(request)).toBeNull();
  });

  it("requires the local proxy's fresh signature and binds it to method, URL, and IP", () => {
    const secret = "local test secret with at least 32 bytes";
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("SKILLSWAP_LOCAL_PROXY_SECRET", secret);
    const url = "http://127.0.0.1:3000/api/v1/auth/login?x=1";
    const ip = "127.0.0.1";
    const timestamp = String(Date.now());
    const signature = createHmac("sha256", secret).update(JSON.stringify(["POST", "/api/v1/auth/login?x=1", ip, timestamp])).digest("hex");
    const headers = { "x-skillswap-dev-ip": ip, "x-skillswap-dev-time": timestamp, "x-skillswap-dev-signature": signature };
    expect(trustedClientIp(new Request(url, { method: "POST", headers }))).toBe(ip);
    expect(trustedClientIp(new Request(url, { method: "POST", headers: { ...headers, "x-skillswap-dev-ip": "127.0.0.2" } }))).toBeNull();
    expect(trustedClientIp(new Request(url + "2", { method: "POST", headers }))).toBeNull();
    expect(trustedClientIp(new Request(url, { method: "POST", headers: { ...headers, "x-skillswap-dev-time": String(Date.now() - 31_000) } }))).toBeNull();
  });
});

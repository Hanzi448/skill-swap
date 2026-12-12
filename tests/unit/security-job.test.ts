import { describe, expect, it, vi } from "vitest";
import { createSecurityJobHandler } from "../../src/lib/server/email/job-handler";

const secret = "test cron secret that is at least 32 bytes";
const summary = { processed: 2, sent: 1, failed: 0, retrying: 1, lostLease: 0 };
const request = (authorization?: string) => new Request("https://app.example.invalid/api/v1/internal/jobs", {
  headers: authorization ? { authorization } : {},
});

describe("security email job authentication", () => {
  it("rejects missing and invalid bearer secrets without processing messages", async () => {
    const runBatch = vi.fn(async () => summary);
    const handler = createSecurityJobHandler({ cronSecret: secret, ready: () => true, runBatch });
    expect((await handler(request())).status).toBe(401);
    expect((await handler(request("Bearer wrong"))).status).toBe(401);
    expect((await handler(request(secret))).status).toBe(401);
    expect(runBatch).not.toHaveBeenCalled();
  });

  it("fails closed when job configuration is missing", async () => {
    const runBatch = vi.fn(async () => summary);
    expect((await createSecurityJobHandler({ cronSecret: "short", ready: () => true, runBatch })(request())).status).toBe(503);
    expect((await createSecurityJobHandler({ cronSecret: secret, ready: () => false, runBatch })(request(`Bearer ${secret}`))).status).toBe(503);
    expect(runBatch).not.toHaveBeenCalled();
  });

  it("runs only after authorization and returns the bounded result without caching", async () => {
    const runBatch = vi.fn(async () => summary);
    const response = await createSecurityJobHandler({ cronSecret: secret, ready: () => true, runBatch })(request(`Bearer ${secret}`));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ data: summary });
    expect(runBatch).toHaveBeenCalledOnce();
  });

  it("returns a generic error without exposing worker exceptions", async () => {
    const handler = createSecurityJobHandler({ cronSecret: secret, ready: () => true, runBatch: async () => { throw new Error("sensitive details"); } });
    const response = await handler(request(`Bearer ${secret}`));
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain("sensitive details");
  });
});

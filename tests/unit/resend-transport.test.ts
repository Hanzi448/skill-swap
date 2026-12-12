import { describe, expect, it, vi } from "vitest";
import { Resend } from "resend";
import { createResendTransport } from "../../src/lib/server/email/resend";

const message = { to: "test@example.invalid", subject: "Test", text: "Test message", idempotencyKey: "outbox-123" };

describe("Resend email transport", () => {
  it("passes the idempotency key and returns the provider ID", async () => {
    const client = new Resend("test-key");
    const send = vi.spyOn(client.emails, "send").mockResolvedValue({ data: { id: "provider-id" }, error: null, headers: null });
    const result = await createResendTransport("test-key", "sender@example.invalid", client).send(message);
    expect(result).toEqual({ ok: true, providerId: "provider-id" });
    expect(send).toHaveBeenCalledWith({ from: "sender@example.invalid", to: message.to, subject: message.subject, text: message.text }, { idempotencyKey: message.idempotencyKey });
  });

  it("classifies provider failures without leaking their messages", async () => {
    const client = new Resend("test-key");
    const send = vi.spyOn(client.emails, "send");
    send.mockResolvedValueOnce({ data: null, error: { name: "rate_limit_exceeded", statusCode: 429, message: "sensitive details" }, headers: null });
    send.mockResolvedValueOnce({ data: null, error: { name: "validation_error", statusCode: 422, message: "sensitive details" }, headers: null });
    send.mockRejectedValueOnce(new Error("sensitive network details"));
    const transport = createResendTransport("test-key", "sender@example.invalid", client);
    expect(await transport.send(message)).toEqual({ ok: false, retryable: true, reason: "provider_error" });
    expect(await transport.send(message)).toEqual({ ok: false, retryable: false, reason: "provider_error" });
    expect(await transport.send(message)).toEqual({ ok: false, retryable: true, reason: "network_error" });
  });
});

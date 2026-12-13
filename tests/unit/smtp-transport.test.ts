import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ sendMail: vi.fn(), createTransport: vi.fn() }));
vi.mock("nodemailer", () => ({ default: { createTransport: mocks.createTransport } }));
import { createSmtpTransport, smtpConfig } from "../../src/lib/server/email/smtp";

const config = { host: "smtp.example.invalid", port: 587, user: "user", password: "password", from: "sender@example.invalid" };
const message = { to: "test@example.invalid", subject: "Test", text: "Test message", idempotencyKey: "outbox-123" };

describe("SMTP email transport", () => {
  beforeEach(() => {
    mocks.sendMail.mockReset();
    mocks.createTransport.mockReset().mockReturnValue({ sendMail: mocks.sendMail });
  });

  it("requires complete configuration and a valid port", () => {
    const env = { SMTP_HOST: config.host, SMTP_PORT: "587", SMTP_USER: config.user, SMTP_PASSWORD: config.password, SMTP_FROM: config.from };
    expect(smtpConfig(env)).toEqual(config);
    for (const port of ["", "0", "65536", "587x"]) expect(smtpConfig({ ...env, SMTP_PORT: port })).toBeNull();
    expect(smtpConfig({ ...env, SMTP_PASSWORD: "" })).toBeNull();
  });

  it("requires TLS and sends with a stable message ID across retries", async () => {
    mocks.sendMail.mockResolvedValue({ accepted: [message.to] });
    const transport = createSmtpTransport(config);
    const first = await transport.send(message);
    const second = await transport.send(message);
    expect(first).toEqual(second);
    expect(first.ok).toBe(true);
    expect(mocks.createTransport).toHaveBeenCalledWith(expect.objectContaining({ secure: false, requireTLS: true, auth: { user: config.user, pass: config.password } }));
    const sent = mocks.sendMail.mock.calls[0][0];
    expect(sent).toMatchObject({ from: config.from, to: message.to, subject: message.subject, text: message.text });
    expect(sent.messageId).toMatch(/^<[a-f0-9]{64}@skillswap\.local>$/);
    expect(mocks.sendMail.mock.calls[1][0].messageId).toBe(sent.messageId);
    expect(sent.signal).toBeInstanceOf(AbortSignal);
    createSmtpTransport({ ...config, port: 465 });
    expect(mocks.createTransport).toHaveBeenLastCalledWith(expect.objectContaining({ secure: true, requireTLS: false }));
  });

  it("classifies failures without exposing provider messages", async () => {
    mocks.sendMail.mockRejectedValueOnce({ responseCode: 450, message: "private details" });
    mocks.sendMail.mockRejectedValueOnce({ responseCode: 550, message: "private details" });
    mocks.sendMail.mockRejectedValueOnce({ code: "EAUTH", message: "private details" });
    mocks.sendMail.mockRejectedValueOnce(new Error("private details"));
    const transport = createSmtpTransport(config);
    expect(await transport.send(message)).toEqual({ ok: false, retryable: true, reason: "provider_error" });
    expect(await transport.send(message)).toEqual({ ok: false, retryable: false, reason: "provider_error" });
    expect(await transport.send(message)).toEqual({ ok: false, retryable: false, reason: "provider_error" });
    expect(await transport.send(message)).toEqual({ ok: false, retryable: true, reason: "network_error" });
  });
});

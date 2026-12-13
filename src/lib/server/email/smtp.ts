import "server-only";

import { createHash } from "node:crypto";
import nodemailer from "nodemailer";
import type { DeliveryResult, EmailMessage } from "./transport";

type SmtpConfig = { host: string; port: number; user: string; password: string; from: string };

export function smtpConfig(env: Record<string, string | undefined>): SmtpConfig | null {
  const { SMTP_HOST: host, SMTP_PORT: portValue, SMTP_USER: user, SMTP_PASSWORD: password, SMTP_FROM: from } = env;
  if (!host?.trim() || !portValue || !/^\d+$/.test(portValue) || !user?.trim() || !password?.trim() || !from?.trim()) return null;
  const port = Number(portValue);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) return null;
  return { host: host.trim(), port, user, password, from };
}

/** SMTP has no provider-side idempotency guarantee; stable Message-IDs aid tracing. */
export function createSmtpTransport(config: SmtpConfig) {
  const client = nodemailer.createTransport({
    host: config.host, port: config.port, secure: config.port === 465,
    requireTLS: config.port !== 465, auth: { user: config.user, pass: config.password },
    connectionTimeout: 6000, greetingTimeout: 6000, socketTimeout: 6000,
    disableFileAccess: true, disableUrlAccess: true,
  });
  return {
    async send(message: EmailMessage): Promise<DeliveryResult> {
      const messageId = `<${createHash("sha256").update(message.idempotencyKey).digest("hex")}@skillswap.local>`;
      try {
        const result = await client.sendMail({
          from: config.from, to: message.to, subject: message.subject, text: message.text, messageId,
          signal: AbortSignal.timeout(7000),
        });
        if (!result.accepted.length) return { ok: false, retryable: false, reason: "provider_error" };
        return { ok: true, providerId: messageId };
      } catch (error) {
        const details = error && typeof error === "object" ? error as { responseCode?: unknown; code?: unknown } : {};
        if (typeof details.responseCode === "number") {
          const code = details.responseCode;
          return { ok: false, retryable: code < 500 || code === 503, reason: "provider_error" };
        }
        if (details.code === "EAUTH" || details.code === "ECONFIG" || details.code === "ETLS" || details.code === "EREQUIRETLS") {
          return { ok: false, retryable: false, reason: "provider_error" };
        }
        return { ok: false, retryable: true, reason: "network_error" };
      }
    },
  };
}

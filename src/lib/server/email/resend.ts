import "server-only";

import { Resend } from "resend";

export type EmailMessage = { to: string; subject: string; text: string; idempotencyKey: string };
export type DeliveryResult = { ok: true; providerId: string } | { ok: false; retryable: boolean; reason: "provider_error" | "network_error" };

/** Sends only when explicitly called by a post-commit worker; never records provider error text. */
export function createResendTransport(apiKey: string, from: string, client = new Resend(apiKey)) {
  if (!apiKey.trim() || !from.trim()) throw new Error("Email provider configuration is required");
  return {
    async send(message: EmailMessage): Promise<DeliveryResult> {
      try {
        const { data, error } = await client.emails.send({ from, to: message.to, subject: message.subject, text: message.text }, { idempotencyKey: message.idempotencyKey });
        if (error) return { ok: false, retryable: error.statusCode === null || error.statusCode === 429 || error.statusCode >= 500 || error.name === "concurrent_idempotent_requests", reason: "provider_error" };
        return { ok: true, providerId: data.id };
      } catch {
        return { ok: false, retryable: true, reason: "network_error" };
      }
    },
  };
}

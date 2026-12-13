export type EmailMessage = { to: string; subject: string; text: string; idempotencyKey: string };
export type DeliveryResult = { ok: true; providerId: string } | { ok: false; retryable: boolean; reason: "provider_error" | "network_error" };

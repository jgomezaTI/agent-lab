import { maskPiiText } from "./pii.js";

const SENSITIVE = [
  "password",
  "token",
  "authorization",
  "cookie",
  "set-cookie",
  "rut",
  "email",
  "refreshtoken",
  "x-csrf-token",
  "csrf",
  "value",
  "secret",
  "ciphertext",
  "plaintext",
  "x-agentlab-webhook-secret",
  "x-jira-webhook-secret",
  "x-hub-signature-256",
] as const;

export const REDACTED = "[Redacted]";

/** Any key that merely contains one of these words is hidden too (`apiToken`, `webhookSecret`, `x-api-password`). */
const SENSITIVE_FRAGMENT = /password|passwd|secret|token|authorization|cookie|csrf|ciphertext|plaintext|signature/i;

function isSensitiveKey(key: string): boolean {
  return (SENSITIVE as readonly string[]).includes(key.toLowerCase()) || SENSITIVE_FRAGMENT.test(key);
}

/** Oculta los campos sensibles en cualquier nivel y enmascara correos/RUT en los textos. No incluye el valor en claro. */
export function redactSensitive(value: unknown, seen: WeakSet<object> = new WeakSet()): unknown {
  if (typeof value === "string") return maskPiiText(value);
  if (typeof value !== "object" || value === null) return value;
  if (seen.has(value)) return REDACTED;
  seen.add(value);
  if (Array.isArray(value)) return value.map((item) => redactSensitive(item, seen));
  const output: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    output[key] = isSensitiveKey(key) ? REDACTED : redactSensitive(item, seen);
  }
  return output;
}

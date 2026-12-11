/**
 * Chilean PII and credential masking for stdout (Ley 19.628 / 21.719). Same email/RUT shape as
 * `apps/api/src/logging/pii.ts`, plus RUTs without a dash, phone numbers, Bearer tokens and
 * well-known secret prefixes. Applied to every string value of an audit line.
 */
const EMAIL = /([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;
const RUT = /\b\d{1,2}\.?\d{3}\.?\d{3}-?[\dkK]\b/g;
const PHONE = /(?:\+?56[\s.-]?)?(?:\(?[29]\)?[\s.-]?)\d{4}[\s.-]?\d{4}\b/g;
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;
const SECRET = /\b(?:sk-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|AKIA[0-9A-Z]{16}|xox[abpr]-[A-Za-z0-9-]{8,}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})/g;
const KEY_VALUE = /\b(password|passwd|secret|token|api[_-]?key|authorization)\s*[:=]\s*\S+/gi;

export function maskPii(value: string): string {
  return value
    .replace(BEARER, "Bearer [REDACTED]")
    .replace(SECRET, "[REDACTED]")
    .replace(KEY_VALUE, "$1=[REDACTED]")
    .replace(EMAIL, "$1***@$2")
    .replace(RUT, "**.***.***-*")
    .replace(PHONE, "+56 * **** ****");
}

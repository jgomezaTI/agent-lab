import { z } from "zod";
import { isSafeGitUrl } from "../clients/index.js";
import { pageSearch, paginationQuery } from "../pagination/index.js";

const MAX_SECRET_BYTES = 8192;
const MAX_NAME = 80;

export const PROVIDER_TYPES = ["github_pat", "litellm_api_key", "client_service_token", "generic", "jira_api_token", "jira_webhook_secret"] as const;
export const SECRET_STATUSES = ["active", "revoked"] as const;

export const VAULT_MESSAGES = {
  revokeBlocked: { i18nKey: "vault.revokeBlocked" },
  revokeBlockedByCustomerMcp: { i18nKey: "vault.revokeBlockedByCustomerMcp" },
  revokeBlockedByProvisioning: { i18nKey: "vault.revokeBlockedByProvisioning" },
} as const;

export type ProviderType = (typeof PROVIDER_TYPES)[number];
export type SecretStatus = (typeof SECRET_STATUSES)[number];

const secretValue = z.string().min(1).max(MAX_SECRET_BYTES);
const MIN_NAME = 2;
const secretName = z.string().min(MIN_NAME).max(MAX_NAME).regex(/^[a-z0-9]+(?:[_-][a-z0-9]+)*$/);
const MAX_HOST = 253;
const HOST_PATTERN = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*(?::\d{1,5})?$/;

/** Loopback, link-local style names and numeric hosts (dotted, decimal, octal or hex IPv4); IPv6 literals are also rejected. */
const PRIVATE_NAME = /^(?:localhost|.+\.localhost|.+\.local|.+\.internal|.+\.home\.arpa)$/;
const NUMERIC_LABEL = /^(?:\d+|0x[0-9a-f]+)$/i;

/** True for hosts a credential or git clone must never target (SSRF): IP literals (v4/v6), localhost and internal names. */
export function isPrivateGitHost(host: string): boolean {
  const trimmed = host.trim().toLowerCase();
  if (trimmed.startsWith("[") || (trimmed.match(/:/g) ?? []).length > 1) return true;
  const name = trimmed.replace(/:\d+$/, "").replace(/\.+$/, "");
  if (name === "" || PRIVATE_NAME.test(name)) return true;
  return name.split(".").every((label) => label !== "" && NUMERIC_LABEL.test(label));
}

/**
 * Git host a credential may be sent to (`host[:port]`, normalized to lowercase). Public names only.
 * A non-standard port must be written (`git.example.cl:8443`). `github_pat` defaults to `github.com`.
 */
export const allowedHostSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(MAX_HOST)
  .regex(HOST_PATTERN)
  .refine((host) => !isPrivateGitHost(host), "private_host");

/** Default git host per provider; other providers stay unusable for git until a host is set. */
export function defaultAllowedHost(providerType: ProviderType): string | null {
  return providerType === "github_pat" ? "github.com" : null;
}

/** A credential only travels to the host it was bound to (compared on `URL.host`). */
export function hostAllowed(gitUrl: string, allowedHost: string | null): boolean {
  if (allowedHost === null || !isSafeGitUrl(gitUrl)) return false;
  const url = new URL(gitUrl);
  return url.protocol === "https:" && url.host === allowedHost;
}

/** `value` is write-only: it is accepted on create/rotate and never returned. */
export const secretCreateSchema = z
  .object({
    customerId: z.uuid(),
    name: secretName,
    providerType: z.enum(PROVIDER_TYPES),
    value: secretValue,
    allowedHost: allowedHostSchema.optional(),
  })
  .strict();
export const secretRotateSchema = z.object({ value: secretValue }).strict();

/** URL search state of the Bóveda page (TanStack Router validateSearch). Invalid values are dropped. */
export const vaultSearchQuery = z.object({ page: pageSearch });

export type VaultSearch = z.infer<typeof vaultSearchQuery>;

export const secretListQuery = paginationQuery(["name", "createdAt", "lastRotatedAt"]).extend({
  customerId: z.uuid().optional(),
  status: z.enum(SECRET_STATUSES).optional(),
});

export type SecretCreate = z.infer<typeof secretCreateSchema>;
export type SecretRotate = z.infer<typeof secretRotateSchema>;
export type SecretListQuery = z.infer<typeof secretListQuery>;

export interface SecretView {
  readonly id: string;
  readonly customerId: string;
  readonly name: string;
  readonly providerType: ProviderType;
  readonly secretKeyPath: string;
  readonly allowedHost: string | null;
  readonly version: number;
  readonly status: SecretStatus;
  readonly lastRotatedAt: string | null;
  readonly createdAt: string;
}

export interface SecretTestResult {
  readonly isOk: boolean;
  readonly latencyMs: number;
}

export const secretResponseSchema: z.ZodType<SecretView> = z.object({
  id: z.string(),
  customerId: z.string(),
  name: z.string(),
  providerType: z.enum(PROVIDER_TYPES),
  secretKeyPath: z.string(),
  allowedHost: z.string().nullable(),
  version: z.number().int(),
  status: z.enum(SECRET_STATUSES),
  lastRotatedAt: z.string().nullable(),
  createdAt: z.string(),
});

export const secretTestResponseSchema: z.ZodType<SecretTestResult> = z.object({
  isOk: z.boolean(),
  latencyMs: z.number(),
});

import { z } from "zod";
import { paginationQuery } from "../pagination/index.js";

const MAX_SECRET_BYTES = 8192;
const MAX_NAME = 80;

export const PROVIDER_TYPES = ["github_pat", "litellm_api_key", "client_service_token", "generic"] as const;
export const SECRET_STATUSES = ["active", "revoked"] as const;

export type ProviderType = (typeof PROVIDER_TYPES)[number];
export type SecretStatus = (typeof SECRET_STATUSES)[number];

const secretValue = z.string().min(1).max(MAX_SECRET_BYTES);
const MIN_NAME = 2;
const secretName = z.string().min(MIN_NAME).max(MAX_NAME).regex(/^[a-z0-9]+(?:[_-][a-z0-9]+)*$/);

/** `value` is write-only: it is accepted on create/rotate and never returned. */
export const secretCreateSchema = z
  .object({ customerId: z.uuid(), name: secretName, providerType: z.enum(PROVIDER_TYPES), value: secretValue })
  .strict();
export const secretRotateSchema = z.object({ value: secretValue }).strict();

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
  version: z.number().int(),
  status: z.enum(SECRET_STATUSES),
  lastRotatedAt: z.string().nullable(),
  createdAt: z.string(),
});

export const secretTestResponseSchema: z.ZodType<SecretTestResult> = z.object({
  isOk: z.boolean(),
  latencyMs: z.number(),
});

import { z } from "zod";

const MIN_PASSWORD_LENGTH = 8;
const TOTP_CODE_PATTERN = /^\d{6}$/;

export const loginSchema = z
  .object({
    email: z.email(),
    password: z.string().min(MIN_PASSWORD_LENGTH),
    totpCode: z.string().regex(TOTP_CODE_PATTERN).optional(),
  })
  .strict();

export type Login = z.infer<typeof loginSchema>;

export const mfaConfirmSchema = z
  .object({
    totpCode: z.string().regex(TOTP_CODE_PATTERN),
  })
  .strict();

export type MfaConfirm = z.infer<typeof mfaConfirmSchema>;

export interface MfaEnrollResponse {
  readonly secret: string;
  readonly otpauthUri: string;
}

export const mfaEnrollResponseSchema: z.ZodType<MfaEnrollResponse> = z.object({
  secret: z.string(),
  otpauthUri: z.string(),
});

/** `GET /api/v1/auth/me`. The SPA uses it only to hide actions; the API enforces CASL. */
export interface SessionView {
  readonly sub: string;
  readonly isGlobal: boolean;
  readonly customerIds: readonly string[];
  readonly permissions: readonly string[];
  readonly hasTotpEnabled?: boolean | undefined;
  readonly shouldEnrollTotp?: boolean | undefined;
}

export const sessionResponseSchema: z.ZodType<SessionView> = z.object({
  sub: z.string(),
  isGlobal: z.boolean(),
  customerIds: z.array(z.string()),
  permissions: z.array(z.string()),
  hasTotpEnabled: z.boolean().optional(),
  shouldEnrollTotp: z.boolean().optional(),
});

/** Body of login, refresh and logout: the CSRF token the SPA echoes in `x-csrf-token`. */
export const csrfResponseSchema = z.object({ csrfToken: z.string() });
export type CsrfResponse = z.infer<typeof csrfResponseSchema>;

import { z } from "zod";

const MIN_PASSWORD_LENGTH = 8;

export const loginSchema = z
  .object({
    email: z.email(),
    password: z.string().min(MIN_PASSWORD_LENGTH),
  })
  .strict();

export type Login = z.infer<typeof loginSchema>;

/** `GET /api/v1/auth/me`. The SPA uses it only to hide actions; the API enforces CASL. */
export interface SessionView {
  readonly sub: string;
  readonly isGlobal: boolean;
  readonly customerIds: readonly string[];
  readonly permissions: readonly string[];
}

export const sessionResponseSchema: z.ZodType<SessionView> = z.object({
  sub: z.string(),
  isGlobal: z.boolean(),
  customerIds: z.array(z.string()),
  permissions: z.array(z.string()),
});

/** Body of login, refresh and logout: the CSRF token the SPA echoes in `x-csrf-token`. */
export const csrfResponseSchema = z.object({ csrfToken: z.string() });
export type CsrfResponse = z.infer<typeof csrfResponseSchema>;

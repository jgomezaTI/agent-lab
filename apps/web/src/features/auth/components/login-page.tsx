import { loginSchema, type Login } from "@agentlab/contracts/auth";
import { Button } from "@agentlab/ui/components/button";
import { zodResolver } from "@hookform/resolvers/zod";
import { useId, useState, type ReactElement } from "react";
import { useForm, type UseFormReturn } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { Icon } from "../../../icons";
import { ApiError } from "../../../shared/api/http";
import { Input, Label } from "../../../shared/components/form-fields";
import { CopyCode, correlationOf, isNetworkError, isOriginOrCsrfRejection } from "../../../shared/components/problem-message";
import { FORM_MESSAGES } from "../../../shared/i18n/form-messages";
import { useLogin } from "../api/session";

const HTTP_UNAUTHORIZED = 401;
const HTTP_TOO_MANY = 429;
const HTTP_SERVER = 500;

const loginFormSchema = z.object({
  email: loginSchema.shape.email,
  password: loginSchema.shape.password,
  totpCode: z
    .string()
    .trim()
    .refine((value) => value === "" || /^\d{6}$/.test(value)),
}).strict();

type LoginFormValues = z.infer<typeof loginFormSchema>;

interface SystemNotice {
  readonly kind: "origin" | "rateLimit" | "connection";
  readonly i18nKey: string;
  readonly correlationId: string | null;
}

function classifyLoginError(error: unknown): SystemNotice | null {
  if (isOriginOrCsrfRejection(error)) {
    return { kind: "origin", i18nKey: "auth.originRejected", correlationId: correlationOf(error) };
  }
  if (isNetworkError(error)) {
    return { kind: "connection", i18nKey: "auth.connectionError", correlationId: null };
  }
  if (error instanceof ApiError) {
    if (error.status === HTTP_UNAUTHORIZED) return null;
    if (error.status === HTTP_TOO_MANY) {
      return { kind: "rateLimit", i18nKey: "auth.tooMany", correlationId: correlationOf(error) };
    }
    if (error.status >= HTTP_SERVER) {
      return { kind: "connection", i18nKey: "auth.connectionError", correlationId: correlationOf(error) };
    }
  }
  return null;
}

function FieldError({ id, message }: { readonly id: string; readonly message: string | undefined }): ReactElement | null {
  if (message === undefined) return null;
  return <p id={id} role="alert" className="text-[13px] leading-5 text-danger">{message}</p>;
}

const joinIds = (ids: readonly (string | false)[]): string | undefined => ids.filter((id) => id !== false).join(" ") || undefined;

function LoginNoticeBanner({ notice }: { readonly notice: SystemNotice }): ReactElement {
  const { t } = useTranslation();
  return (
    <div role="alert" className="mt-4 flex items-start gap-2 rounded-lg border border-border bg-muted p-3 text-[13px] leading-5 text-foreground">
      <Icon name="alert" className="mt-1 shrink-0 text-foreground" />
      <div className="flex flex-col gap-1">
        <p>{t(notice.i18nKey)}</p>
        {notice.correlationId !== null ? (
          <p className="text-xs text-muted-foreground">
            {t("problem.code")} <code className="font-mono">{notice.correlationId}</code> <CopyCode code={notice.correlationId} />
          </p>
        ) : null}
      </div>
    </div>
  );
}

function EmailField({ form }: { readonly form: UseFormReturn<LoginFormValues> }): ReactElement {
  const { t } = useTranslation();
  const inputId = useId();
  const errorId = useId();
  const hasError = form.formState.errors.email !== undefined;
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={inputId}>{t("auth.email")}</Label>
      <Input id={inputId} type="email" autoComplete="username" aria-invalid={hasError || undefined} aria-describedby={joinIds([hasError && errorId])} {...form.register("email")} />
      <FieldError id={errorId} message={hasError ? t("auth.emailInvalid") : undefined} />
    </div>
  );
}

function PasswordField({ form }: { readonly form: UseFormReturn<LoginFormValues> }): ReactElement {
  const { t } = useTranslation();
  const inputId = useId();
  const errorId = useId();
  const rootErrorId = useId();
  const { errors } = form.formState;
  const rootMessage = errors.root?.message;
  const hasError = errors.password !== undefined;
  const hasRootError = rootMessage !== undefined;
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={inputId}>{t("auth.password")}</Label>
      <Input id={inputId} type="password" autoComplete="current-password" aria-invalid={hasError || hasRootError || undefined} aria-describedby={joinIds([hasError && errorId, hasRootError && rootErrorId])} {...form.register("password")} />
      <FieldError id={errorId} message={hasError ? t("auth.passwordInvalid") : undefined} />
      <FieldError id={rootErrorId} message={hasRootError ? t(rootMessage) : undefined} />
    </div>
  );
}

function TotpField({ form }: { readonly form: UseFormReturn<LoginFormValues> }): ReactElement {
  const { t } = useTranslation();
  const inputId = useId();
  const errorId = useId();
  const hasError = form.formState.errors.totpCode !== undefined;
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={inputId}>{t("auth.totpCode")}</Label>
      <Input
        id={inputId}
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        placeholder={t("auth.totpCodePlaceholder")}
        aria-invalid={hasError || undefined}
        aria-describedby={joinIds([hasError && errorId])}
        {...form.register("totpCode")}
      />
      <FieldError id={errorId} message={hasError ? t("auth.totpCodeInvalid") : undefined} />
    </div>
  );
}

export function LoginPage(): ReactElement {
  const { t } = useTranslation();
  const login = useLogin();
  const [notice, setNotice] = useState<SystemNotice | null>(null);
  const form = useForm<LoginFormValues>({
    resolver: zodResolver(loginFormSchema),
    mode: "onSubmit",
    reValidateMode: "onChange",
    defaultValues: { email: "", password: "", totpCode: "" },
  });
  const onSubmit = form.handleSubmit(async (values) => {
    setNotice(null);
    const payload: Login = values.totpCode === "" ? { email: values.email, password: values.password } : { email: values.email, password: values.password, totpCode: values.totpCode };
    await login.mutateAsync(payload).catch((error: unknown) => {
      const classified = classifyLoginError(error);
      if (classified !== null) {
        setNotice(classified);
        return;
      }
      form.setError("root", { message: FORM_MESSAGES.invalidCredentials.i18nKey });
    });
  });
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-background p-4">
      <p className="mb-6 text-center text-base font-semibold">{t("shell.brand")}</p>
      <div className="w-full max-w-100 rounded-lg bg-card p-6 shadow-card">
        <h1 className="text-base font-semibold leading-6">{t("auth.title")}</h1>
        {notice !== null ? <LoginNoticeBanner notice={notice} /> : null}
        <form className="mt-4 flex flex-col gap-4" onSubmit={(event) => void onSubmit(event)} noValidate>
          <EmailField form={form} />
          <PasswordField form={form} />
          <TotpField form={form} />
          <Button type="submit" className="mt-2 h-9 w-full" disabled={form.formState.isSubmitting}>
            {t("auth.submit")}
          </Button>
        </form>
      </div>
    </main>
  );
}

import { loginSchema, type Login } from "@agentlab/contracts/auth";
import { Button } from "@agentlab/ui/components/button";
import { zodResolver } from "@hookform/resolvers/zod";
import { useId, type ReactElement } from "react";
import { useForm, type UseFormReturn } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useLogin } from "../api/session";
import { FORM_MESSAGES } from "../../../shared/i18n/form-messages";
import { Input, Label } from "../../../shared/components/form-fields";

function FieldError({ id, message }: { readonly id: string; readonly message: string | undefined }): ReactElement | null {
  if (message === undefined) return null;
  return <p id={id} role="alert" className="text-[13px] leading-5 text-danger">{message}</p>;
}

const joinIds = (ids: readonly (string | false)[]): string | undefined => ids.filter((id) => id !== false).join(" ") || undefined;

function EmailField({ form }: { readonly form: UseFormReturn<Login> }): ReactElement {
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

function PasswordField({ form }: { readonly form: UseFormReturn<Login> }): ReactElement {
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

export function LoginPage(): ReactElement {
  const { t } = useTranslation();
  const login = useLogin();
  const form = useForm<Login>({ resolver: zodResolver(loginSchema), defaultValues: { email: "", password: "" } });
  const onSubmit = form.handleSubmit(async (values) => {
    await login.mutateAsync(values).catch(() => {
      form.setError("root", { message: FORM_MESSAGES.invalidCredentials.i18nKey });
    });
  });
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-background p-4">
      <p className="mb-6 text-center text-base font-semibold">{t("shell.brand")}</p>
      <div className="w-full max-w-100 rounded-lg border border-border bg-card p-6">
        <h1 className="text-base font-semibold leading-6">{t("auth.title")}</h1>
        <form className="mt-4 flex flex-col gap-4" onSubmit={(event) => void onSubmit(event)} noValidate>
          <EmailField form={form} />
          <PasswordField form={form} />
          <Button type="submit" className="mt-2 h-9 w-full" disabled={form.formState.isSubmitting}>
            {t("auth.submit")}
          </Button>
        </form>
      </div>
    </main>
  );
}

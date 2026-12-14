import { loginSchema, type Login } from "@agentlab/contracts/auth";
import { Button } from "@agentlab/ui/components/button";
import { zodResolver } from "@hookform/resolvers/zod";
import { useId, type ReactElement } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useLogin } from "../api/session";
import { FORM_MESSAGES } from "../../../shared/i18n/form-messages";
import { Input, Label } from "../../../shared/components/form-fields";

export function LoginPage(): ReactElement {
  const { t } = useTranslation();
  const login = useLogin();
  const emailId = useId();
  const passwordId = useId();
  const form = useForm<Login>({ resolver: zodResolver(loginSchema), defaultValues: { email: "", password: "" } });
  const onSubmit = form.handleSubmit(async (values) => {
    await login.mutateAsync(values).catch(() => {
      form.setError("root", { message: FORM_MESSAGES.invalidCredentials.i18nKey });
    });
  });
  const { errors } = form.formState;
  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-4">
      <div className="flex w-full max-w-100 flex-col gap-6 rounded-lg border border-border bg-card p-8">
        <p className="text-base font-semibold">{t("shell.brand")}</p>
        <h1 className="text-xl font-semibold leading-7">{t("auth.title")}</h1>
        <form className="form-stack" onSubmit={(event) => void onSubmit(event)} noValidate>
          <Label htmlFor={emailId}>{t("auth.email")}</Label>
          <Input id={emailId} type="email" autoComplete="username" {...form.register("email")} />
          {errors.email ? <p role="alert">{t("auth.emailInvalid")}</p> : null}
          <Label htmlFor={passwordId}>{t("auth.password")}</Label>
          <Input id={passwordId} type="password" autoComplete="current-password" {...form.register("password")} />
          {errors.password ? <p role="alert">{t("auth.passwordInvalid")}</p> : null}
          {errors.root?.message !== undefined ? <p role="alert">{t(errors.root.message)}</p> : null}
          <Button type="submit" disabled={form.formState.isSubmitting}>
            {t("auth.submit")}
          </Button>
        </form>
      </div>
    </main>
  );
}

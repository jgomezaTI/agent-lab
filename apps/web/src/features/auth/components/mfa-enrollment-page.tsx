import { mfaConfirmSchema, type MfaConfirm, type MfaEnrollResponse } from "@agentlab/contracts/auth";
import { Button } from "@agentlab/ui/components/button";
import { zodResolver } from "@hookform/resolvers/zod";
import { useId, useState, type ReactElement } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useLogout, useMfaConfirm, useMfaEnroll } from "../api/session";
import { Input, Label } from "../../../shared/components/form-fields";

function MfaConfirmForm({ enrollment }: { readonly enrollment: MfaEnrollResponse }): ReactElement {
  const { t } = useTranslation();
  const confirm = useMfaConfirm();
  const codeId = useId();
  const errorId = useId();
  const form = useForm<MfaConfirm>({ resolver: zodResolver(mfaConfirmSchema), defaultValues: { totpCode: "" } });

  const onConfirm = form.handleSubmit(async (values) => {
    await confirm.mutateAsync(values).catch(() => {
      form.setError("root", { message: t("auth.mfa.confirmError") });
    });
  });

  const codeError = form.formState.errors.totpCode !== undefined ? t("auth.totpCodeInvalid") : form.formState.errors.root?.message;

  return (
    <form className="mt-4 flex flex-col gap-4" onSubmit={(event) => void onConfirm(event)} noValidate>
      <div className="flex flex-col gap-1">
        <span className="text-[13px] font-medium">{t("auth.mfa.secretLabel")}</span>
        <code className="rounded bg-muted p-2 text-[13px] break-all">{enrollment.secret}</code>
      </div>
      <div className="flex flex-col gap-1">
        <span className="text-[13px] font-medium">{t("auth.mfa.uriLabel")}</span>
        <code className="rounded bg-muted p-2 text-[13px] break-all">{enrollment.otpauthUri}</code>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={codeId}>{t("auth.mfa.codeLabel")}</Label>
        <Input
          id={codeId}
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          placeholder={t("auth.totpCodePlaceholder")}
          aria-invalid={codeError !== undefined || undefined}
          aria-describedby={codeError !== undefined ? errorId : undefined}
          {...form.register("totpCode")}
        />
        {codeError !== undefined ? <p id={errorId} role="alert" className="text-[13px] leading-5 text-danger">{codeError}</p> : null}
      </div>
      <Button type="submit" className="h-9 w-full" disabled={form.formState.isSubmitting}>
        {t("auth.mfa.confirmButton")}
      </Button>
    </form>
  );
}

export function MfaEnrollmentPage(): ReactElement {
  const { t } = useTranslation();
  const enroll = useMfaEnroll();
  const logout = useLogout();
  const [enrollment, setEnrollment] = useState<MfaEnrollResponse | null>(null);

  const startEnrollment = async (): Promise<void> => {
    const result = await enroll.mutateAsync().catch(() => null);
    if (result !== null) {
      setEnrollment(result);
    }
  };

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-background p-4">
      <p className="mb-6 text-center text-base font-semibold">{t("shell.brand")}</p>
      <div className="w-full max-w-100 rounded-lg bg-card shadow-card p-6">
        <h1 className="text-base font-semibold leading-6">{t("auth.mfa.title")}</h1>
        <p className="mt-2 text-[13px] leading-5 text-muted-foreground">{t("auth.mfa.description")}</p>
        {enrollment === null ? (
          <div className="mt-4 flex flex-col gap-4">
            {enroll.isError ? <p role="alert" className="text-[13px] leading-5 text-danger">{t("auth.mfa.enrollError")}</p> : null}
            <Button type="button" className="h-9 w-full" onClick={() => void startEnrollment()} disabled={enroll.isPending}>
              {t("auth.mfa.startButton")}
            </Button>
          </div>
        ) : (
          <MfaConfirmForm enrollment={enrollment} />
        )}
        <Button type="button" variant="ghost" className="mt-4 h-9 w-full" onClick={() => void logout.mutateAsync()}>
          {t("logout")}
        </Button>
      </div>
    </main>
  );
}

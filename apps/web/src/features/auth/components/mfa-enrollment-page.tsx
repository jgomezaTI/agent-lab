import { mfaConfirmSchema, type MfaConfirm, type MfaEnrollResponse } from "@agentlab/contracts/auth";
import { Button } from "@agentlab/ui/components/button";
import { zodResolver } from "@hookform/resolvers/zod";
import { useId, useState, type ReactElement } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { Icon } from "../../../icons";
import { Input, Label } from "../../../shared/components/form-fields";
import { TotpQrCode } from "../../../shared/components/totp-qr-code";
import { useLogout, useMfaConfirm, useMfaEnroll } from "../api/session";

const GROUP_SIZE = 4;

type CopyStatus = "idle" | "copied" | "failed";

function formatBase32(secret: string): string {
  const compact = secret.replace(/\s+/g, "");
  const groups: string[] = [];
  for (let i = 0; i < compact.length; i += GROUP_SIZE) {
    groups.push(compact.slice(i, i + GROUP_SIZE));
  }
  return groups.join(" ");
}

function copyText(value: string, onDone: (status: CopyStatus) => void): void {
  const clipboard = typeof navigator === "undefined" ? undefined : (navigator.clipboard as Clipboard | undefined);
  if (clipboard === undefined) {
    onDone("failed");
    return;
  }
  clipboard.writeText(value).then(
    () => { onDone("copied"); },
    () => { onDone("failed"); },
  );
}

function copyStatusText(status: CopyStatus, copiedText: string, failedText: string): string {
  if (status === "copied") return copiedText;
  if (status === "failed") return failedText;
  return "";
}

function CopyStatusMessage({ status, copiedText, failedText }: { readonly status: CopyStatus; readonly copiedText: string; readonly failedText: string }): ReactElement {
  const text = copyStatusText(status, copiedText, failedText);
  return (
    <span role="status" className={status === "idle" ? "sr-only" : "text-xs text-muted-foreground"}>
      {text}
    </span>
  );
}

function ManualSetupDetails({ uri }: { readonly uri: string }): ReactElement {
  const { t } = useTranslation();
  const [uriCopy, setUriCopy] = useState<CopyStatus>("idle");
  return (
    <details className="rounded-md border border-border bg-muted/40 p-3 text-[13px]">
      <summary className="cursor-pointer font-medium text-foreground">{t("auth.mfa.manualSummary")}</summary>
      <div className="mt-2 flex flex-col gap-2">
        <p className="text-xs text-muted-foreground">{t("auth.mfa.manualParams")}</p>
        <code className="block break-all rounded bg-muted p-2 font-mono text-xs select-all">{uri}</code>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => { copyText(uri, setUriCopy); }}>
            <Icon name="copy" />
            {t("auth.mfa.copyUri")}
          </Button>
          <CopyStatusMessage status={uriCopy} copiedText={t("auth.mfa.uriCopied")} failedText={t("auth.mfa.uriCopyFailed")} />
        </div>
      </div>
    </details>
  );
}

function SecretBlock({ secret }: { readonly secret: string }): ReactElement {
  const { t } = useTranslation();
  const [secretCopy, setSecretCopy] = useState<CopyStatus>("idle");
  const compactSecret = secret.replace(/\s+/g, "");
  return (
    <div className="flex flex-col gap-2">
      <span className="text-[13px] font-medium">{t("auth.mfa.secretLabel")}</span>
      <code className="block break-all rounded bg-muted p-2 font-mono text-[13px] select-all">{formatBase32(secret)}</code>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => { copyText(compactSecret, setSecretCopy); }}>
          <Icon name="copy" />
          {t("auth.mfa.copySecret")}
        </Button>
        <CopyStatusMessage status={secretCopy} copiedText={t("auth.mfa.copied")} failedText={t("auth.mfa.copyFailed")} />
      </div>
    </div>
  );
}

function MfaConfirmForm({ enrollment }: { readonly enrollment: MfaEnrollResponse }): ReactElement {
  const { t } = useTranslation();
  const confirm = useMfaConfirm();
  const codeId = useId();
  const errorId = useId();
  const form = useForm<MfaConfirm>({
    resolver: zodResolver(mfaConfirmSchema),
    mode: "onSubmit",
    reValidateMode: "onChange",
    defaultValues: { totpCode: "" },
  });

  const onConfirm = form.handleSubmit(async (values) => {
    await confirm.mutateAsync(values).catch(() => {
      form.setError("root", { message: t("auth.mfa.confirmError") });
    });
  });

  const codeError = form.formState.errors.totpCode !== undefined ? t("auth.totpCodeInvalid") : form.formState.errors.root?.message;

  return (
    <form className="mt-4 flex flex-col gap-4" onSubmit={(event) => void onConfirm(event)} noValidate>
      <ol className="list-decimal space-y-1 pl-4 text-[13px] leading-5 text-muted-foreground">
        <li>{t("auth.mfa.steps.1")}</li>
        <li>{t("auth.mfa.steps.2")}</li>
        <li>{t("auth.mfa.steps.3")}</li>
      </ol>
      <TotpQrCode uri={enrollment.otpauthUri} />
      <SecretBlock secret={enrollment.secret} />
      <ManualSetupDetails uri={enrollment.otpauthUri} />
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
      <div className="w-full max-w-100 rounded-lg bg-card p-6 shadow-card">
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

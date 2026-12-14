import type { ProviderType, SecretStatus } from "@agentlab/contracts/vault";
import type { Tone } from "../../../shared/components/status-badge";

interface Label {
  readonly i18nKey: string;
}

export const PROVIDER_LABELS: Readonly<Record<ProviderType, Label>> = {
  github_pat: { i18nKey: "vault.providers.github_pat" },
  litellm_api_key: { i18nKey: "vault.providers.litellm_api_key" },
  client_service_token: { i18nKey: "vault.providers.client_service_token" },
  generic: { i18nKey: "vault.providers.generic" },
  jira_api_token: { i18nKey: "vault.providers.jira_api_token" },
  jira_webhook_secret: { i18nKey: "vault.providers.jira_webhook_secret" },
};

export const SECRET_STATUS_LABELS: Readonly<Record<SecretStatus, Label>> = {
  active: { i18nKey: "vault.status.active" },
  revoked: { i18nKey: "vault.status.revoked" },
};

/** Tones approved in spec 019 D-5. */
export const SECRET_STATUS_TONES: Readonly<Record<SecretStatus, Tone>> = {
  active: "success",
  revoked: "neutral",
};

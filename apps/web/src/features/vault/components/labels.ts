import type { ProviderType, SecretStatus } from "@agentlab/contracts/vault";

interface Label {
  readonly i18nKey: string;
}

export const PROVIDER_LABELS: Readonly<Record<ProviderType, Label>> = {
  github_pat: { i18nKey: "vault.providers.github_pat" },
  litellm_api_key: { i18nKey: "vault.providers.litellm_api_key" },
  client_service_token: { i18nKey: "vault.providers.client_service_token" },
  generic: { i18nKey: "vault.providers.generic" },
};

export const SECRET_STATUS_LABELS: Readonly<Record<SecretStatus, Label>> = {
  active: { i18nKey: "vault.status.active" },
  revoked: { i18nKey: "vault.status.revoked" },
};

import type { TFunction } from "i18next";

export const VALIDATION_KEYS = {
  required: { i18nKey: "validation.required" },
  selectRequired: { i18nKey: "validation.selectRequired" },
  secretName: { i18nKey: "validation.secretName" },
  slug: { i18nKey: "validation.slug" },
  displayName: { i18nKey: "validation.displayName" },
  gitUrl: { i18nKey: "validation.gitUrl" },
  branch: { i18nKey: "validation.branch" },
  branchesDistinct: { i18nKey: "validation.branchesDistinct" },
  forbiddenPaths: { i18nKey: "validation.forbiddenPaths" },
  allowedHost: { i18nKey: "validation.allowedHost" },
  secretValue: { i18nKey: "validation.secretValue" },
  clientId: { i18nKey: "validation.clientId" },
  httpsUrl: { i18nKey: "validation.httpsUrl" },
  jiraProjectKey: { i18nKey: "validation.jiraProjectKey" },
  triggerLabel: { i18nKey: "validation.triggerLabel" },
  toolName: { i18nKey: "validation.toolName" },
  prompt: { i18nKey: "validation.prompt" },
  reason: { i18nKey: "validation.reason" },
} as const;

const KNOWN_PREFIXES = [
  "validation.",
  "clients.",
  "repos.",
  "vault.",
  "knowledgeMcp.",
  "integrations.",
  "factory.",
  "problem.",
  "auth.",
  "mcpProvisioning.",
] as const;

function isKnownKey(message: string): boolean {
  return KNOWN_PREFIXES.some((prefix) => message.startsWith(prefix));
}

/**
 * Translates a react-hook-form or 422 server field error into a specific es-CL message (026 FR-011).
 * Never falls back to "Revisa los campos marcados.".
 */
export function resolveFieldError(
  t: TFunction,
  error: { readonly message?: string | undefined; readonly type?: string | undefined } | undefined,
  fallbackKey: string,
): string | undefined {
  if (error === undefined) return undefined;
  const raw = error.message ?? "";
  if (raw.length > 0 && isKnownKey(raw)) return t(raw);
  if (error.type === "too_small" || error.type === "invalid_type") return t("validation.required");
  return t(fallbackKey);
}

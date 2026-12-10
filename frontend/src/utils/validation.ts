import type { VaultSecretMetadata, WebSessionContext } from "../types/api";

const SLUG_ID_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/;
const SECRET_REF_RE = /^secret:\/\/[A-Za-z0-9._-]+\/[A-Za-z0-9._/-]+$/;
const MAX_MANUAL_BYTES = 5 * 1024 * 1024;
const ALLOWED_MANUAL_EXTS = [".md", ".txt", ".tex"] as const;

export function validateProductId(value: string): string | null {
  const clean = value.trim();
  if (!clean) return "El product_id es obligatorio.";
  if (!SLUG_ID_RE.test(clean)) {
    return "Usa solo minúsculas, números, '.', '_' o '-' (entre 2 y 64 caracteres, ej. masclientadmin).";
  }
  return null;
}

export function validateRepoId(value: string): string | null {
  const clean = value.trim();
  if (!clean) return "El identificador del repositorio es obligatorio.";
  if (!SLUG_ID_RE.test(clean)) {
    return "Usa solo minúsculas, números, '.', '_' o '-' sin espacios (ej. repo_masclientadmin).";
  }
  return null;
}

export function validateHttpsGitUrl(value: string): string | null {
  const clean = value.trim();
  if (!clean) return "La URL del repositorio Git es obligatoria.";
  if (!clean.startsWith("https://")) {
    return "Debe comenzar con https:// (ej. https://github.com/MAS-Consultores/masclientadmin.git).";
  }
  try {
    const parsed = new URL(clean);
    if (!parsed.hostname || !parsed.pathname || parsed.pathname === "/") {
      return "Incluye la organización y el repositorio en la URL HTTPS.";
    }
  } catch {
    return "La URL HTTPS del repositorio no tiene un formato válido.";
  }
  return null;
}

export function validateOptionalHttpsUrl(value: string): string | null {
  const clean = value.trim();
  if (!clean) return null;
  if (!clean.startsWith("https://")) {
    return "La URL del servidor de desarrollo debe usar https:// (ej. https://demo.masclientadmin.grupomasconsultores.cl).";
  }
  try {
    const parsed = new URL(clean);
    if (!parsed.hostname) return "Indica un dominio válido.";
  } catch {
    return "La URL del servidor de desarrollo no tiene un formato válido.";
  }
  return null;
}

export function validateSecretRef(value: string): string | null {
  const clean = value.trim();
  if (!clean) return "La referencia Vault (secret_ref) es obligatoria.";
  if (!SECRET_REF_RE.test(clean)) {
    return "Debe usar el formato secret://<tenant>/<nombre> (ej. secret://enaex_brasil/github_token).";
  }
  return null;
}

export function validateManualFile(file: { name: string; size: number }): {
  error: string | null;
  inferredFormat: "markdown" | "text" | "latex";
} {
  const lower = file.name.toLowerCase();
  const matched = ALLOWED_MANUAL_EXTS.find((ext) => lower.endsWith(ext));
  if (!matched) {
    return {
      error: "Formato no permitido. Solo se aceptan archivos .md, .txt o .tex.",
      inferredFormat: "markdown",
    };
  }
  if (file.size <= 0) {
    return { error: "El archivo seleccionado está vacío.", inferredFormat: "markdown" };
  }
  if (file.size > MAX_MANUAL_BYTES) {
    return { error: "El archivo excede el límite máximo de 5 MB.", inferredFormat: "markdown" };
  }
  const inferredFormat = matched === ".tex" ? "latex" : matched === ".txt" ? "text" : "markdown";
  return { error: null, inferredFormat };
}

export function suggestSecretRef(
  tenantId: string,
  provider: VaultSecretMetadata["provider"],
  productId: string,
): string {
  const safeTenant = tenantId.trim() || "enaex_brasil";
  const suffixByProvider: Record<VaultSecretMetadata["provider"], string> = {
    github: "github_token",
    moodle: "moodle_wstoken",
    litellm: "litellm_api_key",
    dev_server: "dev_gitpull_token",
    slack: "slack_signing_secret",
    siem: "siem_webhook_token",
    generic: "custom_secret",
  };
  const baseKey = suffixByProvider[provider] ?? "secret";
  if (productId && productId !== "*" && provider !== "litellm") {
    return `secret://${safeTenant}/${productId}/${baseKey}`;
  }
  return `secret://${safeTenant}/${baseKey}`;
}

export function canWriteConfig(session: WebSessionContext): boolean {
  return session.roles.some(
    (r) => r === "operator" || r === "customer_admin" || r === "platform_admin",
  );
}

export type UtcRangePreset = "last_hour" | "today" | "last_7_days" | "clear";

export function computeUtcRangePreset(
  preset: UtcRangePreset,
  now: Date = new Date(),
): { from_ts: string; to_ts: string } {
  if (preset === "clear") {
    return { from_ts: "", to_ts: "" };
  }
  const toIso = now.toISOString();
  if (preset === "last_hour") {
    return {
      from_ts: new Date(now.getTime() - 60 * 60 * 1000).toISOString(),
      to_ts: toIso,
    };
  }
  if (preset === "today") {
    const startUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0));
    return { from_ts: startUtc.toISOString(), to_ts: toIso };
  }
  return {
    from_ts: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString(),
    to_ts: toIso,
  };
}

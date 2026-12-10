/** Injection token for the secret store. 014 binds the local AES-256-GCM vault; 016 adds AWS adapters. */
export const SECRET_VAULT_PORT = Symbol("SECRET_VAULT_PORT");

export interface SealedSecret {
  readonly ciphertext: Uint8Array;
  readonly iv: Uint8Array;
  readonly authTag: Uint8Array;
}

export interface SecretVaultPort {
  seal(plaintext: string, aad: string): SealedSecret;
  open(sealed: SealedSecret, aad: string): string;
}

/** Additional authenticated data binds a ciphertext to its tenant, reference and version. */
export function secretAad(customerId: string, secretRefId: string, version: number): string {
  return `${customerId}:${secretRefId}:${String(version)}`;
}

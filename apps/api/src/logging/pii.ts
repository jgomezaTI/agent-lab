const EMAIL = /([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;
const RUT = /\b\d{1,2}\.?\d{3}\.?\d{3}-[\dkK]\b/g;

/** Chilean PII masking (Ley 19.628 / 21.719): emails keep the first letter and the domain, RUTs are hidden. */
export function maskPiiText(value: string): string {
  return value.replace(EMAIL, "$1***@$2").replace(RUT, "**.***.***-*");
}

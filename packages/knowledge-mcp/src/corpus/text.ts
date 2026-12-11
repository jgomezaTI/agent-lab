/** Accent-folded, lowercase tokens with a light plural strip, shared by indexing, search and snippets. */
const MIN_TOKEN_CHARS = 2;
const MIN_STEM_CHARS = 4;
const STOPWORDS = new Set(
  (
    "a al algo como con de del el en es esta este esto la las lo los mas o para pero por que se si sin su sus un una uno y " +
    "an and are as at be by for from has have how in is it of on or that the this to was what when where which with"
  ).split(" "),
);

/** Folds one UTF-16 unit to its lowercase base letter, keeping the string length (snippet offsets stay valid). */
export function foldPreservingLength(text: string): string {
  let out = "";
  for (const char of text) {
    const base = char.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();
    out += base.length === char.length ? base : char.toLowerCase().padEnd(char.length, " ").slice(0, char.length);
  }
  return out;
}

function stem(token: string): string {
  return token.length > MIN_STEM_CHARS && token.endsWith("s") ? token.slice(0, -1) : token;
}

export function tokenize(text: string): string[] {
  return text
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= MIN_TOKEN_CHARS && !STOPWORDS.has(token))
    .map(stem);
}

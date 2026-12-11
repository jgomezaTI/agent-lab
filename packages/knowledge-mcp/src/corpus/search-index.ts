import { MAX_SNIPPET_CHARS } from "../limits.js";
import type { KnowledgeDocument } from "./loader.js";
import { foldPreservingLength, tokenize } from "./text.js";

/** Okapi BM25 over section text, with the heading and document title boosted (lexical "hybrid" ranking). */
const K1 = 1.2;
const B = 0.75;
const HEADING_WEIGHT = 3;
const TITLE_WEIGHT = 1;
const SCORE_DECIMALS = 4;
const SNIPPET_LEAD_CHARS = 120;
const DECIMAL_BASE = 10;
/** BM25 idf smoothing term. */
const IDF_SMOOTHING = 0.5;

interface IndexedSection {
  readonly document: KnowledgeDocument;
  readonly sectionIndex: number;
  readonly length: number;
}

export interface RankedSection {
  readonly document: KnowledgeDocument;
  readonly sectionIndex: number;
  readonly score: number;
}

function weightedTerms(document: KnowledgeDocument, sectionIndex: number): Map<string, number> {
  const section = document.sections[sectionIndex];
  const terms = new Map<string, number>();
  const add = (text: string, weight: number): void => {
    for (const token of tokenize(text)) terms.set(token, (terms.get(token) ?? 0) + weight);
  };
  add(section?.sanitizedContent ?? "", 1);
  add(section?.heading ?? "", HEADING_WEIGHT);
  add(document.title, TITLE_WEIGHT);
  return terms;
}

function rounded(value: number): number {
  const factor = DECIMAL_BASE ** SCORE_DECIMALS;
  return Math.round(value * factor) / factor;
}

/** Immutable inverted index built once at boot; `rank` never touches the file system. */
export class SearchIndex {
  private readonly sections: IndexedSection[] = [];
  private readonly postings = new Map<string, { section: number; weight: number }[]>();
  private readonly averageLength: number;

  constructor(documents: readonly KnowledgeDocument[]) {
    let totalLength = 0;
    for (const document of documents) {
      document.sections.forEach((_section, sectionIndex) => {
        const terms = weightedTerms(document, sectionIndex);
        const length = [...terms.values()].reduce((sum, weight) => sum + weight, 0);
        const position = this.sections.push({ document, sectionIndex, length }) - 1;
        totalLength += length;
        for (const [term, weight] of terms) this.posting(term).push({ section: position, weight });
      });
    }
    this.averageLength = this.sections.length === 0 ? 1 : totalLength / this.sections.length || 1;
  }

  private posting(term: string): { section: number; weight: number }[] {
    const known = this.postings.get(term);
    if (known !== undefined) return known;
    const created: { section: number; weight: number }[] = [];
    this.postings.set(term, created);
    return created;
  }

  /** Sections with a positive score, best first; ties by sourceId then sectionId (deterministic). */
  rank(query: string, filter: { sourceId?: string | undefined; limit: number }): RankedSection[] {
    const scores = new Map<number, number>();
    const total = this.sections.length;
    for (const term of new Set(tokenize(query))) {
      const postings = this.postings.get(term) ?? [];
      const idf = Math.log(1 + (total - postings.length + IDF_SMOOTHING) / (postings.length + IDF_SMOOTHING));
      for (const { section, weight } of postings) {
        const length = this.sections[section]?.length ?? 0;
        const gain = (idf * weight * (K1 + 1)) / (weight + K1 * (1 - B + (B * length) / this.averageLength));
        scores.set(section, (scores.get(section) ?? 0) + gain);
      }
    }
    return [...scores.entries()]
      .flatMap(([position, score]) => {
        const entry = this.sections[position];
        if (entry === undefined || (filter.sourceId !== undefined && entry.document.sourceId !== filter.sourceId)) return [];
        return [{ document: entry.document, sectionIndex: entry.sectionIndex, score: rounded(score) }];
      })
      .sort((left, right) => right.score - left.score || compareIds(left, right))
      .slice(0, filter.limit);
  }
}

function compareIds(left: RankedSection, right: RankedSection): number {
  const bySource = left.document.sourceId.localeCompare(right.document.sourceId);
  if (bySource !== 0) return bySource;
  return (left.document.sections[left.sectionIndex]?.sectionId ?? "").localeCompare(right.document.sections[right.sectionIndex]?.sectionId ?? "");
}

/** Up to MAX_SNIPPET_CHARS of sanitized text around the first query term (whitespace collapsed). */
export function snippetFor(content: string, query: string): string {
  const folded = foldPreservingLength(content);
  const hits = tokenize(query).map((token) => folded.indexOf(token)).filter((index) => index >= 0);
  const first = hits.length === 0 ? 0 : Math.min(...hits);
  const start = Math.max(0, first - SNIPPET_LEAD_CHARS);
  const window = content.slice(start, start + MAX_SNIPPET_CHARS).replace(/\s+/g, " ").trim();
  return window.slice(0, MAX_SNIPPET_CHARS);
}

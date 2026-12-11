import { createHash } from "node:crypto";
import type { KnowledgeSection } from "./corpus/chunker.js";
import { loadCorpus, type CorpusFileSystem, type KnowledgeDocument } from "./corpus/loader.js";
import { QUARANTINE_MARKER } from "./corpus/quarantine.js";
import { SearchIndex, snippetFor } from "./corpus/search-index.js";

/**
 * Knowledge facade (spec Slide 9 `knowledge.ts`): versioned Markdown/PRD chunker, BM25 index, quarantine
 * sanitizer and the citation builder. Tools only see this interface: no tool touches the file system, and a
 * `sourceId` is a lookup key into the in-memory index, never a path.
 */
export { loadCorpus, QUARANTINE_MARKER };
export type { CorpusFileSystem, KnowledgeDocument };

/** Citation built from the index only (never from caller input). */
interface Citation {
  readonly sourceId: string;
  readonly title: string;
  readonly sectionHeading: string;
  readonly sectionId: string;
  readonly versionHash: string;
}

interface SearchHit extends Citation {
  readonly snippet: string;
  readonly score: number;
  readonly quarantinedDirectivesCount: number;
}

interface SectionView extends Citation {
  readonly sanitizedContent: string;
  readonly quarantinedDirectivesCount: number;
  readonly tokenEstimate: number;
  readonly isTruncated: boolean;
}

interface SourceSummary {
  readonly sourceId: string;
  readonly title: string;
  readonly relativePath: string;
  readonly versionHash: string;
  readonly sectionCount: number;
  readonly indexedAt: string;
}

interface CorpusStats {
  readonly clientId: string;
  /** SHA-256 over the sorted `sourceId:versionHash` lines: changes when any document changes. */
  readonly corpusVersionHash: string;
  readonly documentCount: number;
  readonly sectionCount: number;
  readonly quarantinedDirectivesCount: number;
}

export interface KnowledgeBase {
  readonly stats: CorpusStats;
  listSources(window: { offset: number; limit: number }): { items: SourceSummary[]; total: number };
  search(query: string, filter: { sourceId?: string | undefined; limit: number }): SearchHit[];
  section(sourceId: string, sectionId: string): SectionView | null;
}

export function corpusVersionHash(documents: readonly Pick<KnowledgeDocument, "sourceId" | "versionHash">[]): string {
  const lines = documents.map((document) => `${document.sourceId}:${document.versionHash}\n`).sort();
  return createHash("sha256").update(lines.join("")).digest("hex");
}

function citation(document: KnowledgeDocument, section: KnowledgeSection): Citation {
  return { sourceId: document.sourceId, title: document.title, sectionHeading: section.heading, sectionId: section.sectionId, versionHash: document.versionHash };
}

function summary(document: KnowledgeDocument): SourceSummary {
  return {
    sourceId: document.sourceId,
    title: document.title,
    relativePath: document.relativePath,
    versionHash: document.versionHash,
    sectionCount: document.sectionCount,
    indexedAt: document.indexedAt,
  };
}

/** Immutable in-memory knowledge base for one client. */
export function buildKnowledgeBase(clientId: string, documents: readonly KnowledgeDocument[]): KnowledgeBase {
  const sorted = [...documents].sort((left, right) => left.sourceId.localeCompare(right.sourceId));
  const bySource = new Map(sorted.map((document) => [document.sourceId, document]));
  const index = new SearchIndex(sorted);
  const sections = sorted.flatMap((document) => document.sections);
  const stats: CorpusStats = {
    clientId,
    corpusVersionHash: corpusVersionHash(sorted),
    documentCount: sorted.length,
    sectionCount: sections.length,
    quarantinedDirectivesCount: sections.reduce((sum, section) => sum + section.quarantinedDirectivesCount, 0),
  };
  return {
    stats,
    listSources: ({ offset, limit }) => ({ items: sorted.slice(offset, offset + limit).map(summary), total: sorted.length }),
    search: (query, filter) =>
      index.rank(query, filter).flatMap(({ document, sectionIndex, score }) => {
        const section = document.sections[sectionIndex];
        if (section === undefined) return [];
        return [{ ...citation(document, section), snippet: snippetFor(section.sanitizedContent, query), score, quarantinedDirectivesCount: section.quarantinedDirectivesCount }];
      }),
    section: (sourceId, sectionId) => {
      const document = bySource.get(sourceId);
      const section = document?.sections.find((candidate) => candidate.sectionId === sectionId);
      if (document === undefined || section === undefined) return null;
      return {
        ...citation(document, section),
        sanitizedContent: section.sanitizedContent,
        quarantinedDirectivesCount: section.quarantinedDirectivesCount,
        tokenEstimate: section.tokenEstimate,
        isTruncated: section.isTruncated,
      };
    },
  };
}

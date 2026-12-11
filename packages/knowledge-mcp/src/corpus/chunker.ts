import { CHARS_PER_TOKEN, MAX_SECTION_CHARS } from "../limits.js";
import { sanitize } from "./quarantine.js";

/** Sections beyond this count are folded into the last one (keeps `sectionId` at 4 digits). */
export const MAX_SECTIONS_PER_DOCUMENT = 2_000;
const SECTION_INDEX_DIGITS = 3;
const MAX_SLUG = 60;
const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/;

export interface KnowledgeSection {
  readonly sectionId: string;
  readonly heading: string;
  readonly level: number;
  readonly sanitizedContent: string;
  readonly quarantinedDirectivesCount: number;
  readonly tokenEstimate: number;
  readonly isTruncated: boolean;
}

interface RawSection {
  heading: string;
  level: number;
  lines: string[];
}

/** Lowercase ASCII slug (accents folded); empty when nothing is left. */
export function slugify(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, MAX_SLUG)
    .replace(/^-+|-+$/g, "");
}

function isFenceToggle(line: string, open: string | null): string | null | undefined {
  const match = FENCE.exec(line);
  if (match === null) return undefined;
  const marker = match[1] ?? "";
  if (open === null) return marker;
  return marker.startsWith(open) ? null : open;
}

function headingOf(line: string, fence: string | null, toggled: string | null | undefined): RawSection | null {
  if (fence !== null || toggled !== undefined) return null;
  const match = HEADING.exec(line);
  return match === null ? null : { heading: match[2] ?? "", level: (match[1] ?? "").length, lines: [] };
}

/** ATX headings outside code fences start a section; text before the first heading is the intro. */
export function splitSections(markdown: string, title: string): RawSection[] {
  const sections: RawSection[] = [{ heading: title, level: 0, lines: [] }];
  let fence: string | null = null;
  for (const line of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    const toggled = isFenceToggle(line, fence);
    if (toggled !== undefined) fence = toggled;
    const heading = headingOf(line, fence, toggled);
    if (heading !== null && sections.length < MAX_SECTIONS_PER_DOCUMENT) sections.push(heading);
    else sections.at(-1)?.lines.push(line);
  }
  const [intro, ...rest] = sections;
  return intro !== undefined && intro.lines.join("").trim() !== "" ? sections : rest;
}

/** First level-1 heading outside fences, else the fallback (file name). */
export function documentTitle(markdown: string, fallback: string): string {
  const first = splitSections(markdown, fallback).find((section) => section.level === 1);
  return first === undefined ? fallback : sanitize(first.heading).text.trim() || fallback;
}

function sectionId(index: number, heading: string): string {
  const slug = slugify(heading);
  const prefix = `s${String(index).padStart(SECTION_INDEX_DIGITS, "0")}`;
  return slug === "" ? prefix : `${prefix}-${slug}`;
}

/** Sanitized, bounded sections with stable ids (`s001-<slug>`), in document order. */
export function chunkDocument(markdown: string, title: string): KnowledgeSection[] {
  return splitSections(markdown, title).map((raw, position) => {
    const heading = sanitize(raw.heading);
    const body = sanitize(raw.lines.join("\n").trim());
    const isTruncated = body.text.length > MAX_SECTION_CHARS;
    const content = isTruncated ? body.text.slice(0, MAX_SECTION_CHARS) : body.text;
    return {
      sectionId: sectionId(position + 1, heading.text),
      heading: heading.text.trim(),
      level: raw.level,
      sanitizedContent: content,
      quarantinedDirectivesCount: heading.quarantinedDirectivesCount + body.quarantinedDirectivesCount,
      tokenEstimate: Math.ceil(content.length / CHARS_PER_TOKEN),
      isTruncated,
    };
  });
}

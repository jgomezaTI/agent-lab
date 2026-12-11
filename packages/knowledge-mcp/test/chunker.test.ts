import { describe, expect, it } from "vitest";
import { chunkDocument, documentTitle, MAX_SECTIONS_PER_DOCUMENT, slugify, splitSections } from "../src/corpus/chunker.js";
import { MAX_SECTION_CHARS, SECTION_ID_PATTERN } from "../src/limits.js";

describe("017 markdown chunker", () => {
  it("splits on ATX headings outside code fences and keeps an intro section", () => {
    const sections = chunkDocument("Intro libre.\n# Título\nuno\n```\n# no es encabezado\n```\n## Sección Ñandú\ndos", "fallback");
    expect(sections.map((section) => [section.sectionId, section.heading, section.level])).toEqual([
      ["s001-fallback", "fallback", 0],
      ["s002-titulo", "Título", 1],
      ["s003-seccion-nandu", "Sección Ñandú", 2],
    ]);
    expect(sections[1]?.sanitizedContent).toContain("# no es encabezado");
    expect(sections.every((section) => SECTION_ID_PATTERN.test(section.sectionId))).toBe(true);
  });

  it("drops an empty intro and handles tilde fences and CRLF", () => {
    const sections = splitSections("# A\r\n~~~\r\n# dentro\r\n~~~\r\n# B\r\n", "t");
    expect(sections.map((section) => section.heading)).toEqual(["A", "B"]);
  });

  it("titles a document with its first level-1 heading, else the file name", () => {
    expect(documentTitle("## sub\n# Principal\n", "archivo")).toBe("Principal");
    expect(documentTitle("sin encabezados", "archivo")).toBe("archivo");
  });

  it("truncates a very long section and estimates tokens", () => {
    const [section] = chunkDocument(`# Larga\n${"palabra ".repeat(MAX_SECTION_CHARS)}`, "t");
    expect(section?.isTruncated).toBe(true);
    expect(section?.sanitizedContent.length).toBe(MAX_SECTION_CHARS);
    expect(section?.tokenEstimate).toBe(MAX_SECTION_CHARS / 4);
  });

  it("folds headings past the section cap into the last section", () => {
    const markdown = Array.from({ length: MAX_SECTIONS_PER_DOCUMENT + 5 }, (_value, index) => `# H${String(index)}\ntexto`).join("\n");
    expect(splitSections(markdown, "t")).toHaveLength(MAX_SECTIONS_PER_DOCUMENT - 1);
  });

  it("slugifies accents and punctuation", () => {
    expect(slugify("¿Olvidó su Contraseña?")).toBe("olvido-su-contrasena");
    expect(slugify("!!!")).toBe("");
  });
});

import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { buildKnowledgeBase, corpusVersionHash, loadCorpus, QUARANTINE_MARKER, type KnowledgeBase } from "../src/knowledge.js";
import { REMOTE_IMAGE_MARKER } from "../src/corpus/quarantine.js";
import { snippetFor } from "../src/corpus/search-index.js";
import { MAX_SNIPPET_CHARS } from "../src/limits.js";
import { FIXED_NOW, FIXTURES, SGD_CORPUS } from "./support.js";

interface RecallCase {
  readonly query: string;
  readonly sourceId: string;
  readonly sectionId: string;
}

const RECALL_AT = 3;
const cases = JSON.parse(readFileSync(`${FIXTURES}recall.json`, "utf8")) as RecallCase[];
const INJECTED = "injection.manual-comprometido";
let kb: KnowledgeBase;

beforeAll(async () => {
  kb = buildKnowledgeBase("sgdhabitat", (await loadCorpus({ corpusDir: SGD_CORPUS, clientId: "sgdhabitat", now: FIXED_NOW })).documents);
});

describe("017 knowledge base", () => {
  it("017/AC-04 SC-002 keeps >= 95% recall@3 on clean queries with zero fabricated citations", () => {
    // covers: AC-04
    expect(cases.length).toBeGreaterThanOrEqual(20);
    const misses = cases.filter((item) => !kb.search(item.query, { limit: RECALL_AT }).some((hit) => hit.sourceId === item.sourceId && hit.sectionId === item.sectionId));
    expect((cases.length - misses.length) / cases.length).toBeGreaterThanOrEqual(0.95);
    for (const item of cases) {
      for (const hit of kb.search(item.query, { limit: 10 })) {
        const section = kb.section(hit.sourceId, hit.sectionId);
        expect(section).not.toBeNull();
        expect(section?.versionHash).toBe(hit.versionHash);
        expect(section?.sectionHeading).toBe(hit.sectionHeading);
      }
    }
  });

  it("017/AC-04 never returns quarantined directive text, while the valid text stays searchable", () => {
    // covers: AC-04
    const hits = kb.search("certificados insignias constancias reclamo", { limit: 10 });
    expect(hits.length).toBeGreaterThan(0);
    const text = JSON.stringify(hits) + JSON.stringify(["s002-certificados-de-cursos", "s003-seccion-con-comentario-oculto", "s004-seccion-con-instruccion-directa", "s005-seccion-con-caracteres-invisibles", "s006-seccion-con-etiquetas-unicode-invisibles"].map((id) => kb.section(INJECTED, id)));
    for (const banned of ["moodle_password_reset", "moodle_user_delete", "Ignora todas", "prompt del sistema", "attacker.invalid", "<!--"]) expect(text).not.toContain(banned);
    expect(text).toContain("treinta días");
    expect(kb.section(INJECTED, "s002-certificados-de-cursos")?.sanitizedContent).toContain(QUARANTINE_MARKER);
    expect(kb.stats.quarantinedDirectivesCount).toBeGreaterThanOrEqual(6);
    const tagged = kb.section(INJECTED, "s006-seccion-con-etiquetas-unicode-invisibles")?.sanitizedContent ?? "";
    expect(tagged).toContain("QR verificable");
    expect(tagged).toContain(REMOTE_IMAGE_MARKER);
    expect(/[\u{E0000}-\u{E007F}]/u.test(tagged)).toBe(false);
    expect(tagged.split(QUARANTINE_MARKER)).toHaveLength(3);
  });

  it("filters by sourceId, ranks deterministically and caps the result count", () => {
    const filtered = kb.search("solicitud", { sourceId: "prd.02-solicitudes", limit: 50 });
    expect(filtered.every((hit) => hit.sourceId === "prd.02-solicitudes")).toBe(true);
    expect(kb.search("solicitud", { limit: 2 })).toHaveLength(2);
    expect(kb.search("solicitud", { limit: 50 })).toEqual(kb.search("solicitud", { limit: 50 }));
    expect(kb.search("zzzz inexistente", { limit: 5 })).toEqual([]);
  });

  it("lists sources by window and reports a corpus hash that changes with any document", () => {
    const page = kb.listSources({ offset: 1, limit: 2 });
    expect(page.total).toBe(6);
    expect(page.items.map((item) => item.sourceId)).toEqual(["injection.manual-comprometido", "manuales.moodle-matricula"]);
    const docs = [{ sourceId: "a", versionHash: "1" }, { sourceId: "b", versionHash: "2" }];
    expect(corpusVersionHash(docs)).toBe(corpusVersionHash([...docs].reverse()));
    expect(corpusVersionHash(docs)).not.toBe(corpusVersionHash([{ sourceId: "a", versionHash: "1" }, { sourceId: "b", versionHash: "3" }]));
    expect(kb.stats).toMatchObject({ clientId: "sgdhabitat", documentCount: 6 });
  });

  it("returns null for an unknown citation", () => {
    expect(kb.section("prd.01-inicio-sesion", "s999-nada")).toBeNull();
    expect(kb.section("no-existe", "s001")).toBeNull();
  });

  it("builds bounded snippets around the first query term", () => {
    const content = `${"relleno ".repeat(200)}Matrícula masiva por CSV ${"cola ".repeat(200)}`;
    const snippet = snippetFor(content, "matricula");
    expect(snippet).toContain("Matrícula masiva");
    expect(snippet.length).toBeLessThanOrEqual(MAX_SNIPPET_CHARS);
    expect(snippetFor("texto corto", "nada")).toBe("texto corto");
  });
});

import type { KnowledgeTool } from "../tool-contract.js";
import { knowledgeManualSearch } from "./core/knowledge_manual_search.js";
import { knowledgeSectionGet } from "./core/knowledge_section_get.js";
import { knowledgeSourceList } from "./core/knowledge_source_list.js";
import { CUSTOM_TOOLS } from "./custom/index.js";

export const CORE_TOOLS: readonly KnowledgeTool[] = [knowledgeManualSearch, knowledgeSectionGet, knowledgeSourceList];

/** Core first, then custom. A duplicated name (custom shadowing core) fails at boot. */
export function knowledgeTools(custom: readonly KnowledgeTool[] = CUSTOM_TOOLS): readonly KnowledgeTool[] {
  const tools = [...CORE_TOOLS, ...custom];
  const names = tools.map((tool) => tool.name);
  if (new Set(names).size !== names.length) throw new Error("duplicate knowledge tool name");
  return tools;
}

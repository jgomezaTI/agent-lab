import { MAX_PROMPT_LENGTH } from "@agentlab/contracts/mcp-factory";
import type { JiraWebhookPayload } from "@agentlab/contracts/integrations";
import { maskPiiText } from "../../logging/pii.js";

/** ADF walk limits: a hostile document cannot make the parser recurse or allocate without bound. */
const MAX_ADF_DEPTH = 32;
const MAX_ADF_NODES = 5000;
const BLOCK_TYPES: readonly string[] = ["paragraph", "heading", "listItem", "codeBlock", "blockquote", "rule"];

export interface ParsedTicket {
  readonly issueKey: string;
  readonly projectKey: string;
  readonly labels: readonly string[];
  /** Masked (email/RUT) and capped at the proposal prompt limit. */
  readonly prompt: string;
  readonly toolName: string | undefined;
}

function isNode(value: unknown): value is { type?: unknown; text?: unknown; content?: unknown } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Depth-first ADF walk with a node budget; text nodes in order, a newline after each block. */
class AdfText {
  private visited = 0;
  private readonly parts: string[] = [];

  read(root: unknown): string {
    this.walk(root, 0);
    return this.parts.join("");
  }

  private walk(node: unknown, depth: number): void {
    if (!isNode(node) || depth > MAX_ADF_DEPTH || this.visited >= MAX_ADF_NODES) return;
    this.visited += 1;
    if (typeof node.text === "string") this.parts.push(node.text);
    if (Array.isArray(node.content)) for (const child of node.content as unknown[]) this.walk(child, depth + 1);
    if (typeof node.type === "string" && BLOCK_TYPES.includes(node.type)) this.parts.push("\n");
  }
}

/** Plain text of a Jira description: a string as is, an Atlassian Document Format tree flattened. */
export function descriptionText(description: JiraWebhookPayload["issue"]["fields"]["description"]): string {
  if (typeof description === "string") return description;
  if (description === null || description === undefined) return "";
  return new AdfText().read(description);
}

function collapse(text: string): string {
  return text.replace(/[\t ]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

/** Default tool name for `mcp_custom_tool` rules: `jira_<project>_<number>` (snake_case, catalog pattern). */
export function defaultToolName(issueKey: string): string {
  return `jira_${issueKey.toLowerCase().replace(/-/g, "_")}`;
}

/** The proposal prompt: issue key, summary and description, PII-masked, capped at MAX_PROMPT_LENGTH. */
export function parseTicket(payload: JiraWebhookPayload): ParsedTicket {
  const { key, fields } = payload.issue;
  const body = collapse(`${key}: ${fields.summary}\n\n${descriptionText(fields.description)}`);
  return {
    issueKey: key,
    projectKey: fields.project.key,
    labels: [...new Set(fields.labels)],
    prompt: maskPiiText(body).slice(0, MAX_PROMPT_LENGTH),
    toolName: payload.agentlab?.toolName,
  };
}

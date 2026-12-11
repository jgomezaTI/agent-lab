import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ListToolsRequestSchema, type Tool } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { KnowledgeTool } from "./tool-contract.js";
import { runTool, type ToolCallScope } from "./tool-runtime.js";

const KNOWLEDGE_MCP_NAME = "agentlab-knowledge-mcp";
const KNOWLEDGE_MCP_VERSION = "1.0.0";

/**
 * The SDK only forwards the raw argument object; `runTool` owns the strict parse so that invalid input
 * becomes the normalized INVALID_INPUT envelope and is audited like any other call.
 */
const RAW_ARGUMENTS = z.looseObject({});

function jsonSchema(schema: z.ZodType, io: "input" | "output"): Tool["inputSchema"] {
  return z.toJSONSchema(schema, { target: "draft-7", io }) as Tool["inputSchema"];
}

/** `tools/list` publishes the strict input and output schemas (limits, patterns, `additionalProperties: false`). */
function describeTool(tool: KnowledgeTool): Tool {
  return {
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: jsonSchema(tool.inputSchema, "input"),
    outputSchema: jsonSchema(tool.outputSchema, "output"),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  };
}

/** One stateless MCP server per HTTP request (Streamable HTTP, JSON responses, no session id generator). */
export function createMcpServer(tools: readonly KnowledgeTool[], scope: ToolCallScope): McpServer {
  const mcp = new McpServer({ name: KNOWLEDGE_MCP_NAME, version: KNOWLEDGE_MCP_VERSION }, { capabilities: { tools: {} } });
  for (const tool of tools) {
    mcp.registerTool(tool.name, { title: tool.title, description: tool.description, inputSchema: RAW_ARGUMENTS }, (args) => runTool(tool, args, scope));
  }
  mcp.server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: tools.map(describeTool) }));
  return mcp;
}

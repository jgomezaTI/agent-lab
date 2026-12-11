import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import OpenAI from "openai";
import { configString } from "../../config/read.js";
import type { LlmCompletion, LlmPort, LlmRequest } from "./llm.token.js";

const LLM_TIMEOUT_MS = 60_000;
const MAX_OUTPUT_TOKENS = 8000;

/**
 * LiteLLM gateway through the `openai` SDK (OpenAI-compatible API on `AGENTLAB_LLM_BASE_URL`).
 * No retries (one generation = one call), temperature 0, JSON object output.
 */
@Injectable()
export class LiteLlmClient implements LlmPort {
  constructor(private readonly config: ConfigService) {}

  async complete(request: LlmRequest): Promise<LlmCompletion> {
    const client = new OpenAI({
      apiKey: request.apiKey,
      baseURL: configString(this.config, "AGENTLAB_LLM_BASE_URL"),
      timeout: LLM_TIMEOUT_MS,
      maxRetries: 0,
    });
    const response = await client.chat.completions.create({
      model: configString(this.config, "AGENTLAB_LLM_MODEL"),
      temperature: 0,
      max_completion_tokens: MAX_OUTPUT_TOKENS,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: request.system },
        { role: "user", content: request.user },
      ],
    });
    return { text: response.choices[0]?.message.content ?? "", model: response.model };
  }
}

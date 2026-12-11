/** Injection token for the LLM client. Production binds LiteLLM through the `openai` SDK; tests bind a scripted fake. */
export const LLM_PORT = Symbol("LLM_PORT");

export interface LlmRequest {
  /** Per-customer LiteLLM key from the vault; never logged. */
  readonly apiKey: string;
  readonly system: string;
  readonly user: string;
}

export interface LlmCompletion {
  readonly text: string;
  readonly model: string;
}

export interface LlmPort {
  /** Rejects with any error on transport/provider failure; the runner records `llm_failed`. */
  complete(request: LlmRequest): Promise<LlmCompletion>;
}

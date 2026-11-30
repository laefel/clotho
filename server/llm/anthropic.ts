import { joinUrl, postJson } from './http.js';
import { LLMError, type CompletionRequest, type CompletionResult, type LLMProvider, type ProviderOptions } from './types.js';

export const ANTHROPIC_DEFAULT_MODEL = 'claude-sonnet-5-5';
const ANTHROPIC_VERSION = '2023-06-01';

interface AnthropicResponse {
  model?: string;
  stop_reason?: string;
  content?: Array<{ type: string; text?: string }>;
  usage?: { input_tokens?: number; output_tokens?: number };
}

/** Anthropic Messages API (https://docs.claude.com/en/api/messages). */
export function createAnthropicProvider(options: ProviderOptions): LLMProvider {
  if (!options.apiKey) {
    throw new LLMError('The anthropic provider needs LLM_API_KEY or ANTHROPIC_API_KEY');
  }
  const model = options.model ?? ANTHROPIC_DEFAULT_MODEL;
  const url = joinUrl(options.baseUrl ?? 'https://api.anthropic.com', '/v1/messages');
  const fetchImpl = options.fetch ?? fetch;

  return {
    name: 'anthropic',
    model,
    async complete(req: CompletionRequest): Promise<CompletionResult> {
      const body: Record<string, unknown> = {
        model,
        max_tokens: req.maxTokens ?? options.maxTokens,
        messages: req.messages.map((m) => ({ role: m.role, content: m.content })),
      };
      if (req.system) body.system = req.system;
      const temperature = req.temperature ?? options.temperature;
      if (temperature !== undefined) body.temperature = temperature;

      const data = (await postJson(
        fetchImpl,
        url,
        { 'x-api-key': options.apiKey!, 'anthropic-version': ANTHROPIC_VERSION },
        body,
        options.timeoutMs,
        req.signal,
      )) as AnthropicResponse;

      const text = (data.content ?? [])
        .filter((b) => b.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text)
        .join('');
      return {
        text,
        model: data.model ?? model,
        stopReason: data.stop_reason,
        usage: { inputTokens: data.usage?.input_tokens, outputTokens: data.usage?.output_tokens },
      };
    },
  };
}

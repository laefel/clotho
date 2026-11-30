import { joinUrl, postJson } from './http.js';
import { LLMError, type CompletionRequest, type CompletionResult, type LLMProvider, type ProviderOptions } from './types.js';

interface ChatCompletionResponse {
  model?: string;
  choices?: Array<{
    finish_reason?: string;
    message?: { content?: string | Array<{ type?: string; text?: string }> | null };
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: { message?: string };
}

export interface OpenAICompatibleSettings {
  /** Registry name reported by the provider. */
  name: string;
  defaultBaseUrl?: string;
  requireApiKey: boolean;
  /** Extra headers, e.g. OpenRouter's attribution headers. */
  extraHeaders?: (options: ProviderOptions) => Record<string, string>;
}

/**
 * Any server speaking the OpenAI Chat Completions protocol: OpenRouter, OpenAI,
 * Ollama, LM Studio, vLLM, Together, Groq and so on.
 */
export function createOpenAICompatibleProvider(settings: OpenAICompatibleSettings, options: ProviderOptions): LLMProvider {
  const baseUrl = options.baseUrl ?? settings.defaultBaseUrl;
  if (!baseUrl) {
    throw new LLMError(`The ${settings.name} provider needs LLM_BASE_URL (e.g. http://127.0.0.1:11434/v1 for Ollama)`);
  }
  if (!options.model) {
    throw new LLMError(`The ${settings.name} provider needs LLM_MODEL`);
  }
  if (settings.requireApiKey && !options.apiKey) {
    throw new LLMError(`The ${settings.name} provider needs LLM_API_KEY`);
  }
  const model = options.model;
  const url = joinUrl(baseUrl, '/chat/completions');
  const fetchImpl = options.fetch ?? fetch;

  return {
    name: settings.name,
    model,
    async complete(req: CompletionRequest): Promise<CompletionResult> {
      const messages: Array<{ role: string; content: string }> = [];
      if (req.system) messages.push({ role: 'system', content: req.system });
      for (const m of req.messages) messages.push({ role: m.role, content: m.content });

      const body: Record<string, unknown> = {
        model,
        messages,
        max_tokens: req.maxTokens ?? options.maxTokens,
      };
      const temperature = req.temperature ?? options.temperature;
      if (temperature !== undefined) body.temperature = temperature;
      if (req.json && options.jsonMode) body.response_format = { type: 'json_object' };

      const headers: Record<string, string> = { ...(settings.extraHeaders?.(options) ?? {}) };
      if (options.apiKey) headers.authorization = `Bearer ${options.apiKey}`;

      const data = (await postJson(fetchImpl, url, headers, body, options.timeoutMs, req.signal)) as ChatCompletionResponse;
      if (data.error?.message) throw new LLMError(`${settings.name}: ${data.error.message}`, undefined, true);

      const choice = data.choices?.[0];
      const content = choice?.message?.content;
      const text = Array.isArray(content)
        ? content.map((part) => part.text ?? '').join('')
        : (content ?? '');
      return {
        text,
        model: data.model ?? model,
        stopReason: choice?.finish_reason,
        usage: { inputTokens: data.usage?.prompt_tokens, outputTokens: data.usage?.completion_tokens },
      };
    },
  };
}

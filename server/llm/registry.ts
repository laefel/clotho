import { createAnthropicProvider } from './anthropic.js';
import { createOpenAICompatibleProvider } from './openaiCompatible.js';
import { LLMError, type CompletionRequest, type LLMProvider, type ProviderFactory, type ProviderOptions } from './types.js';

/**
 * Provider registry. To add a provider, write a ProviderFactory and call
 * registerProvider('name', factory); then set LLM_PROVIDER=name.
 */
const factories = new Map<string, ProviderFactory>();

export function registerProvider(name: string, factory: ProviderFactory): void {
  factories.set(name.toLowerCase(), factory);
}

export function listProviders(): string[] {
  return [...factories.keys()].sort();
}

export function createProvider(name: string, options: ProviderOptions): LLMProvider {
  const factory = factories.get(name.toLowerCase());
  if (!factory) {
    throw new LLMError(`Unknown LLM_PROVIDER "${name}". Available: ${listProviders().join(', ')}`);
  }
  return withRetries(factory(options));
}

// Built-in providers ------------------------------------------------------

registerProvider('anthropic', createAnthropicProvider);

registerProvider('openrouter', (options) =>
  createOpenAICompatibleProvider(
    {
      name: 'openrouter',
      defaultBaseUrl: 'https://openrouter.ai/api/v1',
      requireApiKey: true,
      extraHeaders: (o) => ({
        ...(o.appUrl ? { 'HTTP-Referer': o.appUrl } : {}),
        'X-Title': 'Clotho',
      }),
    },
    options,
  ),
);

registerProvider('openai', (options) =>
  createOpenAICompatibleProvider(
    { name: 'openai', defaultBaseUrl: 'https://api.openai.com/v1', requireApiKey: true },
    options,
  ),
);

// Any other OpenAI-compatible server (Ollama, LM Studio, vLLM, Groq, Together...).
registerProvider('openai-compatible', (options) =>
  createOpenAICompatibleProvider({ name: 'openai-compatible', requireApiKey: false }, options),
);

// Retries -----------------------------------------------------------------

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Retries rate limits, overloads and network errors with exponential backoff. */
export function withRetries(provider: LLMProvider, attempts = 3, baseDelayMs = 1500): LLMProvider {
  return {
    name: provider.name,
    model: provider.model,
    async complete(req: CompletionRequest) {
      let lastError: unknown;
      for (let i = 0; i < attempts; i++) {
        try {
          return await provider.complete(req);
        } catch (err) {
          lastError = err;
          const retryable = err instanceof LLMError && err.retryable;
          if (!retryable || i === attempts - 1 || req.signal?.aborted) throw err;
          await sleep(baseDelayMs * 2 ** i);
        }
      }
      throw lastError;
    },
  };
}

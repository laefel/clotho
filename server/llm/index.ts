import type { LLMSettings } from '../config.js';
import { createProvider } from './registry.js';
import type { FetchLike, LLMProvider } from './types.js';

export { completeJson, extractJson } from './json.js';
export { createProvider, listProviders, registerProvider } from './registry.js';
export type * from './types.js';

export function createProviderFromSettings(settings: LLMSettings, fetchImpl?: FetchLike): LLMProvider {
  return createProvider(settings.provider, {
    model: settings.model,
    apiKey: settings.apiKey,
    baseUrl: settings.baseUrl,
    maxTokens: settings.maxTokens,
    temperature: settings.temperature,
    timeoutMs: settings.timeoutMs,
    jsonMode: settings.jsonMode,
    appUrl: settings.appUrl,
    fetch: fetchImpl,
  });
}

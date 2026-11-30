/**
 * Provider-neutral chat completion interface. The curator only talks to this,
 * so swapping Anthropic for OpenRouter (or anything else) is a config change.
 */

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface CompletionRequest {
  system?: string;
  messages: ChatMessage[];
  maxTokens?: number;
  temperature?: number;
  /** Ask the provider for a JSON-only response, where it supports that. */
  json?: boolean;
  signal?: AbortSignal;
}

export interface CompletionResult {
  text: string;
  model: string;
  stopReason?: string;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
  };
}

export interface LLMProvider {
  /** Registry name, e.g. "anthropic" or "openrouter". */
  readonly name: string;
  readonly model: string;
  complete(request: CompletionRequest): Promise<CompletionResult>;
}

/** Thrown for HTTP failures; `retryable` drives the retry wrapper. */
export class LLMError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly retryable = false,
  ) {
    super(message);
    this.name = 'LLMError';
  }
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Everything a provider factory may need. Providers ignore what they don't use. */
export interface ProviderOptions {
  model?: string;
  apiKey?: string;
  baseUrl?: string;
  maxTokens: number;
  temperature?: number;
  timeoutMs: number;
  jsonMode: boolean;
  /** Public URL of this app, sent as attribution where a provider supports it. */
  appUrl?: string;
  fetch?: FetchLike;
}

export type ProviderFactory = (options: ProviderOptions) => LLMProvider;

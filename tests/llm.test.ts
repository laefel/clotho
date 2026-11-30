import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createProviderFromSettings } from '../server/llm/index.js';
import { completeJson, extractJson } from '../server/llm/json.js';
import { createProvider, registerProvider, withRetries } from '../server/llm/registry.js';
import { LLMError, type FetchLike, type LLMProvider } from '../server/llm/types.js';
import type { LLMSettings } from '../server/config.js';

function recordingFetch(responses: Array<{ status?: number; body: unknown }>) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  let i = 0;
  const impl: FetchLike = async (url, init) => {
    calls.push({ url, init: init ?? {} });
    const r = responses[Math.min(i++, responses.length - 1)]!;
    return new Response(typeof r.body === 'string' ? r.body : JSON.stringify(r.body), { status: r.status ?? 200 });
  };
  return { impl, calls };
}

const base: LLMSettings = {
  provider: 'anthropic',
  apiKey: 'key-123',
  maxTokens: 1000,
  timeoutMs: 5000,
  jsonMode: false,
  appUrl: 'https://clotho.example',
};

describe('anthropic provider', () => {
  it('sends a Messages API request and joins text blocks', async () => {
    const { impl, calls } = recordingFetch([
      { body: { model: 'claude-x', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Hel' }, { type: 'text', text: 'lo' }], usage: { input_tokens: 5, output_tokens: 2 } } },
    ]);
    const p = createProviderFromSettings({ ...base, model: 'claude-x', temperature: 0.4 }, impl);
    const res = await p.complete({ system: 'sys', messages: [{ role: 'user', content: 'hi' }] });

    expect(res.text).toBe('Hello');
    expect(res.usage).toEqual({ inputTokens: 5, outputTokens: 2 });
    expect(calls[0]!.url).toBe('https://api.anthropic.com/v1/messages');
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers['x-api-key']).toBe('key-123');
    expect(headers['anthropic-version']).toBe('2023-06-01');
    const body = JSON.parse(String(calls[0]!.init.body));
    expect(body).toMatchObject({ model: 'claude-x', system: 'sys', max_tokens: 1000, temperature: 0.4 });
    expect(body.messages).toEqual([{ role: 'user', content: 'hi' }]);
  });

  it('requires an API key', () => {
    expect(() => createProviderFromSettings({ ...base, apiKey: undefined })).toThrow(/ANTHROPIC_API_KEY/);
  });
});

describe('openai-compatible providers', () => {
  it('openrouter uses its base URL, bearer auth and attribution headers', async () => {
    const { impl, calls } = recordingFetch([
      { body: { model: 'some/model', choices: [{ finish_reason: 'stop', message: { content: '{"a":1}' } }] } },
    ]);
    const p = createProviderFromSettings({ ...base, provider: 'openrouter', model: 'some/model', jsonMode: true }, impl);
    const res = await p.complete({ system: 'sys', messages: [{ role: 'user', content: 'x' }], json: true });

    expect(res.text).toBe('{"a":1}');
    expect(calls[0]!.url).toBe('https://openrouter.ai/api/v1/chat/completions');
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers.authorization).toBe('Bearer key-123');
    expect(headers['HTTP-Referer']).toBe('https://clotho.example');
    const body = JSON.parse(String(calls[0]!.init.body));
    expect(body.messages[0]).toEqual({ role: 'system', content: 'sys' });
    expect(body.response_format).toEqual({ type: 'json_object' });
  });

  it('openai-compatible needs a base URL and model but no key', async () => {
    expect(() => createProviderFromSettings({ ...base, provider: 'openai-compatible', model: 'llama' })).toThrow(/LLM_BASE_URL/);
    const { impl, calls } = recordingFetch([{ body: { choices: [{ message: { content: 'ok' } }] } }]);
    const p = createProviderFromSettings(
      { ...base, provider: 'openai-compatible', apiKey: undefined, model: 'llama3', baseUrl: 'http://127.0.0.1:11434/v1/' },
      impl,
    );
    await p.complete({ messages: [{ role: 'user', content: 'x' }] });
    expect(calls[0]!.url).toBe('http://127.0.0.1:11434/v1/chat/completions');
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBeUndefined();
  });

  it('rejects unknown providers with the list of known ones', () => {
    expect(() => createProviderFromSettings({ ...base, provider: 'nope' })).toThrow(/anthropic.*openrouter/s);
  });
});

describe('registry and retries', () => {
  it('lets callers register their own provider', async () => {
    registerProvider('echo', (o) => ({
      name: 'echo',
      model: o.model ?? 'echo-1',
      complete: async (req) => ({ text: req.messages.at(-1)!.content, model: 'echo-1' }),
    }));
    const p = createProvider('echo', { maxTokens: 10, timeoutMs: 10, jsonMode: false });
    expect((await p.complete({ messages: [{ role: 'user', content: 'ping' }] })).text).toBe('ping');
  });

  it('retries retryable errors and gives up on others', async () => {
    const flaky: LLMProvider = {
      name: 'flaky',
      model: 'm',
      complete: vi
        .fn()
        .mockRejectedValueOnce(new LLMError('busy', 429, true))
        .mockResolvedValueOnce({ text: 'ok', model: 'm' }),
    };
    expect((await withRetries(flaky, 3, 1).complete({ messages: [] })).text).toBe('ok');

    const broken: LLMProvider = { name: 'b', model: 'm', complete: vi.fn().mockRejectedValue(new LLMError('bad key', 401, false)) };
    await expect(withRetries(broken, 3, 1).complete({ messages: [] })).rejects.toThrow('bad key');
    expect(broken.complete).toHaveBeenCalledTimes(1);
  });

  it('maps HTTP 429 from the wire to a retryable error', async () => {
    const { impl } = recordingFetch([
      { status: 429, body: { error: 'slow down' } },
      { body: { content: [{ type: 'text', text: 'fine' }] } },
    ]);
    const p = createProvider('anthropic', { apiKey: 'k', maxTokens: 10, timeoutMs: 1000, jsonMode: false, fetch: impl });
    // createProvider already wraps in retries; shorten the wait by retrying ourselves.
    await expect(p.complete({ messages: [{ role: 'user', content: 'x' }] })).resolves.toMatchObject({ text: 'fine' });
  }, 10_000);
});

describe('JSON handling', () => {
  it('extracts JSON from fences and chatter', () => {
    expect(extractJson('```json\n{"a": [1, 2]}\n```')).toEqual({ a: [1, 2] });
    expect(extractJson('Sure! Here you go: {"x": "a } brace"} hope that helps')).toEqual({ x: 'a } brace' });
    expect(() => extractJson('no json here')).toThrow();
  });

  it('asks the model to repair invalid output once', async () => {
    const complete = vi
      .fn()
      .mockResolvedValueOnce({ text: '{"count": "three"}', model: 'm' })
      .mockResolvedValueOnce({ text: '{"count": 3}', model: 'm' });
    const provider: LLMProvider = { name: 't', model: 'm', complete };
    const out = await completeJson(provider, { messages: [{ role: 'user', content: 'go' }] }, z.object({ count: z.number() }));
    expect(out).toEqual({ count: 3 });
    const second = complete.mock.calls[1]![0];
    expect(second.messages).toHaveLength(3);
    expect(second.messages[2].content).toMatch(/couldn't be used/);
  });
});

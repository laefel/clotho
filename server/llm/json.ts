import { z } from 'zod';
import type { ChatMessage, CompletionRequest, LLMProvider } from './types.js';

/**
 * Pulls the first complete JSON object or array out of model output. Handles
 * ```json fences and chatter before or after the JSON.
 */
export function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidates = fenced?.[1] ? [fenced[1], text] : [text];
  for (const candidate of candidates) {
    const trimmed = candidate.trim();
    try {
      return JSON.parse(trimmed);
    } catch {
      // fall through to scanning
    }
    const sliced = sliceBalanced(trimmed);
    if (sliced !== undefined) {
      try {
        return JSON.parse(sliced);
      } catch {
        // try next candidate
      }
    }
  }
  throw new Error('No JSON object found in model output');
}

function sliceBalanced(text: string): string | undefined {
  const start = text.search(/[[{]/);
  if (start < 0) return undefined;
  const open = text[start]!;
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return undefined;
}

export class JsonResponseError extends Error {
  constructor(
    message: string,
    readonly rawText: string,
  ) {
    super(message);
    this.name = 'JsonResponseError';
  }
}

/**
 * Asks the provider for JSON and validates it against a zod schema. If the
 * first answer doesn't parse or validate, it asks once more for a corrected
 * version, quoting the problem.
 */
export async function completeJson<T>(
  provider: LLMProvider,
  request: CompletionRequest,
  schema: z.ZodType<T>,
  repairAttempts = 1,
): Promise<T> {
  const messages: ChatMessage[] = [...request.messages];
  let lastText = '';
  for (let attempt = 0; attempt <= repairAttempts; attempt++) {
    const result = await provider.complete({ ...request, messages, json: true });
    lastText = result.text;
    let problem: string;
    try {
      const parsed = schema.safeParse(extractJson(result.text));
      if (parsed.success) return parsed.data;
      problem = z.prettifyError(parsed.error);
    } catch (err) {
      problem = err instanceof Error ? err.message : String(err);
    }
    if (result.stopReason === 'max_tokens' || result.stopReason === 'length') {
      problem += '\n(Your reply was cut off. Keep it shorter: fewer words in each "why".)';
    }
    messages.push(
      { role: 'assistant', content: result.text },
      {
        role: 'user',
        content: `That reply couldn't be used:\n${problem}\n\nReply again with only the corrected JSON object, no other text.`,
      },
    );
  }
  throw new JsonResponseError('Model did not return valid JSON after repair attempts', lastText);
}

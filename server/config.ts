import { z } from 'zod';
import type { ExperimentMode } from './api-types.js';

const bool = z
  .string()
  .optional()
  .transform((v) => (v === undefined ? undefined : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase())));

const int = (fallback: number) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === '' ? fallback : Number.parseInt(v, 10)))
    .pipe(z.number().int().nonnegative());

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v === undefined || v.trim() === '' ? undefined : v.trim()));

const EnvSchema = z.object({
  NODE_ENV: optionalString,
  PORT: int(3000),
  APP_URL: optionalString,
  RAILWAY_PUBLIC_DOMAIN: optionalString,
  SESSION_SECRET: optionalString,
  DATABASE_PATH: optionalString,

  SPOTIFY_CLIENT_ID: optionalString,
  SPOTIFY_CLIENT_SECRET: optionalString,
  ALLOWED_SPOTIFY_USERS: optionalString,

  LLM_PROVIDER: optionalString,
  LLM_MODEL: optionalString,
  LLM_API_KEY: optionalString,
  LLM_BASE_URL: optionalString,
  LLM_MAX_TOKENS: int(4096),
  LLM_TEMPERATURE: optionalString,
  LLM_TIMEOUT_MS: int(180_000),
  LLM_JSON_MODE: bool,
  ANTHROPIC_API_KEY: optionalString,
  OPENROUTER_API_KEY: optionalString,
  OPENAI_API_KEY: optionalString,

  ROUND_SIZE: int(12),
  SEED_SIZE: int(20),
  SKIP_DETECTION: bool,
  SAVE_LIKES_TO_SPOTIFY: bool,
  LEADS_EXPERIMENT: z.enum(['ab', 'always', 'off']).optional(),
  LASTFM_API_KEY: optionalString,
  MUSICBRAINZ_CONTACT: optionalString,
  LEADS_TIMEOUT_MS: int(60_000),
  SKIP_THRESHOLD_SECONDS: int(30),
  JOB_CONCURRENCY: int(2),
});

export interface LLMSettings {
  provider: string;
  model?: string;
  apiKey?: string;
  baseUrl?: string;
  maxTokens: number;
  temperature?: number;
  timeoutMs: number;
  jsonMode: boolean;
  appUrl: string;
}

export interface AppConfig {
  isProduction: boolean;
  port: number;
  appUrl: string;
  sessionSecret: string;
  databasePath: string;
  spotify: {
    clientId: string;
    clientSecret: string;
    redirectUri: string;
    allowedUsers: string[];
  };
  llm: LLMSettings;
  curator: {
    roundSize: number;
    seedSize: number;
  };
  skipDetection: {
    enabled: boolean;
    thresholdMs: number;
  };
  jobConcurrency: number;
  /** Mirror 👍 into the user's Spotify Liked Songs. */
  saveLikesToSpotify: boolean;
  leads: {
    mode: ExperimentMode;
    lastfmApiKey?: string;
    /** Identifies the app to MusicBrainz, as its rules require. */
    userAgent: string;
    timeoutMs: number;
  };
}

export class ConfigError extends Error {}

/**
 * Reads configuration from environment variables. Throws a ConfigError listing
 * every missing or invalid value, so a misconfigured deploy fails loudly at boot.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    throw new ConfigError(`Invalid environment:\n${z.prettifyError(parsed.error)}`);
  }
  const e = parsed.data;
  const problems: string[] = [];
  const isProduction = e.NODE_ENV === 'production';

  const appUrl = (
    e.APP_URL ??
    (e.RAILWAY_PUBLIC_DOMAIN ? `https://${e.RAILWAY_PUBLIC_DOMAIN}` : `http://127.0.0.1:${isProduction ? e.PORT : 5173}`)
  ).replace(/\/+$/, '');

  const sessionSecret = e.SESSION_SECRET ?? (isProduction ? '' : 'dev-only-session-secret-change-me-please-0000');
  if (sessionSecret.length < 32) problems.push('SESSION_SECRET must be at least 32 characters');

  if (!e.SPOTIFY_CLIENT_ID) problems.push('SPOTIFY_CLIENT_ID is required');
  if (!e.SPOTIFY_CLIENT_SECRET) problems.push('SPOTIFY_CLIENT_SECRET is required');

  const provider = (e.LLM_PROVIDER ?? 'anthropic').toLowerCase();
  const apiKey =
    e.LLM_API_KEY ??
    (provider === 'anthropic' ? e.ANTHROPIC_API_KEY : undefined) ??
    (provider === 'openrouter' ? e.OPENROUTER_API_KEY : undefined) ??
    (provider === 'openai' ? e.OPENAI_API_KEY : undefined);

  let temperature: number | undefined;
  if (e.LLM_TEMPERATURE !== undefined) {
    temperature = Number(e.LLM_TEMPERATURE);
    if (!Number.isFinite(temperature)) problems.push('LLM_TEMPERATURE must be a number');
  }

  if (problems.length) {
    throw new ConfigError(`Configuration problems:\n- ${problems.join('\n- ')}`);
  }

  return {
    isProduction,
    port: e.PORT,
    appUrl,
    sessionSecret,
    databasePath: e.DATABASE_PATH ?? (isProduction ? '/data/clotho.db' : './data/clotho.db'),
    spotify: {
      clientId: e.SPOTIFY_CLIENT_ID!,
      clientSecret: e.SPOTIFY_CLIENT_SECRET!,
      redirectUri: `${appUrl}/auth/callback`,
      allowedUsers: (e.ALLOWED_SPOTIFY_USERS ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    },
    llm: {
      provider,
      model: e.LLM_MODEL,
      apiKey,
      baseUrl: e.LLM_BASE_URL,
      maxTokens: e.LLM_MAX_TOKENS,
      temperature,
      timeoutMs: e.LLM_TIMEOUT_MS,
      jsonMode: e.LLM_JSON_MODE ?? false,
      appUrl,
    },
    curator: {
      roundSize: Math.max(4, Math.min(e.ROUND_SIZE, 40)),
      seedSize: Math.max(6, Math.min(e.SEED_SIZE, 50)),
    },
    skipDetection: {
      enabled: e.SKIP_DETECTION ?? true,
      thresholdMs: e.SKIP_THRESHOLD_SECONDS * 1000,
    },
    jobConcurrency: Math.max(1, e.JOB_CONCURRENCY),
    saveLikesToSpotify: e.SAVE_LIKES_TO_SPOTIFY ?? true,
    leads: {
      mode: e.LEADS_EXPERIMENT ?? 'ab',
      lastfmApiKey: e.LASTFM_API_KEY,
      userAgent: `Clotho/0.1 ( ${e.MUSICBRAINZ_CONTACT ?? 'https://github.com/laefel/clotho'} )`,
      timeoutMs: e.LEADS_TIMEOUT_MS,
    },
  };
}

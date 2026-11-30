import { SpotifyError } from './types.js';

export const SPOTIFY_SCOPES = [
  'user-read-playback-state',
  'user-modify-playback-state',
  'user-read-currently-playing',
  'playlist-modify-private',
  'playlist-read-private',
  'user-library-modify',
  'user-library-read',
];

/** Scopes from SPOTIFY_SCOPES that a stored grant is missing (empty if unknown). */
export function missingScopes(granted: string | undefined | null): string[] {
  if (!granted) return [];
  const have = new Set(granted.split(/\s+/));
  return SPOTIFY_SCOPES.filter((s) => !have.has(s));
}

const ACCOUNTS = 'https://accounts.spotify.com';

export interface SpotifyAppCredentials {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export interface TokenSet {
  accessToken: string;
  refreshToken: string;
  /** Epoch milliseconds. */
  expiresAt: number;
  scope?: string;
}

export function buildAuthorizeUrl(creds: SpotifyAppCredentials, state: string): string {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: creds.clientId,
    scope: SPOTIFY_SCOPES.join(' '),
    redirect_uri: creds.redirectUri,
    state,
  });
  return `${ACCOUNTS}/authorize?${params.toString()}`;
}

async function tokenRequest(creds: SpotifyAppCredentials, form: Record<string, string>, fetchImpl: typeof fetch) {
  const res = await fetchImpl(`${ACCOUNTS}/api/token`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      authorization: `Basic ${Buffer.from(`${creds.clientId}:${creds.clientSecret}`).toString('base64')}`,
    },
    body: new URLSearchParams(form).toString(),
  });
  const text = await res.text();
  if (!res.ok) throw new SpotifyError(`Spotify token request failed (${res.status}): ${text.slice(0, 300)}`, res.status, 'token');
  return JSON.parse(text) as {
    access_token: string;
    refresh_token?: string;
    expires_in: number;
    scope?: string;
  };
}

export async function exchangeCode(
  creds: SpotifyAppCredentials,
  code: string,
  fetchImpl: typeof fetch = fetch,
): Promise<TokenSet> {
  const data = await tokenRequest(
    creds,
    { grant_type: 'authorization_code', code, redirect_uri: creds.redirectUri },
    fetchImpl,
  );
  if (!data.refresh_token) throw new SpotifyError('Spotify did not return a refresh token', 500);
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + data.expires_in * 1000,
    scope: data.scope,
  };
}

export async function refreshTokens(
  creds: SpotifyAppCredentials,
  refreshToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<TokenSet> {
  const data = await tokenRequest(creds, { grant_type: 'refresh_token', refresh_token: refreshToken }, fetchImpl);
  return {
    accessToken: data.access_token,
    // Spotify may or may not rotate the refresh token.
    refreshToken: data.refresh_token ?? refreshToken,
    expiresAt: Date.now() + data.expires_in * 1000,
    scope: data.scope,
  };
}

export async function fetchProfile(accessToken: string, fetchImpl: typeof fetch = fetch) {
  const res = await fetchImpl('https://api.spotify.com/v1/me', {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  const text = await res.text();
  if (!res.ok) throw new SpotifyError(`Spotify /me failed (${res.status}): ${text.slice(0, 300)}`, res.status);
  const data = JSON.parse(text) as { id: string; display_name?: string | null };
  return { id: data.id, displayName: data.display_name ?? data.id };
}

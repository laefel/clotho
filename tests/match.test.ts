import { describe, expect, it } from 'vitest';
import { findTrack, normalize, pickBest, primaryArtist, trackKey } from '../server/spotify/match.js';
import type { SpotifyApi, SpotifyTrack } from '../server/spotify/types.js';

const t = (over: Partial<SpotifyTrack>): SpotifyTrack => ({
  id: over.id ?? 'id',
  uri: `spotify:track:${over.id ?? 'id'}`,
  name: 'Song',
  artists: ['Artist'],
  album: 'Album',
  albumType: 'album',
  releaseDate: '1975-01-01',
  durationMs: 200000,
  ...over,
});

describe('normalize', () => {
  it('strips accents, parentheticals, remaster suffixes and feat credits', () => {
    expect(normalize('La Danza de los Mirlos (Cumbia de los Pajaritos)')).toBe('la danza de los mirlos');
    expect(normalize('Yègellé Tezeta')).toBe('yegelle tezeta');
    expect(normalize('Elsa - 2011 Remastered Version')).toBe('elsa');
    expect(normalize('Cha Cha feat. Someone')).toBe('cha cha');
  });

  it('builds the same key for the same song on different releases', () => {
    expect(trackKey('Los Mirlos', 'Sonido Amazónico')).toBe(trackKey('los mirlos', 'Sonido Amazonico'));
    expect(primaryArtist('Mulatu Astatke & The Heliocentrics')).toBe('Mulatu Astatke');
    expect(primaryArtist('Juaneco y su Combo')).toBe('Juaneco y su Combo');
  });
});

describe('pickBest', () => {
  it('prefers the original over live versions and compilations', () => {
    const results = [
      t({ id: 'live', name: 'Soy Provinciano - En Vivo', artists: ['Chacalón y la Nueva Crema'], releaseDate: '1993' }),
      t({ id: 'comp', name: 'Soy Provinciano', artists: ['Chacalón y la Nueva Crema'], albumType: 'compilation', releaseDate: '2010' }),
      t({ id: 'orig', name: 'Soy Provinciano', artists: ['Chacalón y la Nueva Crema'], releaseDate: '1978-01-12' }),
      t({ id: 'tribute', name: 'Soy Provinciano', artists: ['Chacalon Jr'], releaseDate: '2021' }),
    ];
    expect(pickBest('Chacalón y la Nueva Crema', 'Soy provinciano', results)?.id).toBe('orig');
  });

  it('matches when Spotify credits a longer band name', () => {
    const results = [t({ id: 'x', name: 'La Pava Congona', artists: ['Andres Landero Y Su Conjunto'] })];
    expect(pickBest('Andrés Landero', 'La pava congona', results)?.id).toBe('x');
  });

  it('matches collaborations by the first credited artist', () => {
    const results = [t({ id: 'c', name: 'Cha Cha', artists: ['Mulatu Astatke', 'The Heliocentrics'] })];
    expect(pickBest('Mulatu Astatke & The Heliocentrics', 'Cha cha', results)?.id).toBe('c');
  });

  it('rejects a different artist or a different song', () => {
    expect(pickBest('Bareto', 'El aguajal', [t({ name: 'El Aguajal', artists: ['Los Shapis'] })])).toBeUndefined();
    expect(pickBest('Los Shapis', 'El aguajal', [t({ name: 'Somos Shapis', artists: ['Los Shapis'] })])).toBeUndefined();
  });

  it('accepts a live version when the agent asked for one', () => {
    const results = [t({ id: 'l', name: 'Sonido Amazonico - En Vivo', artists: ['Los Mirlos'] })];
    expect(pickBest('Los Mirlos', 'Sonido amazónico (En vivo)', results)?.id).toBe('l');
  });
});

describe('findTrack', () => {
  it('falls back to a plain-text search when the field search finds nothing', async () => {
    const queries: string[] = [];
    const api = {
      searchTracks: async (q: string) => {
        queries.push(q);
        return q.startsWith('track:') ? [] : [t({ id: 'hit', name: 'Erè Mèla Mèla', artists: ['Mahmoud Ahmed'] })];
      },
    } as unknown as SpotifyApi;
    const found = await findTrack(api, 'Mahmoud Ahmed', 'Ere mela mela');
    expect(found?.id).toBe('hit');
    expect(queries[0]).toBe('track:"Ere mela mela" artist:"Mahmoud Ahmed"');
    expect(queries).toHaveLength(2);
  });
});

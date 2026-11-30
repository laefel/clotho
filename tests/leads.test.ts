import { describe, expect, it } from 'vitest';
import { openDatabase } from '../server/db/index.js';
import { Repo } from '../server/db/repo.js';
import { experimentStats, assignVariant, twoProportionP, wilson } from '../server/experiment.js';
import { LastFm } from '../server/leads/lastfm.js';
import { gatherLeads } from '../server/leads/leads.js';
import { MusicBrainz } from '../server/leads/musicbrainz.js';
import { catalogTrack } from './fakes.js';

function fakeWeb() {
  const calls: string[] = [];
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const impl = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    calls.push(url.pathname + url.search);
    if (url.host === 'ws.audioscrobbler.com') {
      const artist = url.searchParams.get('artist');
      if (artist === 'Nobody Knows') return json({ error: 6, message: 'not found' });
      return json({ similarartists: { artist: [{ name: 'Los Mirlos', match: '0.9' }, { name: 'Ranil', match: '0.8' }, { name: 'Juaneco y su Combo', match: '0.6' }] } });
    }
    if (url.pathname === '/ws/2/isrc/PEX123') {
      return json({
        recordings: [
          {
            id: 'rec1',
            title: 'La Tuctuructia',
            'artist-credit': [{ name: 'Ranil', artist: { id: 'art-ranil', name: 'Ranil' } }],
            releases: [
              { id: 'rel-late', title: 'Reissue', date: '2020' },
              { id: 'rel-orig', title: 'Ranil y su Conjunto Tropical', date: '1974' },
            ],
          },
        ],
      });
    }
    if (url.pathname === '/ws/2/recording') {
      return json({ recordings: [{ id: 'rec2', title: 'Lamento del Yacuruna', score: 100, 'artist-credit': [{ name: "Los Wembler's de Iquitos", artist: { id: 'art-wem', name: "Los Wembler's de Iquitos" } }], releases: [{ id: 'rel-wem', title: 'La Amenaza Verde', date: '1975' }] }] });
    }
    if (url.pathname === '/ws/2/release/rel-orig' || url.pathname === '/ws/2/release/rel-wem') {
      return json({ 'label-info': [{ label: { id: 'lab-llerena', name: 'Producciones Llerena' } }, { label: { id: 'none', name: '[no label]' } }] });
    }
    if (url.pathname === '/ws/2/release' && url.searchParams.get('label') === 'lab-llerena') {
      return json({
        releases: [
          { 'artist-credit': [{ name: 'Ranil', artist: { id: 'art-ranil', name: 'Ranil' } }] },
          { 'artist-credit': [{ name: 'Los Ribereños', artist: { id: 'x', name: 'Los Ribereños' } }] },
          { 'artist-credit': [{ name: 'Los Ribereños', artist: { id: 'x', name: 'Los Ribereños' } }] },
          { 'artist-credit': [{ name: 'Juan Vásquez', artist: { id: 'y', name: 'Juan Vásquez' } }] },
          { 'artist-credit': [{ name: 'Various Artists', artist: { id: 'v', name: 'Various Artists' } }] },
        ],
      });
    }
    if (url.pathname === '/ws/2/artist/art-ranil') {
      return json({ relations: [{ type: 'member of band', artist: { id: 'b', name: 'Ranil y su Conjunto Tropical' } }, { type: 'url', url: {} }] });
    }
    if (url.pathname === '/ws/2/artist/art-wem') return json({ relations: [] });
    return json({}, 404);
  }) as typeof fetch;
  return { impl, calls };
}

function treeWithLikes() {
  const repo = new Repo(openDatabase(':memory:'));
  const user = repo.upsertUser('u', 'U', { accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 3_600_000 });
  const seed = repo.createThread({ userId: user.id, parentId: null, name: 'Cumbia', kind: 'Seed', status: 'seed' });
  const thread = repo.createThread({ userId: user.id, parentId: seed.id, name: 'Amazon', kind: 'Region', status: 'active', variant: 'leads' });
  const round = repo.createRound(thread.id, 'first');
  const a = catalogTrack('Ranil', 'La Tuctuructia', { isrc: 'PEX123' });
  const b = catalogTrack("Los Wembler's de Iquitos", 'Lamento del Yacuruna'); // no ISRC: falls back to search
  const c = catalogTrack('Nobody Knows', 'Obscure Song');
  repo.setRoundTracks(round.id, [a, b, c].map((track) => ({ track, why: '' })));
  repo.updateRound(round.id, { status: 'ready' });
  for (const t of [a, b, c]) repo.setRating(user.id, round.id, t.id, 'up');
  return { repo, thread, user, round };
}

describe('leads', () => {
  it('turns liked tracks into labels, label-mates, band links and similar artists', async () => {
    const { repo, thread } = treeWithLikes();
    const web = fakeWeb();
    const sources = {
      musicbrainz: new MusicBrainz(repo, { userAgent: 'Clotho-test', fetch: web.impl, minIntervalMs: 0 }),
      lastfm: new LastFm(repo, { apiKey: 'k', fetch: web.impl }),
    };
    const leads = await gatherLeads(repo, thread, sources);

    expect(leads.text).toContain('- Ranil — La Tuctuructia');
    expect(leads.text).toContain('label: Producciones Llerena; other artists on it: Los Ribereños, Juan Vásquez');
    expect(leads.text).not.toContain('[no label]');
    expect(leads.text).not.toMatch(/other artists on it:[^\n]*Various Artists/);
    expect(leads.text).toContain('connected artists: band member: Ranil y su Conjunto Tropical');
    // Similar artists skip ones the listener already liked here.
    expect(leads.text).toContain('listeners also play: Los Mirlos, Juaneco y su Combo');
    expect(leads.text).toContain("- Los Wembler's de Iquitos — Lamento del Yacuruna");
    expect(leads.text).not.toContain('Nobody Knows'); // nothing found, no block
    expect(leads.count).toBeGreaterThanOrEqual(5);
    // The original 1974 release is used for the label, not the reissue.
    expect(web.calls.some((c) => c.startsWith('/ws/2/release/rel-orig'))).toBe(true);

    // Everything is cached: a second pass makes no requests.
    const before = web.calls.length;
    await gatherLeads(repo, thread, sources);
    expect(web.calls.length).toBe(before);
  });

  it('returns nothing when there are no likes or no sources', async () => {
    const { repo, thread } = treeWithLikes();
    expect(await gatherLeads(repo, thread, {})).toEqual({ text: '', count: 0 });
    const bare = repo.createThread({ userId: thread.userId, parentId: null, name: 'X', kind: 'Seed', status: 'seed' });
    const web = fakeWeb();
    expect((await gatherLeads(repo, bare, { lastfm: new LastFm(repo, { apiKey: 'k', fetch: web.impl }) })).count).toBe(0);
  });
});

describe('experiment', () => {
  it('keeps the two groups the same size', () => {
    const repo = new Repo(openDatabase(':memory:'));
    const user = repo.upsertUser('u', 'U', { accessToken: 'a', refreshToken: 'r', expiresAt: 0 });
    const seed = repo.createThread({ userId: user.id, parentId: null, name: 'S', kind: 'Seed', status: 'seed' });
    for (let i = 0; i < 9; i++) {
      repo.createThread({ userId: user.id, parentId: seed.id, name: `T${i}`, kind: 'Era', status: 'active', variant: assignVariant(repo, user.id, 'ab') });
    }
    const counts = repo.variantCounts(user.id);
    expect(Math.abs(counts.control - counts.leads)).toBeLessThanOrEqual(1);
    expect(assignVariant(repo, user.id, 'off')).toBe('control');
    expect(assignVariant(repo, user.id, 'always')).toBe('leads');
  });

  it('computes like rates, intervals and a verdict', () => {
    expect(wilson(0, 0)).toEqual([0, 1]);
    const [lo, hi] = wilson(50, 100);
    expect(lo).toBeCloseTo(0.404, 2);
    expect(hi).toBeCloseTo(0.596, 2);
    expect(twoProportionP(50, 100, 30, 100)).toBeCloseTo(0.0042, 3);
    expect(twoProportionP(10, 20, 10, 20)).toBeCloseTo(1, 5);

    const repo = new Repo(openDatabase(':memory:'));
    const user = repo.upsertUser('u', 'U', { accessToken: 'a', refreshToken: 'r', expiresAt: 0 });
    const seed = repo.createThread({ userId: user.id, parentId: null, name: 'S', kind: 'Seed', status: 'seed' });
    const make = (variant: 'control' | 'leads', likedPerRound: number[], roundSize = 12) => {
      const t = repo.createThread({ userId: user.id, parentId: seed.id, name: variant, kind: 'Era', status: 'active', variant });
      likedPerRound.forEach((liked) => {
        const r = repo.createRound(t.id, 'deeper');
        const tracks = Array.from({ length: roundSize }, (_, i) => catalogTrack(`A${i}`, `${variant}-${r.id}-${i}`));
        repo.setRoundTracks(r.id, tracks.map((track) => ({ track, why: '' })));
        repo.updateRound(r.id, { status: 'ready' });
        repo.saveRoundStats(r.id, { leadsCount: variant === 'leads' ? 10 : null, candidates: 16, notFound: variant === 'leads' ? 1 : 4, duplicates: 0, alreadyLiked: 0, buildMs: 30_000 });
        tracks.forEach((tr, i) => repo.setRating(user.id, r.id, tr.id, i < liked ? 'up' : 'down', i === roundSize - 1 && i >= liked ? 'skip' : 'tap'));
      });
    };
    // A small sample: too early to tell.
    make('control', [3]);
    make('leads', [6]);
    let stats = experimentStats(repo, user.id, 'ab');
    expect(stats.verdict).toMatch(/Too early/);
    expect(stats.leads.likeRate).toBeCloseTo(0.5, 5);
    expect(stats.control.skipped).toBe(1);
    expect(stats.leads.notFoundRate).toBeCloseTo(1 / 16, 5);
    expect(stats.leads.avgLeads).toBe(10);

    // Enough data with a real gap.
    make('control', [3, 3, 4, 3]);
    make('leads', [7, 8, 7, 8]);
    stats = experimentStats(repo, user.id, 'ab');
    expect(stats.verdict).toMatch(/Leads are winning/);
    expect(stats.pValue!).toBeLessThan(0.05);
    expect(stats.control.byRound[0]).toMatchObject({ number: 1, rated: 24 });
    expect(stats.leads.byRound.map((r) => r.number)).toEqual([1, 2, 3, 4]);
  });
});

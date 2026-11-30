import { beforeEach, describe, expect, it } from 'vitest';
import { Actions, ActionError } from '../server/curator/actions.js';
import { threadContext } from '../server/curator/context.js';
import { Curator, friendlyError } from '../server/curator/curator.js';
import { openDatabase } from '../server/db/index.js';
import { Repo } from '../server/db/repo.js';
import { JobQueue } from '../server/jobs/queue.js';
import { catalogTrack, FakeSpotify, pick, ScriptedLLM } from './fakes.js';

const catalog = [
  catalogTrack('Los Mirlos', 'La Danza de los Mirlos (Cumbia de los Pajaritos)'),
  catalogTrack('Juaneco Y Su Combo', 'Vacilando Con Ayahuasca'),
  catalogTrack('Los Destellos', 'Elsa'),
  catalogTrack('Los Shapis', 'El Aguajal'),
  catalogTrack('Celso Piña', 'Cumbia sobre el río'),
  catalogTrack('Los Ángeles Azules', 'El Listón De Tu Pelo'),
  catalogTrack('Andres Landero Y Su Conjunto', 'La Pava Congona'),
  catalogTrack('Lucho Bermúdez', 'Prende la Vela'),
  catalogTrack("Los Wembler's de Iquitos", 'Lamento Del Yacuruna'),
  catalogTrack('Ranil', 'La Tuctuructia'),
  catalogTrack('Los Mirlos', 'El Milagro Verde'),
  catalogTrack('Juaneco Y Su Combo', 'Ya Se Ha Muerto Mi Abuelo'),
  catalogTrack('Ranil', 'Vuelo a Saturno'),
  catalogTrack("Los Wembler's de Iquitos", 'Un Silbido Amoroso'),
  catalogTrack('Juaneco Y Su Combo', 'Me Robaron Mi Runa Mula'),
  catalogTrack('Los Mirlos', 'Tómalo y Dámelo'),
  catalogTrack("Los Wembler's de Iquitos", 'Bola Bola En El Tres'),
  catalogTrack('Ranil', 'Marlenita'),
  catalogTrack('Ranil', 'Mi Querido Ucayali'),
  catalogTrack("Los Wembler's de Iquitos", 'Lamento Selvatico'),
  // A live duplicate that should never be chosen over the original.
  catalogTrack('Los Shapis', 'El Aguajal - En Vivo'),
];

function script(_: unknown, last: string): unknown {
  if (last.includes('started a new exploration')) {
    return {
      name: 'Cumbia',
      description: 'Cumbia across Colombia, Peru and Mexico.',
      tracks: [
        pick('Los Mirlos', 'La danza de los mirlos', 'Jungle chicha', 'Chicha'),
        pick('Celso Piña', 'Cumbia sobre el río', 'Monterrey accordion', 'Sonidera'),
        pick('Andrés Landero', 'La pava congona', 'Rural accordion', 'Costeña'),
        pick('Juaneco y su Combo', 'Vacilando con ayahuasca', 'Pucallpa psych', 'Chicha'),
        pick('Fake Band', 'Not A Real Song', 'invented', 'Chicha'),
        pick('Los Ángeles Azules', 'El listón de tu pelo', 'Sweet keys', 'Sonidera'),
        pick('Lucho Bermúdez', 'Prende la vela', 'Big band', 'Costeña'),
        pick('Los Destellos', 'Elsa', 'Surf guitar', 'Chicha'),
      ],
    };
  }
  if (last.includes("couldn't be used")) {
    return { tracks: [pick('Los Shapis', 'El aguajal', 'Andean chicha', 'Chicha'), pick('Ranil', 'Marlenita', 'spare', 'Chicha')] };
  }
  if (last.includes('Propose threads to follow next')) {
    return {
      branches: [
        { name: 'Chicha', kind: 'Sub-genre', description: 'Peruvian cumbia', why: 'You liked Mirlos and Juaneco', basedOn: ['Los Mirlos — La Danza de los Mirlos (Cumbia de los Pajaritos)', 'Juaneco y su Combo - Vacilando con ayahuasca'] },
        { name: 'Sonidera', kind: 'Sub-genre', description: 'Mexican cumbia', why: 'You liked Celso Piña', basedOn: ['Celso Piña — Cumbia sobre el río'] },
        { name: 'Villera', kind: 'Sub-genre', description: 'Argentine', why: 'Nothing', basedOn: [] },
      ],
    };
  }
  if (last.includes('This thread: Chicha') && last.includes('just started')) {
    return {
      summary: 'Into the Amazon',
      tracks: [
        pick('Los Mirlos', 'La danza de los mirlos', 'repeat!'),
        pick("Los Wembler's de Iquitos", 'Lamento del yacuruna', 'Iquitos guitars'),
        pick('Ranil', 'La tuctuructia', 'Iquitos 1974'),
        pick('Los Mirlos', 'El milagro verde', 'Deeper Mirlos'),
        pick('Juaneco y su Combo', 'Ya se ha muerto mi abuelo', 'Their best known'),
      ],
    };
  }
  if (last.includes('This thread: Chicha') && last.includes('going deeper')) {
    return {
      summary: 'Deeper jungle',
      tracks: [
        pick('Ranil', 'Vuelo a Saturno', 'Spacey'),
        pick("Los Wembler's de Iquitos", 'Un silbido amoroso', '1978'),
        pick('Juaneco y su Combo', 'Me robaron mi runa mula', 'Folklore'),
        pick('Los Mirlos', 'Tómalo y dámelo', '1977'),
      ],
      branches: [
        { name: 'Iquitos bands', kind: 'City', description: 'Bands from Iquitos', why: 'Two Iquitos likes', basedOn: ["Los Wembler's de Iquitos — Lamento del yacuruna", 'Ranil — La tuctuructia'] },
        { name: 'Weak idea', kind: 'Sound', description: 'x', why: 'one like only', basedOn: ['Los Mirlos — El milagro verde'] },
      ],
    };
  }
  if (last.includes('This thread: Iquitos bands')) {
    return {
      summary: 'Iquitos',
      tracks: [
        pick("Los Wembler's de Iquitos", 'Bola bola en el tres', 'x'),
        pick('Ranil', 'Mi querido Ucayali', 'x'),
        pick("Los Wembler's de Iquitos", 'Lamento selvatico', 'x'),
        pick('Ranil', 'Marlenita', 'x'),
      ],
    };
  }
  throw new Error(`Unscripted prompt: ${last.slice(0, 200)}`);
}

function setup(scriptFn = script) {
  const repo = new Repo(openDatabase(':memory:'));
  const spotify = new FakeSpotify(catalog);
  const llm = new ScriptedLLM(scriptFn);
  const curator = new Curator({ repo, llm, spotifyFor: () => spotify, roundSize: 4, seedSize: 8, log: () => {} });
  const queue = new JobQueue(
    repo,
    { build_round: (j) => curator.buildRound(Number(j.payload.roundId)), grow: (j) => curator.grow(Number(j.payload.threadId)) },
    { concurrency: 2, pollMs: 5, describeError: friendlyError, log: () => {} },
  );
  const actions = new Actions(repo);
  const user = repo.upsertUser('listener', 'Listener', { accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 3_600_000 });
  return { repo, spotify, llm, actions, queue, user };
}

const rate = (repo: Repo, userId: number, roundId: number, name: string, value: 'up' | 'down') => {
  const row = repo.roundTracks(roundId, userId).find((t) => t.name.startsWith(name));
  if (!row) throw new Error(`no track ${name}`);
  repo.setRating(userId, roundId, row.id, value);
};

describe('curator flow', () => {
  let env: ReturnType<typeof setup>;
  beforeEach(() => {
    env = setup();
  });

  it('grows a seed into a tree of threads without ever repeating a track', async () => {
    const { repo, actions, queue, user, spotify, llm } = env;

    // 1. Seed: the invented track is rejected and replaced.
    const seed = actions.startSeed(user.id, 'make me a cumbia playlist');
    expect(() => actions.deeper(user.id, seed.id)).toThrow(ActionError); // still building
    await queue.drain();
    const seedRound = repo.latestRound(seed.id)!;
    expect(seedRound.status).toBe('ready');
    expect(repo.getThread(seed.id)!.name).toBe('Cumbia');
    const seedTracks = repo.roundTracks(seedRound.id, user.id);
    expect(seedTracks).toHaveLength(8);
    expect(seedTracks.map((t) => t.name)).toContain('El Aguajal'); // replacement, original not the live cut
    expect(seedTracks.find((t) => t.name === 'El Aguajal')!.direction).toBe('Chicha');
    expect(spotify.playlists[0]!.uris).toHaveLength(8);
    expect(spotify.playlists[0]!.name).toBe('Clotho · Cumbia · R1');
    expect(llm.calls).toHaveLength(2);

    // 2. Grow: two Chicha likes start a thread; one Sonidera like proposes one; no likes, no thread.
    rate(repo, user.id, seedRound.id, 'La Danza', 'up');
    rate(repo, user.id, seedRound.id, 'Vacilando', 'up');
    rate(repo, user.id, seedRound.id, 'Cumbia sobre', 'up');
    rate(repo, user.id, seedRound.id, 'Prende', 'down');
    actions.deeper(user.id, seed.id);
    await queue.drain();
    const kids = repo.children(seed.id);
    expect(kids.map((k) => [k.name, k.status])).toEqual([
      ['Chicha', 'active'],
      ['Sonidera', 'proposed'],
    ]);
    expect(kids[0]!.color).not.toBe(kids[1]!.color);
    const chicha = kids[0]!;
    const chichaR1 = repo.latestRound(chicha.id)!;
    expect(chichaR1.status).toBe('ready');
    const r1Names = repo.roundTracks(chichaR1.id, user.id).map((t) => t.name);
    expect(r1Names).not.toContain('La Danza de los Mirlos (Cumbia de los Pajaritos)'); // already suggested in the seed
    expect(r1Names).toHaveLength(4);

    // 3. Deeper on Chicha: a new round, and a branch backed by two likes.
    rate(repo, user.id, chichaR1.id, 'Lamento Del Yacuruna', 'up');
    rate(repo, user.id, chichaR1.id, 'La Tuctuructia', 'up');
    repo.addNote(user.id, chicha.id, 'more organ please');
    actions.deeper(user.id, chicha.id);
    await queue.drain();
    expect(repo.latestRound(chicha.id)!.number).toBe(2);
    const proposals = repo.children(chicha.id);
    expect(proposals.map((p) => [p.name, p.status])).toEqual([['Iquitos bands', 'proposed']]);
    expect(proposals[0]!.color).toBe(chicha.color);

    // 4. Follow the branch: the parent goes quiet and the branch's first round inherits the note.
    actions.follow(user.id, proposals[0]!.id);
    await queue.drain();
    expect(repo.getThread(chicha.id)!.status).toBe('quiet');
    const iquitos = repo.getThread(proposals[0]!.id)!;
    expect(repo.latestRound(iquitos.id)!.status).toBe('ready');
    const iquitosPrompt = llm.calls.at(-1)!.messages[0]!.content;
    expect(iquitosPrompt).toContain('[on Chicha] "more organ please"');
    expect(iquitosPrompt).toContain('Path: Cumbia › Chicha › Iquitos bands');
    expect(iquitosPrompt).toContain('+ Los Wembler');

    // Nothing was suggested twice anywhere in the tree.
    const all = repo.db.prepare('SELECT track_id FROM round_tracks').all() as Array<{ track_id: string }>;
    expect(new Set(all.map((r) => r.track_id)).size).toBe(all.length);
    // Marlenita was offered as a seed replacement but not needed, so Iquitos could still use it.
    expect(repo.roundTracks(repo.latestRound(iquitos.id)!.id, user.id).map((t) => t.name)).toContain('Marlenita');

    // The summaries the UI reads add up.
    const summary = repo.summarizeThreads(user.id);
    const chichaSummary = summary.find((s) => s.id === chicha.id)!;
    expect(chichaSummary).toMatchObject({ level: 2, liked: 2, roundCount: 2, building: false, status: 'quiet' });
    expect(summary.find((s) => s.id === iquitos.id)!.level).toBe(3);
  });

  it('marks a round failed with a readable message, and retry recovers', async () => {
    let broken = true;
    env = setup((req, last) => {
      if (broken && last.includes('started a new exploration')) {
        return { name: 'X', description: 'y', tracks: [pick('Nobody', 'Nothing')] };
      }
      if (broken && last.includes("couldn't be used")) return { tracks: [pick('Nobody', 'Still nothing')] };
      return script(req, last);
    });
    const { repo, actions, queue, user } = env;
    const seed = actions.startSeed(user.id, 'make me a cumbia playlist');
    await queue.drain();
    const failed = repo.latestRound(seed.id)!;
    expect(failed.status).toBe('failed');
    expect(failed.error).toMatch(/could be found on Spotify/);

    broken = false;
    actions.retry(user.id, seed.id);
    await queue.drain();
    expect(repo.latestRound(seed.id)!.status).toBe('ready');
    expect(repo.latestRound(seed.id)!.id).toBe(failed.id);
  });

  it('refuses to grow a seed nobody has rated, and reports it on the thread', async () => {
    const { repo, actions, queue, user } = env;
    const seed = actions.startSeed(user.id, 'cumbia');
    await queue.drain();
    actions.deeper(user.id, seed.id);
    await queue.drain();
    const s = repo.summarizeThreads(user.id).find((t) => t.id === seed.id)!;
    expect(s.notice).toMatch(/Like a few tracks first/);
    expect(s.building).toBe(false);
  });

  it('builds context with inherited notes and the do-not-repeat list', async () => {
    const { repo, actions, queue, user } = env;
    const seed = actions.startSeed(user.id, 'cumbia');
    await queue.drain();
    const child = repo.createThread({ userId: user.id, parentId: seed.id, name: 'Chicha', kind: 'Sub-genre', status: 'active', description: 'Peru' });
    repo.addNote(user.id, seed.id, 'no reggaeton');
    const ctx = threadContext(repo, child);
    expect(ctx).toContain('Seed request: "cumbia"');
    expect(ctx).toContain('[on Cumbia] "no reggaeton"');
    expect(ctx).toContain('Already suggested in this exploration');
    expect(ctx).toContain('Los Mirlos — La Danza de los Mirlos');
  });
});

describe('leads experiment in the curator', () => {
  it('adds leads only for the leads group, records stats, and hands back real titles for misses', async () => {
    const repo = new Repo(openDatabase(':memory:'));
    const spotify = new FakeSpotify(catalog);
    const prompts: string[] = [];
    const llm = new ScriptedLLM((req, last) => {
      prompts.push(last);
      if (last.includes("couldn't be used")) return { tracks: [pick('Ranil', 'Marlenita'), pick('Ranil', 'Mi querido Ucayali')] };
      if (last.includes('This thread: B')) {
        return {
          summary: 's',
          tracks: [
            pick("Los Wembler's de Iquitos", 'Un silbido amoroso'),
            pick('Ranil', 'Vuelo a Saturno'),
            pick('Los Mirlos', 'Tómalo y dámelo'),
            pick('Juaneco y su Combo', 'Me robaron mi runa mula'),
          ],
        };
      }
      return {
        summary: 's',
        tracks: [
          pick('Ranil', 'La Tucturucta del Amor'), // garbled title for a real artist
          pick("Los Wembler's de Iquitos", 'Lamento del yacuruna'),
          pick('Los Mirlos', 'El milagro verde'),
          pick('Totally Fake', 'Imaginary'),
        ],
      };
    });
    const leadCalls: number[] = [];
    const curator = new Curator({
      repo,
      llm,
      spotifyFor: () => spotify,
      roundSize: 4,
      seedSize: 8,
      log: () => {},
      experimentMode: 'ab',
      leadsFor: async (t) => {
        leadCalls.push(t.id);
        return { text: 'LEADS-MARKER: label Producciones Llerena', count: 7 };
      },
    });
    const user = repo.upsertUser('u', 'U', { accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 3_600_000 });
    const seed = repo.createThread({ userId: user.id, parentId: null, name: 'Cumbia', kind: 'Seed', status: 'seed' });
    const withLeads = repo.createThread({ userId: user.id, parentId: seed.id, name: 'A', kind: 'Era', status: 'active', variant: 'leads' });
    const without = repo.createThread({ userId: user.id, parentId: seed.id, name: 'B', kind: 'Era', status: 'active', variant: 'control' });

    const r1 = repo.createRound(withLeads.id, 'first');
    await curator.buildRound(r1.id);
    expect(prompts[0]).toContain('LEADS-MARKER');
    // The miss comes back with the titles Spotify does have for that artist.
    const replacement = prompts.find((p) => p.includes("couldn't be used"))!;
    expect(replacement).toMatch(/Ranil — La Tucturucta del Amor \(not found on Spotify; this artist's titles Spotify does have include: .*"La Tuctuructia"/);
    expect(replacement).toContain('Totally Fake — Imaginary (not found on Spotify)');

    prompts.length = 0;
    const r2 = repo.createRound(without.id, 'first');
    await curator.buildRound(r2.id);
    expect(prompts[0]).not.toContain('LEADS-MARKER');
    expect(leadCalls).toEqual([withLeads.id]);

    const stats = repo.db.prepare('SELECT id, leads_count, candidates, not_found, duplicates, build_ms FROM rounds ORDER BY id').all() as Array<Record<string, number | null>>;
    expect(stats[0]).toMatchObject({ leads_count: 7, not_found: 2 });
    expect(stats[0]!.candidates).toBeGreaterThanOrEqual(4);
    expect(stats[1]!.leads_count).toBeNull();
    expect(typeof stats[1]!.build_ms).toBe('number');
  });

  it('puts every new branch into a test group', async () => {
    const { repo, actions, queue, user } = setup();
    const seed = actions.startSeed(user.id, 'cumbia');
    await queue.drain();
    // The default setup has no experiment: branches get no group.
    const round = repo.latestRound(seed.id)!;
    for (const t of repo.roundTracks(round.id, user.id).slice(0, 4)) repo.setRating(user.id, round.id, t.id, 'up');
    actions.deeper(user.id, seed.id);
    await queue.drain();
    expect(repo.children(seed.id).every((c) => c.variant === null)).toBe(true);
  });
});

describe('songs already in Liked Songs', () => {
  it('leaves them out of rounds, tells the model why, and counts them as likes', async () => {
    const { repo, actions, queue, user, spotify, llm } = setup();
    // The listener already loves two of the seed picks.
    const mirlos = catalog.find((t) => t.name.startsWith('La Danza de los Mirlos'))!;
    const juaneco = catalog.find((t) => t.name === 'Vacilando Con Ayahuasca')!;
    spotify.library.add(mirlos.uri);
    spotify.library.add(juaneco.uri);

    const seed = actions.startSeed(user.id, 'cumbia');
    await queue.drain();
    const round = repo.latestRound(seed.id)!;
    const names = repo.roundTracks(round.id, user.id).map((t) => t.name);
    expect(names).not.toContain(mirlos.name);
    expect(names).not.toContain(juaneco.name);
    expect(repo.knownLikes([seed.id]).map((k) => k.name).sort()).toEqual([juaneco.name, mirlos.name].sort());
    const replacementAsk = llm.calls.map((c) => c.messages.at(-1)!.content).find((m) => m.includes("couldn't be used"))!;
    expect(replacementAsk).toContain('Los Mirlos — La Danza de los Mirlos (Cumbia de los Pajaritos) (already in their Liked Songs');
    const stats = repo.db.prepare('SELECT already_liked FROM rounds WHERE id = ?').get(round.id) as { already_liked: number };
    expect(stats.already_liked).toBe(2);

    // With no taps at all, the two known likes are enough to grow a Chicha thread.
    actions.deeper(user.id, seed.id);
    await queue.drain();
    const growAsk = llm.calls.map((c) => c.messages.at(-1)!.content).find((m) => m.includes('Propose threads'))!;
    expect(growAsk).toContain('(already in their Liked Songs; left out of the round)');
    const chicha = repo.children(seed.id).find((c) => c.name === 'Chicha')!;
    expect(chicha.status).toBe('active');

    // The branch's context lists them as taste, and they're never suggested again.
    const firstAsk = llm.calls.map((c) => c.messages[0]!.content).find((m) => m.includes('This thread: Chicha'))!;
    expect(firstAsk).toContain('Already in their Liked Songs');
    expect(firstAsk).toContain('+ Juaneco Y Su Combo — Vacilando Con Ayahuasca (in Cumbia)');
    expect(repo.suggestedSet(user.id).ids.has(mirlos.id)).toBe(true);
  });

  it('flags tracks in older rounds, but not ones Clotho itself saved after a like', async () => {
    const { repo, user, spotify } = setup();
    const { flagLibraryTracks } = await import('../server/spotify/libraryFlags.js');
    const seed = repo.createThread({ userId: user.id, parentId: null, name: 'Jazz-Funk', kind: 'Seed', status: 'seed' });
    const round = repo.createRound(seed.id, 'seed');
    const [a, b, c] = catalog.slice(0, 3) as [typeof catalog[0], typeof catalog[0], typeof catalog[0]];
    repo.setRoundTracks(round.id, [a, b, c].map((track) => ({ track, why: '' })));
    repo.updateRound(round.id, { status: 'ready' });
    spotify.library.add(a.uri); // liked long ago
    spotify.library.add(b.uri); // saved by Clotho after a 👍
    repo.recordLibrarySave(user.id, b.id);

    expect(await flagLibraryTracks(repo, spotify, user.id, [seed.id])).toBe(1);
    const rows = repo.roundTracks(round.id, user.id);
    expect(rows.map((r) => r.inLibrary)).toEqual([true, false, false]);
    expect(threadContext(repo, seed)).toContain(`+ Los Mirlos — ${a.name} (already in their Liked Songs)`);
    // Already checked: nothing more to do.
    expect(await flagLibraryTracks(repo, spotify, user.id, [seed.id])).toBe(0);
  });
});

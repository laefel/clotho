import type { TrackRow } from '../api-types.js';
import type { Repo, Thread } from '../db/repo.js';

/** "Artist — Title", the form the model sees and copies back in basedOn. */
export function label(row: Pick<TrackRow, 'artists' | 'name'>): string {
  return `${row.artists[0] ?? 'Unknown'} — ${row.name}`;
}

export function marker(row: Pick<TrackRow, 'rating' | 'ratingSource' | 'inLibrary'>): string {
  if (row.rating === 'up') return '+';
  if (row.rating === 'down') return row.ratingSource === 'skip' ? '~' : '-';
  return row.inLibrary ? '+' : '·';
}

const inLibraryNote = (row: Pick<TrackRow, 'inLibrary'>) => (row.inLibrary ? ' (already in their Liked Songs)' : '');

/**
 * Everything the model needs to know about where a thread sits: the seed
 * request, the path, notes (inherited too), what happened in this thread so
 * far, taste signals from above, neighbours, and the do-not-repeat list.
 */
export function threadContext(repo: Repo, thread: Thread): string {
  const ancestors = repo.ancestors(thread);
  const root = ancestors[0] ?? thread;
  const lines: string[] = [];

  lines.push(`Seed request: "${root.prompt ?? root.name}"`);
  lines.push(`Path: ${[...ancestors, thread].map((t) => t.name).join(' › ')}`);
  for (const a of ancestors) {
    if (a.parentId === null) continue;
    lines.push(`- ${a.name} (${a.kind}): ${a.description}`);
  }
  lines.push(`This thread: ${thread.name} (${thread.kind}): ${thread.description}`);
  if (thread.rationale) lines.push(`It was proposed because: ${thread.rationale}`);

  const notes = repo.notesFor(thread);
  lines.push('');
  lines.push(notes.length ? "Listener's notes:" : "Listener's notes: none yet");
  for (const n of notes) lines.push(`- [on ${n.inherited ? n.threadName : 'this thread'}] "${n.text}"`);

  lines.push('');
  lines.push('History in this thread (+ liked or already in their Liked Songs, - passed, ~ skipped early, · not rated yet):');
  const rounds = repo.listRounds(thread.id).filter((r) => r.status === 'ready');
  if (!rounds.length) lines.push('(no rounds yet)');
  for (const r of rounds) {
    lines.push(`Round ${r.number} (${r.mode})${r.summary ? `: ${r.summary}` : ''}`);
    for (const row of repo.roundTracks(r.id, thread.userId)) lines.push(`  ${marker(row)} ${label(row)}${inLibraryNote(row)}`);
  }

  // Taste signals from ancestors' rounds (most recent first, capped).
  const liked: string[] = [];
  const passed: string[] = [];
  for (const a of [...ancestors].reverse()) {
    for (const r of repo.listRounds(a.id).reverse()) {
      for (const row of repo.roundTracks(r.id, thread.userId)) {
        if ((row.rating === 'up' || (row.inLibrary && !row.rating)) && liked.length < 30) liked.push(`${label(row)} (in ${a.name})`);
        if (row.rating === 'down' && passed.length < 15) passed.push(`${label(row)} (in ${a.name})`);
      }
    }
  }
  if (liked.length || passed.length) {
    lines.push('');
    lines.push('Taste from further up the path:');
    for (const l of liked) lines.push(`  + ${l}`);
    for (const p of passed) lines.push(`  - ${p}`);
  }

  const known = repo.knownLikesFor(thread);
  if (known.length) {
    lines.push('');
    lines.push("Already in their Liked Songs (picked for this path before; a strong sign of taste, never suggest these):");
    for (const k of known.slice(-40)) lines.push(`  + ${k.artists[0] ?? ''} — ${k.name}${k.inherited ? ` (in ${k.threadName})` : ''}`);
  }

  const siblings = thread.parentId === null ? [] : repo.children(thread.parentId).filter((s) => s.id !== thread.id);
  const kids = repo.children(thread.id);
  lines.push('');
  lines.push(`Sibling threads: ${siblings.map((s) => `${s.name} (${s.status})`).join(', ') || 'none'}`);
  lines.push(`Sub-threads: ${kids.map((s) => `${s.name} (${s.status})`).join(', ') || 'none'}`);

  const already = repo.suggestedInTree(thread.rootId);
  if (already.length) {
    lines.push('');
    lines.push('Already suggested in this exploration (never repeat):');
    lines.push(already.join('; '));
  }
  return lines.join('\n');
}

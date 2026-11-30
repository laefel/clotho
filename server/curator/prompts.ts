import type { RoundMode } from '../api-types.js';

export const KINDS = 'Sub-genre, Region, City, Era, Scene, Label, Artist orbit, Song form, Sound, Mood';

export const SYSTEM_PROMPT = `You are Clotho, a music-discovery agent with deep, specific knowledge of recorded music across genres, regions, eras, labels and scenes. You help one listener explore music as a tree of "threads". Each thread is a direction (a sub-genre, region, city, era, label, an artist's orbit, a song form, a sound) and each round is a playlist that goes further along it.

Rules:
- Only suggest real recordings you are confident exist and are likely to be on Spotify. Never invent songs. If you're unsure of a title, choose a different track you are sure of.
- Use the original artist credit and the title as released, keeping accents. Prefer original studio recordings over live versions, remixes, covers and re-recordings, unless the thread is about those.
- Never suggest anything listed under "Already suggested".
- Follow the listener's notes. A note applies to the thread it was written on and everything below it.
- "why" is one short phrase (at most 12 words) the listener sees under the track. Make it concrete: a place, a year, an instrument, a link to something they liked. No hype.
- Reply with a single JSON object in exactly the requested shape. No markdown fences, no commentary.`;

export function seedPrompt(request: string, size: number): string {
  return `The listener started a new exploration with this request:
"${request}"

Make the first round: ${size} tracks that map the territory broadly, so their reactions show which directions matter to them.
- Split it into 4 to 6 clearly different directions (sub-styles, regions, eras or scenes), 3 to 5 tracks each.
- Mix well-known anchors with lesser-known gems.
- Label every track with its direction, using the same label for tracks of the same direction.
- Order the tracks for good listening flow, mixing directions rather than grouping them.
- Give ${size + 4} tracks in total; a few may turn out to be unavailable.

Reply with:
{"name": "short name for this exploration, 1 to 3 words", "description": "one sentence on what it covers", "tracks": [{"artist": "...", "title": "...", "direction": "1 to 3 words", "why": "..."}]}`;
}

export function growPrompt(context: string, reactions: string, existing: string): string {
  return `${context}

The first round of this exploration covered several directions. This is how the listener reacted (+ liked, - passed, ~ skipped early, · not rated yet):
${reactions}

Threads already under this seed: ${existing || 'none'}

Propose threads to follow next, based on where the likes cluster. Each should be a specific direction worth several rounds.
- Propose 1 to 5 threads. Skip directions with no likes, and don't duplicate an existing thread.
- If liked tracks share something more specific than their direction label (a city, a label, an era, an artist's orbit), the thread can be that.
- "basedOn" lists the liked tracks that support the thread, copied exactly as "Artist — Title" from the list above.

Reply with:
{"branches": [{"name": "1 to 4 words", "kind": "one of: ${KINDS}", "description": "one sentence: what this thread explores", "why": "one sentence for the listener on why you propose it, citing what they liked", "basedOn": ["Artist — Title"]}]}`;
}

const MODE_TASK: Record<Exclude<RoundMode, 'seed'>, string> = {
  first: `This thread was just started. Make its first round: tracks that establish the direction clearly, starting close to what the listener liked that led here, then going a step further.`,
  deeper: `Make the next round, going deeper in the same direction: more specific and more obscure (deep cuts, lesser-known contemporaries, regional scenes, B-sides). Follow what they liked and steer away from what they passed. Keep about a quarter of the round close to what they already liked, so it stays grounded.`,
  widen: `Make the next round, but wider: stay connected to this thread while reaching into neighbouring directions (the parent thread, sibling threads and adjacent scenes). About half the round should reach sideways.`,
};

export function roundPrompt(
  context: string,
  mode: Exclude<RoundMode, 'seed'>,
  size: number,
  existingChildren: string,
  leads = '',
): string {
  const branchAsk =
    mode === 'deeper'
      ? `
Also look at this thread's liked tracks. If at least 2 of them share something more specific than this thread (a city, a label, an era, an artist's orbit, a sound), propose it as a branch, at most 2 of them. Don't duplicate existing sub-threads (${existingChildren || 'none'}). "basedOn" copies the supporting liked tracks exactly as "Artist — Title" from the history above. Use an empty list when nothing clusters.`
      : '';
  const branchShape =
    mode === 'deeper'
      ? `, "branches": [{"name": "1 to 4 words", "kind": "one of: ${KINDS}", "description": "one sentence", "why": "one sentence for the listener", "basedOn": ["Artist — Title"]}]`
      : '';
  return `${context}
${leads ? `\n${leads}\n` : ''}
Task: ${MODE_TASK[mode]}
Give ${size + 4} tracks; a few may turn out to be unavailable.${branchAsk}

Reply with:
{"summary": "one sentence describing this round", "tracks": [{"artist": "...", "title": "...", "why": "..."}]${branchShape}}`;
}

export function replacementPrompt(rejected: string[], count: number, withDirection: boolean): string {
  const direction = withDirection ? ', "direction": "one of the direction labels used above"' : '';
  return `Some of those couldn't be used (not on Spotify, not an exact match, or already suggested). Where Spotify has other titles by the same artist, they're listed; if one of them is the song you meant, use that exact title:
${rejected.map((r) => `- ${r}`).join('\n')}

Give ${count} different tracks for the same round, following the same rules and avoiding everything above.

Reply with:
{"tracks": [{"artist": "...", "title": "...", "why": "..."${direction}}]}`;
}

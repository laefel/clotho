/**
 * Types shared by the server and the web app (type-only; nothing runtime).
 */

export type ThreadStatus = 'seed' | 'active' | 'quiet' | 'proposed' | 'paused' | 'dropped' | 'dismissed';
export type RoundMode = 'seed' | 'first' | 'deeper' | 'widen';
export type RoundStatus = 'building' | 'ready' | 'failed';
export type RatingValue = 'up' | 'down';

export interface RoundBrief {
  id: number;
  number: number;
  mode: RoundMode;
  status: RoundStatus;
  error: string | null;
}

export interface ThreadSummary {
  id: number;
  parentId: number | null;
  rootId: number;
  name: string;
  kind: string;
  status: ThreadStatus;
  color: string;
  level: number;
  description: string;
  rationale: string;
  liked: number;
  passed: number;
  unrated: number;
  total: number;
  roundCount: number;
  latestRound: RoundBrief | null;
  /** A round or a branch-growing job is in progress. */
  building: boolean;
  /** Message from the last background job on this thread, if it failed. */
  notice: string | null;
  createdAt: number;
}

export interface MeDTO {
  id: number;
  displayName: string;
  /** The Spotify grant predates permissions the app now uses; signing in again fixes it. */
  needsReconnect: boolean;
}

export interface TreeResponse {
  user: MeDTO;
  threads: ThreadSummary[];
}

export interface TrackRow {
  id: string;
  uri: string;
  name: string;
  artists: string[];
  album: string;
  imageUrl: string | null;
  url: string | null;
  position: number;
  why: string;
  direction: string | null;
  rating: RatingValue | null;
  ratingSource: 'tap' | 'skip' | null;
  /** Was already in the listener's Liked Songs when Clotho suggested it. */
  inLibrary: boolean;
}

export interface KnownLikeDTO {
  name: string;
  artists: string[];
  threadName: string;
  inherited: boolean;
}

export interface RoundDetail extends RoundBrief {
  summary: string;
  playlistUrl: string | null;
  playlistUri: string | null;
  createdAt: number;
  tracks: TrackRow[];
}

export interface NoteDTO {
  id: number;
  threadId: number;
  threadName: string;
  text: string;
  inherited: boolean;
  createdAt: number;
}

export interface ThreadDetail {
  thread: ThreadSummary & { prompt: string | null };
  path: Array<{ id: number; name: string }>;
  children: ThreadSummary[];
  siblings: ThreadSummary[];
  rounds: RoundDetail[];
  notes: NoteDTO[];
  /** Picks left out of this thread's rounds because they were already liked. */
  knownLikes: KnownLikeDTO[];
}

export interface PlayerDTO {
  /** False when nothing is playing on any device. */
  active: boolean;
  isPlaying: boolean;
  progressMs: number;
  device: { name: string; type: string } | null;
  track: {
    id: string;
    name: string;
    artists: string[];
    imageUrl: string | null;
    durationMs: number;
  } | null;
  match: {
    roundId: number;
    threadId: number;
    threadName: string;
    color: string;
    rating: RatingValue | null;
  } | null;
}

export interface ApiError {
  error: string;
  message: string;
}

export type ExperimentMode = 'ab' | 'always' | 'off';

export interface ArmStats {
  variant: 'control' | 'leads';
  threads: number;
  rounds: number;
  tracks: number;
  rated: number;
  liked: number;
  passed: number;
  skipped: number;
  /** liked / rated (skips count as passes). */
  likeRate: number | null;
  likeRateCi: [number, number];
  /** Share of the model's picks that weren't on Spotify. */
  notFoundRate: number | null;
  /** Share of the model's picks that were already in the listener's Liked Songs. */
  alreadyLikedRate: number | null;
  avgLeads: number | null;
  avgBuildSeconds: number | null;
  byRound: Array<{ number: number; rated: number; liked: number; likeRate: number | null }>;
}

export interface ExperimentDTO {
  mode: ExperimentMode;
  control: ArmStats;
  leads: ArmStats;
  verdict: string;
  pValue: number | null;
}

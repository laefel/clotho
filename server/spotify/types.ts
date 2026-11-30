export interface SpotifyTrack {
  id: string;
  uri: string;
  name: string;
  artists: string[];
  album: string;
  albumType?: string;
  releaseDate?: string;
  durationMs: number;
  imageUrl?: string;
  url?: string;
  /** International Standard Recording Code; links the track to MusicBrainz. */
  isrc?: string;
}

export interface SpotifyDevice {
  id: string | null;
  name: string;
  type: string;
  isActive: boolean;
  isRestricted: boolean;
}

export interface PlaybackState {
  isPlaying: boolean;
  progressMs: number;
  device?: SpotifyDevice;
  track?: SpotifyTrack;
  contextUri?: string;
}

export interface CreatedPlaylist {
  id: string;
  uri: string;
  url?: string;
}

export interface PlayOptions {
  contextUri?: string;
  offsetPosition?: number;
  uris?: string[];
  deviceId?: string;
}

/** The subset of the Spotify Web API Clotho uses, for one signed-in user. */
export interface SpotifyApi {
  searchTracks(query: string, limit?: number): Promise<SpotifyTrack[]>;
  createPlaylist(name: string, description: string): Promise<CreatedPlaylist>;
  addTracks(playlistId: string, uris: string[]): Promise<void>;
  getPlayback(): Promise<PlaybackState | null>;
  getDevices(): Promise<SpotifyDevice[]>;
  play(options: PlayOptions): Promise<void>;
  pause(): Promise<void>;
  next(): Promise<void>;
  previous(): Promise<void>;
  /** Liked Songs: save, remove, and check (max 40 URIs per call). */
  saveToLibrary(uris: string[]): Promise<void>;
  removeFromLibrary(uris: string[]): Promise<void>;
  libraryContains(uris: string[]): Promise<boolean[]>;
}

export class SpotifyError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly reason?: string,
  ) {
    super(message);
    this.name = 'SpotifyError';
  }
}

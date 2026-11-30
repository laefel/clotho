# Clotho

Agent-driven music exploration on top of Spotify, organised as threads.

You plant a **seed** ("make me a cumbia playlist"). Clotho's agent plays a first round that maps the territory, and you tap 👍/👎 on what you hear. **Grow threads** turns the places where your likes cluster into threads, like *Chicha* or *Sonidera*. Each thread gets rounds that go **deeper** (more obscure, same direction) or **wider** (into neighbouring threads). When likes inside a thread cluster again, around a city, a label or an artist's orbit, the agent proposes a branch one level down. You get a tree as deep as your taste goes:

```
Cumbia (seed)
├── Chicha (quiet: its branches took over)
│   ├── Amazonian originals
│   │   ├── Juaneco's orbit
│   │   └── Iquitos bands (proposed)
│   └── Chicha revival (proposed)
├── Sonidera
└── Costeña roots
```

The web app is a remote for the Spotify app on your phone. It shows the threads you're actively listening in, a map of the whole tree, and a now-playing bar with the thumbs one tap away.

## How the agent works

- **Every round is checked against Spotify.** The model suggests artist/title pairs, and each one is looked up and matched: the original recording beats live versions, remixes and compilations. Misses go back to the model for replacements, up to two times.
- **Nothing repeats.** Every track ever suggested to you is remembered, by Spotify ID and by a normalised artist/title key.
- **Ratings come from taps and skips.** A tap is a rating. Skipping a track in its first 30 s while the app is open counts as a soft pass, and never overrides a tap.
- **Notes pass down the tree.** A note on *Chicha* ("more organ, less polish") steers every thread below it.
- **Likes land in your Liked Songs.** A 👍 also saves the song to Spotify's Liked Songs. Un-liking removes it only if Clotho was the one that added it; songs you'd liked before are never touched. Turn this off with `SAVE_LIKES_TO_SPOTIFY=false`.
- **Each round becomes a private Spotify playlist** named like `Clotho · Chicha › Amazonian originals · R2`. Playback, lock-screen and car controls all work through Spotify itself.
- **Songs you already love are a signal, not a pick.** Each round checks its picks against your Liked Songs in one batched call. Hits are left out of the round, and the model is told they're already liked (a good sign; find something new). They count as likes from then on: in later rounds' context, toward branch proposals, and as starting points for leads. Older rounds are checked once, so tracks there that you'd liked before get marked too.
- **Misses come back with real titles.** When a pick isn't on Spotify, the model is told which titles Spotify does have for that artist, so it can fix a slightly wrong title instead of guessing again.
- **Branches need evidence.** From a seed, a direction with 2+ likes starts as a thread, and one with a single like is proposed. Deeper in the tree, a branch is proposed only when 2+ liked tracks share something more specific. When you follow a branch, its parent goes *quiet* so the active list stays short.

## Leads test (A/B)

The model knows a lot of music, but less the deeper a thread goes. Clotho can give it real-world **leads** for a round, gathered from the tracks you liked in that thread (or further up its path):

- **MusicBrainz** (no key needed): the track is matched through its ISRC. From that come the label the record came out on, the label's other artists, and band members or collaborators.
- **Last.fm** (optional, free `LASTFM_API_KEY`): artists that Last.fm listeners also play.

Lookups are cached in SQLite and best-effort: MusicBrainz is called once a second at most, as it asks, and a slow lookup stops at `LEADS_TIMEOUT_MS` rather than holding up the round.

To find out whether leads actually help, each new thread (not seeds) is put into a group, **with leads** or **without**, keeping the two groups even. The **Leads test results** screen compares them:

- liked share, with a 95% range;
- liked share by round number, to see whether threads improve over a few rounds;
- how often the model's picks weren't on Spotify;
- leads per round and round build time.

It shows "too early to tell" until each group has about 40 rated tracks, then runs a two-proportion test. Thread screens don't show the group, so your ratings stay unbiased.

`LEADS_EXPERIMENT` controls this: `ab` (default), `always` (every thread gets leads) or `off`.

## Try it without any accounts

```bash
npm install
npm run demo        # http://127.0.0.1:3000
```

The demo runs the real app and agent loop against a simulated Spotify (a fake phone that "plays" in real time) and a stand-in model that picks from a built-in catalogue. It comes preloaded with two example seeds. Everything is in memory.

## Run it for real, locally

1. Create a Spotify app at <https://developer.spotify.com/dashboard>:
   - Choose **Web API**.
   - Add the redirect URI `http://127.0.0.1:5173/auth/callback`. Spotify no longer accepts `localhost`.
   - Under **User Management**, add the Spotify account(s) that will sign in. Development Mode allows up to five, and the app owner needs Premium.
2. `cp .env.example .env` and fill in `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`, `SESSION_SECRET` (`openssl rand -hex 32`) and a model provider (see below).
3. `npm install && npm run dev`, then open <http://127.0.0.1:5173>.
4. Open Spotify on your phone or computer so there's a device to play on.

## Deploy to Railway

1. Create a project from this GitHub repo. Railway builds the `Dockerfile` (see `railway.json`).
2. **Add a volume** mounted at `/data`. The SQLite database lives at `/data/clotho.db`. Keep the service at **one replica**, since SQLite is a single file.
3. Generate a public domain (Settings → Networking) targeting port 3000, and set `PORT=3000`. `APP_URL` defaults to `https://$RAILWAY_PUBLIC_DOMAIN`, which Railway sets for you.
4. Set variables: `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`, `SESSION_SECRET`, `LLM_PROVIDER`, `LLM_API_KEY` (plus `LLM_MODEL` for providers other than Anthropic).
5. In the Spotify dashboard, add `https://<your-domain>/auth/callback` as a redirect URI.
6. On your phone, open the site and use **Add to Home Screen**. It runs full-screen like an app.

Set the healthcheck path to `/healthz`. Jobs that were running during a redeploy are requeued at startup.

## Model providers

The agent only talks to a small `LLMProvider` interface (`server/llm/types.ts`). Which provider is used is configuration:

| `LLM_PROVIDER` | What it is | Needs |
| --- | --- | --- |
| `anthropic` (default) | Anthropic Messages API | `LLM_API_KEY` or `ANTHROPIC_API_KEY`; `LLM_MODEL` defaults to `claude-sonnet-5-5` |
| `openrouter` | OpenRouter (any model it hosts) | `LLM_API_KEY` or `OPENROUTER_API_KEY`, `LLM_MODEL` (an OpenRouter model ID) |
| `openai` | OpenAI Chat Completions | `LLM_API_KEY` or `OPENAI_API_KEY`, `LLM_MODEL` |
| `openai-compatible` | Any OpenAI-compatible server: Ollama, LM Studio, vLLM, Groq, Together… | `LLM_BASE_URL`, `LLM_MODEL`, optional `LLM_API_KEY` |

Examples:

```bash
# Anthropic
LLM_PROVIDER=anthropic
ANTHROPIC_API_KEY=sk-ant-...

# OpenRouter
LLM_PROVIDER=openrouter
OPENROUTER_API_KEY=sk-or-...
LLM_MODEL=<openrouter model id>

# Local Ollama
LLM_PROVIDER=openai-compatible
LLM_BASE_URL=http://127.0.0.1:11434/v1
LLM_MODEL=<model you've pulled>
```

Other knobs: `LLM_MAX_TOKENS`, `LLM_TEMPERATURE`, `LLM_TIMEOUT_MS`, and `LLM_JSON_MODE=true` (sends `response_format: json_object` to OpenAI-compatible servers that support it). Retries with backoff on 429/5xx are built in. Replies are validated against a schema, and an invalid reply gets one repair request.

**Adding a provider** is one factory and one registration, in `server/llm/registry.ts` or anywhere imported at startup:

```ts
import { registerProvider } from './llm/registry.js';

registerProvider('my-provider', (options) => ({
  name: 'my-provider',
  model: options.model ?? 'default-model',
  async complete({ system, messages, maxTokens, temperature }) {
    // call your API...
    return { text, model: 'default-model' };
  },
}));
```

Then set `LLM_PROVIDER=my-provider`.

Since a Claude subscription can't be used to power an app like this, use an API key from the provider you pick. Model quality matters a lot here: the agent leans on the model's knowledge of real recordings, and stronger models suggest fewer tracks that don't exist.

## Configuration reference

See [`.env.example`](.env.example). Everything is validated at boot, and missing values are listed together.

## Project layout

```
server/
  index.ts            wiring: config, SQLite, provider, job queue, HTTP
  config.ts           env parsing and validation
  llm/                provider interface, registry, Anthropic + OpenAI-compatible, JSON repair
  spotify/            OAuth, API client (auto-refresh, 429 back-off), track matching
  curator/            prompts, thread context builder, agent (rounds, growth), user actions
  leads/              MusicBrainz + Last.fm lookups for the leads test (cached, rate-limited)
  experiment.ts       test-group assignment and statistics
  db/                 schema/migrations and the repository (all SQL lives here)
  jobs/queue.ts       SQLite-backed job queue that survives restarts
  player/tracker.ts   early-skip detection
  http/app.ts         Hono routes: auth, tree, threads, ratings, notes, player
  demo/               offline demo (simulated Spotify + stand-in model)
web/src/              React app: Active/Map home, thread view, now-playing remote, sheets
tests/                vitest: providers, matching, full agent flow, HTTP API
```

## Spotify API notes

Clotho targets the Web API as it stands after Spotify's February 2026 Development Mode changes:

- Search returns at most 10 results per request.
- Playlists are created with `POST /me/playlists` and filled with `POST /playlists/{id}/items`.
- Playback control (`/me/player/*`) needs Premium. If nothing is active, Clotho wakes the first available device (preferring a phone). If there's none, it asks you to open Spotify.
- There's no recommendations endpoint for Development Mode apps, so all discovery comes from the model, checked against search.

## Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Server (tsx watch) + Vite dev server with API proxy |
| `npm run demo` | Build the web app and run the offline demo |
| `npm test` | Unit and integration tests |
| `npm run typecheck` | Type-check server and web |
| `npm run build` / `npm start` | Production build / run |

## Known gaps

- Skip detection only works while the app is open, because it watches playback by polling.
- Single user per Spotify account, with no sharing of trees between users.

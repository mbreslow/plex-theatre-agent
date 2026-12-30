# API Integration & Contract Documentation

## 1. Plex Custom Metadata Provider Endpoints

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/` (and `/movie`) | Returns `MediaProvider` manifest for Movie (`type: 1`) with schemes `tv.plex.agents.custom.encora`, `e`, and `encora`. |
| `POST` | `/library/metadata/matches` | Matches incoming Plex hints (`guid`, `title`, `filename`, `manual`) against Encora IDs, `.encora-<id>` sidecars, or NFO fallback. Returns empty `Metadata: []` when unmatched so Plex never overwrites local metadata. |
| `GET` | `/library/metadata/:ratingKey` | Returns full movie metadata (`title`, `originalTitle`, `year`, `originallyAvailableAt`, `studio`, `summary`, `contentRating`, `Genre`, `Director`, `Collection`, `Role`, `Image`, `thumb`). Supports `?refresh=1` or `X-Plex-Refresh: 1` to bypass cache. Triggers non-blocking subtitle sidecar sync. |
| `GET` | `/library/metadata/:ratingKey/images` | Returns all StageMedia posters (`coverPoster`). |
| `GET` | `/health` | Health check with uptime, SQLite cache stats, and redacted configuration. |
| `POST` | `/admin/reindex` | Re-scans `MEDIA_ROOTS` to refresh `.encora-<id>` and `.nfo` index. |
| `POST` | `/admin/subtitles/sync/:recordingId` | Manually triggers and returns subtitle sidecar download status for a recording. |

## 2. Encora API Integration

- **Base URL:** `https://encora.it/api`
- **Auth:** `Authorization: Bearer <ENCORA_API_KEY>`
- **User-Agent:** `PlexAgent/0.9`
- **Endpoints:**
  - `GET /recording/{id}` — Recording details, cast, date, tour, master, NFT status, show metadata.
  - `GET /recording/{id}/subtitles` — Subtitle list (`url`, `file_type`, `language`, `forced`).
  - `GET <subtitle.url>` — Downloads subtitle bytes using the same Bearer token.
- **Rate Limiting & Reliability:**
  - Default `30` requests/minute sliding-window queue.
  - Respects HTTP `429` + `Retry-After` (seconds or HTTP-date).
  - Exponential backoff + jitter for 5xx and timeouts; fail-fast on 401/403/404.
  - In-flight request deduplication prevents duplicate upstream calls for concurrent requests.
  - Cached in SQLite (`api_cache`).

## 3. StageMedia API Integration

- **Base URL:** `https://stagemedia.me/api`
- **Auth:** `Authorization: Bearer <STAGEMEDIA_API_KEY>` (independent of Encora key)
- **Endpoint:** `GET /images?show_id={show_id}&actor_ids={comma_separated_ids}`
- **Batching:** Splits `actor_ids` into batches of **50** and merges `performers` (deduplicated by `id`) and `posters` (deduplicated by URL).
- **Graceful Degradation:** Missing key, 401/403, timeout, or upstream errors return `{ performers: [], posters: [] }` so Encora metadata is still served cleanly.

## 4. Subtitles & Plex CMP API Limitation

Plex's Custom Metadata Provider HTTP API does not currently support returning external subtitle streams in `/library/metadata/:ratingKey` responses. To preserve subtitle functionality end-to-end:

1. When metadata is served for an Encora recording (and `SUBTITLES_ENABLED=true` with `MEDIA_ROOTS` mounted read-write), the provider enqueues a background job in SQLite.
2. It queries `GET /recording/{id}/subtitles` through the rate-limited Encora client.
3. Each subtitle is saved atomically next to the media file as `{basename}.{lang}[.forced].{ext}` (`plex` mode, automatically picked up by Plex's Local Media Assets scanner) or `{basename}_{language}.{ext}` (`legacy` mode).
4. SHA-256 content hashes and file paths are recorded in SQLite `subtitle_history` to avoid redundant downloads.
5. Subtitle errors are logged independently and never fail metadata requests.

## 5. NFO Fallback & NFOBuilder Compatibility

In legacy Plex, `Encora-PlexAgent.bundle` declared `XBMCnfoMoviesImporter` as a fallback agent. In Plex's modern Custom Metadata Provider architecture, external HTTP providers cannot invoke legacy Python `.bundle` agents.

This provider preserves NFOBuilder workflows in two complementary ways:
1. **Never overwrite local metadata:** When a recording has no Encora ID (and no local `.nfo` is matched), `POST /library/metadata/matches` returns an empty `Metadata: []` array.
2. **Built-in NFO fallback (`NFO_FALLBACK_ENABLED=true`):** When `MEDIA_ROOTS` is mounted and a folder without an Encora ID contains a `.nfo` file created by NFOBuilder (`movie.nfo` or `<video>.nfo`), the provider parses `<title>`, `<originaltitle>`, `<year>`, `<premiered>`, `<studio>`, `<plot>`, `<genre>`, `<director>`, `<set>`, `<actor>`, and `<thumb>` and serves them directly to Plex.

## 6. Optional n8n Edition Workflow

The included [n8n-workflow.json](../n8n-workflow.json) remains completely optional and decoupled from the metadata provider. It reads `Director` tags (populated when `ADD_MASTER_AS_DIRECTOR=true`) from Plex and writes them to `editionTitle`.

**Changes from legacy `n8n-workflow.json`:**
- Replaced hardcoded LAN IP (`192.168.1.235`) with `http://plex:32400` and library placeholder `YOUR_THEATER_LIBRARY_ID`.
- Added `Accept: application/json` header on the Plex library query so modern Plex Media Server consistently returns JSON instead of XML.
- Removed hardcoded credential IDs.

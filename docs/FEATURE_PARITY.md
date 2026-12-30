# Feature-Parity Report: Legacy Bundle vs. Modern Provider

This report compares the original `Encora-PlexAgent.bundle` (v1.1) against `encora-plex-provider` (v2.0.0).

| Capability | Legacy `Encora-PlexAgent.bundle` | Modern `encora-plex-provider` | Status |
|---|---|---|---|
| **Plex Integration** | Legacy Python 2 `Agent.Movies` `.bundle` (`Info.plist`) | Official Plex Custom Metadata Provider HTTP API (`MediaProvider`, `match`, `metadata`, `images`) | **Upgraded** |
| **Deployment** | Copied into Plex `Plug-ins/` folder | Standalone non-root Docker service over HTTP with `/health` and SQLite persistence | **Upgraded** |
| **Filename ID Matching** | Regex `e-(\d+)` (e.g. `Murder Ballad {e-1118317}`) | Regex `e-(\d+)` + Plex GUID schemes (`e://`, `encora://`, `tv.plex.agents.custom.encora://`) + manual Fix Match ID | **Full Parity+** |
| **Sidecar ID Matching** | `.encora-<id>` and `.encora-id` in media folder | `.encora-<id>` and `.encora-id` via `MEDIA_ROOTS` SQLite index | **Full Parity** |
| **Title Variables** | `{show}`, `{tour}`, `{master}`, `{date}`, `{date_iso}`, `{date_usa}`, `{date_numeric}` | All 7 variables preserved verbatim | **Full Parity** |
| **Part Suffix Stripping** | Strips ` - Part One/1/I/Two/2/II` | Exact same 6 suffixes stripped | **Full Parity** |
| **Date Variants & Incomplete Dates** | `(1)`, `(2)` variants + configurable 1-char replacement (`date_replace_char`) | Exact same formatting rules & edge cases | **Full Parity** |
| **Encora Metadata Mapping** | `title`, `original_title`, `originally_available_at`, `year`, `studio`, `directors`, `summary` (HTML cleaned), `collections`, `content_rating` (`NFT`), `genres`, `roles` | All fields mapped to Plex CMP `Metadata` schema; cast merged by `performer.id` and sorted by `character.order` | **Full Parity** |
| **StageMedia Posters & Headshots** | `GET /api/images?show_id=...&actor_ids=...` in 50-actor batches, independent API key, fallback headshot | Preserved verbatim with SQLite caching, rate limiting, and graceful empty fallback | **Full Parity+** |
| **NFO Fallback** | `fallback_agent: XBMCnfoMoviesImporter` (manual match in Plex) | Returns empty `Metadata: []` for unmatched items (never overwrites local metadata) + built-in NFOBuilder `.nfo` parser when `MEDIA_ROOTS` is mounted | **Full Parity+** |
| **Subtitles** | `GET /recording/{id}/subtitles`, wrote `{base}_{lang}.{ext}` + legacy `Proxy.Media` | Dedicated background sidecar downloader (`{base}.{lang}[.forced].{ext}` or legacy mode), SHA-256 deduplication, SQLite job persistence, independent error logging | **Preserved via Sidecar** |
| **Rate Limiting & Retries** | README noted 30 req/min; naive retry helper not wired into `json_load()` | Sliding-window queue (configurable, default 30 req/min), HTTP 429 `Retry-After`, exponential backoff + jitter, permanent error fail-fast, in-flight deduplication | **Significantly Upgraded** |
| **Preferences (`DefaultPrefs.json`)** | 6 Plex plugin prefs + optional key `.txt` files | All 6 prefs via env vars + persistent `/data/config.json` + legacy key file fallback; secrets redacted in logs | **Full Parity+** |
| **Optional n8n Workflow** | `n8n-workflow.json` syncing `Director` -> `editionTitle` | Preserved as separate optional workflow with sanitized URLs and `Accept: application/json` header | **Full Parity+** |
| **Automated Tests** | None | 36 Vitest tests across 6 suites using sanitized fixtures (no live credentials required) | **New** |

## Known Architectural Differences

1. **`originallyAvailableAt` date offset:** The legacy Python 2 plugin added `+1 day` (`timedelta(days=1)`) to work around an old Plex Framework UTC date shift. Modern Plex CMP accepts ISO `YYYY-MM-DD` strings directly, so `DATE_OFFSET_DAYS` defaults to `0` (configurable if ever needed).
2. **Subtitles:** Because Plex's Custom Metadata Provider HTTP API does not support returning subtitle streams inline, subtitles are saved as Plex-compatible external sidecar files next to the media file (requiring a read-write media volume mount).
3. **`.encora-<id>` sidecars & NFO fallback:** Because Plex CMP does not transmit raw host filesystem paths in `POST /library/metadata/matches`, reading `.encora-<id>` sidecars and local `.nfo` files requires mounting your Theater media directory and setting `MEDIA_ROOTS`. Filename-based `{e-<id>}` matching works zero-config with no media mount required.

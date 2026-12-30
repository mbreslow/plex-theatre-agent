# Configuration Reference

All secrets and settings are external to the source code. Configuration can be supplied via environment variables and/or a persistent `/data/config.json` file (environment variables always take precedence).

For smooth migration from legacy `Encora-PlexAgent.bundle`, if `ENCORA_API_KEY` or `STAGEMEDIA_API_KEY` is unset, the provider will also check `/data/encora-key.txt` and `/data/stagemedia-key.txt`.

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `ENCORA_API_KEY` | *(required)* | Bearer token for `https://encora.it/api`. Never logged. |
| `STAGEMEDIA_API_KEY` | *(recommended)* | Bearer token for `https://stagemedia.me/api`. Independent of Encora key. Never logged. |
| `PORT` | `8090` | HTTP listen port. |
| `HOST` | `0.0.0.0` | HTTP bind address. |
| `LOG_LEVEL` | `info` | Structured Pino log level (`trace`, `debug`, `info`, `warn`, `error`). |
| `DATA_DIR` | `/data` | Persistent volume for SQLite cache (`encora-provider.db`) and optional `config.json`. |
| `CACHE_TTL` | `86400` | Encora recording cache TTL in seconds (default 24h). Set `0` to disable. |
| `STAGEMEDIA_CACHE_TTL` | `86400` | StageMedia image cache TTL in seconds (default 24h). |
| `ENCORA_RATE_LIMIT` | `30` | Max requests per minute to Encora API. |
| `STAGEMEDIA_RATE_LIMIT` | `60` | Max requests per minute to StageMedia API. |
| `HTTP_TIMEOUT_MS` | `30000` | Per-request upstream HTTP timeout in milliseconds. |
| `HTTP_MAX_RETRIES` | `3` | Retry count for 429, 5xx, and network/timeout errors. |
| `HTTP_RETRY_BASE_DELAY_MS` | `500` | Base delay for exponential backoff with jitter. |
| `TITLE_FORMAT` | `{show}` | Migrated from `DefaultPrefs.json` (`title_format`). |
| `DATE_REPLACE_CHAR` | `x` | Migrated from `DefaultPrefs.json` (`date_replace_char`). Only first character is used. |
| `ADD_MASTER_AS_DIRECTOR` | `true` | Migrated from `DefaultPrefs.json` (`add_master_as_director`). Required for the n8n Edition workflow. |
| `CREATE_SHOW_COLLECTIONS` | `false` | Migrated from `DefaultPrefs.json` (`create_show_collections`). |
| `FALLBACK_HEADSHOT_URL` | `https://i.ibb.co/xSHDBZDp/c-Xq-YZEu.png` | Fallback actor headshot when neither StageMedia nor Encora provides one. |
| `DATE_OFFSET_DAYS` | `0` | Optional day offset for `originallyAvailableAt` (legacy Python 2 plugin used `+1`). |
| `MEDIA_ROOTS` | `""` | Comma-separated container paths to Theater media folders (enables `.encora-<id>` sidecars, built-in NFO fallback, and subtitle downloads). |
| `SUBTITLES_ENABLED` | `true` | Enable automatic subtitle sidecar downloading. |
| `SUBTITLES_NAMING_MODE` | `plex` | `plex` (`{basename}.{lang}[.forced].{ext}`, recommended for automatic Plex detection) or `legacy` (`{basename}_{language}.{ext}`). |
| `NFO_FALLBACK_ENABLED` | `true` | Allow parsing local NFOBuilder `.nfo` files when no Encora ID is found. |
| `PLEX_BASE_URL` | `""` | Optional Plex server URL (not required for core metadata provider operation). |
| `PLEX_TOKEN` | `""` | Optional Plex token (never logged). |

## Persistent `/data/config.json` Example

You can place non-secret preferences in `/data/config.json` on the mounted volume:

```json
{
  "titleFormat": "{show} ({date})",
  "dateReplaceChar": "x",
  "addMasterAsDirector": true,
  "createShowCollections": true,
  "subtitlesEnabled": true,
  "subtitlesNamingMode": "plex",
  "nfoFallbackEnabled": true
}
```

## Credential Redaction

API keys (`ENCORA_API_KEY`, `STAGEMEDIA_API_KEY`), `PLEX_TOKEN`, `Authorization` headers, and `X-Plex-Token` headers are automatically redacted from structured logs and the `/health` diagnostic endpoint.

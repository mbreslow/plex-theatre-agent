# Troubleshooting Guide

## Plex Cannot Register or Reach the Provider

- **Symptom:** Plex fails to add `http://encora-provider:8090` or logs connection refused.
- **Fix:**
  1. Confirm both Plex and `encora-provider` are on the **same Docker network** (`docker network inspect <network>`).
  2. Never use `http://localhost:8090` from inside a bridged Plex container — use the container/service hostname (`http://encora-provider:8090`).
  3. Test from inside the Plex container: `docker exec -it plex curl -i http://encora-provider:8090/health`.

## Recordings Using `.encora-<id>` Sidecars Do Not Match

- **Symptom:** Files named `{e-1118317}` match, but folders using `.encora-1118317` or `.encora-id` do not.
- **Fix:**
  1. Plex's Custom Metadata Provider API does not send raw local paths in match requests.
  2. Mount your Theater media folder into `encora-provider` and set `MEDIA_ROOTS=/media/theater`.
  3. Trigger a reindex after adding new folders: `curl -X POST http://localhost:8090/admin/reindex`.

## Missing Posters or Actor Headshots

- **Symptom:** Encora metadata loads, but posters are missing or actors show the fallback silhouette.
- **Fix:**
  1. Check `/health` to confirm `stagemediaApiKey` shows `"[REDACTED]"` (not `"(not set)"`).
  2. Check logs (`docker logs encora-provider`) for StageMedia `401`/`403` errors (regenerate key on [StageMedia.me](https://stagemedia.me)).
  3. If the show or performer genuinely has no image on StageMedia.me, upload it there and run **Refresh Metadata** in Plex (which bypasses the cache via `?refresh=1`).

## Subtitles Are Not Downloading

- **Symptom:** Metadata updates, but no `.srt`/`.ass` files appear next to media files.
- **Fix:**
  1. Ensure `SUBTITLES_ENABLED=true` and `MEDIA_ROOTS` is configured.
  2. Ensure the media volume is mounted **read-write (`:rw`)** and writable by the container's `node` user (UID `1000`).
  3. Test manually for a specific recording ID:
     ```bash
     curl -X POST http://localhost:8090/admin/subtitles/sync/1118317
     ```
  4. Check container logs for permission (`EACCES`/`EROFS`) or Encora API errors.

## Large Library Scan Seems Slow

- **Explanation:** Encora enforces a default rate limit of **30 requests per minute**. The provider intentionally queues requests to prevent HTTP 429 bans.
- **Tip:** Subsequent refreshes are served from the SQLite cache (`/data/encora-provider.db`) for `CACHE_TTL` seconds (default 24 hours).

## Clearing the Cache

To force a fresh fetch for a single item, use **Refresh Metadata** in Plex (or `GET /library/metadata/encora-<id>?refresh=1`). To clear the entire cache, stop the container and remove `/data/encora-provider.db`.

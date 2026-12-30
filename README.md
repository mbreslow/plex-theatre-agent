# Encora Plex Metadata Provider

A modern, standalone HTTP **Plex Custom Metadata Provider** replacing the legacy Python 2 `Encora-PlexAgent.bundle`. Runs independently in Docker and communicates with Plex Media Server over HTTP while preserving full compatibility with **Encora.it**, **StageMedia.me**, **NFOBuilder** fallback workflows, and **subtitle sidecar downloads**.

## Architecture

```text
Plex Media Server (Docker)
        |
        | HTTP (Plex Custom Metadata Provider API)
        v
Encora Metadata Provider (Node.js / TypeScript / Fastify / SQLite)
        |
        +---- Encora.it API (rate-limited, queued, cached)
        +---- StageMedia.me API (50-actor batching, cached, graceful fallback)
        +---- Local SQLite Cache & Job Store (/data/encora-provider.db)
        +---- Optional Media Mount (.encora-<id> sidecars, NFO fallback, subtitle sidecars)
```

## Quick Start (Docker Compose)

1. Copy `.env.example` to `.env` and populate your API keys:
   ```bash
   cp .env.example .env
   ```
   - `ENCORA_API_KEY`: Request via Encora.it support.
   - `STAGEMEDIA_API_KEY`: Self-generate from your [StageMedia.me](https://stagemedia.me) profile.

2. Ensure `docker-compose.yml` attaches `encora-provider` to the **same Docker network** as your Plex Media Server container.

3. Build and start the service:
   ```bash
   docker compose up -d --build
   ```

4. Verify health:
   ```bash
   curl http://localhost:8090/health
   ```

5. Register the provider in Plex using its Docker network URL (for example, `http://encora-provider:8090`). See [docs/PLEX_REGISTRATION.md](docs/PLEX_REGISTRATION.md).

## Supported Naming & Identification

You do **not** need to rename existing media files:

- **Filename / folder ID:** `Murder Ballad {e-1118317}` or `Hadestown [e-987654]`
- **Sidecar file:** `.encora-1118317` or `.encora-id` inside the recording folder (requires mounting your Theater media directory and setting `MEDIA_ROOTS`)
- **Manual Fix Match:** Enter a numeric Encora ID directly in Plex's Fix Match search box.

## Title Variables

Configure `TITLE_FORMAT` (default `{show}`) using any combination of:

| Variable | Example Output |
|---|---|
| `{show}` | `Hadestown` (strips ` - Part 1/2/One/Two/I/II`) |
| `{tour}` | `Broadway` |
| `{master}` | `StarCuffedJeans` |
| `{date}` | `December 31, 2024` (with optional variant ` (2)`) |
| `{date_iso}` | `2024-12-31` |
| `{date_usa}` | `12-31-2024` |
| `{date_numeric}` | `31-12-2024` |

Incomplete dates use the first character of `DATE_REPLACE_CHAR` (default `x`), e.g. `2024-11-xx` or `xx-xx-2024`.

## Development & Testing

```bash
npm install
npm run typecheck
npm run build
npm test
```

## Documentation

- [Legacy Reverse-Engineering Inventory](docs/LEGACY_INVENTORY.md)
- [Feature-Parity Report](docs/FEATURE_PARITY.md)
- [Plex Provider Registration Guide](docs/PLEX_REGISTRATION.md)
- [Configuration Reference](docs/CONFIGURATION.md)
- [API Integration & Endpoints](docs/API_INTEGRATION.md)
- [Non-Destructive Migration Guide](docs/MIGRATION.md)
- [Troubleshooting Guide](docs/TROUBLESHOOTING.md)
- [Optional n8n Edition Workflow](n8n-workflow.json)

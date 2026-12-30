# Plex Custom Metadata Provider Registration

## Prerequisites

- Plex Media Server with Custom Metadata Provider support enabled.
- `encora-provider` running on the **same Docker network** as Plex Media Server.
- Do **not** use `localhost` or `127.0.0.1` unless Plex and `encora-provider` share `network_mode: host`. Use the Docker service name (e.g. `http://encora-provider:8090`).

## 1. Verify Reachability from Plex Container

From your Docker host, test that the Plex container can reach the provider manifest:

```bash
docker exec -it plex curl -s http://encora-provider:8090/
```

Expected response:
```json
{
  "MediaProvider": {
    "identifier": "tv.plex.agents.custom.encora",
    "title": "Encora",
    "version": "2.0.0",
    "Types": [
      {
        "type": 1,
        "Scheme": [
          { "scheme": "tv.plex.agents.custom.encora" },
          { "scheme": "e" },
          { "scheme": "encora" }
        ]
      }
    ],
    "Feature": [
      { "type": "metadata", "key": "/library/metadata" },
      { "type": "match", "key": "/library/metadata/matches" }
    ]
  }
}
```

## 2. Register Provider in Plex

### Option A: Plex Web UI
1. Open **Plex Settings → Metadata Agents** (or **Custom Metadata Providers**).
2. Click **Add Provider** and enter the provider URL:
   ```text
   http://encora-provider:8090
   ```
3. Create a **Metadata Agent** group for your Theater library:
   - **Library Type:** Movies
   - **Primary Provider:** `Encora` (`tv.plex.agents.custom.encora`)
   - **Secondary / Local Providers (optional):** Enable Local Media Assets / Plex NFO provider if you prefer Plex-native NFO handling alongside built-in NFO fallback.

### Option B: Plex HTTP API
You can also register the provider directly via Plex's API:

```bash
curl -X POST "http://<PLEX_HOST>:32400/media/providers/metadata?uri=http%3A%2F%2Fencora-provider%3A8090" \
  -H "X-Plex-Token: <YOUR_PLEX_TOKEN>"
```

## 3. Assign to a Movie Library

1. Open **Settings → Manage → Libraries**.
2. Create a new **Movies** library (recommended for initial validation) or edit an existing Theater library.
3. Under **Advanced → Agent**, select your new **Encora** Custom Metadata Agent.
4. Scan the library and verify metadata, StageMedia posters/headshots, NFO fallback, and subtitles.

## Multiple Libraries

Because the provider is stateless per request and caches upstream responses by Encora ID, any number of Plex Movie libraries can safely share the same `http://encora-provider:8090` registration simultaneously.

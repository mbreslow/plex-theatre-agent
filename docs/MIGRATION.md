# Non-Destructive Migration Guide

This guide migrates an existing Plex Theater library from the legacy `Encora-PlexAgent.bundle` to the modern `encora-plex-provider` Docker service **without deleting existing metadata or rebuilding your library**.

---

## Step 1: Back Up Plex Configuration & Database

Before making any changes, back up your Plex Media Server data directory (especially `Plug-in Support/Databases/com.plexapp.plugins.library.db`).

```bash
# Example for Docker Plex
docker stop plex
tar -czf plex-db-backup-$(date +%F).tar.gz /path/to/plex/config/Library/Application\ Support/Plex\ Media\ Server/Plug-in\ Support/Databases
docker start plex
```

## Step 2: Deploy `encora-provider` Alongside the Legacy Bundle

Do **not** remove `Encora-PlexAgent.bundle` yet.

1. Configure `.env` with your `ENCORA_API_KEY`, `STAGEMEDIA_API_KEY`, and your existing preferences from legacy Plex agent settings (`TITLE_FORMAT`, `DATE_REPLACE_CHAR`, `ADD_MASTER_AS_DIRECTOR`, `CREATE_SHOW_COLLECTIONS`).
2. If you use `.encora-<id>` sidecars, NFOBuilder `.nfo` files, or subtitle downloads, mount your Theater media folder in `docker-compose.yml` and set `MEDIA_ROOTS=/media/theater`.
3. Attach `encora-provider` to the same Docker network as Plex and start it:
   ```bash
   docker compose up -d --build
   ```
4. Verify `http://encora-provider:8090/health` returns `"status": "ok"`.

## Step 3: Register the New Provider in Plex

Follow [docs/PLEX_REGISTRATION.md](PLEX_REGISTRATION.md) to register `http://encora-provider:8090` in Plex Settings.

## Step 4: Validate on a Small Test Library First

1. Create a temporary **Movies** library in Plex pointing to a small folder containing 3–5 representative recordings:
   - One named with `{e-1118317}` in the folder/filename.
   - One using a `.encora-<id>` sidecar file.
   - One with an incomplete date or date variant.
   - One with subtitles on Encora.
   - One non-Encora recording with an NFOBuilder `.nfo` file.
2. Assign the new **Encora** Custom Metadata Provider to this test library and scan.
3. Verify:
   - Titles match your `TITLE_FORMAT` and `DATE_REPLACE_CHAR`.
   - StageMedia posters and actor headshots load properly.
   - Genres, Director (master), Studio (tour), Summary, NFT rating, and Collections match expectations.
   - Subtitles are written next to the media file and detected by Plex.
   - The non-Encora NFO recording loads its NFO metadata cleanly.

## Step 5: Migrate Your Existing Theater Library

Once the test library passes all checks:

1. Open **Plex Settings → Manage → Libraries → [Your Theater Library] → Edit → Advanced**.
2. Switch the **Agent** from the legacy `Encora` bundle to the new **Encora** Custom Metadata Provider.
3. Save changes. **Do not delete the library.** Existing watch history, custom locks, and posters remain intact.
4. Test **Refresh Metadata** on a few individual items first to verify they re-link cleanly to `tv.plex.agents.custom.encora://movie/encora-<id>`.
5. Once satisfied, run **Refresh All Metadata** on the Theater library. The built-in rate limiter (default 30 req/min) will queue requests safely without overwhelming Encora.

## Step 6: Decommission the Legacy Bundle

Only after full validation:

1. Delete the temporary test library.
2. Remove `Encora-PlexAgent.bundle` from your Plex `Plug-ins` directory.
3. Restart Plex Media Server.
4. If you use the optional n8n Edition workflow, import the updated [n8n-workflow.json](../n8n-workflow.json) and verify `ADD_MASTER_AS_DIRECTOR=true`.

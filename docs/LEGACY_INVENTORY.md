# Legacy Implementation Inventory & Feature-Parity Baseline

This document is the complete reverse-engineering inventory of `Encora-PlexAgent.bundle` (version `1.1`, bundle identifier `com.plexapp.agents.encora`). It serves as the authoritative behavioral baseline for the modern Plex Custom Metadata Provider rewrite.

---

## 1. Repository Files Audited

| File | Role in Legacy Bundle |
|---|---|
| `Contents/Code/__init__.py` | Core Python 2 Plex Agent (`EncoraAgent(Agent.Movies)`), API calls, matching, metadata mapping, subtitle downloading |
| `Contents/Info.plist` | Legacy Plex Plugin Framework v2 manifest (`CFBundleIdentifier: com.plexapp.agents.encora`, `PlexPluginCodePolicy: Elevated`) |
| `Contents/DefaultPrefs.json` | 6 configurable agent preferences and defaults |
| `Contents/Resources/version` | Bundle version (`1.1`) |
| `Contents/Resources/Metadata.md` | Reference table copied from Hama.bundle documenting legacy Plex metadata model fields |
| `Contents/Resources/icon-default.png` | Legacy plugin icon |
| `README.md` | Installation instructions, title variables, StageMedia attribution, rate-limit notes, NFOBuilder/XBMCnfoMoviesImporter workflow, n8n edition workflow |
| `n8n-workflow.json` | Optional n8n automation that copies `Director` tags to `editionTitle` via Plex HTTP API |
| `Contents/Libraries/Shared/*` | Vendored Python 2 `requests`, `urllib3`, `certifi`, `chardet`, `idna` |

---

## 2. Encora API Contract

**Base URL:** `https://encora.it/api/`

### 2.1 Get Recording Details
- **Method & URL:** `GET https://encora.it/api/recording/{recording_id}`
- **Headers:**
  - `Authorization: Bearer <encora_api_key>`
  - `User-Agent: PlexAgent/0.9`
  - `Accept-Language: en-us`
- **Response Fields Consumed:**

| JSON Path | Type | Used For |
|---|---|---|
| `show` | `string` | `originalTitle`, `{show}` title variable, optional `Collection`, search result `title` |
| `tour` | `string` | `studio`, `{tour}` title variable |
| `master` | `string` | `Director` tag (when `add_master_as_director` is true), `{master}` title variable |
| `date.full_date` | `string` (`YYYY-MM-DD`) | `year`, `originallyAvailableAt`, all date title variables |
| `date.day_known` | `boolean` | Controls incomplete-date formatting |
| `date.month_known` | `boolean` | Controls incomplete-date formatting |
| `date.date_variant` | `string \| number \| null` | Appended as ` ({date_variant})` to formatted date strings when truthy |
| `metadata.show_id` | `number \| string` | Passed to StageMedia API as `show_id` |
| `metadata.show_description` | `string` (HTML, optional) | Cleaned to plain text -> `summary` (fallback: `'Not provided. Edit the show on Encora to populate this!'`) |
| `metadata.recording_type` | `string` (optional) | Added to `Genre` |
| `metadata.media_type` | `string` (optional) | Added to `Genre` |
| `nft.nft_date` | `string \| null` (ISO 8601 UTC ending in `Z`) | Compared against current UTC time for `contentRating` |
| `nft.nft_forever` | `boolean` | Forces `contentRating = "NFT"` |
| `cast` | `Array<CastEntry>` | Merged by `performer.id` into `Role` list |
| `cast[].performer.id` | `number \| string` | Deduplication key + StageMedia `actor_ids` lookup |
| `cast[].performer.name` | `string` | `Role.tag` |
| `cast[].performer.url` | `string` (optional) | Fallback headshot URL if StageMedia has no photo |
| `cast[].character.name` | `string` (optional) | Joined with `, ` into `Role.role` (ordered by `character.order`) |
| `cast[].character.order` | `number` (optional, default `999`) | Sorts characters within a performer and sorts performers by earliest character |
| `cast[].status` | `object \| null` | Collected during cast merge (contains `abbreviation` in Encora schema) |

### 2.2 Get Recording Subtitles
- **Method & URL:** `GET https://encora.it/api/recording/{recording_id}/subtitles`
- **Headers:**
  - `Authorization: Bearer <encora_api_key>`
  - `User-Agent: PlexAgent/0.9`
- **Response:** JSON array of subtitle entries:

| Field | Type | Used For |
|---|---|---|
| `url` | `string` | Subtitle file download URL (fetched with the same `Authorization` and `User-Agent` headers) |
| `file_type` | `string` | File extension (lowercased on disk, e.g., `srt`, `ass`, `vtt`) |
| `language` | `string` | Language identifier used in filename `{basename}_{language}.{ext}` |
| `forced` | `boolean` (optional) | Marks forced subtitle stream |

---

## 3. StageMedia API Contract

### 3.1 Get Show Posters & Actor Headshots
- **Method & URL:** `GET https://stagemedia.me/api/images?show_id={show_id}&actor_ids={comma_separated_actor_ids}`
- **Headers:**
  - `Authorization: Bearer <stagemedia_api_key>`
  - `User-Agent: PlexAgent/0.9`
- **Batching Behavior:**
  - Actor IDs are split into batches of **50** (`chunked(all_actor_ids, 50)`).
  - Multiple batch responses are merged via `merge_mediadb_responses()`:
    - `performers` deduplicated by `id`.
    - `posters` deduplicated by exact URL string.
  - Note: If a recording has 0 cast members, the new implementation must still request `show_id={show_id}` so show posters are fetched.
- **Response Fields Consumed:**
  - `performers`: `Array<{ id: number | string, url: string }>` -> mapped to `Role[].thumb`
  - `posters`: `Array<string>` -> full poster URLs mapped to movie posters (`Image` with `type: "coverPoster"`)
- **Fallback Headshot:**
  - When StageMedia does not return a photo for a performer, legacy falls back to `performer.url`, and if still absent, to `https://i.ibb.co/xSHDBZDp/c-Xq-YZEu.png`.
- **Error Handling:**
  - If a StageMedia batch request fails, the error is logged and metadata processing continues gracefully without failing the recording metadata update.

---

## 4. Authentication & Credential Handling

| Credential | Legacy Source Priority | Modern Replacement |
|---|---|---|
| Encora API Key | 1) `<PluginDir>/encora-key.txt`, 2) `Prefs['encora_api_key']` | `ENCORA_API_KEY` env var (or persistent `/data/config.json`) |
| StageMedia API Key | 1) `<PluginDir>/stagemedia-key.txt`, 2) `Prefs['stagemedia_api_key']` | `STAGEMEDIA_API_KEY` env var (or persistent `/data/config.json`) |
| Plex Token | `<PlexRoot>/X-Plex-Token.id` (used only to read `/library/sections/` for logging) | `PLEX_TOKEN` env var (optional; used only when querying Plex for media path resolution / subtitle sidecars) |

---

## 5. Metadata Field Mappings

| Encora / StageMedia Source | Legacy Plex Field | Modern Plex CMP Field | Notes |
|---|---|---|---|
| `format_title(title_format, data)` | `metadata.title` | `title` | Supports all 7 template variables + Part 1/2/One/Two/I/II stripping |
| `data.show` | `metadata.original_title` | `originalTitle` | Exact show name |
| `data.date.full_date` (year) | `metadata.year` | `year` | Integer year parsed from `YYYY-MM-DD` |
| `data.date.full_date` | `metadata.originally_available_at` | `originallyAvailableAt` | Legacy added `+1 day` as a workaround for old Python 2 Plex UTC date-shift bug; modern CMP accepts ISO `YYYY-MM-DD` directly (configurable offset toggle preserved for edge-case compatibility, default `0`) |
| `data.tour` | `metadata.studio` | `studio` | Tour/production name (e.g., `Broadway`, `West End`) |
| `data.master` | `metadata.directors` | `Director: [{ tag }]` | Controlled by `add_master_as_director` (default `true`) |
| `clean_html_description(data.metadata.show_description)` | `metadata.summary` | `summary` | `</p>` -> `\n`, strip HTML tags, decode `&amp;`, `&lt;`, `&gt;`, `&quot;`, `&#039;`; fallback string if missing |
| `data.show` (when `create_show_collections` is true) | `metadata.collections` | `Collection: [{ tag }]` | Only included when `create_show_collections` is enabled |
| `data.nft` (`nft_forever` or `nft_date > nowUTC`) | `metadata.content_rating` | `contentRating` | `"NFT"` when active, omitted / `""` when not NFT (legacy set `" "`) |
| `data.metadata.recording_type`, `data.metadata.media_type` | `metadata.genres` | `Genre: [{ tag }]` | Both added when non-empty |
| Merged & sorted `data.cast` + StageMedia `performers` | `metadata.roles` | `Role: [{ tag, role, thumb, order }]` | Merged by `performer.id`; characters sorted by `character.order` (default `999`) and joined with `", "`; performers sorted by earliest character order |
| StageMedia `posters` | `metadata.posters` | `Image: [{ type: "coverPoster", url }]` + `thumb` | First poster also exposed as `thumb`; all posters returned via `/library/metadata/{ratingKey}/images` |

---

## 6. Title & Date Formatting Rules

### Template Variables
- `{show}` -> `data.show`
- `{tour}` -> `data.tour`
- `{master}` -> `data.master`
- `{date}` -> `full_date` (e.g., `December 31, 2024`; no leading zero on day)
- `{date_iso}` -> `YYYY-MM-DD` (e.g., `2024-12-31`)
- `{date_usa}` -> `MM-DD-YYYY` (e.g., `12-31-2024`)
- `{date_numeric}` -> `DD-MM-YYYY` (e.g., `31-12-2024`)

### Suffix Stripping
After variable substitution, the following exact substrings are removed:
- ` - Part One`, ` - Part 1`, ` - Part I`
- ` - Part Two`, ` - Part 2`, ` - Part II`

### Incomplete Dates (`replace_char` = first char of `date_replace_char`, repeated twice, default `xx`)
- `day_known === false && month_known === false`:
  - `full_date`: `YYYY`
  - `iso`: `YYYY-xx-xx`
  - `usa`: `xx-xx-YYYY`
  - `numeric`: `xx-xx-YYYY`
- `day_known === false && month_known !== false`:
  - `full_date`: `Month, YYYY` (e.g., `November, 2024`)
  - `iso`: `YYYY-MM-xx`
  - `usa`: `MM-xx-YYYY`
  - `numeric`: `xx-MM-YYYY`
- `day_known !== false`:
  - `full_date`: `Month D, YYYY` (e.g., `December 5, 2024`)
  - `iso`: `YYYY-MM-DD`
  - `usa`: `MM-DD-YYYY`
  - `numeric`: `DD-MM-YYYY`

### Date Variants
If `date.date_variant` is truthy (e.g., `1`, `2`, `3`), ` ({date_variant})` is appended to all four formatted date strings.

---

## 7. Matching, Sidecars & NFO Fallback

### Identification Methods
1. **Filename / Folder pattern:** Regex `e-(\d+)` (e.g., `Murder Ballad {e-1118317}`).
2. **Sidecar filename:** File matching `^\.encora-(\d+)` inside the media folder (e.g., `.encora-1118317`).
3. **Sidecar content file:** `.encora-id` file inside the media folder containing the recording ID.

### Legacy Fallback Behavior
- Declared `fallback_agent = ['com.plexapp.agents.xbmcnfo']` and `accepts_from = ['com.plexapp.agents.xbmcnfo', 'com.plexapp.agents.localmedia']`.
- README instructed users to configure `XBMCnfoMoviesImporter` as a backup agent and manually match non-Encora NFOBuilder items against it.
- **Architectural difference in Modern Plex CMP:**
  - Plex Custom Metadata Providers return an empty match array (`Metadata: []`) when no Encora ID is found rather than fabricating a fake match.
  - Because Plex's new provider architecture does not allow an HTTP provider to invoke a legacy Python `.bundle`, NFO fallback is preserved cleanly via:
    1. Returning empty match results for non-Encora items so Plex never overwrites local/NFO metadata.
    2. Supporting optional built-in NFO sidecar reading (when media roots are mounted) OR pairing with Plex's native NFO / Local Media Assets workflow (documented in `docs/MIGRATION.md` and `docs/API_INTEGRATION.md`).

---

## 8. Subtitles

- Legacy `download_subtitles()` called `GET https://encora.it/api/recording/{id}/subtitles`, downloaded each subtitle URL using the Encora Bearer token, wrote `{filename_without_ext}_{language}.{file_type.lower()}` next to the media file, and attached it via legacy `Proxy.Media`.
- **Plex CMP API Investigation:** Plex's Custom Metadata Provider HTTP API does **not** support returning subtitle streams or stream metadata in `/library/metadata/{ratingKey}` responses.
- **Modern Solution:** Dedicated **Subtitle Sidecar Downloader** workstream that:
  - Queries `GET https://encora.it/api/recording/{id}/subtitles` through the rate-limited Encora client.
  - Resolves the media file path via mounted `MEDIA_ROOTS` (and/or optional Plex API lookup).
  - Writes `{filename_without_ext}.{lang}.{ext}` (or legacy `{filename_without_ext}_{language}.{ext}` — configurable, supporting Plex's native external subtitle naming `{basename}.{lang}[.forced].{ext}` so Plex automatically picks up the subtitle stream!).
  - Deduplicates via SQLite tracking + content hash/existence check so identical subtitles are never re-downloaded unnecessarily.
  - Logs failures independently without blocking metadata responses.

---

## 9. Rate Limiting, Retries & Caching

- Encora enforces **30 requests/minute** by default.
- Legacy `__init__.py` had a naive `make_request()` helper (which wasn't even wired into `json_load()`!), no token-bucket rate limiter, no 429 `Retry-After` handling, no concurrent request deduplication, and no persistent response cache.
- Modern implementation upgrades this with:
  - Configurable token-bucket / sliding-window rate limiter (default 30 req/min).
  - Request queue with in-flight deduplication per Encora ID / StageMedia query.
  - HTTP `429` handling honoring `Retry-After` (seconds or HTTP-date).
  - Exponential backoff with jitter for transient 5xx and network timeouts.
  - Fail-fast (no retry) on permanent 401/403/404 errors.
  - Persistent SQLite cache for Encora recordings, StageMedia images, subtitle state, and media path index.

---

## 10. Configurable Preferences (`DefaultPrefs.json`)

| Legacy Pref ID | Type | Default | Modern Env Var / Config Key |
|---|---|---|---|
| `encora_api_key` | string | `""` | `ENCORA_API_KEY` |
| `stagemedia_api_key` | string | `""` | `STAGEMEDIA_API_KEY` |
| `add_master_as_director` | boolean | `true` | `ADD_MASTER_AS_DIRECTOR` / `addMasterAsDirector` |
| `create_show_collections` | boolean | `false` | `CREATE_SHOW_COLLECTIONS` / `createShowCollections` |
| `title_format` | string | `"{show}"` | `TITLE_FORMAT` / `titleFormat` |
| `date_replace_char` | string | `"x"` | `DATE_REPLACE_CHAR` / `dateReplaceChar` |

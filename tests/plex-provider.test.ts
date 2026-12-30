import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { PersistentStore } from '../src/cache/store.js';
import { loadConfig } from '../src/config/config.js';
import { EncoraClient } from '../src/encora/client.js';
import { RateLimitedHttpClient } from '../src/http/rateLimitedClient.js';
import { StageMediaClient } from '../src/stagemedia/client.js';

const recordingFixture = JSON.parse(
  fs.readFileSync(path.resolve('tests/fixtures/encora-recording.json'), 'utf8')
);
const partialRecordingFixture = JSON.parse(
  fs.readFileSync(path.resolve('tests/fixtures/encora-recording-partial.json'), 'utf8')
);
const stageMediaFixture = JSON.parse(
  fs.readFileSync(path.resolve('tests/fixtures/stagemedia-images.json'), 'utf8')
);
const sampleNfoXml = fs.readFileSync(path.resolve('tests/fixtures/sample.nfo'), 'utf8');

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function createTestSetup(envOverrides: Record<string, string> = {}) {
  const store = new PersistentStore(':memory:');
  const config = loadConfig({
    ENCORA_API_KEY: 'super-secret-encora-key',
    STAGEMEDIA_API_KEY: 'super-secret-stagemedia-key',
    PLEX_TOKEN: 'super-secret-plex-token',
    TITLE_FORMAT: '{show} ({date})',
    CREATE_SHOW_COLLECTIONS: 'true',
    ADD_MASTER_AS_DIRECTOR: 'true',
    SUBTITLES_ENABLED: 'false',
    ...envOverrides
  });

  let encoraCalls = 0;
  const encoraFetch = vi.fn(async (url: string | URL | Request) => {
    encoraCalls++;
    const s = String(url);
    if (s.endsWith('/recording/1118317')) {
      return new Response(JSON.stringify(recordingFixture), { status: 200 });
    }
    if (s.endsWith('/recording/999001')) {
      return new Response(JSON.stringify(partialRecordingFixture), { status: 200 });
    }
    return new Response(JSON.stringify({ error: 'Not Found' }), { status: 404 });
  }) as unknown as typeof fetch;

  const stageMediaFetch = vi.fn(async () => {
    return new Response(JSON.stringify(stageMediaFixture), { status: 200 });
  }) as unknown as typeof fetch;

  const encoraClient = new EncoraClient(
    config,
    store,
    new RateLimitedHttpClient({
      name: 'encora',
      requestsPerMinute: 30,
      timeoutMs: 5000,
      maxRetries: 0,
      retryBaseDelayMs: 10,
      fetchFn: encoraFetch
    })
  );

  const stageMediaClient = new StageMediaClient(
    config,
    store,
    new RateLimitedHttpClient({
      name: 'stagemedia',
      requestsPerMinute: 60,
      timeoutMs: 5000,
      maxRetries: 0,
      retryBaseDelayMs: 10,
      fetchFn: stageMediaFetch
    })
  );

  const built = buildApp({
    config,
    store,
    encoraClient,
    stageMediaClient,
    logger: false
  });

  return { ...built, getEncoraCalls: () => encoraCalls };
}

describe('Plex Custom Metadata Provider HTTP API', () => {
  it('exposes a valid Plex MediaProvider manifest at GET /', async () => {
    const { app } = createTestSetup();
    const res = await app.inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.MediaProvider.identifier).toBe('tv.plex.agents.custom.encora');
    expect(body.MediaProvider.Types[0].type).toBe(1);
    expect(body.MediaProvider.Types[0].Scheme.map((s: { scheme: string }) => s.scheme)).toContain('e');
    expect(body.MediaProvider.Feature).toEqual([
      { type: 'metadata', key: '/library/metadata' },
      { type: 'match', key: '/library/metadata/matches' }
    ]);
    await app.close();
  });

  it('exposes /health with secrets redacted', async () => {
    const { app } = createTestSetup();
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    const text = res.body;
    expect(text).not.toContain('super-secret-encora-key');
    expect(text).not.toContain('super-secret-stagemedia-key');
    expect(text).not.toContain('super-secret-plex-token');
    expect(res.json().status).toBe('ok');
    await app.close();
  });

  it('matches by filename {e-1118317} and returns full Encora + StageMedia metadata', async () => {
    const { app } = createTestSetup();
    const res = await app.inject({
      method: 'POST',
      url: '/library/metadata/matches',
      payload: {
        type: 1,
        title: 'Murder Ballad {e-1118317}'
      }
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.MediaContainer.size).toBe(1);
    const meta = body.MediaContainer.Metadata[0];
    expect(meta.ratingKey).toBe('encora-1118317');
    expect(meta.guid).toBe('tv.plex.agents.custom.encora://movie/encora-1118317');
    expect(meta.title).toBe('Murder Ballad (December 5, 2024 (2))');
    expect(meta.originalTitle).toBe('Murder Ballad - Part 1');
    expect(meta.studio).toBe('Off-Broadway');
    expect(meta.contentRating).toBe('NFT');
    expect(meta.Director).toEqual([{ tag: 'StarCuffedJeans' }]);
    expect(meta.Collection).toEqual([{ tag: 'Murder Ballad - Part 1' }]);
    expect(meta.Genre).toEqual([{ tag: 'video' }, { tag: 'bootleg' }]);
    expect(meta.thumb).toBe('https://stagemedia.me/img/posters/4201-main.jpg');
    expect(meta.Role).toHaveLength(3);
    expect(meta.Role[0]).toMatchObject({
      tag: 'Caissie Levy',
      role: 'Sara',
      thumb: 'https://stagemedia.me/img/performers/101.jpg'
    });
    expect(meta.Role[1]).toMatchObject({
      tag: 'Will Swenson',
      role: 'Tom, Bartender',
      thumb: 'https://stagemedia.me/img/performers/102.jpg'
    });
    // Performer 103 has no StageMedia photo and no Encora url -> uses fallback headshot
    expect(meta.Role[2].thumb).toBe('https://i.ibb.co/xSHDBZDp/c-Xq-YZEu.png');
    await app.close();
  });

  it('normalizes double-slash URLs sent by Plex when provider URI has a trailing slash', async () => {
    const { app } = createTestSetup();

    const matchRes = await app.inject({
      method: 'POST',
      url: '//library/metadata/matches',
      payload: {
        type: 1,
        title: 'Murder Ballad {e-1118317}'
      }
    });
    expect(matchRes.statusCode).toBe(200);
    expect(matchRes.json().MediaContainer.size).toBe(1);

    const metaRes = await app.inject({
      method: 'GET',
      url: '//library/metadata/encora-1118317'
    });
    expect(metaRes.statusCode).toBe(200);
    expect(metaRes.json().MediaContainer.Metadata[0].ratingKey).toBe('encora-1118317');

    await app.close();
  });

  it('handles partial Encora API responses and missing optional fields cleanly', async () => {
    const { app } = createTestSetup();
    const res = await app.inject({
      method: 'GET',
      url: '/library/metadata/encora-999001'
    });
    expect(res.statusCode).toBe(200);
    const meta = res.json().MediaContainer.Metadata[0];
    expect(meta.title).toBe('Hadestown (June 15, 2023)');
    expect(meta.summary).toBe('Not provided. Edit the show on Encora to populate this!');
    expect(meta.Director).toBeUndefined();
    expect(meta.contentRating).toBeUndefined();
    expect(meta.Genre).toEqual([{ tag: 'video' }]);
    await app.close();
  });

  it('returns 404 for missing Encora recording and empty match for unknown items', async () => {
    const { app } = createTestSetup();

    const missingMeta = await app.inject({ method: 'GET', url: '/library/metadata/encora-404404' });
    expect(missingMeta.statusCode).toBe(404);

    const noIdMatch = await app.inject({
      method: 'POST',
      url: '/library/metadata/matches',
      payload: { type: 1, title: 'Unknown Home Recording' }
    });
    expect(noIdMatch.statusCode).toBe(200);
    expect(noIdMatch.json().MediaContainer.size).toBe(0);
    expect(noIdMatch.json().MediaContainer.Metadata).toEqual([]);
    await app.close();
  });

  it('supports cache-hit idempotency and forced refresh (?refresh=1)', async () => {
    const { app, getEncoraCalls } = createTestSetup();

    await app.inject({ method: 'GET', url: '/library/metadata/encora-1118317' });
    await app.inject({ method: 'GET', url: '/library/metadata/encora-1118317' });
    expect(getEncoraCalls()).toBe(1);

    await app.inject({ method: 'GET', url: '/library/metadata/encora-1118317?refresh=1' });
    expect(getEncoraCalls()).toBe(2);
    await app.close();
  });

  it('returns StageMedia posters on /library/metadata/:ratingKey/images', async () => {
    const { app } = createTestSetup();
    const res = await app.inject({
      method: 'GET',
      url: '/library/metadata/encora-1118317/images'
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().MediaContainer.Image).toHaveLength(2);
    await app.close();
  });

  it('resolves .encora-<id> sidecar files and NFO fallback via MEDIA_ROOTS index', async () => {
    const mediaRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'encora-media-'));
    tempDirs.push(mediaRoot);

    // 1. Folder with .encora-1118317 sidecar (no {e-...} in folder name)
    const sidecarDir = path.join(mediaRoot, 'Murder Ballad Broadway');
    fs.mkdirSync(sidecarDir, { recursive: true });
    fs.writeFileSync(path.join(sidecarDir, 'show.mkv'), 'video');
    fs.writeFileSync(path.join(sidecarDir, '.encora-1118317'), '');

    // 2. Folder without Encora ID, with NFOBuilder movie.nfo
    const nfoDir = path.join(mediaRoot, 'Next to Normal');
    fs.mkdirSync(nfoDir, { recursive: true });
    fs.writeFileSync(path.join(nfoDir, 'next-to-normal.mp4'), 'video');
    fs.writeFileSync(path.join(nfoDir, 'movie.nfo'), sampleNfoXml);

    const { app, mediaIndexer } = createTestSetup({
      MEDIA_ROOTS: mediaRoot,
      NFO_FALLBACK_ENABLED: 'true'
    });
    const scan = mediaIndexer.reindex();
    expect(scan.indexedMovies).toBe(2);

    // Sidecar match
    const sidecarMatch = await app.inject({
      method: 'POST',
      url: '/library/metadata/matches',
      payload: { type: 1, title: 'Murder Ballad Broadway' }
    });
    expect(sidecarMatch.json().MediaContainer.size).toBe(1);
    expect(sidecarMatch.json().MediaContainer.Metadata[0].ratingKey).toBe('encora-1118317');

    // NFO fallback match
    const nfoMatch = await app.inject({
      method: 'POST',
      url: '/library/metadata/matches',
      payload: { type: 1, title: 'Next to Normal' }
    });
    expect(nfoMatch.json().MediaContainer.size).toBe(1);
    const nfoMeta = nfoMatch.json().MediaContainer.Metadata[0];
    expect(nfoMeta.ratingKey).toMatch(/^nfo-/);
    expect(nfoMeta.title).toBe('Next to Normal - Local Proshot');
    expect(nfoMeta.Director).toEqual([{ tag: 'Michael Longhurst' }]);
    expect(nfoMeta.Role[0].tag).toBe('Caissie Levy');

    // Retrieve NFO metadata by ratingKey
    const nfoGet = await app.inject({
      method: 'GET',
      url: `/library/metadata/${nfoMeta.ratingKey}`
    });
    expect(nfoGet.statusCode).toBe(200);
    expect(nfoGet.json().MediaContainer.Metadata[0].title).toBe('Next to Normal - Local Proshot');

    await app.close();
  });
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PersistentStore } from '../src/cache/store.js';
import { loadConfig } from '../src/config/config.js';
import { EncoraClient } from '../src/encora/client.js';
import { RateLimitedHttpClient } from '../src/http/rateLimitedClient.js';
import { MediaIndexer } from '../src/media/indexer.js';
import { buildSubtitleFilePath, SubtitleDownloader } from '../src/subtitles/downloader.js';

const subtitlesFixture = JSON.parse(
  fs.readFileSync(path.resolve('tests/fixtures/encora-subtitles.json'), 'utf8')
);

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Subtitle Sidecar Workflow', () => {
  it('formats subtitle filenames in both plex and legacy naming modes', () => {
    const mediaFile = '/media/Murder Ballad {e-1118317}/Murder Ballad.mkv';
    expect(buildSubtitleFilePath(mediaFile, subtitlesFixture[0], 'plex')).toBe(
      '/media/Murder Ballad {e-1118317}/Murder Ballad.en.srt'
    );
    expect(buildSubtitleFilePath(mediaFile, subtitlesFixture[1], 'plex')).toBe(
      '/media/Murder Ballad {e-1118317}/Murder Ballad.es.forced.ass'
    );
    expect(buildSubtitleFilePath(mediaFile, subtitlesFixture[0], 'legacy')).toBe(
      '/media/Murder Ballad {e-1118317}/Murder Ballad_English.srt'
    );
  });

  it('downloads subtitles next to media file and avoids re-downloading identical files', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'encora-subs-'));
    tempDirs.push(root);
    const movieDir = path.join(root, 'Murder Ballad {e-1118317}');
    fs.mkdirSync(movieDir, { recursive: true });
    const videoFile = path.join(movieDir, 'Murder Ballad.mkv');
    fs.writeFileSync(videoFile, 'dummy-video');

    let downloadCalls = 0;
    const fetchFn = vi.fn(async (url: string | URL | Request) => {
      const s = String(url);
      if (s.endsWith('/subtitles')) {
        return new Response(JSON.stringify(subtitlesFixture), { status: 200 });
      }
      downloadCalls++;
      return new Response(`subtitle-content-for-${s}`, { status: 200 });
    }) as unknown as typeof fetch;

    const store = new PersistentStore(':memory:');
    const config = loadConfig({
      ENCORA_API_KEY: 'encora-key',
      MEDIA_ROOTS: root,
      SUBTITLES_ENABLED: 'true',
      SUBTITLES_NAMING_MODE: 'plex'
    });
    const http = new RateLimitedHttpClient({
      name: 'encora',
      requestsPerMinute: 30,
      timeoutMs: 5000,
      maxRetries: 0,
      retryBaseDelayMs: 10,
      fetchFn
    });
    const encoraClient = new EncoraClient(config, store, http);
    const indexer = new MediaIndexer(config, store);
    indexer.reindex();

    const downloader = new SubtitleDownloader(config, store, encoraClient, indexer);

    // First run downloads both subtitles
    const first = await downloader.syncForRecording('1118317');
    expect(first.downloaded).toHaveLength(2);
    expect(first.skipped).toHaveLength(0);
    expect(first.errors).toHaveLength(0);
    expect(fs.existsSync(path.join(movieDir, 'Murder Ballad.en.srt'))).toBe(true);
    expect(fs.existsSync(path.join(movieDir, 'Murder Ballad.es.forced.ass'))).toBe(true);
    expect(downloadCalls).toBe(2);

    // Second run skips both without re-downloading
    const second = await downloader.syncForRecording('1118317');
    expect(second.downloaded).toHaveLength(0);
    expect(second.skipped).toHaveLength(2);
    expect(downloadCalls).toBe(2);

    store.close();
  });

  it('logs subtitle failures independently without throwing', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'encora-subs-err-'));
    tempDirs.push(root);
    const movieDir = path.join(root, 'Murder Ballad {e-1118317}');
    fs.mkdirSync(movieDir, { recursive: true });
    fs.writeFileSync(path.join(movieDir, 'Murder Ballad.mkv'), 'dummy');

    const fetchFn = vi.fn(async () => new Response('Server Error', { status: 500 })) as unknown as typeof fetch;
    const store = new PersistentStore(':memory:');
    const config = loadConfig({
      ENCORA_API_KEY: 'encora-key',
      MEDIA_ROOTS: root,
      SUBTITLES_ENABLED: 'true'
    });
    const http = new RateLimitedHttpClient({
      name: 'encora',
      requestsPerMinute: 30,
      timeoutMs: 5000,
      maxRetries: 0,
      retryBaseDelayMs: 10,
      fetchFn
    });
    const encoraClient = new EncoraClient(config, store, http);
    const indexer = new MediaIndexer(config, store);
    indexer.reindex();
    const downloader = new SubtitleDownloader(config, store, encoraClient, indexer);

    const outcome = await downloader.syncForRecording('1118317');
    expect(outcome.errors).toHaveLength(1);
    expect(outcome.downloaded).toHaveLength(0);
    store.close();
  });
});

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { PersistentStore } from '../src/cache/store.js';
import { loadConfig } from '../src/config/config.js';
import { RateLimitedHttpClient } from '../src/http/rateLimitedClient.js';
import { StageMediaClient } from '../src/stagemedia/client.js';

const stageMediaFixture = JSON.parse(
  fs.readFileSync(path.resolve('tests/fixtures/stagemedia-images.json'), 'utf8')
);

describe('StageMediaClient', () => {
  it('retrieves posters and actor headshots and caches the response', async () => {
    const store = new PersistentStore(':memory:');
    const config = loadConfig({ STAGEMEDIA_API_KEY: 'sm-test-key' });
    const fetchFn = vi.fn(async (url: string | URL | Request) => {
      expect(String(url)).toContain('show_id=4201');
      expect(String(url)).toContain('actor_ids=101%2C102');
      return new Response(JSON.stringify(stageMediaFixture), { status: 200 });
    }) as unknown as typeof fetch;

    const http = new RateLimitedHttpClient({
      name: 'stagemedia',
      requestsPerMinute: 60,
      timeoutMs: 5000,
      maxRetries: 0,
      retryBaseDelayMs: 10,
      fetchFn
    });

    const client = new StageMediaClient(config, store, http);
    const first = await client.getImages(4201, [102, 101, 101]);
    const second = await client.getImages(4201, [101, 102]);

    expect(first.posters).toEqual(stageMediaFixture.posters);
    expect(first.performers).toEqual(stageMediaFixture.performers);
    expect(second).toEqual(first);
    expect(fetchFn).toHaveBeenCalledTimes(1); // second call served from SQLite cache
    store.close();
  });

  it('batches requests into groups of 50 actors and merges responses without duplicates', async () => {
    const store = new PersistentStore(':memory:');
    const config = loadConfig({ STAGEMEDIA_API_KEY: 'sm-test-key' });
    const actorIds = Array.from({ length: 75 }, (_, i) => i + 1);

    const fetchFn = vi.fn(async (url: string | URL | Request) => {
      const parsed = new URL(String(url));
      const ids = (parsed.searchParams.get('actor_ids') || '').split(',').filter(Boolean);
      return new Response(
        JSON.stringify({
          performers: ids.map((id) => ({ id: Number(id), url: `https://stagemedia.me/p/${id}.jpg` })),
          posters: ['https://stagemedia.me/poster/shared.jpg']
        }),
        { status: 200 }
      );
    }) as unknown as typeof fetch;

    const http = new RateLimitedHttpClient({
      name: 'stagemedia',
      requestsPerMinute: 60,
      timeoutMs: 5000,
      maxRetries: 0,
      retryBaseDelayMs: 10,
      fetchFn
    });

    const client = new StageMediaClient(config, store, http);
    const result = await client.getImages(4201, actorIds);

    expect(fetchFn).toHaveBeenCalledTimes(2); // 50 + 25
    expect(result.performers).toHaveLength(75);
    expect(result.posters).toEqual(['https://stagemedia.me/poster/shared.jpg']); // deduplicated
    store.close();
  });

  it('returns graceful empty result on invalid/expired API key (401) or timeout', async () => {
    const store = new PersistentStore(':memory:');
    const config = loadConfig({ STAGEMEDIA_API_KEY: 'expired-key' });
    const fetchFn = vi.fn(async () => new Response('Unauthorized', { status: 401 })) as unknown as typeof fetch;

    const http = new RateLimitedHttpClient({
      name: 'stagemedia',
      requestsPerMinute: 60,
      timeoutMs: 5000,
      maxRetries: 2,
      retryBaseDelayMs: 10,
      fetchFn,
      sleepFn: async () => undefined
    });

    const client = new StageMediaClient(config, store, http);
    const result = await client.getImages(4201, [101]);

    expect(result).toEqual({ performers: [], posters: [] });
    expect(fetchFn).toHaveBeenCalledTimes(1); // fail-fast on 401
    store.close();
  });

  it('handles StageMedia 429 rate limiting and recovers', async () => {
    const store = new PersistentStore(':memory:');
    const config = loadConfig({ STAGEMEDIA_API_KEY: 'sm-key' });
    let calls = 0;
    const fetchFn = vi.fn(async () => {
      calls++;
      if (calls === 1) {
        return new Response('Too Many Requests', { status: 429, headers: { 'retry-after': '1' } });
      }
      return new Response(JSON.stringify(stageMediaFixture), { status: 200 });
    }) as unknown as typeof fetch;

    const http = new RateLimitedHttpClient({
      name: 'stagemedia',
      requestsPerMinute: 60,
      timeoutMs: 5000,
      maxRetries: 2,
      retryBaseDelayMs: 10,
      fetchFn,
      sleepFn: async () => undefined
    });

    const client = new StageMediaClient(config, store, http);
    const result = await client.getImages(4201, [101]);
    expect(result.posters).toHaveLength(2);
    expect(calls).toBe(2);
    store.close();
  });
});

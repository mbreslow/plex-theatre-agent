import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PersistentStore } from '../src/cache/store.js';
import { HttpClientError, RateLimitedHttpClient } from '../src/http/rateLimitedClient.js';

const tempFiles: string[] = [];

afterEach(() => {
  while (tempFiles.length > 0) {
    const f = tempFiles.pop()!;
    fs.rmSync(f, { recursive: true, force: true });
  }
});

function makeJsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers }
  });
}

describe('RateLimitedHttpClient & Reliability', () => {
  it('retries HTTP 429 honoring Retry-After header and succeeds', async () => {
    const sleeps: number[] = [];
    let calls = 0;
    const fetchFn = vi.fn(async () => {
      calls++;
      if (calls === 1) {
        return makeJsonResponse({ error: 'rate limited' }, 429, { 'retry-after': '2' });
      }
      return makeJsonResponse({ ok: true }, 200);
    }) as unknown as typeof fetch;

    const client = new RateLimitedHttpClient({
      name: 'encora',
      requestsPerMinute: 30,
      timeoutMs: 5000,
      maxRetries: 2,
      retryBaseDelayMs: 100,
      fetchFn,
      sleepFn: async (ms) => {
        sleeps.push(ms);
      }
    });

    const result = await client.getJson<{ ok: boolean }>('https://encora.it/api/recording/1');
    expect(result).toEqual({ ok: true });
    expect(calls).toBe(2);
    expect(sleeps[0]).toBe(2000);
  });

  it('retries HTTP 500 with exponential backoff + jitter', async () => {
    const sleeps: number[] = [];
    let calls = 0;
    const fetchFn = vi.fn(async () => {
      calls++;
      if (calls <= 2) return makeJsonResponse({ error: 'server error' }, 500);
      return makeJsonResponse({ recovered: true }, 200);
    }) as unknown as typeof fetch;

    const client = new RateLimitedHttpClient({
      name: 'encora',
      requestsPerMinute: 30,
      timeoutMs: 5000,
      maxRetries: 3,
      retryBaseDelayMs: 100,
      fetchFn,
      sleepFn: async (ms) => {
        sleeps.push(ms);
      },
      randomFn: () => 0.5
    });

    const result = await client.getJson<{ recovered: boolean }>('https://encora.it/api/recording/2');
    expect(result).toEqual({ recovered: true });
    expect(calls).toBe(3);
    expect(sleeps).toEqual([112, 225]);
  });

  it('does NOT retry permanent 401/403/404 errors', async () => {
    const fetchFn = vi.fn(async () => makeJsonResponse({ error: 'unauthorized' }, 401)) as unknown as typeof fetch;

    const client = new RateLimitedHttpClient({
      name: 'encora',
      requestsPerMinute: 30,
      timeoutMs: 5000,
      maxRetries: 3,
      retryBaseDelayMs: 50,
      fetchFn,
      sleepFn: async () => undefined
    });

    await expect(client.getJson('https://encora.it/api/recording/3')).rejects.toThrow(HttpClientError);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('retries request timeout and fails after maxRetries', async () => {
    let calls = 0;
    const fetchFn = vi.fn((_url, init?: RequestInit) => {
      calls++;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('Aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    }) as unknown as typeof fetch;

    const client = new RateLimitedHttpClient({
      name: 'encora',
      requestsPerMinute: 30,
      timeoutMs: 25,
      maxRetries: 1,
      retryBaseDelayMs: 10,
      fetchFn,
      sleepFn: async () => undefined
    });

    await expect(client.getJson('https://encora.it/api/recording/timeout')).rejects.toThrow(/timed out/i);
    expect(calls).toBe(2);
  });

  it('deduplicates concurrent requests with the same dedupeKey', async () => {
    let calls = 0;
    const fetchFn = vi.fn(async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 20));
      return makeJsonResponse({ id: 1118317 });
    }) as unknown as typeof fetch;

    const client = new RateLimitedHttpClient({
      name: 'encora',
      requestsPerMinute: 30,
      timeoutMs: 5000,
      maxRetries: 1,
      retryBaseDelayMs: 10,
      fetchFn
    });

    const results = await Promise.all([
      client.getJson('https://encora.it/api/recording/1118317', { dedupeKey: 'rec:1118317' }),
      client.getJson('https://encora.it/api/recording/1118317', { dedupeKey: 'rec:1118317' }),
      client.getJson('https://encora.it/api/recording/1118317', { dedupeKey: 'rec:1118317' })
    ]);

    expect(calls).toBe(1);
    expect(results).toEqual([{ id: 1118317 }, { id: 1118317 }, { id: 1118317 }]);
  });

  it('queues requests during a large library scan when rate limit is reached', async () => {
    let fakeNow = 1_000_000;
    const sleeps: number[] = [];
    const fetchFn = vi.fn(async () => makeJsonResponse({ ok: true })) as unknown as typeof fetch;

    const client = new RateLimitedHttpClient({
      name: 'encora',
      requestsPerMinute: 3,
      timeoutMs: 5000,
      maxRetries: 0,
      retryBaseDelayMs: 10,
      fetchFn,
      nowFn: () => fakeNow,
      sleepFn: async (ms) => {
        sleeps.push(ms);
        fakeNow += ms;
      }
    });

    await Promise.all(
      Array.from({ length: 7 }, (_, i) => client.getJson(`https://encora.it/api/recording/${i}`))
    );

    expect(fetchFn).toHaveBeenCalledTimes(7);
    // 3 requests allowed per minute -> 7 requests require 2 window waits
    expect(sleeps.length).toBeGreaterThanOrEqual(2);
  });

  it('persists cache and queued jobs across provider restart (SQLite)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'encora-restart-'));
    tempFiles.push(dir);
    const dbPath = path.join(dir, 'provider.db');

    const store1 = new PersistentStore(dbPath);
    store1.setCache('encora:recording:1118317', { show: 'Murder Ballad' }, 3600);
    store1.enqueueJob('subtitle_sync', { recordingId: '1118317' });
    store1.close();

    // Simulate container restart
    const store2 = new PersistentStore(dbPath);
    expect(store2.getCache<{ show: string }>('encora:recording:1118317')).toEqual({
      show: 'Murder Ballad'
    });
    const pending = store2.listPendingJobs('subtitle_sync');
    expect(pending).toHaveLength(1);
    expect(JSON.parse(pending[0].payload)).toEqual({ recordingId: '1118317' });
    store2.close();
  });
});

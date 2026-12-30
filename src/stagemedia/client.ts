import { PersistentStore } from '../cache/store.js';
import { ProviderConfig } from '../config/config.js';
import { ENCORA_USER_AGENT } from '../encora/client.js';
import { RateLimitedHttpClient } from '../http/rateLimitedClient.js';
import { StageMediaPerformer, StageMediaResponse } from './types.js';

const ACTOR_BATCH_SIZE = 50;

export function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export function mergeStageMediaResponses(responses: Partial<StageMediaResponse>[]): StageMediaResponse {
  const merged: StageMediaResponse = {
    performers: [],
    posters: []
  };
  const seenPerformers = new Set<string>();
  const seenPosters = new Set<string>();

  for (const resp of responses) {
    for (const p of resp.performers ?? []) {
      if (p && p.id !== undefined && p.id !== null) {
        const key = String(p.id);
        if (!seenPerformers.has(key)) {
          seenPerformers.add(key);
          merged.performers.push(p);
        }
      }
    }

    for (const poster of resp.posters ?? []) {
      if (typeof poster === 'string' && poster.length > 0 && !seenPosters.has(poster)) {
        seenPosters.add(poster);
        merged.posters.push(poster);
      }
    }
  }

  return merged;
}

export class StageMediaClient {
  private readonly http: RateLimitedHttpClient;

  constructor(
    private readonly config: ProviderConfig,
    private readonly store: PersistentStore,
    httpClient?: RateLimitedHttpClient,
    private readonly logger?: {
      warn: (obj: Record<string, unknown>, msg: string) => void;
      error: (obj: Record<string, unknown>, msg: string) => void;
    }
  ) {
    this.http =
      httpClient ??
      new RateLimitedHttpClient({
        name: 'stagemedia',
        requestsPerMinute: config.stagemediaRateLimit,
        timeoutMs: config.httpTimeoutMs,
        maxRetries: config.maxRetries,
        retryBaseDelayMs: config.retryBaseDelayMs
      });
  }

  /**
   * Fetches show posters and actor headshots from StageMedia.me.
   * Preserves legacy 50-actor batching and graceful empty fallback on failure.
   */
  async getImages(
    showId: number | string | undefined,
    actorIds: Array<number | string>,
    options: { bypassCache?: boolean } = {}
  ): Promise<StageMediaResponse> {
    if (!this.config.stagemediaApiKey) {
      this.logger?.warn({}, 'STAGEMEDIA_API_KEY is not configured; returning empty images');
      return { performers: [], posters: [] };
    }

    if (showId === undefined || showId === null || String(showId).trim() === '') {
      return { performers: [], posters: [] };
    }

    const normalizedShowId = String(showId).trim();
    const uniqueActorIds = Array.from(new Set(actorIds.map((id) => String(id).trim()).filter(Boolean))).sort();
    const cacheKey = `stagemedia:images:${normalizedShowId}:${uniqueActorIds.join(',')}`;

    if (!options.bypassCache) {
      const cached = this.store.getCache<StageMediaResponse>(cacheKey);
      if (cached) return cached;
    }

    const batches = uniqueActorIds.length > 0 ? chunkArray(uniqueActorIds, ACTOR_BATCH_SIZE) : [[]];
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.config.stagemediaApiKey}`,
      'User-Agent': ENCORA_USER_AGENT,
      Accept: 'application/json'
    };

    const responses: Partial<StageMediaResponse>[] = [];
    let anySucceeded = false;

    for (const batch of batches) {
      const actorIdsParam = batch.join(',');
      const url = `${this.config.stagemediaBaseUrl}/images?show_id=${encodeURIComponent(normalizedShowId)}&actor_ids=${encodeURIComponent(actorIdsParam)}`;

      try {
        const resp = await this.http.getJson<Partial<StageMediaResponse>>(url, {
          headers,
          dedupeKey: `stagemedia:${normalizedShowId}:${actorIdsParam}`
        });
        if (resp && typeof resp === 'object') {
          responses.push(resp);
          anySucceeded = true;
        }
      } catch (err) {
        this.logger?.error(
          {
            showId: normalizedShowId,
            batchSize: batch.length,
            error: err instanceof Error ? err.message : String(err)
          },
          'StageMedia API batch failed; continuing gracefully'
        );
      }
    }

    const merged = mergeStageMediaResponses(responses);
    if (anySucceeded) {
      this.store.setCache(cacheKey, merged, this.config.stagemediaCacheTtlSeconds);
    }
    return merged;
  }
}

import { PersistentStore } from '../cache/store.js';
import { ProviderConfig } from '../config/config.js';
import { HttpClientError, RateLimitedHttpClient } from '../http/rateLimitedClient.js';
import { EncoraRecording, EncoraSubtitleEntry } from './types.js';

export const ENCORA_USER_AGENT = 'PlexAgent/0.9';

export class EncoraClient {
  private readonly http: RateLimitedHttpClient;

  constructor(
    private readonly config: ProviderConfig,
    private readonly store: PersistentStore,
    httpClient?: RateLimitedHttpClient
  ) {
    this.http =
      httpClient ??
      new RateLimitedHttpClient({
        name: 'encora',
        requestsPerMinute: config.encoraRateLimit,
        timeoutMs: config.httpTimeoutMs,
        maxRetries: config.maxRetries,
        retryBaseDelayMs: config.retryBaseDelayMs
      });
  }

  private buildHeaders(): Record<string, string> {
    if (!this.config.encoraApiKey) {
      throw new HttpClientError('ENCORA_API_KEY is not configured', 401, false, this.config.encoraBaseUrl);
    }
    return {
      Authorization: `Bearer ${this.config.encoraApiKey}`,
      'User-Agent': ENCORA_USER_AGENT,
      'Accept-Language': 'en-us',
      Accept: 'application/json'
    };
  }

  async getRecording(recordingId: string, options: { bypassCache?: boolean } = {}): Promise<EncoraRecording | null> {
    const cleanId = recordingId.trim();
    const cacheKey = `encora:recording:${cleanId}`;

    if (!options.bypassCache) {
      const cached = this.store.getCache<EncoraRecording>(cacheKey);
      if (cached) return cached;
    }

    const url = `${this.config.encoraBaseUrl}/recording/${encodeURIComponent(cleanId)}`;
    try {
      const data = await this.http.getJson<EncoraRecording>(url, {
        headers: this.buildHeaders(),
        dedupeKey: `encora:recording:${cleanId}`
      });

      if (data && typeof data === 'object') {
        this.store.setCache(cacheKey, data, this.config.cacheTtlSeconds);
        return data;
      }
      return null;
    } catch (err) {
      if (err instanceof HttpClientError && err.statusCode === 404) {
        return null;
      }
      throw err;
    }
  }

  async getSubtitles(recordingId: string): Promise<EncoraSubtitleEntry[]> {
    const cleanId = recordingId.trim();
    const url = `${this.config.encoraBaseUrl}/recording/${encodeURIComponent(cleanId)}/subtitles`;
    try {
      const data = await this.http.getJson<unknown>(url, {
        headers: this.buildHeaders(),
        dedupeKey: `encora:subtitles:${cleanId}`
      });
      if (Array.isArray(data)) {
        return data.filter(
          (entry): entry is EncoraSubtitleEntry =>
            typeof entry === 'object' &&
            entry !== null &&
            typeof (entry as EncoraSubtitleEntry).url === 'string' &&
            typeof (entry as EncoraSubtitleEntry).file_type === 'string' &&
            typeof (entry as EncoraSubtitleEntry).language === 'string'
        );
      }
      return [];
    } catch (err) {
      if (err instanceof HttpClientError && err.statusCode === 404) {
        return [];
      }
      throw err;
    }
  }

  async downloadSubtitleContent(subtitleUrl: string): Promise<Buffer> {
    return this.http.getBuffer(subtitleUrl, {
      headers: this.buildHeaders(),
      dedupeKey: `encora:subfile:${subtitleUrl}`
    });
  }
}

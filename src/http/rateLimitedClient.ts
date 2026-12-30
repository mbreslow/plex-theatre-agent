export class HttpClientError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number | null,
    public readonly retryable: boolean,
    public readonly url: string
  ) {
    super(message);
    this.name = 'HttpClientError';
  }
}

export interface RateLimitedClientOptions {
  name: string;
  requestsPerMinute: number;
  timeoutMs: number;
  maxRetries: number;
  retryBaseDelayMs: number;
  fetchFn?: typeof fetch;
  sleepFn?: (ms: number) => Promise<void>;
  nowFn?: () => number;
  randomFn?: () => number;
  logger?: {
    debug: (obj: Record<string, unknown>, msg: string) => void;
    warn: (obj: Record<string, unknown>, msg: string) => void;
    error: (obj: Record<string, unknown>, msg: string) => void;
  };
}

export interface RequestOptions {
  headers?: Record<string, string>;
  dedupeKey?: string;
  responseType?: 'json' | 'buffer';
}

const PERMANENT_STATUS_CODES = new Set([400, 401, 403, 404, 405, 410, 422]);

export function parseRetryAfterMs(headerValue: string | null, nowMs: number): number | null {
  if (!headerValue) return null;
  const trimmed = headerValue.trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.ceil(seconds * 1000);
  }
  const parsedDate = Date.parse(trimmed);
  if (!Number.isNaN(parsedDate)) {
    return Math.max(0, parsedDate - nowMs);
  }
  return null;
}

export class RateLimitedHttpClient {
  private readonly fetchFn: typeof fetch;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly nowFn: () => number;
  private readonly randomFn: () => number;
  private readonly requestTimestamps: number[] = [];
  private readonly inFlight = new Map<string, Promise<unknown>>();
  private queueChain: Promise<void> = Promise.resolve();
  private pausedUntilMs = 0;

  constructor(private readonly options: RateLimitedClientOptions) {
    this.fetchFn = options.fetchFn ?? fetch;
    this.sleepFn = options.sleepFn ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.randomFn = options.randomFn ?? (() => Math.random());
  }

  async getJson<T>(url: string, reqOptions: Omit<RequestOptions, 'responseType'> = {}): Promise<T> {
    return this.request<T>(url, { ...reqOptions, responseType: 'json' });
  }

  async getBuffer(url: string, reqOptions: Omit<RequestOptions, 'responseType'> = {}): Promise<Buffer> {
    return this.request<Buffer>(url, { ...reqOptions, responseType: 'buffer' });
  }

  private async request<T>(url: string, reqOptions: RequestOptions): Promise<T> {
    const dedupeKey = reqOptions.dedupeKey;
    if (dedupeKey && this.inFlight.has(dedupeKey)) {
      this.options.logger?.debug({ client: this.options.name, dedupeKey }, 'Deduplicating concurrent request');
      return this.inFlight.get(dedupeKey) as Promise<T>;
    }

    const work = this.executeWithRetries<T>(url, reqOptions);
    if (dedupeKey) {
      this.inFlight.set(dedupeKey, work);
      work.then(
        () => {
          this.inFlight.delete(dedupeKey);
        },
        () => {
          this.inFlight.delete(dedupeKey);
        }
      );
    }
    return work;
  }

  private async acquireRateLimitSlot(): Promise<void> {
    const slotPromise = this.queueChain.then(async () => {
      const windowMs = 60_000;
      const limit = Math.max(1, this.options.requestsPerMinute);

      while (true) {
        const now = this.nowFn();

        // Respect any global pause induced by upstream 429 Retry-After
        if (this.pausedUntilMs > now) {
          await this.sleepFn(this.pausedUntilMs - now);
          continue;
        }

        // Prune timestamps older than 60 seconds
        while (this.requestTimestamps.length > 0 && this.requestTimestamps[0] <= now - windowMs) {
          this.requestTimestamps.shift();
        }

        if (this.requestTimestamps.length < limit) {
          this.requestTimestamps.push(this.nowFn());
          return;
        }

        const oldest = this.requestTimestamps[0];
        const waitMs = Math.max(50, oldest + windowMs - now);
        this.options.logger?.debug(
          { client: this.options.name, waitMs, limit },
          'Rate limit reached, queuing request'
        );
        await this.sleepFn(waitMs);
      }
    });

    this.queueChain = slotPromise.catch(() => undefined);
    return slotPromise;
  }

  private computeBackoffMs(attempt: number): number {
    const exponential = this.options.retryBaseDelayMs * Math.pow(2, attempt);
    const jitter = Math.floor(exponential * 0.25 * this.randomFn());
    return exponential + jitter;
  }

  private async executeWithRetries<T>(url: string, reqOptions: RequestOptions): Promise<T> {
    let lastError: HttpClientError | null = null;

    for (let attempt = 0; attempt <= this.options.maxRetries; attempt++) {
      await this.acquireRateLimitSlot();

      const controller = new AbortController();
      const timeoutHandle = setTimeout(() => controller.abort(), this.options.timeoutMs);

      try {
        const response = await this.fetchFn(url, {
          method: 'GET',
          headers: reqOptions.headers,
          signal: controller.signal
        });

        clearTimeout(timeoutHandle);

        if (response.ok) {
          if (reqOptions.responseType === 'buffer') {
            const arrayBuf = await response.arrayBuffer();
            return Buffer.from(arrayBuf) as T;
          }
          return (await response.json()) as T;
        }

        const status = response.status;
        if (PERMANENT_STATUS_CODES.has(status)) {
          throw new HttpClientError(
            `${this.options.name} HTTP ${status} for ${url}`,
            status,
            false,
            url
          );
        }

        if (status === 429) {
          const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'), this.nowFn());
          const delayMs = retryAfterMs ?? this.computeBackoffMs(attempt);
          this.pausedUntilMs = Math.max(this.pausedUntilMs, this.nowFn() + delayMs);
          lastError = new HttpClientError(
            `${this.options.name} rate limited (HTTP 429) for ${url}`,
            429,
            true,
            url
          );

          if (attempt < this.options.maxRetries) {
            this.options.logger?.warn(
              { client: this.options.name, status: 429, attempt: attempt + 1, delayMs },
              'Upstream 429 rate limit; backing off'
            );
            await this.sleepFn(delayMs);
            continue;
          }
          throw lastError;
        }

        // 5xx or other transient status
        lastError = new HttpClientError(
          `${this.options.name} HTTP ${status} for ${url}`,
          status,
          true,
          url
        );

        if (attempt < this.options.maxRetries) {
          const delayMs = this.computeBackoffMs(attempt);
          this.options.logger?.warn(
            { client: this.options.name, status, attempt: attempt + 1, delayMs },
            'Transient HTTP error; retrying'
          );
          await this.sleepFn(delayMs);
          continue;
        }
        throw lastError;
      } catch (err) {
        clearTimeout(timeoutHandle);

        if (err instanceof HttpClientError) {
          if (!err.retryable || attempt >= this.options.maxRetries) {
            throw err;
          }
          lastError = err;
          continue;
        }

        const isAbort = err instanceof Error && err.name === 'AbortError';
        const message = isAbort
          ? `${this.options.name} request timed out after ${this.options.timeoutMs}ms`
          : `${this.options.name} network error: ${err instanceof Error ? err.message : String(err)}`;

        lastError = new HttpClientError(message, null, true, url);

        if (attempt < this.options.maxRetries) {
          const delayMs = this.computeBackoffMs(attempt);
          this.options.logger?.warn(
            { client: this.options.name, attempt: attempt + 1, delayMs, error: message },
            'Transient network/timeout error; retrying'
          );
          await this.sleepFn(delayMs);
          continue;
        }
        throw lastError;
      }
    }

    throw lastError ?? new HttpClientError(`${this.options.name} request failed`, null, false, url);
  }
}

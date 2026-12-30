import fs from 'node:fs';
import path from 'node:path';

export type SubtitleNamingMode = 'plex' | 'legacy';

export interface ProviderConfig {
  // Server
  port: number;
  host: string;
  logLevel: string;
  dataDir: string;

  // API keys (never logged)
  encoraApiKey: string;
  stagemediaApiKey: string;
  plexBaseUrl: string;
  plexToken: string;

  // Upstream URLs (overridable for testing)
  encoraBaseUrl: string;
  stagemediaBaseUrl: string;

  // Rate limiting & timeouts
  encoraRateLimit: number; // requests per minute
  stagemediaRateLimit: number; // requests per minute
  httpTimeoutMs: number;
  maxRetries: number;
  retryBaseDelayMs: number;

  // Cache TTLs (seconds)
  cacheTtlSeconds: number;
  stagemediaCacheTtlSeconds: number;

  // Legacy DefaultPrefs.json equivalents
  titleFormat: string;
  dateReplaceChar: string;
  addMasterAsDirector: boolean;
  createShowCollections: boolean;
  fallbackHeadshotUrl: string;
  dateOffsetDays: number;

  // Media sidecars, NFO fallback & subtitles
  mediaRoots: string[];
  subtitlesEnabled: boolean;
  subtitlesNamingMode: SubtitleNamingMode;
  nfoFallbackEnabled: boolean;
  plexPathPrefix: string;
  localPathPrefix: string;

  // Provider identity
  providerIdentifier: string;
  providerTitle: string;
  providerVersion: string;
}

interface PersistedConfigFile {
  titleFormat?: string;
  dateReplaceChar?: string;
  addMasterAsDirector?: boolean;
  createShowCollections?: boolean;
  fallbackHeadshotUrl?: string;
  dateOffsetDays?: number;
  subtitlesEnabled?: boolean;
  subtitlesNamingMode?: SubtitleNamingMode;
  nfoFallbackEnabled?: boolean;
  encoraRateLimit?: number;
  stagemediaRateLimit?: number;
  cacheTtlSeconds?: number;
  stagemediaCacheTtlSeconds?: number;
}

function parseBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === '') return fallback;
  const normalized = value.trim().toLowerCase();
  if (['true', '1', 'yes', 'on'].includes(normalized)) return true;
  if (['false', '0', 'no', 'off'].includes(normalized)) return false;
  return fallback;
}

function parseNumber(value: string | undefined, fallback: number, min?: number): number {
  if (value === undefined || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  if (min !== undefined && parsed < min) return fallback;
  return parsed;
}

function readOptionalFileKey(filePath: string): string {
  try {
    if (fs.existsSync(filePath)) {
      return fs.readFileSync(filePath, 'utf8').trim();
    }
  } catch {
    // Ignore unreadable optional key file
  }
  return '';
}

function loadPersistedConfig(dataDir: string): PersistedConfigFile {
  const configPath = path.join(dataDir, 'config.json');
  try {
    if (fs.existsSync(configPath)) {
      const raw = fs.readFileSync(configPath, 'utf8');
      return JSON.parse(raw) as PersistedConfigFile;
    }
  } catch {
    // Invalid or unreadable config.json falls back to defaults/env
  }
  return {};
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ProviderConfig {
  const dataDir = env.DATA_DIR || path.resolve(process.cwd(), 'data');
  const fileConfig = loadPersistedConfig(dataDir);

  // Support env var first, then legacy-style key file in DATA_DIR for smooth migration
  const encoraApiKey =
    (env.ENCORA_API_KEY || '').trim() ||
    readOptionalFileKey(path.join(dataDir, 'encora-key.txt'));
  const stagemediaApiKey =
    (env.STAGEMEDIA_API_KEY || '').trim() ||
    readOptionalFileKey(path.join(dataDir, 'stagemedia-key.txt'));

  const namingModeRaw = (
    env.SUBTITLES_NAMING_MODE ||
    fileConfig.subtitlesNamingMode ||
    'plex'
  ).toLowerCase();
  const subtitlesNamingMode: SubtitleNamingMode =
    namingModeRaw === 'legacy' ? 'legacy' : 'plex';

  const mediaRoots = (env.MEDIA_ROOTS || '')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);

  return {
    port: parseNumber(env.PORT, 8090, 1),
    host: env.HOST || '0.0.0.0',
    logLevel: env.LOG_LEVEL || 'info',
    dataDir,

    encoraApiKey,
    stagemediaApiKey,
    plexBaseUrl: (env.PLEX_BASE_URL || '').trim().replace(/\/+$/, ''),
    plexToken: (env.PLEX_TOKEN || '').trim(),

    encoraBaseUrl: (env.ENCORA_BASE_URL || 'https://encora.it/api').replace(/\/+$/, ''),
    stagemediaBaseUrl: (env.STAGEMEDIA_BASE_URL || 'https://stagemedia.me/api').replace(/\/+$/, ''),

    encoraRateLimit: parseNumber(env.ENCORA_RATE_LIMIT, fileConfig.encoraRateLimit ?? 30, 1),
    stagemediaRateLimit: parseNumber(
      env.STAGEMEDIA_RATE_LIMIT,
      fileConfig.stagemediaRateLimit ?? 60,
      1
    ),
    httpTimeoutMs: parseNumber(env.HTTP_TIMEOUT_MS, 30_000, 100),
    maxRetries: parseNumber(env.HTTP_MAX_RETRIES, 3, 0),
    retryBaseDelayMs: parseNumber(env.HTTP_RETRY_BASE_DELAY_MS, 500, 10),

    cacheTtlSeconds: parseNumber(env.CACHE_TTL, fileConfig.cacheTtlSeconds ?? 86_400, 0),
    stagemediaCacheTtlSeconds: parseNumber(
      env.STAGEMEDIA_CACHE_TTL,
      fileConfig.stagemediaCacheTtlSeconds ?? 86_400,
      0
    ),

    titleFormat: env.TITLE_FORMAT ?? fileConfig.titleFormat ?? '{show}',
    dateReplaceChar: env.DATE_REPLACE_CHAR ?? fileConfig.dateReplaceChar ?? 'x',
    addMasterAsDirector: parseBool(
      env.ADD_MASTER_AS_DIRECTOR,
      fileConfig.addMasterAsDirector ?? true
    ),
    createShowCollections: parseBool(
      env.CREATE_SHOW_COLLECTIONS,
      fileConfig.createShowCollections ?? false
    ),
    fallbackHeadshotUrl:
      env.FALLBACK_HEADSHOT_URL ??
      fileConfig.fallbackHeadshotUrl ??
      'https://i.ibb.co/xSHDBZDp/c-Xq-YZEu.png',
    dateOffsetDays: parseNumber(env.DATE_OFFSET_DAYS, fileConfig.dateOffsetDays ?? 0),

    mediaRoots,
    subtitlesEnabled: parseBool(env.SUBTITLES_ENABLED, fileConfig.subtitlesEnabled ?? true),
    subtitlesNamingMode,
    nfoFallbackEnabled: parseBool(
      env.NFO_FALLBACK_ENABLED,
      fileConfig.nfoFallbackEnabled ?? true
    ),
    plexPathPrefix: (env.PLEX_PATH_PREFIX || '').trim(),
    localPathPrefix: (env.LOCAL_PATH_PREFIX || '').trim(),

    providerIdentifier: env.PROVIDER_IDENTIFIER || 'tv.plex.agents.custom.encora',
    providerTitle: env.PROVIDER_TITLE || 'Encora',
    providerVersion: env.PROVIDER_VERSION || '2.0.0'
  };
}

/**
 * Returns a safe copy of config suitable for logging or diagnostic endpoints.
 * All secrets are masked.
 */
export function redactConfig(config: ProviderConfig): Record<string, unknown> {
  return {
    ...config,
    encoraApiKey: config.encoraApiKey ? '[REDACTED]' : '(not set)',
    stagemediaApiKey: config.stagemediaApiKey ? '[REDACTED]' : '(not set)',
    plexToken: config.plexToken ? '[REDACTED]' : '(not set)'
  };
}

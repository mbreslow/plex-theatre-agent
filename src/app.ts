import path from 'node:path';
import Fastify, { FastifyInstance } from 'fastify';
import { PersistentStore } from './cache/store.js';
import { loadConfig, ProviderConfig } from './config/config.js';
import { EncoraClient } from './encora/client.js';
import { MediaIndexer } from './media/indexer.js';
import { registerPlexRoutes } from './plex/routes.js';
import { StageMediaClient } from './stagemedia/client.js';
import { SubtitleDownloader } from './subtitles/downloader.js';

export interface BuildAppOptions {
  config?: ProviderConfig;
  store?: PersistentStore;
  encoraClient?: EncoraClient;
  stageMediaClient?: StageMediaClient;
  logger?: boolean;
}

export interface BuiltApp {
  app: FastifyInstance;
  config: ProviderConfig;
  store: PersistentStore;
  mediaIndexer: MediaIndexer;
  subtitleDownloader: SubtitleDownloader;
}

export function buildApp(options: BuildAppOptions = {}): BuiltApp {
  const config = options.config ?? loadConfig();
  const startedAtMs = Date.now();

  const app = Fastify({
    rewriteUrl(req) {
      return (req.url ?? '/').replace(/\/{2,}/g, '/');
    },
    logger:
      options.logger === false
        ? false
        : {
            level: config.logLevel,
            redact: {
              paths: [
                'req.headers.authorization',
                'req.headers["x-plex-token"]',
                'headers.authorization',
                'encoraApiKey',
                'stagemediaApiKey',
                'plexToken'
              ],
              censor: '[REDACTED]'
            }
          }
  });

  const dbPath = path.join(config.dataDir, 'encora-provider.db');
  const store = options.store ?? new PersistentStore(dbPath);
  const encoraClient = options.encoraClient ?? new EncoraClient(config, store);
  const stageMediaClient =
    options.stageMediaClient ?? new StageMediaClient(config, store, undefined, app.log);
  const mediaIndexer = new MediaIndexer(config, store, app.log);
  const subtitleDownloader = new SubtitleDownloader(
    config,
    store,
    encoraClient,
    mediaIndexer,
    app.log
  );

  registerPlexRoutes(app, {
    config,
    store,
    encoraClient,
    stageMediaClient,
    mediaIndexer,
    subtitleDownloader,
    startedAtMs
  });

  app.addHook('onClose', async () => {
    store.close();
  });

  return { app, config, store, mediaIndexer, subtitleDownloader };
}

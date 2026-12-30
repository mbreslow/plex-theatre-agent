import { buildApp } from './app.js';
import { redactConfig } from './config/config.js';

async function main(): Promise<void> {
  const { app, config, mediaIndexer, subtitleDownloader } = buildApp();

  if (config.mediaRoots.length > 0) {
    mediaIndexer.reindex();
  }

  // Resume any pending subtitle jobs persisted before restart
  void subtitleDownloader.resumePendingJobs();

  const shutdown = async (signal: string): Promise<void> => {
    app.log.info({ signal }, 'Received shutdown signal; closing gracefully');
    try {
      await app.close();
      process.exit(0);
    } catch (err) {
      app.log.error({ err }, 'Error during graceful shutdown');
      process.exit(1);
    }
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  try {
    await app.listen({ port: config.port, host: config.host });
    app.log.info({ config: redactConfig(config) }, 'Encora Plex Metadata Provider listening');
  } catch (err) {
    app.log.error({ err }, 'Failed to start server');
    process.exit(1);
  }
}

void main();

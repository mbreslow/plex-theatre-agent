import { FastifyInstance } from 'fastify';
import { PersistentStore } from '../cache/store.js';
import { ProviderConfig, redactConfig } from '../config/config.js';
import { EncoraClient } from '../encora/client.js';
import { extractEncoraIdFromMatchRequest } from '../encora/identifier.js';
import { hashMediaPath, MediaIndexer } from '../media/indexer.js';
import { parseNfoFile } from '../nfo/parser.js';
import { StageMediaClient } from '../stagemedia/client.js';
import { SubtitleDownloader } from '../subtitles/downloader.js';
import {
  buildStageMediaImages,
  mapEncoraToPlexMetadata,
  mapNfoToPlexMetadata,
  parseRecordingIdFromRatingKey
} from './mapper.js';
import {
  PlexImagesContainerResponse,
  PlexMatchRequest,
  PlexMediaProviderResponse,
  PlexMetadataContainerResponse,
  PlexMetadataItem
} from './types.js';

export interface RouteDependencies {
  config: ProviderConfig;
  store: PersistentStore;
  encoraClient: EncoraClient;
  stageMediaClient: StageMediaClient;
  mediaIndexer: MediaIndexer;
  subtitleDownloader: SubtitleDownloader;
  startedAtMs: number;
}

export function registerPlexRoutes(app: FastifyInstance, deps: RouteDependencies): void {
  const { config, store, encoraClient, stageMediaClient, mediaIndexer, subtitleDownloader } = deps;

  const emptyMetadataResponse = (): PlexMetadataContainerResponse => ({
    MediaContainer: {
      offset: 0,
      totalSize: 0,
      identifier: config.providerIdentifier,
      size: 0,
      Metadata: []
    }
  });

  // 1. Root Provider Manifest (Plex Custom Metadata Provider registration)
  const manifestHandler = async (): Promise<PlexMediaProviderResponse> => ({
    MediaProvider: {
      identifier: config.providerIdentifier,
      title: config.providerTitle,
      version: config.providerVersion,
      Types: [
        {
          type: 1, // Movie
          Scheme: [
            { scheme: config.providerIdentifier },
            { scheme: 'e' },
            { scheme: 'encora' }
          ]
        }
      ],
      Feature: [
        {
          type: 'metadata',
          key: '/library/metadata'
        },
        {
          type: 'match',
          key: '/library/metadata/matches'
        }
      ]
    }
  });

  app.get('/', manifestHandler);
  app.get('/movie', manifestHandler);

  // 2. Health endpoint
  app.get('/health', async () => ({
    status: 'ok',
    provider: config.providerIdentifier,
    version: config.providerVersion,
    uptimeSeconds: Math.floor((Date.now() - deps.startedAtMs) / 1000),
    stats: store.getStats(),
    config: redactConfig(config)
  }));

  // Helper to fetch full Encora + StageMedia metadata for a recording ID
  async function loadEncoraMetadata(
    recordingId: string,
    options: { bypassCache?: boolean; score?: number; triggerSubtitles?: boolean } = {}
  ): Promise<{ item: PlexMetadataItem; stageMedia: Awaited<ReturnType<StageMediaClient['getImages']>> } | null> {
    const recording = await encoraClient.getRecording(recordingId, {
      bypassCache: options.bypassCache
    });
    if (!recording) return null;

    const actorIds = (recording.cast ?? [])
      .map((c) => c.performer?.id)
      .filter((id): id is number | string => id !== undefined && id !== null);

    const stageMedia = await stageMediaClient.getImages(
      recording.metadata?.show_id,
      actorIds,
      { bypassCache: options.bypassCache }
    );

    const item = mapEncoraToPlexMetadata(recordingId, recording, stageMedia, config, {
      score: options.score
    });

    if (options.triggerSubtitles && config.subtitlesEnabled) {
      subtitleDownloader.scheduleBackgroundSync(recordingId);
    }

    return { item, stageMedia };
  }

  // 3. Match Endpoint (POST /library/metadata/matches, plus GET fallback for debugging)
  const handleMatch = async (matchReq: PlexMatchRequest): Promise<PlexMetadataContainerResponse> => {
    // Only Movie (type 1) or unspecified type is supported
    if (matchReq.type !== undefined && Number(matchReq.type) !== 1) {
      app.log.info({ type: matchReq.type }, 'Ignoring unsupported Plex media type');
      return emptyMetadataResponse();
    }

    // Step A: Direct extraction from guid / filename / title / manual numeric ID
    const direct = extractEncoraIdFromMatchRequest(matchReq);
    let encoraId: string | null = direct?.encoraId ?? null;
    let idSource: string = direct?.source ?? 'none';

    // Step B: Fallback to local MEDIA_ROOTS index (.encora-<id> / .encora-id sidecars)
    let matchedMediaRecord = null;
    if (!encoraId && config.mediaRoots.length > 0) {
      matchedMediaRecord =
        mediaIndexer.findByTitle(matchReq.filename) ??
        mediaIndexer.findByTitle(matchReq.title) ??
        mediaIndexer.findByTitle(matchReq.originalTitle);

      if (matchedMediaRecord?.encoraId) {
        encoraId = matchedMediaRecord.encoraId;
        idSource = 'media_index_sidecar';
      }
    }

    if (encoraId) {
      try {
        const result = await loadEncoraMetadata(encoraId, { score: 100 });
        if (result) {
          app.log.info(
            { encoraId, idSource, title: result.item.title },
            'Matched Plex item via Encora'
          );
          return {
            MediaContainer: {
              offset: 0,
              totalSize: 1,
              identifier: config.providerIdentifier,
              size: 1,
              Metadata: [result.item]
            }
          };
        }

        app.log.warn({ encoraId, idSource }, 'Encora recording not found for extracted ID');
        return emptyMetadataResponse();
      } catch (err) {
        app.log.error(
          { encoraId, error: err instanceof Error ? err.message : String(err) },
          'Failed to match item via Encora API'
        );
        return emptyMetadataResponse();
      }
    }

    // Step C: Optional NFO fallback when no Encora ID exists and a local .nfo file is indexed
    if (config.nfoFallbackEnabled && matchedMediaRecord?.nfoPath) {
      const parsedNfo = parseNfoFile(matchedMediaRecord.nfoPath);
      if (parsedNfo) {
        const nfoKey = hashMediaPath(matchedMediaRecord.nfoPath);
        const item = mapNfoToPlexMetadata(nfoKey, parsedNfo, config, { score: 90 });
        app.log.info(
          { nfoPath: matchedMediaRecord.nfoPath, title: item.title },
          'Matched Plex item via NFO fallback'
        );
        return {
          MediaContainer: {
            offset: 0,
            totalSize: 1,
            identifier: config.providerIdentifier,
            size: 1,
            Metadata: [item]
          }
        };
      }
    }

    // Step D: Return empty result so Plex does NOT overwrite local/NFO metadata
    app.log.info(
      { title: matchReq.title, guid: matchReq.guid },
      'No Encora ID or NFO match found; returning empty result to preserve local metadata'
    );
    return emptyMetadataResponse();
  };

  app.post<{ Body: PlexMatchRequest; Querystring: PlexMatchRequest }>(
    '/library/metadata/matches',
    async (request) => {
      const merged: PlexMatchRequest = {
        ...(request.query ?? {}),
        ...(request.body ?? {})
      };
      app.log.info({ matchRequest: merged }, 'Received Plex match request');
      return handleMatch(merged);
    }
  );

  app.get<{ Querystring: PlexMatchRequest }>('/library/metadata/matches', async (request) => {
    return handleMatch(request.query ?? {});
  });

  // 4. Metadata Retrieval Endpoint (GET /library/metadata/:ratingKey)
  app.get<{
    Params: { ratingKey: string };
    Querystring: { refresh?: string };
  }>('/library/metadata/:ratingKey', async (request, reply) => {
    const { ratingKey } = request.params;
    const bypassCache =
      request.query.refresh === '1' ||
      request.query.refresh === 'true' ||
      request.headers['x-plex-refresh'] === '1';

    // Handle NFO-backed ratingKey
    if (ratingKey.startsWith('nfo-')) {
      const hash = ratingKey.slice(4);
      const record = mediaIndexer.findByNfoHash(hash);
      if (record?.nfoPath) {
        const parsed = parseNfoFile(record.nfoPath);
        if (parsed) {
          const item = mapNfoToPlexMetadata(hash, parsed, config);
          return {
            MediaContainer: {
              offset: 0,
              totalSize: 1,
              identifier: config.providerIdentifier,
              size: 1,
              Metadata: [item]
            }
          };
        }
      }
      return reply.code(404).send(emptyMetadataResponse());
    }

    const recordingId = parseRecordingIdFromRatingKey(ratingKey);
    if (!recordingId) {
      return reply.code(404).send(emptyMetadataResponse());
    }

    try {
      const result = await loadEncoraMetadata(recordingId, {
        bypassCache,
        triggerSubtitles: true
      });
      if (!result) {
        return reply.code(404).send(emptyMetadataResponse());
      }

      app.log.info(
        { ratingKey, recordingId, title: result.item.title, bypassCache },
        'Served Plex metadata'
      );

      return {
        MediaContainer: {
          offset: 0,
          totalSize: 1,
          identifier: config.providerIdentifier,
          size: 1,
          Metadata: [result.item]
        }
      };
    } catch (err) {
      app.log.error(
        { ratingKey, recordingId, error: err instanceof Error ? err.message : String(err) },
        'Error retrieving metadata from Encora'
      );
      return reply.code(502).send({ error: 'Upstream metadata provider error' });
    }
  });

  // 5. Images Endpoint (GET /library/metadata/:ratingKey/images)
  app.get<{
    Params: { ratingKey: string };
    Querystring: { refresh?: string };
  }>('/library/metadata/:ratingKey/images', async (request, reply) => {
    const { ratingKey } = request.params;
    const bypassCache = request.query.refresh === '1' || request.query.refresh === 'true';

    const emptyImages: PlexImagesContainerResponse = {
      MediaContainer: {
        offset: 0,
        totalSize: 0,
        identifier: config.providerIdentifier,
        size: 0,
        Image: []
      }
    };

    if (ratingKey.startsWith('nfo-')) {
      const hash = ratingKey.slice(4);
      const record = mediaIndexer.findByNfoHash(hash);
      const parsed = record?.nfoPath ? parseNfoFile(record.nfoPath) : null;
      if (!parsed) return reply.code(404).send(emptyImages);
      const images = parsed.posters.map((url) => ({
        type: 'coverPoster' as const,
        url,
        provider: config.providerIdentifier
      }));
      return {
        MediaContainer: {
          offset: 0,
          totalSize: images.length,
          identifier: config.providerIdentifier,
          size: images.length,
          Image: images
        }
      };
    }

    const recordingId = parseRecordingIdFromRatingKey(ratingKey);
    if (!recordingId) {
      return reply.code(404).send(emptyImages);
    }

    try {
      const recording = await encoraClient.getRecording(recordingId, { bypassCache });
      if (!recording) return reply.code(404).send(emptyImages);

      const stageMedia = await stageMediaClient.getImages(recording.metadata?.show_id, [], {
        bypassCache
      });
      const images = buildStageMediaImages(stageMedia, config.providerIdentifier);

      return {
        MediaContainer: {
          offset: 0,
          totalSize: images.length,
          identifier: config.providerIdentifier,
          size: images.length,
          Image: images
        }
      };
    } catch (err) {
      app.log.error(
        { ratingKey, recordingId, error: err instanceof Error ? err.message : String(err) },
        'Error retrieving images'
      );
      return emptyImages;
    }
  });

  // 6. Operational endpoints (reindex & manual subtitle sync)
  app.post('/admin/reindex', async () => {
    const result = mediaIndexer.reindex();
    return { status: 'ok', ...result };
  });

  app.post<{ Params: { recordingId: string } }>(
    '/admin/subtitles/sync/:recordingId',
    async (request) => {
      const outcome = await subtitleDownloader.syncForRecording(request.params.recordingId);
      return outcome;
    }
  );
}

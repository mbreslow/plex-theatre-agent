import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PersistentStore } from '../cache/store.js';
import { ProviderConfig, SubtitleNamingMode } from '../config/config.js';
import { EncoraClient } from '../encora/client.js';
import { EncoraSubtitleEntry } from '../encora/types.js';
import { MediaIndexer } from '../media/indexer.js';

export interface SubtitleDownloadOutcome {
  recordingId: string;
  attempted: number;
  downloaded: string[];
  skipped: string[];
  errors: Array<{ url: string; error: string }>;
}

const LANGUAGE_MAP: Record<string, string> = {
  english: 'en',
  spanish: 'es',
  french: 'fr',
  german: 'de',
  italian: 'it',
  portuguese: 'pt',
  dutch: 'nl',
  japanese: 'ja',
  korean: 'ko',
  chinese: 'zh',
  russian: 'ru',
  swedish: 'sv',
  polish: 'pl'
};

export function normalizeSubtitleLanguage(language: string, mode: SubtitleNamingMode): string {
  const cleaned = language.trim().replace(/[^a-zA-Z0-9_-]+/g, '');
  if (mode === 'legacy') {
    return cleaned || 'und';
  }
  const lower = cleaned.toLowerCase();
  if (LANGUAGE_MAP[lower]) {
    return LANGUAGE_MAP[lower];
  }
  if (/^[a-z]{2,3}(?:-[a-z]{2})?$/i.test(cleaned)) {
    return lower;
  }
  return lower || 'und';
}

export function buildSubtitleFilePath(
  mediaFilePath: string,
  sub: EncoraSubtitleEntry,
  mode: SubtitleNamingMode
): string {
  const dir = path.dirname(mediaFilePath);
  const ext = path.extname(mediaFilePath);
  const baseName = path.basename(mediaFilePath, ext);
  const subExt = sub.file_type.trim().replace(/^\./, '').toLowerCase() || 'srt';
  const lang = normalizeSubtitleLanguage(sub.language, mode);

  if (mode === 'legacy') {
    return path.join(dir, `${baseName}_${lang}.${subExt}`);
  }

  const forcedSuffix = sub.forced ? '.forced' : '';
  return path.join(dir, `${baseName}.${lang}${forcedSuffix}.${subExt}`);
}

export class SubtitleDownloader {
  constructor(
    private readonly config: ProviderConfig,
    private readonly store: PersistentStore,
    private readonly encoraClient: EncoraClient,
    private readonly mediaIndexer: MediaIndexer,
    private readonly logger?: {
      info: (obj: Record<string, unknown>, msg: string) => void;
      warn: (obj: Record<string, unknown>, msg: string) => void;
      error: (obj: Record<string, unknown>, msg: string) => void;
    }
  ) {}

  async syncForRecording(
    recordingId: string,
    explicitMediaFilePath?: string
  ): Promise<SubtitleDownloadOutcome> {
    const outcome: SubtitleDownloadOutcome = {
      recordingId,
      attempted: 0,
      downloaded: [],
      skipped: [],
      errors: []
    };

    if (!this.config.subtitlesEnabled) {
      return outcome;
    }

    const mediaFilePath =
      explicitMediaFilePath ?? this.mediaIndexer.findByEncoraId(recordingId)?.mediaFile;

    if (!mediaFilePath) {
      this.logger?.warn(
        { recordingId },
        'Skipping subtitle download: media file path not found in MEDIA_ROOTS index'
      );
      return outcome;
    }

    let subtitles: EncoraSubtitleEntry[];
    try {
      subtitles = await this.encoraClient.getSubtitles(recordingId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger?.error({ recordingId, error: msg }, 'Failed to fetch subtitle list from Encora');
      outcome.errors.push({ url: `recording/${recordingId}/subtitles`, error: msg });
      return outcome;
    }

    if (subtitles.length === 0) {
      return outcome;
    }

    for (const sub of subtitles) {
      outcome.attempted++;
      const targetPath = buildSubtitleFilePath(
        mediaFilePath,
        sub,
        this.config.subtitlesNamingMode
      );

      // Avoid repeatedly downloading identical files already recorded and present on disk
      const history = this.store.getSubtitleHistory(recordingId, sub.url, targetPath);
      if (history && fs.existsSync(targetPath)) {
        outcome.skipped.push(targetPath);
        continue;
      }

      try {
        const content = await this.encoraClient.downloadSubtitleContent(sub.url);
        const contentHash = crypto.createHash('sha256').update(content).digest('hex');

        // If file exists on disk with identical hash, just record and skip rewrite
        if (fs.existsSync(targetPath)) {
          const existingHash = crypto
            .createHash('sha256')
            .update(fs.readFileSync(targetPath))
            .digest('hex');
          if (existingHash === contentHash) {
            this.store.recordSubtitleDownload({
              recordingId,
              subtitleUrl: sub.url,
              filePath: targetPath,
              contentHash,
              downloadedAt: Date.now()
            });
            outcome.skipped.push(targetPath);
            continue;
          }
        }

        const dir = path.dirname(targetPath);
        fs.mkdirSync(dir, { recursive: true });
        const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
        fs.writeFileSync(tmpPath, content);
        fs.renameSync(tmpPath, targetPath);

        this.store.recordSubtitleDownload({
          recordingId,
          subtitleUrl: sub.url,
          filePath: targetPath,
          contentHash,
          downloadedAt: Date.now()
        });

        outcome.downloaded.push(targetPath);
        this.logger?.info(
          { recordingId, language: sub.language, targetPath },
          'Downloaded subtitle sidecar'
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.logger?.error(
          { recordingId, url: sub.url, targetPath, error: msg },
          'Failed to download or save subtitle sidecar'
        );
        outcome.errors.push({ url: sub.url, error: msg });
      }
    }

    return outcome;
  }

  /**
   * Queues a subtitle sync in SQLite and processes it asynchronously without blocking Plex metadata responses.
   */
  scheduleBackgroundSync(recordingId: string): void {
    if (!this.config.subtitlesEnabled) return;
    const jobId = this.store.enqueueJob('subtitle_sync', { recordingId });
    void this.processJob(jobId, recordingId);
  }

  /**
   * Resumes any pending subtitle sync jobs persisted across container restarts.
   */
  async resumePendingJobs(): Promise<void> {
    const pending = this.store.listPendingJobs('subtitle_sync');
    for (const job of pending) {
      try {
        const parsed = JSON.parse(job.payload) as { recordingId?: string };
        if (parsed.recordingId) {
          await this.processJob(job.id, parsed.recordingId);
        } else {
          this.store.updateJobStatus(job.id, 'failed', 'Missing recordingId in job payload');
        }
      } catch (err) {
        this.store.updateJobStatus(
          job.id,
          'failed',
          err instanceof Error ? err.message : String(err)
        );
      }
    }
  }

  private async processJob(jobId: number, recordingId: string): Promise<void> {
    try {
      const outcome = await this.syncForRecording(recordingId);
      if (outcome.errors.length > 0) {
        this.store.updateJobStatus(jobId, 'failed', outcome.errors.map((e) => e.error).join('; '));
      } else {
        this.store.updateJobStatus(jobId, 'done');
      }
    } catch (err) {
      this.store.updateJobStatus(
        jobId,
        'failed',
        err instanceof Error ? err.message : String(err)
      );
    }
  }
}

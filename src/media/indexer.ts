import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { MediaIndexRecord, PersistentStore } from '../cache/store.js';
import { ProviderConfig } from '../config/config.js';
import {
  extractEncoraIdFromText,
  findEncoraIdInDirectory,
  normalizeTitleForLookup
} from '../encora/identifier.js';

const VIDEO_EXTENSIONS = new Set([
  '.mp4',
  '.mkv',
  '.avi',
  '.mov',
  '.m4v',
  '.ts',
  '.m2ts',
  '.wmv',
  '.webm',
  '.flv',
  '.mpg',
  '.mpeg'
]);

export function hashMediaPath(mediaPath: string): string {
  return crypto.createHash('sha1').update(mediaPath).digest('hex').slice(0, 16);
}

export class MediaIndexer {
  constructor(
    private readonly config: ProviderConfig,
    private readonly store: PersistentStore,
    private readonly logger?: {
      info: (obj: Record<string, unknown>, msg: string) => void;
      warn: (obj: Record<string, unknown>, msg: string) => void;
    }
  ) {}

  /**
   * Scans all configured MEDIA_ROOTS and updates the SQLite media_index table.
   */
  reindex(): { scannedDirs: number; indexedMovies: number } {
    let scannedDirs = 0;
    let indexedMovies = 0;

    if (this.config.mediaRoots.length === 0) {
      return { scannedDirs: 0, indexedMovies: 0 };
    }

    this.store.clearMediaIndex();
    const now = Date.now();

    const walk = (dir: string, depth: number): void => {
      if (depth > 6) return;
      scannedDirs++;

      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch (err) {
        this.logger?.warn(
          { dir, error: err instanceof Error ? err.message : String(err) },
          'Failed to read media directory'
        );
        return;
      }

      const files = entries.filter((e) => e.isFile()).map((e) => e.name);
      const videoFile = files.find((f) => VIDEO_EXTENSIONS.has(path.extname(f).toLowerCase()));

      if (videoFile) {
        const mediaFile = path.join(dir, videoFile);
        const folderName = path.basename(dir);
        const videoBase = path.basename(videoFile, path.extname(videoFile));

        const encoraId =
          extractEncoraIdFromText(folderName) ??
          extractEncoraIdFromText(videoFile) ??
          findEncoraIdInDirectory(dir)?.encoraId ??
          null;

        const matchingNfo =
          files.find((f) => f.toLowerCase() === `${videoBase.toLowerCase()}.nfo`) ??
          files.find((f) => f.toLowerCase() === 'movie.nfo') ??
          files.find((f) => f.toLowerCase().endsWith('.nfo'));

        const nfoPath = matchingNfo ? path.join(dir, matchingNfo) : null;
        const normalizedTitle = normalizeTitleForLookup(folderName) || normalizeTitleForLookup(videoBase);

        this.store.upsertMediaIndex({
          mediaDir: dir,
          mediaFile,
          folderName,
          normalizedTitle,
          encoraId,
          nfoPath,
          updatedAt: now
        });
        indexedMovies++;
      }

      for (const entry of entries) {
        if (entry.isDirectory() && !entry.name.startsWith('.')) {
          walk(path.join(dir, entry.name), depth + 1);
        }
      }
    };

    for (const root of this.config.mediaRoots) {
      if (fs.existsSync(root)) {
        walk(root, 0);
      } else {
        this.logger?.warn({ root }, 'Configured MEDIA_ROOTS path does not exist');
      }
    }

    this.logger?.info({ scannedDirs, indexedMovies }, 'Completed media directory scan');
    return { scannedDirs, indexedMovies };
  }

  findByTitle(title: string | undefined): MediaIndexRecord | null {
    if (!title) return null;
    const normalized = normalizeTitleForLookup(title);
    if (!normalized) return null;

    const exact = this.store.findMediaByNormalizedTitle(normalized);
    if (exact.length > 0) return exact[0];

    // Fallback: check if video basename matches normalized title
    const all = this.store.listAllMediaIndex();
    for (const rec of all) {
      const base = path.basename(rec.mediaFile, path.extname(rec.mediaFile));
      if (normalizeTitleForLookup(base) === normalized) {
        return rec;
      }
    }
    return null;
  }

  findByEncoraId(encoraId: string): MediaIndexRecord | null {
    return this.store.findMediaByEncoraId(encoraId);
  }

  findByNfoHash(hash: string): MediaIndexRecord | null {
    const all = this.store.listAllMediaIndex();
    for (const rec of all) {
      if (rec.nfoPath && hashMediaPath(rec.nfoPath) === hash) {
        return rec;
      }
    }
    return null;
  }

  /**
   * Translates a Plex server media path to a local container path using configured prefixes.
   */
  mapPlexPathToLocal(plexPath: string): string {
    if (
      this.config.plexPathPrefix &&
      this.config.localPathPrefix &&
      plexPath.startsWith(this.config.plexPathPrefix)
    ) {
      return this.config.localPathPrefix + plexPath.slice(this.config.plexPathPrefix.length);
    }
    return plexPath;
  }
}

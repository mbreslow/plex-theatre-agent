import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

export interface MediaIndexRecord {
  mediaDir: string;
  mediaFile: string;
  folderName: string;
  normalizedTitle: string;
  encoraId: string | null;
  nfoPath: string | null;
  updatedAt: number;
}

export interface SubtitleHistoryRecord {
  recordingId: string;
  subtitleUrl: string;
  filePath: string;
  contentHash: string;
  downloadedAt: number;
}

export interface QueuedJobRecord {
  id: number;
  jobType: string;
  payload: string;
  status: 'pending' | 'processing' | 'done' | 'failed';
  attempts: number;
  lastError: string | null;
  createdAt: number;
  updatedAt: number;
}

export class PersistentStore {
  private readonly db: Database.Database;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('busy_timeout = 5000');
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS api_cache (
        cache_key TEXT PRIMARY KEY,
        payload TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_api_cache_expires ON api_cache(expires_at);

      CREATE TABLE IF NOT EXISTS subtitle_history (
        recording_id TEXT NOT NULL,
        subtitle_url TEXT NOT NULL,
        file_path TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        downloaded_at INTEGER NOT NULL,
        PRIMARY KEY (recording_id, subtitle_url, file_path)
      );

      CREATE TABLE IF NOT EXISTS media_index (
        media_dir TEXT PRIMARY KEY,
        media_file TEXT NOT NULL,
        folder_name TEXT NOT NULL,
        normalized_title TEXT NOT NULL,
        encora_id TEXT,
        nfo_path TEXT,
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_media_index_encora_id ON media_index(encora_id);
      CREATE INDEX IF NOT EXISTS idx_media_index_normalized ON media_index(normalized_title);

      CREATE TABLE IF NOT EXISTS queued_jobs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        job_type TEXT NOT NULL,
        payload TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
  }

  getCache<T>(key: string, nowMs = Date.now()): T | null {
    const row = this.db
      .prepare('SELECT payload, expires_at FROM api_cache WHERE cache_key = ?')
      .get(key) as { payload: string; expires_at: number } | undefined;

    if (!row) return null;
    if (row.expires_at <= nowMs) {
      this.db.prepare('DELETE FROM api_cache WHERE cache_key = ?').run(key);
      return null;
    }

    try {
      return JSON.parse(row.payload) as T;
    } catch {
      return null;
    }
  }

  setCache<T>(key: string, value: T, ttlSeconds: number, nowMs = Date.now()): void {
    if (ttlSeconds <= 0) return;
    const expiresAt = nowMs + ttlSeconds * 1000;
    this.db
      .prepare(
        `INSERT INTO api_cache (cache_key, payload, expires_at, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(cache_key) DO UPDATE SET
           payload = excluded.payload,
           expires_at = excluded.expires_at,
           updated_at = excluded.updated_at`
      )
      .run(key, JSON.stringify(value), expiresAt, nowMs);
  }

  deleteCache(key: string): void {
    this.db.prepare('DELETE FROM api_cache WHERE cache_key = ?').run(key);
  }

  pruneExpiredCache(nowMs = Date.now()): number {
    const result = this.db
      .prepare('DELETE FROM api_cache WHERE expires_at <= ?')
      .run(nowMs);
    return result.changes;
  }

  getSubtitleHistory(
    recordingId: string,
    subtitleUrl: string,
    filePath: string
  ): SubtitleHistoryRecord | null {
    const row = this.db
      .prepare(
        `SELECT recording_id, subtitle_url, file_path, content_hash, downloaded_at
         FROM subtitle_history
         WHERE recording_id = ? AND subtitle_url = ? AND file_path = ?`
      )
      .get(recordingId, subtitleUrl, filePath) as
      | {
          recording_id: string;
          subtitle_url: string;
          file_path: string;
          content_hash: string;
          downloaded_at: number;
        }
      | undefined;

    if (!row) return null;
    return {
      recordingId: row.recording_id,
      subtitleUrl: row.subtitle_url,
      filePath: row.file_path,
      contentHash: row.content_hash,
      downloadedAt: row.downloaded_at
    };
  }

  recordSubtitleDownload(record: SubtitleHistoryRecord): void {
    this.db
      .prepare(
        `INSERT INTO subtitle_history (recording_id, subtitle_url, file_path, content_hash, downloaded_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(recording_id, subtitle_url, file_path) DO UPDATE SET
           content_hash = excluded.content_hash,
           downloaded_at = excluded.downloaded_at`
      )
      .run(
        record.recordingId,
        record.subtitleUrl,
        record.filePath,
        record.contentHash,
        record.downloadedAt
      );
  }

  upsertMediaIndex(record: MediaIndexRecord): void {
    this.db
      .prepare(
        `INSERT INTO media_index (media_dir, media_file, folder_name, normalized_title, encora_id, nfo_path, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(media_dir) DO UPDATE SET
           media_file = excluded.media_file,
           folder_name = excluded.folder_name,
           normalized_title = excluded.normalized_title,
           encora_id = excluded.encora_id,
           nfo_path = excluded.nfo_path,
           updated_at = excluded.updated_at`
      )
      .run(
        record.mediaDir,
        record.mediaFile,
        record.folderName,
        record.normalizedTitle,
        record.encoraId,
        record.nfoPath,
        record.updatedAt
      );
  }

  clearMediaIndex(): void {
    this.db.prepare('DELETE FROM media_index').run();
  }

  findMediaByEncoraId(encoraId: string): MediaIndexRecord | null {
    const row = this.db
      .prepare(
        `SELECT media_dir, media_file, folder_name, normalized_title, encora_id, nfo_path, updated_at
         FROM media_index WHERE encora_id = ? LIMIT 1`
      )
      .get(encoraId) as Record<string, unknown> | undefined;
    return row ? this.mapMediaRow(row) : null;
  }

  findMediaByNormalizedTitle(normalizedTitle: string): MediaIndexRecord[] {
    const rows = this.db
      .prepare(
        `SELECT media_dir, media_file, folder_name, normalized_title, encora_id, nfo_path, updated_at
         FROM media_index WHERE normalized_title = ?`
      )
      .all(normalizedTitle) as Record<string, unknown>[];
    return rows.map((r) => this.mapMediaRow(r));
  }

  listAllMediaIndex(): MediaIndexRecord[] {
    const rows = this.db
      .prepare(
        `SELECT media_dir, media_file, folder_name, normalized_title, encora_id, nfo_path, updated_at
         FROM media_index`
      )
      .all() as Record<string, unknown>[];
    return rows.map((r) => this.mapMediaRow(r));
  }

  enqueueJob(jobType: string, payload: unknown, nowMs = Date.now()): number {
    const result = this.db
      .prepare(
        `INSERT INTO queued_jobs (job_type, payload, status, attempts, created_at, updated_at)
         VALUES (?, ?, 'pending', 0, ?, ?)`
      )
      .run(jobType, JSON.stringify(payload), nowMs, nowMs);
    return Number(result.lastInsertRowid);
  }

  listPendingJobs(jobType?: string): QueuedJobRecord[] {
    const rows = (
      jobType
        ? this.db
            .prepare(
              `SELECT id, job_type, payload, status, attempts, last_error, created_at, updated_at
               FROM queued_jobs WHERE status = 'pending' AND job_type = ? ORDER BY id ASC`
            )
            .all(jobType)
        : this.db
            .prepare(
              `SELECT id, job_type, payload, status, attempts, last_error, created_at, updated_at
               FROM queued_jobs WHERE status = 'pending' ORDER BY id ASC`
            )
            .all()
    ) as Record<string, unknown>[];

    return rows.map((r) => ({
      id: Number(r.id),
      jobType: String(r.job_type),
      payload: String(r.payload),
      status: r.status as QueuedJobRecord['status'],
      attempts: Number(r.attempts),
      lastError: r.last_error ? String(r.last_error) : null,
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at)
    }));
  }

  updateJobStatus(
    id: number,
    status: QueuedJobRecord['status'],
    lastError?: string | null,
    nowMs = Date.now()
  ): void {
    this.db
      .prepare(
        `UPDATE queued_jobs
         SET status = ?, attempts = attempts + 1, last_error = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(status, lastError ?? null, nowMs, id);
  }

  getStats(): { cacheEntries: number; mediaEntries: number; subtitleRecords: number; pendingJobs: number } {
    const cacheEntries = (
      this.db.prepare('SELECT COUNT(*) as c FROM api_cache').get() as { c: number }
    ).c;
    const mediaEntries = (
      this.db.prepare('SELECT COUNT(*) as c FROM media_index').get() as { c: number }
    ).c;
    const subtitleRecords = (
      this.db.prepare('SELECT COUNT(*) as c FROM subtitle_history').get() as { c: number }
    ).c;
    const pendingJobs = (
      this.db
        .prepare("SELECT COUNT(*) as c FROM queued_jobs WHERE status = 'pending'")
        .get() as { c: number }
    ).c;
    return { cacheEntries, mediaEntries, subtitleRecords, pendingJobs };
  }

  close(): void {
    this.db.close();
  }

  private mapMediaRow(row: Record<string, unknown>): MediaIndexRecord {
    return {
      mediaDir: String(row.media_dir),
      mediaFile: String(row.media_file),
      folderName: String(row.folder_name),
      normalizedTitle: String(row.normalized_title),
      encoraId: row.encora_id ? String(row.encora_id) : null,
      nfoPath: row.nfo_path ? String(row.nfo_path) : null,
      updatedAt: Number(row.updated_at)
    };
  }
}

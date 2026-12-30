import fs from 'node:fs';
import path from 'node:path';

export interface ExtractionResult {
  encoraId: string;
  source: 'guid' | 'text' | 'manual_numeric' | 'sidecar_filename' | 'sidecar_content';
}

// Matches `{e-1118317}`, `e-1118317`, `[e-1118317]`, etc. (preserving legacy `r'e-(\d+)'`)
const TEXT_ENCORA_ID_REGEX = /\be-(\d+)\b|\{e-(\d+)\}|e-(\d+)/i;

// Matches Plex GUID formats:
// - `e://1118317`
// - `encora://1118317`
// - `tv.plex.agents.custom.encora://movie/1118317`
// - `com.plexapp.agents.encora://encora|1118317|Folder`
const GUID_ENCORA_PATTERNS = [
  /^e:\/\/(\d+)/i,
  /^encora:\/\/(?:movie\/)?(\d+)/i,
  /^tv\.plex\.agents\.custom\.[^:]+:\/\/movie\/(?:encora-)?(\d+)/i,
  /^com\.plexapp\.agents\.encora:\/\/encora\|(\d+)\|/i
];

// Sidecar file `.encora-1118317`
const SIDECAR_FILE_REGEX = /^\.encora-(\d+)$/;

/**
 * Normalizes a folder/file/title string for matching against the local media index.
 */
export function normalizeTitleForLookup(input: string): string {
  return input
    .toLowerCase()
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\(\d{4}\)/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Extracts an Encora recording ID from a Plex GUID string.
 */
export function extractEncoraIdFromGuid(guid: string | null | undefined): string | null {
  if (!guid || typeof guid !== 'string') return null;
  const trimmed = guid.trim();
  for (const regex of GUID_ENCORA_PATTERNS) {
    const match = trimmed.match(regex);
    if (match?.[1]) {
      return match[1];
    }
  }
  return null;
}

/**
 * Extracts an Encora recording ID from a filename, folder path, or title string.
 * Preserves legacy `e-(\d+)` pattern (e.g., `Murder Ballad {e-1118317}`).
 */
export function extractEncoraIdFromText(text: string | null | undefined): string | null {
  if (!text || typeof text !== 'string') return null;
  const match = text.match(TEXT_ENCORA_ID_REGEX);
  const id = match?.[1] ?? match?.[2] ?? match?.[3];
  return id ?? null;
}

/**
 * Scans a directory for `.encora-<id>` or `.encora-id` sidecar files.
 * Preserves exact legacy `find_encora_id_file()` behavior.
 */
export function findEncoraIdInDirectory(directory: string): ExtractionResult | null {
  if (!directory) return null;
  try {
    const entries = fs.readdirSync(directory);
    for (const filename of entries) {
      const match = filename.match(SIDECAR_FILE_REGEX);
      if (match?.[1]) {
        return { encoraId: match[1], source: 'sidecar_filename' };
      }
    }

    const encoraIdFile = path.join(directory, '.encora-id');
    if (fs.existsSync(encoraIdFile) && fs.statSync(encoraIdFile).isFile()) {
      const content = fs.readFileSync(encoraIdFile, 'utf8').trim();
      const digits = content.match(/^(\d+)$/)?.[1] ?? extractEncoraIdFromText(content);
      if (digits) {
        return { encoraId: digits, source: 'sidecar_content' };
      }
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Extracts an Encora recording ID from a Plex match request payload.
 */
export function extractEncoraIdFromMatchRequest(req: {
  guid?: string;
  title?: string;
  originalTitle?: string;
  filename?: string;
  parentTitle?: string;
  manual?: number | boolean;
}): ExtractionResult | null {
  const fromGuid = extractEncoraIdFromGuid(req.guid);
  if (fromGuid) {
    return { encoraId: fromGuid, source: 'guid' };
  }

  for (const field of [req.filename, req.title, req.originalTitle, req.parentTitle]) {
    const fromText = extractEncoraIdFromText(field);
    if (fromText) {
      return { encoraId: fromText, source: 'text' };
    }
  }

  // If user manually typed a pure numeric Encora ID in Fix Match
  const isManual = req.manual === 1 || req.manual === true;
  if (isManual && req.title && /^\s*\d{3,10}\s*$/.test(req.title)) {
    return { encoraId: req.title.trim(), source: 'manual_numeric' };
  }

  return null;
}

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  extractEncoraIdFromGuid,
  extractEncoraIdFromMatchRequest,
  extractEncoraIdFromText,
  findEncoraIdInDirectory
} from '../src/encora/identifier.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'encora-id-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Encora ID Identification', () => {
  it('extracts Encora ID from filename with curly braces {e-1118317}', () => {
    expect(extractEncoraIdFromText('Murder Ballad {e-1118317}')).toBe('1118317');
    expect(extractEncoraIdFromText('Murder Ballad (2024) {e-1118317}.mkv')).toBe('1118317');
  });

  it('extracts Encora ID from plain folder or bracketed text', () => {
    expect(extractEncoraIdFromText('/media/theater/Hadestown [e-987654]/video.mp4')).toBe('987654');
    expect(extractEncoraIdFromText('Waitress e-554433')).toBe('554433');
  });

  it('extracts Encora ID from Plex GUID formats', () => {
    expect(extractEncoraIdFromGuid('e://1118317')).toBe('1118317');
    expect(extractEncoraIdFromGuid('encora://1118317')).toBe('1118317');
    expect(extractEncoraIdFromGuid('tv.plex.agents.custom.encora://movie/encora-1118317')).toBe('1118317');
    expect(extractEncoraIdFromGuid('com.plexapp.agents.encora://encora|1118317|Murder Ballad')).toBe('1118317');
  });

  it('returns null for missing or invalid Encora IDs', () => {
    expect(extractEncoraIdFromText('Murder Ballad (2024)')).toBeNull();
    expect(extractEncoraIdFromText('Murder Ballad {e-abc}')).toBeNull();
    expect(extractEncoraIdFromGuid('tmdb://12345')).toBeNull();
    expect(extractEncoraIdFromMatchRequest({ title: 'Random Show', year: 2024 })).toBeNull();
  });

  it('extracts Encora ID from .encora-<id> sidecar file', () => {
    const dir = makeTempDir();
    fs.writeFileSync(path.join(dir, '.encora-1118317'), '');
    const result = findEncoraIdInDirectory(dir);
    expect(result).toEqual({ encoraId: '1118317', source: 'sidecar_filename' });
  });

  it('extracts Encora ID from .encora-id sidecar content file', () => {
    const dir = makeTempDir();
    fs.writeFileSync(path.join(dir, '.encora-id'), '  2233445\n');
    const result = findEncoraIdInDirectory(dir);
    expect(result).toEqual({ encoraId: '2233445', source: 'sidecar_content' });
  });

  it('supports manual numeric search in Fix Match', () => {
    const res = extractEncoraIdFromMatchRequest({ title: '1118317', manual: 1 });
    expect(res).toEqual({ encoraId: '1118317', source: 'manual_numeric' });

    // Non-manual numeric title should not blindly match
    expect(extractEncoraIdFromMatchRequest({ title: '1984', manual: 0 })).toBeNull();
  });
});

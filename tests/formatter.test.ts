import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  cleanHtmlDescription,
  computeContentRating,
  formatDate,
  formatTitle,
  mergeAndSortCast
} from '../src/encora/formatter.js';
import { EncoraRecording } from '../src/encora/types.js';

const recordingFixture: EncoraRecording = JSON.parse(
  fs.readFileSync(path.resolve('tests/fixtures/encora-recording.json'), 'utf8')
);

describe('Encora Formatter Parity', () => {
  it('formats complete dates with variant and no leading zero on day', () => {
    const dates = formatDate(recordingFixture.date, 'x');
    expect(dates).toEqual({
      fullDate: 'December 5, 2024 (2)',
      iso: '2024-12-05 (2)',
      usa: '12-05-2024 (2)',
      numeric: '05-12-2024 (2)'
    });
  });

  it('handles incomplete dates (missing day only) with configurable replacement char', () => {
    const dates = formatDate(
      { full_date: '2024-11-00', day_known: false, month_known: true, date_variant: '1' },
      '##'
    );
    // Only the first character is used, doubled
    expect(dates).toEqual({
      fullDate: 'November, 2024 (1)',
      iso: '2024-11-## (1)',
      usa: '11-##-2024 (1)',
      numeric: '##-11-2024 (1)'
    });
  });

  it('handles incomplete dates (missing day and month)', () => {
    const dates = formatDate(
      { full_date: '2024-00-00', day_known: false, month_known: false, date_variant: null },
      'x'
    );
    expect(dates).toEqual({
      fullDate: '2024',
      iso: '2024-xx-xx',
      usa: 'xx-xx-2024',
      numeric: 'xx-xx-2024'
    });
  });

  it('substitutes all 7 title variables and strips Part suffixes', () => {
    const template = '{show} | {tour} | {master} | {date} | {date_iso} | {date_usa} | {date_numeric}';
    const formatted = formatTitle(template, recordingFixture, 'x');
    expect(formatted).toBe(
      'Murder Ballad | Off-Broadway | StarCuffedJeans | December 5, 2024 (2) | 2024-12-05 (2) | 12-05-2024 (2) | 05-12-2024 (2)'
    );
  });

  it('cleans HTML descriptions identically to legacy plugin', () => {
    const cleaned = cleanHtmlDescription(recordingFixture.metadata?.show_description);
    expect(cleaned).toBe('A love triangle gone wrong in New York City.\nSara & Tom\'s story "reignites".');
  });

  it('computes NFT content rating for nft_forever and future nft_date', () => {
    const now = Date.parse('2026-01-01T00:00:00Z');
    expect(computeContentRating({ nft_forever: true, nft_date: null }, now)).toBe('NFT');
    expect(computeContentRating({ nft_forever: false, nft_date: '2099-01-01T00:00:00.000000Z' }, now)).toBe('NFT');
    expect(computeContentRating({ nft_forever: false, nft_date: '2020-01-01T00:00:00.000000Z' }, now)).toBeUndefined();
  });

  it('merges duplicate performers across roles and sorts by earliest character order', () => {
    const merged = mergeAndSortCast(recordingFixture.cast);
    expect(merged.map((m) => m.performer.name)).toEqual([
      'Caissie Levy',
      'Will Swenson',
      'Rebecca Naomi Jones'
    ]);
    expect(merged[1].characters.map((c) => c.name)).toEqual(['Tom', 'Bartender']);
  });
});

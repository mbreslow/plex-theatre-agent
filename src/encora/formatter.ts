import {
  EncoraCastMember,
  EncoraCastStatus,
  EncoraCharacter,
  EncoraDateInfo,
  EncoraNftInfo,
  EncoraPerformer,
  EncoraRecording
} from './types.js';

const MONTH_NAMES = [
  '',
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December'
];

const PART_SUFFIXES = [
  ' - Part One',
  ' - Part 1',
  ' - Part I',
  ' - Part Two',
  ' - Part 2',
  ' - Part II'
];

export const DEFAULT_MISSING_DESCRIPTION =
  'Not provided. Edit the show on Encora to populate this!';

export interface FormattedDates {
  fullDate: string;
  iso: string;
  usa: string;
  numeric: string;
}

export interface MergedPerformerEntry {
  performer: EncoraPerformer;
  characters: EncoraCharacter[];
  statuses: EncoraCastStatus[];
}

export function getMonthName(month: number): string {
  if (month >= 1 && month <= 12) {
    return MONTH_NAMES[month];
  }
  return '';
}

/**
 * Exact parity with legacy format_date() in Contents/Code/__init__.py.
 */
export function formatDate(
  dateInfo: EncoraDateInfo | null | undefined,
  dateReplaceChar = 'x'
): FormattedDates {
  const rawChar = dateReplaceChar && dateReplaceChar.length > 0 ? dateReplaceChar[0] : 'x';
  const replacePair = rawChar + rawChar;

  const fullDateRaw = dateInfo?.full_date ?? '';
  let fullDate = '';
  let isoDate = '';
  let usaDate = '';
  let numericDate = '';

  if (fullDateRaw.length >= 4) {
    const year = fullDateRaw.slice(0, 4);
    const monthStr = fullDateRaw.length >= 7 ? fullDateRaw.slice(5, 7) : '';
    const dayStr = fullDateRaw.length >= 10 ? fullDateRaw.slice(8, 10) : '';

    if (dateInfo?.day_known === false) {
      if (dateInfo?.month_known === false) {
        fullDate = year;
        isoDate = `${year}-${replacePair}-${replacePair}`;
        usaDate = `${replacePair}-${replacePair}-${year}`;
        numericDate = `${replacePair}-${replacePair}-${year}`;
      } else {
        const monthNum = parseInt(monthStr, 10);
        const mName = getMonthName(monthNum);
        fullDate = mName ? `${mName}, ${year}` : year;
        isoDate = `${year}-${monthStr}-${replacePair}`;
        usaDate = `${monthStr}-${replacePair}-${year}`;
        numericDate = `${replacePair}-${monthStr}-${year}`;
      }
    } else if (/^\d{4}-\d{2}-\d{2}$/.test(fullDateRaw)) {
      const monthNum = parseInt(monthStr, 10);
      const dayNum = parseInt(dayStr, 10);
      const mName = getMonthName(monthNum);
      if (mName && dayNum >= 1 && dayNum <= 31) {
        fullDate = `${mName} ${dayNum}, ${year}`;
        isoDate = fullDateRaw;
        usaDate = `${monthStr}-${dayStr}-${year}`;
        numericDate = `${dayStr}-${monthStr}-${year}`;
      }
    }
  }

  const variantValue = dateInfo?.date_variant;
  const variant =
    variantValue !== undefined && variantValue !== null && String(variantValue).trim() !== ''
      ? ` (${String(variantValue).trim()})`
      : '';

  return {
    fullDate: fullDate + variant,
    iso: isoDate + variant,
    usa: usaDate + variant,
    numeric: numericDate + variant
  };
}

/**
 * Exact parity with legacy format_title() in Contents/Code/__init__.py.
 */
export function formatTitle(
  template: string,
  recording: EncoraRecording,
  dateReplaceChar = 'x'
): string {
  const formattedDate = formatDate(recording.date, dateReplaceChar);
  let title = template || '{show}';

  title = title.replaceAll('{show}', recording.show ?? '');
  title = title.replaceAll('{tour}', recording.tour ?? '');
  title = title.replaceAll('{date}', formattedDate.fullDate);
  title = title.replaceAll('{date_iso}', formattedDate.iso);
  title = title.replaceAll('{date_usa}', formattedDate.usa);
  title = title.replaceAll('{date_numeric}', formattedDate.numeric);
  title = title.replaceAll('{master}', recording.master ?? '');

  for (const suffix of PART_SUFFIXES) {
    title = title.replaceAll(suffix, '');
  }

  return title.trim();
}

/**
 * Exact parity with legacy clean_html_description() in Contents/Code/__init__.py.
 */
export function cleanHtmlDescription(html: string | null | undefined): string {
  if (typeof html !== 'string' || html.length === 0) {
    return '';
  }
  return html
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replaceAll('&#039;', "'")
    .replaceAll('&quot;', '"')
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .trim();
}

/**
 * Parses ISO 8601 UTC nft_date and computes 'NFT' content rating matching legacy logic.
 */
export function computeContentRating(
  nft: EncoraNftInfo | null | undefined,
  nowUtcMs = Date.now()
): string | undefined {
  if (!nft) return undefined;
  if (nft.nft_forever === true) {
    return 'NFT';
  }
  if (nft.nft_date && typeof nft.nft_date === 'string') {
    const parsed = Date.parse(nft.nft_date);
    if (!Number.isNaN(parsed) && parsed > nowUtcMs) {
      return 'NFT';
    }
  }
  return undefined;
}

/**
 * Parses YYYY-MM-DD with optional day offset (legacy used +1 day for Python 2 Plex UTC bug; default 0).
 */
export function parseOriginallyAvailableAt(
  fullDate: string | null | undefined,
  dateOffsetDays = 0
): { isoDate: string; year: number } | null {
  if (!fullDate || !/^\d{4}-\d{2}-\d{2}$/.test(fullDate)) {
    const yearMatch = fullDate?.match(/^(\d{4})/);
    if (yearMatch) {
      return { isoDate: `${yearMatch[1]}-01-01`, year: parseInt(yearMatch[1], 10) };
    }
    return null;
  }

  const [y, m, d] = fullDate.split('-').map((n) => parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (Number.isNaN(dt.getTime())) return null;

  if (dateOffsetDays !== 0) {
    dt.setUTCDate(dt.getUTCDate() + dateOffsetDays);
  }

  const isoDate = dt.toISOString().slice(0, 10);
  return { isoDate, year: y };
}

/**
 * Exact parity with legacy merge_cast_by_performer() and sorting in Contents/Code/__init__.py.
 */
export function mergeAndSortCast(cast: EncoraCastMember[] | null | undefined): MergedPerformerEntry[] {
  if (!Array.isArray(cast) || cast.length === 0) return [];

  const merged = new Map<string, MergedPerformerEntry>();

  for (const member of cast) {
    const performer = member?.performer;
    if (!performer || performer.id === undefined || performer.id === null) {
      continue;
    }

    const pid = String(performer.id);
    let entry = merged.get(pid);
    if (!entry) {
      entry = {
        performer,
        characters: [],
        statuses: []
      };
      merged.set(pid, entry);
    }

    if (member.character && member.character.name) {
      entry.characters.push(member.character);
    }
    if (member.status) {
      entry.statuses.push(member.status);
    }
  }

  const entries = Array.from(merged.values());

  // Sort characters within each performer by order (default 999)
  for (const entry of entries) {
    entry.characters.sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
  }

  // Sort performers by their earliest character appearance (default 999)
  entries.sort((a, b) => {
    const minA = a.characters.length > 0 ? Math.min(...a.characters.map((c) => c.order ?? 999)) : 999;
    const minB = b.characters.length > 0 ? Math.min(...b.characters.map((c) => c.order ?? 999)) : 999;
    return minA - minB;
  });

  return entries;
}

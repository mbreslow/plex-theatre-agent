import fs from 'node:fs';
import { XMLParser } from 'fast-xml-parser';

export interface ParsedNfoActor {
  name: string;
  role?: string;
  thumb?: string;
}

export interface ParsedNfoMovie {
  title: string;
  originalTitle?: string;
  year?: number;
  premiered?: string;
  studio?: string;
  plot?: string;
  mpaa?: string;
  genres: string[];
  directors: string[];
  collections: string[];
  actors: ParsedNfoActor[];
  posters: string[];
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  trimValues: true,
  parseTagValue: false
});

function toArray<T>(val: T | T[] | undefined | null): T[] {
  if (val === undefined || val === null) return [];
  return Array.isArray(val) ? val : [val];
}

function asString(val: unknown): string | undefined {
  if (typeof val === 'string') {
    const t = val.trim();
    return t.length > 0 ? t : undefined;
  }
  if (typeof val === 'number') return String(val);
  if (val && typeof val === 'object' && '#text' in (val as Record<string, unknown>)) {
    return asString((val as Record<string, unknown>)['#text']);
  }
  return undefined;
}

/**
 * Parses a Kodi / XBMC / NFOBuilder `.nfo` XML string into structured movie metadata.
 */
export function parseNfoXml(xmlContent: string): ParsedNfoMovie | null {
  if (!xmlContent || typeof xmlContent !== 'string') return null;

  try {
    const parsed = xmlParser.parse(xmlContent) as Record<string, unknown>;
    const movie = (parsed.movie ?? parsed.Movie) as Record<string, unknown> | undefined;
    if (!movie || typeof movie !== 'object') return null;

    const title = asString(movie.title);
    if (!title) return null;

    const yearRaw = asString(movie.year);
    const yearNum = yearRaw ? parseInt(yearRaw, 10) : undefined;
    const year = yearNum && Number.isFinite(yearNum) ? yearNum : undefined;

    const premiered = asString(movie.premiered) ?? asString(movie.releasedate);

    const genres = toArray(movie.genre)
      .map(asString)
      .filter((v): v is string => Boolean(v));

    const directors = toArray(movie.director)
      .map(asString)
      .filter((v): v is string => Boolean(v));

    const collections: string[] = [];
    for (const setEntry of toArray(movie.set)) {
      if (typeof setEntry === 'string') {
        const s = asString(setEntry);
        if (s) collections.push(s);
      } else if (setEntry && typeof setEntry === 'object') {
        const name = asString((setEntry as Record<string, unknown>).name);
        if (name) collections.push(name);
      }
    }

    const actors: ParsedNfoActor[] = [];
    for (const actorEntry of toArray(movie.actor)) {
      if (actorEntry && typeof actorEntry === 'object') {
        const rec = actorEntry as Record<string, unknown>;
        const name = asString(rec.name);
        if (name) {
          actors.push({
            name,
            role: asString(rec.role),
            thumb: asString(rec.thumb)
          });
        }
      }
    }

    const posters: string[] = [];
    for (const thumbEntry of toArray(movie.thumb)) {
      const url = asString(thumbEntry);
      if (url && /^https?:\/\//i.test(url)) {
        posters.push(url);
      }
    }

    return {
      title,
      originalTitle: asString(movie.originaltitle),
      year,
      premiered,
      studio: asString(movie.studio),
      plot: asString(movie.plot) ?? asString(movie.outline),
      mpaa: asString(movie.mpaa),
      genres,
      directors,
      collections,
      actors,
      posters
    };
  } catch {
    return null;
  }
}

export function parseNfoFile(nfoPath: string): ParsedNfoMovie | null {
  try {
    if (!fs.existsSync(nfoPath)) return null;
    const content = fs.readFileSync(nfoPath, 'utf8');
    return parseNfoXml(content);
  } catch {
    return null;
  }
}

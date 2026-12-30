import { ProviderConfig } from '../config/config.js';
import {
  cleanHtmlDescription,
  computeContentRating,
  DEFAULT_MISSING_DESCRIPTION,
  formatTitle,
  mergeAndSortCast,
  parseOriginallyAvailableAt
} from '../encora/formatter.js';
import { EncoraRecording } from '../encora/types.js';
import { ParsedNfoMovie } from '../nfo/parser.js';
import { StageMediaResponse } from '../stagemedia/types.js';
import { PlexImage, PlexMetadataItem, PlexRole, PlexTag } from './types.js';

export function buildEncoraRatingKey(recordingId: string): string {
  return `encora-${recordingId.trim()}`;
}

export function parseRecordingIdFromRatingKey(ratingKey: string): string | null {
  const match = ratingKey.trim().match(/^(?:encora-)?(\d+)$/);
  return match?.[1] ?? null;
}

export function buildNfoRatingKey(hash: string): string {
  return `nfo-${hash}`;
}

export function buildMovieGuid(providerIdentifier: string, ratingKey: string): string {
  return `${providerIdentifier}://movie/${ratingKey}`;
}

export function buildStageMediaImages(
  stageMedia: StageMediaResponse,
  providerIdentifier: string
): PlexImage[] {
  const images: PlexImage[] = [];
  for (const posterUrl of stageMedia.posters ?? []) {
    if (posterUrl) {
      images.push({
        type: 'coverPoster',
        url: posterUrl,
        provider: providerIdentifier
      });
    }
  }
  return images;
}

export function mapEncoraToPlexMetadata(
  recordingId: string,
  recording: EncoraRecording,
  stageMedia: StageMediaResponse,
  config: ProviderConfig,
  options: { score?: number; nowUtcMs?: number } = {}
): PlexMetadataItem {
  const ratingKey = buildEncoraRatingKey(recordingId);
  const guid = buildMovieGuid(config.providerIdentifier, ratingKey);

  const title = formatTitle(config.titleFormat, recording, config.dateReplaceChar) || recording.show;
  const dateInfo = parseOriginallyAvailableAt(recording.date?.full_date, config.dateOffsetDays);

  const rawDescription =
    recording.metadata?.show_description !== undefined &&
    recording.metadata?.show_description !== null &&
    recording.metadata?.show_description !== ''
      ? recording.metadata.show_description
      : DEFAULT_MISSING_DESCRIPTION;
  const summary = cleanHtmlDescription(rawDescription) || DEFAULT_MISSING_DESCRIPTION;

  const contentRating = computeContentRating(recording.nft, options.nowUtcMs);

  // Genres: recording_type + media_type
  const genres: PlexTag[] = [];
  if (recording.metadata?.recording_type) {
    genres.push({ tag: recording.metadata.recording_type });
  }
  if (recording.metadata?.media_type) {
    genres.push({ tag: recording.metadata.media_type });
  }

  // Directors: master (when addMasterAsDirector is enabled)
  const directors: PlexTag[] = [];
  if (config.addMasterAsDirector && recording.master) {
    directors.push({ tag: recording.master });
  }

  // Collections: show name (when createShowCollections is enabled)
  const collections: PlexTag[] = [];
  if (config.createShowCollections && recording.show) {
    collections.push({ tag: recording.show });
  }

  // Cast & StageMedia headshots
  const performerPhotoMap = new Map<string, string>();
  for (const perf of stageMedia.performers ?? []) {
    if (perf.id !== undefined && perf.id !== null && perf.url) {
      performerPhotoMap.set(String(perf.id), perf.url);
    }
  }

  const mergedCast = mergeAndSortCast(recording.cast);
  const roles: PlexRole[] = mergedCast.map((entry, idx) => {
    const pid = String(entry.performer.id);
    const thumb =
      performerPhotoMap.get(pid) ||
      entry.performer.url ||
      config.fallbackHeadshotUrl ||
      undefined;

    const roleNames = entry.characters.map((c) => c.name).filter(Boolean).join(', ');

    const roleItem: PlexRole = {
      tag: entry.performer.name,
      order: idx + 1
    };
    if (roleNames) roleItem.role = roleNames;
    if (thumb) roleItem.thumb = thumb;
    return roleItem;
  });

  // Posters
  const images = buildStageMediaImages(stageMedia, config.providerIdentifier);
  const primaryThumb = images[0]?.url;

  const item: PlexMetadataItem = {
    ratingKey,
    key: `/library/metadata/${ratingKey}`,
    guid,
    type: 'movie',
    title,
    summary,
    Guid: [{ id: `e://${recordingId}` }]
  };

  if (recording.show) item.originalTitle = recording.show;
  if (dateInfo) {
    item.year = dateInfo.year;
    item.originallyAvailableAt = dateInfo.isoDate;
  }
  if (recording.tour) item.studio = recording.tour;
  if (contentRating) item.contentRating = contentRating;
  if (primaryThumb) item.thumb = primaryThumb;
  if (options.score !== undefined) item.score = options.score;
  if (genres.length > 0) item.Genre = genres;
  if (directors.length > 0) item.Director = directors;
  if (collections.length > 0) item.Collection = collections;
  if (roles.length > 0) item.Role = roles;
  if (images.length > 0) item.Image = images;

  return item;
}

export function mapNfoToPlexMetadata(
  nfoKey: string,
  nfo: ParsedNfoMovie,
  config: ProviderConfig,
  options: { score?: number } = {}
): PlexMetadataItem {
  const ratingKey = buildNfoRatingKey(nfoKey);
  const guid = buildMovieGuid(config.providerIdentifier, ratingKey);

  const item: PlexMetadataItem = {
    ratingKey,
    key: `/library/metadata/${ratingKey}`,
    guid,
    type: 'movie',
    title: nfo.title
  };

  if (nfo.originalTitle) item.originalTitle = nfo.originalTitle;
  if (nfo.year) item.year = nfo.year;
  if (nfo.premiered) item.originallyAvailableAt = nfo.premiered;
  if (nfo.studio) item.studio = nfo.studio;
  if (nfo.plot) item.summary = nfo.plot;
  if (nfo.mpaa) item.contentRating = nfo.mpaa;
  if (options.score !== undefined) item.score = options.score;

  if (nfo.genres.length > 0) {
    item.Genre = nfo.genres.map((tag) => ({ tag }));
  }
  if (nfo.directors.length > 0) {
    item.Director = nfo.directors.map((tag) => ({ tag }));
  }
  if (nfo.collections.length > 0) {
    item.Collection = nfo.collections.map((tag) => ({ tag }));
  }
  if (nfo.actors.length > 0) {
    item.Role = nfo.actors.map((actor, idx) => ({
      tag: actor.name,
      role: actor.role || undefined,
      thumb: actor.thumb || undefined,
      order: idx + 1
    }));
  }
  if (nfo.posters.length > 0) {
    item.thumb = nfo.posters[0];
    item.Image = nfo.posters.map((url) => ({
      type: 'coverPoster',
      url,
      provider: config.providerIdentifier
    }));
  }

  return item;
}

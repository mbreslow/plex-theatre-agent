export interface PlexScheme {
  scheme: string;
}

export interface PlexProviderType {
  type: number;
  Scheme: PlexScheme[];
}

export interface PlexProviderFeature {
  type: 'metadata' | 'match';
  key: string;
}

export interface PlexMediaProviderResponse {
  MediaProvider: {
    identifier: string;
    title: string;
    version: string;
    Types: PlexProviderType[];
    Feature: PlexProviderFeature[];
  };
}

export interface PlexMatchRequest {
  type?: number;
  title?: string;
  originalTitle?: string;
  year?: number;
  guid?: string;
  filename?: string;
  parentTitle?: string;
  manual?: number | boolean;
}

export interface PlexTag {
  tag: string;
}

export interface PlexRole {
  tag: string;
  role?: string;
  thumb?: string;
  order?: number;
}

export interface PlexImage {
  type: 'coverPoster' | 'background' | 'clearLogo' | 'snapshot';
  url: string;
  alt?: string;
  provider?: string;
}

export interface PlexGuidEntry {
  id: string;
}

export interface PlexMetadataItem {
  ratingKey: string;
  key: string;
  guid: string;
  type: 'movie';
  title: string;
  originalTitle?: string;
  year?: number;
  originallyAvailableAt?: string;
  studio?: string;
  summary?: string;
  contentRating?: string;
  thumb?: string;
  art?: string;
  score?: number;
  Guid?: PlexGuidEntry[];
  Genre?: PlexTag[];
  Director?: PlexTag[];
  Collection?: PlexTag[];
  Role?: PlexRole[];
  Image?: PlexImage[];
}

export interface PlexMetadataContainerResponse {
  MediaContainer: {
    offset: number;
    totalSize: number;
    identifier: string;
    size: number;
    Metadata: PlexMetadataItem[];
  };
}

export interface PlexImagesContainerResponse {
  MediaContainer: {
    offset: number;
    totalSize: number;
    identifier: string;
    size: number;
    Image: PlexImage[];
  };
}

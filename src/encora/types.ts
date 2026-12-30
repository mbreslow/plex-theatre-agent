export interface EncoraDateInfo {
  full_date: string; // YYYY-MM-DD
  day_known?: boolean;
  month_known?: boolean;
  date_variant?: string | number | null;
}

export interface EncoraNftInfo {
  nft_date?: string | null; // ISO 8601 UTC string ending in 'Z'
  nft_forever?: boolean;
}

export interface EncoraMetadataInfo {
  show_id?: number | string;
  show_description?: string | null;
  recording_type?: string | null;
  media_type?: string | null;
}

export interface EncoraPerformer {
  id: number | string;
  name: string;
  url?: string | null;
}

export interface EncoraCharacter {
  name: string;
  order?: number | null;
}

export interface EncoraCastStatus {
  abbreviation?: string | null;
  name?: string | null;
}

export interface EncoraCastMember {
  performer?: EncoraPerformer | null;
  character?: EncoraCharacter | null;
  status?: EncoraCastStatus | null;
}

export interface EncoraRecording {
  id?: number | string;
  show: string;
  tour?: string | null;
  master?: string | null;
  date?: EncoraDateInfo | null;
  nft?: EncoraNftInfo | null;
  metadata?: EncoraMetadataInfo | null;
  cast?: EncoraCastMember[] | null;
}

export interface EncoraSubtitleEntry {
  url: string;
  file_type: string;
  language: string;
  forced?: boolean;
}

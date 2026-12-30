export interface StageMediaPerformer {
  id: number | string;
  url: string;
}

export interface StageMediaResponse {
  performers: StageMediaPerformer[];
  posters: string[];
}

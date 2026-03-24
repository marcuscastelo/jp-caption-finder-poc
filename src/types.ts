export type ReviewLabel = "GOOD" | "MID" | "BAD";

export type CaptionKind = "manual" | "auto" | "mixed" | "unknown";

export type SearchSource = "youtube-api" | "yt-dlp";

export type ContentType =
  | "vlog_personal"
  | "thinking_narrative"
  | "travel_aesthetic"
  | "learning"
  | "music"
  | "unknown";

export interface SearchHit {
  videoId: string;
  title: string;
  channelTitle: string;
  channelId?: string;
  durationSeconds?: number;
  publishedAt?: string;
  webpageUrl: string;
  query: string;
  queryIndex: number;
  searchRank: number;
  sourceOrder: number;
  source: SearchSource;
}

export interface CaptionTrackSummary {
  language: string;
  kind: CaptionKind;
}

export interface CaptionProbeResult {
  hasJp: boolean;
  hasManualJp: boolean;
  hasAutoJp: boolean;
  availableLanguages: string[];
  downloadedLanguage?: string;
  downloadedKind?: CaptionKind;
  durationSeconds?: number;
  lines: number;
  totalChars: number;
  averageCharsPerLine: number;
  speechDensity: number;
  secondsPerLine: number;
  transcriptSample?: string;
}

export interface ScoredVideo extends SearchHit {
  probe: CaptionProbeResult;
  score: number;
  contentType: ContentType;
  isHardFiltered: boolean;
  hardFilterReason?: "learning" | "music";
  avgCharsNormalized: number;
}

export interface PipelineResult {
  queries: string[];
  topK: number;
  maxVideos: number;
  candidates: SearchHit[];
  scoredVideos: ScoredVideo[];
  rawBaselineRanking: ScoredVideo[];
  filteredBaselineRanking: ScoredVideo[];
  fullSystemRanking: ScoredVideo[];
  probeStats: {
    total: number;
    hasJp: number;
    manualJp: number;
    autoJp: number;
  };
  filteredOutCount: number;
}

export interface EvaluationMetric {
  precisionAt10: number;
  labeledGood: number;
  labeledMid: number;
  labeledBad: number;
  evaluatedCount: number;
  labeledCount: number;
  falsePositiveRate: number;
}

export interface EvaluationReport {
  raw: EvaluationMetric;
  filtered: EvaluationMetric;
  full: EvaluationMetric;
  deltaFilter: number;
  deltaRanking: number;
  deltaTotal: number;
  captionDetectionRate: number;
  removalRate: number;
  falsePositiveRate?: number;
  top10TypeMix: Record<ContentType, number>;
  pass: boolean;
  verdict: string;
}

export interface ReviewDeckEntry extends ScoredVideo {
  inRawTop10: boolean;
  inFilteredTop10: boolean;
  inFullTop10: boolean;
}

export interface StoredReviewLabel {
  videoId: string;
  title: string;
  webpageUrl: string;
  label: ReviewLabel;
  updatedAt: string;
  features: {
    hasJp: boolean;
    manual: boolean;
    density: number;
    avgChars: number;
    contentType: ContentType;
  };
}

export interface ReviewDataset {
  version: 2;
  labelsByVideoId: Record<string, StoredReviewLabel>;
}

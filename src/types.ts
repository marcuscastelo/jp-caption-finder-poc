export type ReviewLabel = "GOOD" | "MID" | "BAD";

export type CaptionKind = "manual" | "auto" | "mixed" | "unknown";
export type JapaneseCaptionKind = "manual" | "auto" | "both" | "unknown";
export type CaptionProbeStatus = "ok" | "error" | "unknown";
export type ProbeErrorType =
  | "rate_limited"
  | "network_error"
  | "yt_dlp_error"
  | "parse_error"
  | "geo_blocked"
  | "login_required"
  | "unknown";
export type CaptionState =
  | "no_captions"
  | "captions_non_japanese"
  | "captions_japanese_manual"
  | "captions_japanese_auto"
  | "captions_unknown";

export type SearchSource = "youtube-api" | "yt-dlp";

export type ContentType =
  | "narrative_personal"
  | "reflective_personal"
  | "vlog_routine"
  | "vlog_shopping"
  | "vlog_travel"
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
  matchedQueries: string[];
  matchedQueryIndices: number[];
  searchRank: number;
  sourceOrder: number;
  source: SearchSource;
}

export interface CaptionTrackSummary {
  language: string;
  kind: CaptionKind;
}

export interface CaptionProbeResult {
  status: CaptionProbeStatus;
  captionState: CaptionState;
  hasAnyCaptions: boolean | null;
  hasJapaneseCaptions: boolean | null;
  manualJapaneseCaptions: boolean | null;
  autoJapaneseCaptions: boolean | null;
  japaneseCaptionKind: JapaneseCaptionKind | null;
  availableLanguages: string[];
  downloadedLanguage?: string;
  downloadedKind?: CaptionKind;
  rawSource?: string;
  errorMessage?: string;
  errorType?: ProbeErrorType;
  attempts?: number;
  durationSeconds?: number;
  lines: number | null;
  totalChars: number | null;
  averageCharsPerLine: number | null;
  speechDensity: number | null;
  secondsPerLine: number | null;
  subtitleSegmentCount: number | null;
  subtitleTimedSegmentCount: number | null;
  subtitleAverageCharsPerSegment: number | null;
  subtitleAverageSegmentDurationSeconds: number | null;
  subtitleSegmentsPerMinute: number | null;
  subtitleOralityScore: number | null;
  subtitleReadabilityPenalty: number | null;
  speechPlausibilityScore: number | null;
  suspiciousReadOnly: boolean | null;
  transcriptSample?: string;
}

export interface ScoredVideo extends SearchHit {
  probe: CaptionProbeResult;
  score: number;
  contentType: ContentType;
  isHardFiltered: boolean;
  hardFilterReason?: "learning" | "music";
  avgCharsNormalized: number | null;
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
    ok: number;
    error: number;
    unknown: number;
    successRate: number;
    errorRate: number;
    hasJapaneseCaptions: number;
    japaneseManualCount: number;
    japaneseAutoCount: number;
    captionsNonJapaneseCount: number;
    noCaptionsCount: number;
    captionsUnknownCount: number;
    errorBreakdown: Record<ProbeErrorType, number>;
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
  positiveTypePrecisionAt10: number;
  negativeTypeFalsePositiveRate: number;
  top10TypeMix: Record<ContentType, number>;
  validRun: boolean;
  invalidReason?: string;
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
    hasJapaneseCaptions: boolean | null;
    manualJapaneseCaptions: boolean | null;
    captionProbeStatus: CaptionProbeStatus;
    captionState: CaptionState;
    density: number | null;
    avgChars: number | null;
    subtitleSegmentCount: number | null;
    subtitleTimedSegmentCount: number | null;
    subtitleAverageCharsPerSegment: number | null;
    subtitleAverageSegmentDurationSeconds: number | null;
    subtitleSegmentsPerMinute: number | null;
    subtitleOralityScore: number | null;
    subtitleReadabilityPenalty: number | null;
    speechPlausibilityScore: number | null;
    suspiciousReadOnly: boolean | null;
    contentType: ContentType;
  };
}

export interface ReviewDataset {
  version: 2;
  labelsByVideoId: Record<string, StoredReviewLabel>;
}

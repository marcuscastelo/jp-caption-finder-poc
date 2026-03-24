export type ReviewLabel = "GOOD" | "MID" | "BAD";

export type CaptionKind = "manual" | "auto" | "mixed" | "unknown";

export type SearchSource = "youtube-api" | "yt-dlp";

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
  hasNoiseTitle: boolean;
  hasLearnerTitle: boolean;
}

export interface PipelineResult {
  queries: string[];
  topK: number;
  maxVideos: number;
  candidates: SearchHit[];
  scoredVideos: ScoredVideo[];
  heuristicRanking: ScoredVideo[];
  baselineRanking: ScoredVideo[];
  probeStats: {
    total: number;
    hasJp: number;
    manualJp: number;
    autoJp: number;
  };
}

export interface EvaluationMetric {
  precisionAt10: number;
  labeledGood: number;
  labeledMid: number;
  labeledBad: number;
  evaluatedCount: number;
}

export interface EvaluationReport {
  heuristic: EvaluationMetric;
  baseline: EvaluationMetric;
  captionDetectionRate: number;
  pass: boolean;
  verdict: string;
}

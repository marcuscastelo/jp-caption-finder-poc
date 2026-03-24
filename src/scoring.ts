import type { CaptionProbeResult, ContentType, ScoredVideo, SearchHit } from "./types.js";
import { clamp, normalizeTextForMatch } from "./utils.js";

const LEARNING_PATTERNS = [
  /リスニング/i,
  /聞き流し/i,
  /学習/i,
  /勉強/i,
  /jlpt/i,
  /listening practice/i,
  /\bpractice\b/i,
  /shadowing/i,
];

const MUSIC_PATTERNS = [
  /\bmv\b/i,
  /歌/i,
  /cover/i,
  /作業用/i,
  /\bbgm\b/i,
  /耐久/i,
];

const TRAVEL_AESTHETIC_PATTERNS = [
  /cinematic/i,
  /travel film/i,
  /\b4k\b/i,
  /drone/i,
  /映像美/i,
  /\btrip\b/i,
  /\btravel\b/i,
  /旅/i,
  /観光/i,
];

const THINKING_PATTERNS = [
  /について/i,
  /話す/i,
  /思う/i,
  /考え/i,
  /なぜ/i,
];

const VLOG_PATTERNS = [
  /\bvlog\b/i,
  /一日/i,
  /日常/i,
  /ルーティン/i,
  /暮らし/i,
  /生活/i,
];

function matchesAny(value: string, patterns: RegExp[]): boolean {
  return patterns.some((pattern) => pattern.test(value));
}

export function classifyContentType(title: string): ContentType {
  const normalized = normalizeTextForMatch(title);

  if (matchesAny(normalized, LEARNING_PATTERNS)) {
    return "learning";
  }

  if (matchesAny(normalized, MUSIC_PATTERNS)) {
    return "music";
  }

  if (matchesAny(normalized, TRAVEL_AESTHETIC_PATTERNS)) {
    return "travel_aesthetic";
  }

  if (matchesAny(normalized, THINKING_PATTERNS)) {
    return "thinking_narrative";
  }

  if (matchesAny(normalized, VLOG_PATTERNS)) {
    return "vlog_personal";
  }

  return "unknown";
}

export function isHardFilteredContentType(contentType: ContentType): contentType is "learning" | "music" {
  return contentType === "learning" || contentType === "music";
}

export function normalizeAverageChars(averageCharsPerLine: number): number {
  if (!Number.isFinite(averageCharsPerLine)) {
    return 0;
  }

  return clamp((averageCharsPerLine - 6) / 12, -1, 1);
}

function contentTypeTieBreakWeight(contentType: ContentType): number {
  switch (contentType) {
    case "thinking_narrative":
      return 4;
    case "vlog_personal":
      return 3;
    case "unknown":
      return 2;
    case "travel_aesthetic":
      return 1;
    case "learning":
    case "music":
      return 0;
  }
}

export function scoreVideo(candidate: SearchHit, probe: CaptionProbeResult): ScoredVideo {
  const contentType = classifyContentType(candidate.title);
  const isHardFiltered = isHardFilteredContentType(contentType);
  const avgCharsNormalized = normalizeAverageChars(probe.averageCharsPerLine);

  let score = 0;
  if (probe.hasJp) {
    score += 3;
  }
  if (probe.hasManualJp) {
    score += 2;
  }
  if (contentType === "thinking_narrative") {
    score += 3;
  }
  if (contentType === "vlog_personal") {
    score += 2;
  }
  if (contentType === "travel_aesthetic") {
    score -= 3;
  }
  score += probe.speechDensity * 1.5;
  score += avgCharsNormalized * 1.5;

  return {
    ...candidate,
    probe,
    score,
    contentType,
    isHardFiltered,
    hardFilterReason: isHardFiltered ? contentType : undefined,
    avgCharsNormalized,
  };
}

export function compareByFullSystem(a: ScoredVideo, b: ScoredVideo): number {
  if (b.score !== a.score) {
    return b.score - a.score;
  }

  const typeWeightDifference = contentTypeTieBreakWeight(b.contentType) - contentTypeTieBreakWeight(a.contentType);
  if (typeWeightDifference !== 0) {
    return typeWeightDifference;
  }

  if (b.probe.hasJp !== a.probe.hasJp) {
    return Number(b.probe.hasJp) - Number(a.probe.hasJp);
  }

  if (b.probe.hasManualJp !== a.probe.hasManualJp) {
    return Number(b.probe.hasManualJp) - Number(a.probe.hasManualJp);
  }

  if (b.avgCharsNormalized !== a.avgCharsNormalized) {
    return b.avgCharsNormalized - a.avgCharsNormalized;
  }

  if (b.probe.speechDensity !== a.probe.speechDensity) {
    return b.probe.speechDensity - a.probe.speechDensity;
  }

  return a.sourceOrder - b.sourceOrder;
}

export function compareByBaseline(a: ScoredVideo, b: ScoredVideo): number {
  if (a.sourceOrder !== b.sourceOrder) {
    return a.sourceOrder - b.sourceOrder;
  }

  return a.videoId.localeCompare(b.videoId);
}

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

const TRAVEL_PATTERNS = [
  /travel film/i,
  /\btravel\b/i,
  /\btrip\b/i,
  /旅行/i,
  /旅/i,
  /観光/i,
  /おすすめスポット/i,
  /グルメスポット/i,
  /散策/i,
  /guide/i,
  /cinematic/i,
  /\b4k\b/i,
  /drone/i,
  /映像美/i,
];

const SHOPPING_PATTERNS = [
  /買い物/i,
  /スーパー/i,
  /コストコ/i,
  /\bshopping\b/i,
  /購入品/i,
  /食材/i,
  /日用品/i,
];

const ROUTINE_PATTERNS = [
  /ルーティン/i,
  /morning routine/i,
  /night routine/i,
  /日常生活/i,
  /日常/i,
  /暮らし/i,
  /一人暮らし/i,
];

const REFLECTIVE_PATTERNS = [
  /思う/i,
  /考える/i,
  /話す/i,
  /について/i,
  /本音/i,
  /理由/i,
  /なぜ/i,
];

const NARRATIVE_PATTERNS = [
  /解雇/i,
  /現実/i,
  /実態/i,
  /初めて/i,
  /どうして/i,
  /どうやって/i,
  /してみた/i,
  /レイオフ/i,
  /苦悩/i,
  /孤独/i,
  /辛い/i,
  /悩み/i,
  /考えた/i,
  /diaries/i,
  /day in the life/i,
];

function matchesAny(value: string, patterns: RegExp[]): boolean {
  return patterns.some((pattern) => pattern.test(value));
}

function compareNullableNumberDesc(a: number | null, b: number | null): number {
  if (a === b) {
    return 0;
  }
  if (a === null) {
    return 1;
  }
  if (b === null) {
    return -1;
  }
  return b - a;
}

function compareNullableNumberAsc(a: number | null, b: number | null): number {
  if (a === b) {
    return 0;
  }
  if (a === null) {
    return 1;
  }
  if (b === null) {
    return -1;
  }
  return a - b;
}

function contentTypeScore(contentType: ContentType): number {
  switch (contentType) {
    case "narrative_personal":
      return 3;
    case "reflective_personal":
      return 2.5;
    case "vlog_routine":
      return -0.5;
    case "vlog_shopping":
      return -1.5;
    case "vlog_travel":
      return -2;
    case "learning":
    case "music":
    case "unknown":
      return 0;
  }
}

function contentTypeTieBreakWeight(contentType: ContentType): number {
  switch (contentType) {
    case "reflective_personal":
      return 5;
    case "narrative_personal":
      return 4;
    case "unknown":
      return 3;
    case "vlog_routine":
      return 2;
    case "vlog_shopping":
      return 1;
    case "vlog_travel":
      return 0;
    case "learning":
    case "music":
      return -1;
  }
}

export function classifyContentType(title: string): ContentType {
  const normalized = normalizeTextForMatch(title);

  if (matchesAny(normalized, LEARNING_PATTERNS)) {
    return "learning";
  }

  if (matchesAny(normalized, MUSIC_PATTERNS)) {
    return "music";
  }

  if (matchesAny(normalized, REFLECTIVE_PATTERNS)) {
    return "reflective_personal";
  }

  if (matchesAny(normalized, NARRATIVE_PATTERNS)) {
    return "narrative_personal";
  }

  if (matchesAny(normalized, TRAVEL_PATTERNS)) {
    return "vlog_travel";
  }

  if (matchesAny(normalized, SHOPPING_PATTERNS)) {
    return "vlog_shopping";
  }

  if (matchesAny(normalized, ROUTINE_PATTERNS)) {
    return "vlog_routine";
  }

  return "unknown";
}

export function isPositiveContentType(contentType: ContentType): contentType is "narrative_personal" | "reflective_personal" {
  return contentType === "narrative_personal" || contentType === "reflective_personal";
}

export function isNegativeContentType(contentType: ContentType): contentType is "vlog_routine" | "vlog_shopping" | "vlog_travel" {
  return contentType === "vlog_routine" || contentType === "vlog_shopping" || contentType === "vlog_travel";
}

export function isHardFilteredContentType(contentType: ContentType): contentType is "learning" | "music" {
  return contentType === "learning" || contentType === "music";
}

export function normalizeAverageChars(averageCharsPerLine: number | null): number | null {
  if (averageCharsPerLine === null || !Number.isFinite(averageCharsPerLine)) {
    return null;
  }

  return clamp((averageCharsPerLine - 6) / 12, -1, 1);
}

export function scoreVideo(candidate: SearchHit, probe: CaptionProbeResult): ScoredVideo {
  const contentType = classifyContentType(candidate.title);
  const isHardFiltered = isHardFilteredContentType(contentType);
  const avgCharsNormalized = normalizeAverageChars(probe.averageCharsPerLine);

  let score = contentTypeScore(contentType);
  if (probe.hasJapaneseCaptions === true) {
    score += 3;
  }
  if (probe.manualJapaneseCaptions === true) {
    score += 2;
  }
  if (probe.speechDensity !== null) {
    score += probe.speechDensity * 1.5;
  }
  if (avgCharsNormalized !== null) {
    score += avgCharsNormalized * 1.5;
  }
  if (probe.subtitleOralityScore !== null) {
    score += probe.subtitleOralityScore * 0.75;
  }
  if (probe.subtitleReadabilityPenalty !== null) {
    score -= probe.subtitleReadabilityPenalty * 1.25;
  }
  if (probe.speechPlausibilityScore !== null) {
    score += probe.speechPlausibilityScore * 3.5;
  }
  if (probe.suspiciousReadOnly === true) {
    score -= 1.5;
  }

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

  if (b.probe.hasJapaneseCaptions !== a.probe.hasJapaneseCaptions) {
    return Number(b.probe.hasJapaneseCaptions === true) - Number(a.probe.hasJapaneseCaptions === true);
  }

  if (b.probe.manualJapaneseCaptions !== a.probe.manualJapaneseCaptions) {
    return Number(b.probe.manualJapaneseCaptions === true) - Number(a.probe.manualJapaneseCaptions === true);
  }

  const plausibilityDifference = compareNullableNumberDesc(a.probe.speechPlausibilityScore, b.probe.speechPlausibilityScore);
  if (plausibilityDifference !== 0) {
    return plausibilityDifference;
  }

  const oralityDifference = compareNullableNumberDesc(a.probe.subtitleOralityScore, b.probe.subtitleOralityScore);
  if (oralityDifference !== 0) {
    return oralityDifference;
  }

  const readabilityDifference = compareNullableNumberAsc(
    a.probe.subtitleReadabilityPenalty,
    b.probe.subtitleReadabilityPenalty
  );
  if (readabilityDifference !== 0) {
    return readabilityDifference;
  }

  if (a.probe.suspiciousReadOnly !== b.probe.suspiciousReadOnly) {
    const aSuspicious = a.probe.suspiciousReadOnly === true ? 1 : 0;
    const bSuspicious = b.probe.suspiciousReadOnly === true ? 1 : 0;
    return aSuspicious - bSuspicious;
  }

  const avgCharsDifference = compareNullableNumberDesc(a.avgCharsNormalized, b.avgCharsNormalized);
  if (avgCharsDifference !== 0) {
    return avgCharsDifference;
  }

  const densityDifference = compareNullableNumberDesc(a.probe.speechDensity, b.probe.speechDensity);
  if (densityDifference !== 0) {
    return densityDifference;
  }

  return a.sourceOrder - b.sourceOrder;
}

export function compareByBaseline(a: ScoredVideo, b: ScoredVideo): number {
  if (a.sourceOrder !== b.sourceOrder) {
    return a.sourceOrder - b.sourceOrder;
  }

  return a.videoId.localeCompare(b.videoId);
}

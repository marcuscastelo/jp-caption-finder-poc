import type { CaptionProbeResult, ScoredVideo, SearchHit } from "./types.js";
import { normalizeTextForMatch } from "./utils.js";

const NOISE_PATTERNS = [
  /\bmv\b/i,
  /歌ってみた/i,
  /cover/i,
  /作業用/i,
  /\bbgm\b/i,
  /music/i,
  /歌詞/i,
  /lyrics?/i,
  /1時間耐久/i,
];

const LEARNER_PATTERNS = [
  /勉強/i,
  /jlpt/i,
  /learn japanese/i,
  /for beginners/i,
  /日本語.*勉強/i,
];

function matchesAny(value: string, patterns: RegExp[]): boolean {
  return patterns.some((pattern) => pattern.test(value));
}

export function hasNoiseTitle(title: string): boolean {
  return matchesAny(normalizeTextForMatch(title), NOISE_PATTERNS);
}

export function hasLearnerTitle(title: string): boolean {
  return matchesAny(normalizeTextForMatch(title), LEARNER_PATTERNS);
}

export function scoreVideo(candidate: SearchHit, probe: CaptionProbeResult): ScoredVideo {
  const noiseTitle = hasNoiseTitle(candidate.title);
  const learnerTitle = hasLearnerTitle(candidate.title);

  let score = 0;
  if (probe.hasJp) {
    score += 3;
  }
  if (probe.hasManualJp) {
    score += 2;
  }
  score += probe.speechDensity * 1.5;
  if (noiseTitle) {
    score -= 3;
  }
  if (learnerTitle) {
    score -= 3;
  }

  return {
    ...candidate,
    probe,
    score,
    hasNoiseTitle: noiseTitle,
    hasLearnerTitle: learnerTitle,
  };
}

export function compareByHeuristic(a: ScoredVideo, b: ScoredVideo): number {
  if (b.score !== a.score) {
    return b.score - a.score;
  }

  if (b.probe.hasJp !== a.probe.hasJp) {
    return Number(b.probe.hasJp) - Number(a.probe.hasJp);
  }

  if (b.probe.hasManualJp !== a.probe.hasManualJp) {
    return Number(b.probe.hasManualJp) - Number(a.probe.hasManualJp);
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


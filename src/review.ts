import { createInterface } from "node:readline/promises";
import type { ReviewDeckEntry, ReviewLabel, ScoredVideo } from "./types.js";
import { formatDecimal } from "./utils.js";

function normalizeAnswer(value: string): string {
  return value.trim().toLowerCase();
}

function markDeckMembership(
  deckById: Map<string, ReviewDeckEntry>,
  videos: ScoredVideo[],
  key: "inRawTop10" | "inFilteredTop10" | "inFullTop10"
): void {
  for (const video of videos) {
    const existing = deckById.get(video.videoId);
    if (existing) {
      existing[key] = true;
      continue;
    }

    deckById.set(video.videoId, {
      ...video,
      inRawTop10: false,
      inFilteredTop10: false,
      inFullTop10: false,
      [key]: true,
    });
  }
}

export function parseReviewLabel(answer: string): ReviewLabel | undefined {
  const normalized = normalizeAnswer(answer);
  if (!normalized) {
    return undefined;
  }

  if (["good", "g", "1", "yes", "y"].includes(normalized)) {
    return "GOOD";
  }
  if (["mid", "m", "2"].includes(normalized)) {
    return "MID";
  }
  if (["bad", "b", "3", "n", "no"].includes(normalized)) {
    return "BAD";
  }

  return undefined;
}

export function buildReviewDeck(
  rawBaselineRanking: ScoredVideo[],
  filteredBaselineRanking: ScoredVideo[],
  fullSystemRanking: ScoredVideo[],
  size = 10
): ReviewDeckEntry[] {
  const deckById = new Map<string, ReviewDeckEntry>();

  markDeckMembership(deckById, rawBaselineRanking.slice(0, size), "inRawTop10");
  markDeckMembership(deckById, filteredBaselineRanking.slice(0, size), "inFilteredTop10");
  markDeckMembership(deckById, fullSystemRanking.slice(0, size), "inFullTop10");

  return Array.from(deckById.values());
}

function formatDeckFlags(video: ReviewDeckEntry): string {
  const flags: string[] = [];
  if (video.inRawTop10) {
    flags.push("raw");
  }
  if (video.inFilteredTop10) {
    flags.push("filtered");
  }
  if (video.inFullTop10) {
    flags.push("full");
  }
  return flags.length > 0 ? flags.join(", ") : "-";
}

function formatNullableNumber(value: number | null, digits = 2): string {
  return formatDecimal(value ?? undefined, digits);
}

export function formatReviewPrompt(video: ReviewDeckEntry, index: number, total: number): string {
  return [
    "",
    `[${index + 1}/${total}] ${video.title}`,
    video.webpageUrl,
    `Lists: ${formatDeckFlags(video)}`,
    `Type: ${video.contentType} | Probe: ${video.probe.status} | State: ${video.probe.captionState}`,
    `JP: ${String(video.probe.hasJapaneseCaptions)} | Manual: ${String(video.probe.manualJapaneseCaptions)} | Density: ${video.probe.speechDensity === null ? "-" : video.probe.speechDensity.toFixed(3)} | Avg chars: ${video.probe.averageCharsPerLine === null ? "-" : video.probe.averageCharsPerLine.toFixed(1)}`,
    `Timing: Avg seg chars: ${formatNullableNumber(video.probe.subtitleAverageCharsPerSegment, 1)} | Avg seg s: ${formatNullableNumber(video.probe.subtitleAverageSegmentDurationSeconds, 1)} | Seg/min: ${formatNullableNumber(video.probe.subtitleSegmentsPerMinute, 1)}`,
    `Plausibility: Orality: ${formatNullableNumber(video.probe.subtitleOralityScore, 3)} | Read pen: ${formatNullableNumber(video.probe.subtitleReadabilityPenalty, 3)} | Score: ${formatNullableNumber(video.probe.speechPlausibilityScore, 3)} | Suspicious: ${String(video.probe.suspiciousReadOnly)}`,
    "Label (GOOD/MID/BAD): ",
  ].join("\n");
}

export async function collectReviewLabels(
  deck: ReviewDeckEntry[],
  existingLabels: Map<string, ReviewLabel> = new Map<string, ReviewLabel>()
): Promise<Map<string, ReviewLabel>> {
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  try {
    const labels = new Map(existingLabels);
    for (let index = 0; index < deck.length; index += 1) {
      const video = deck[index]!;
      if (labels.has(video.videoId)) {
        continue;
      }

      while (true) {
        const answer = await rl.question(formatReviewPrompt(video, index, deck.length));
        const label = parseReviewLabel(answer);
        if (label) {
          labels.set(video.videoId, label);
          break;
        }
        console.log("Use GOOD, MID or BAD.");
      }
    }
    return labels;
  } finally {
    rl.close();
  }
}

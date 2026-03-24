import { createInterface } from "node:readline/promises";
import type { ReviewLabel, ScoredVideo } from "./types.js";

function normalizeAnswer(value: string): string {
  return value.trim().toLowerCase();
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
  heuristicRanking: ScoredVideo[],
  baselineRanking: ScoredVideo[],
  size = 10
): ScoredVideo[] {
  const seen = new Set<string>();
  const deck: ScoredVideo[] = [];

  for (const video of [...heuristicRanking.slice(0, size), ...baselineRanking.slice(0, size)]) {
    if (seen.has(video.videoId)) {
      continue;
    }

    seen.add(video.videoId);
    deck.push(video);
  }

  return deck;
}

export function formatReviewPrompt(video: ScoredVideo, index: number, total: number): string {
  return `\n[${index + 1}/${total}] ${video.title}\n${video.webpageUrl}\nLabel (GOOD/MID/BAD): `;
}

export async function collectReviewLabels(deck: ScoredVideo[]): Promise<Map<string, ReviewLabel>> {
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  try {
    const labels = new Map<string, ReviewLabel>();
    for (let index = 0; index < deck.length; index += 1) {
      const video = deck[index]!;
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

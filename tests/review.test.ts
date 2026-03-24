import { test } from "node:test";
import { equal } from "node:assert/strict";
import { buildReviewDeck, formatReviewPrompt, parseReviewLabel } from "../src/review.js";
import type { ScoredVideo } from "../src/types.js";

function makeVideo(videoId: string, title: string): ScoredVideo {
  return {
    videoId,
    title,
    channelTitle: "Kana",
    webpageUrl: `https://www.youtube.com/watch?v=${videoId}`,
    query: "vlog 日本",
    queryIndex: 0,
    matchedQueries: ["vlog 日本"],
    matchedQueryIndices: [0],
    searchRank: 0,
    sourceOrder: Number(videoId.replace(/\D+/g, "")) || 0,
    source: "yt-dlp",
    probe: {
      status: "ok",
      captionState: "captions_japanese_manual",
      hasAnyCaptions: true,
      hasJapaneseCaptions: true,
      manualJapaneseCaptions: true,
      autoJapaneseCaptions: false,
      japaneseCaptionKind: "manual",
      availableLanguages: ["ja"],
      durationSeconds: 120,
      lines: 3,
      totalChars: 18,
      averageCharsPerLine: 6,
      speechDensity: 0.025,
      secondsPerLine: 40,
      subtitleSegmentCount: 3,
      subtitleTimedSegmentCount: 3,
      subtitleAverageCharsPerSegment: 6,
      subtitleAverageSegmentDurationSeconds: 2,
      subtitleSegmentsPerMinute: 1.5,
      subtitleOralityScore: 0.8,
      subtitleReadabilityPenalty: 0.15,
      speechPlausibilityScore: 0.78,
      suspiciousReadOnly: false,
    },
    score: 5,
    contentType: "narrative_personal",
    isHardFiltered: false,
    avgCharsNormalized: 0,
  };
}

test("review labels are parsed from short answers", () => {
  equal(parseReviewLabel("good"), "GOOD");
  equal(parseReviewLabel("M"), "MID");
  equal(parseReviewLabel("bad"), "BAD");
});

test("review deck deduplicates videos across raw, filtered and full rankings", () => {
  const rawOnly = makeVideo("v1", "raw only");
  const shared = makeVideo("v2", "shared");
  const fullOnly = makeVideo("v3", "full only");

  const deck = buildReviewDeck([rawOnly, shared], [shared], [shared, fullOnly], 10);

  equal(deck.length, 3);
  equal(deck[0]?.videoId, "v1");
  equal(deck[1]?.videoId, "v2");
  equal(deck[2]?.videoId, "v3");
  equal(deck[0]?.inRawTop10, true);
  equal(deck[0]?.inFilteredTop10, false);
  equal(deck[1]?.inFilteredTop10, true);
  equal(deck[2]?.inFullTop10, true);
});

test("review prompt includes clickable url, origin flags and features", () => {
  const deckEntry = buildReviewDeck([makeVideo("v1", "海外生活 vlog")], [], [], 10)[0]!;
  const prompt = formatReviewPrompt(deckEntry, 0, 16);

  equal(prompt.includes(deckEntry.title), true);
  equal(prompt.includes(deckEntry.webpageUrl), true);
  equal(prompt.includes("Lists: raw"), true);
  equal(prompt.includes(`Type: ${deckEntry.contentType}`), true);
  equal(prompt.includes("Label (GOOD/MID/BAD):"), true);
});

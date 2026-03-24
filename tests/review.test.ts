import { test } from "node:test";
import { equal } from "node:assert/strict";
import { buildReviewDeck, formatReviewPrompt, parseReviewLabel } from "../src/review.js";
import type { ScoredVideo } from "../src/types.js";

test("review labels are parsed from short answers", () => {
  equal(parseReviewLabel("good"), "GOOD");
  equal(parseReviewLabel("M"), "MID");
  equal(parseReviewLabel("bad"), "BAD");
});

test("review deck deduplicates videos across heuristic and baseline", () => {
  const video = {
    videoId: "abc123",
    title: "海外生活 vlog",
    channelTitle: "Kana",
    webpageUrl: "https://www.youtube.com/watch?v=abc123",
    query: "vlog 日本",
    queryIndex: 0,
    searchRank: 0,
    sourceOrder: 0,
    source: "yt-dlp" as const,
    probe: {
      hasJp: true,
      hasManualJp: true,
      hasAutoJp: false,
      availableLanguages: ["ja"],
      durationSeconds: 120,
      lines: 3,
      totalChars: 18,
      averageCharsPerLine: 6,
      speechDensity: 0.025,
      secondsPerLine: 40,
    },
    score: 5,
    hasNoiseTitle: false,
    hasLearnerTitle: false,
  } satisfies ScoredVideo;

  const deck = buildReviewDeck([video, { ...video, videoId: "def456" }], [video], 10);
  equal(deck.length, 2);
  equal(deck[0]?.videoId, "abc123");
  equal(deck[1]?.videoId, "def456");
});

test("review prompt includes a clickable url below the title", () => {
  const video = {
    videoId: "abc123",
    title: "海外生活 vlog",
    channelTitle: "Kana",
    webpageUrl: "https://www.youtube.com/watch?v=abc123",
    query: "vlog 日本",
    queryIndex: 0,
    searchRank: 0,
    sourceOrder: 0,
    source: "yt-dlp" as const,
    probe: {
      hasJp: true,
      hasManualJp: true,
      hasAutoJp: false,
      availableLanguages: ["ja"],
      durationSeconds: 120,
      lines: 3,
      totalChars: 18,
      averageCharsPerLine: 6,
      speechDensity: 0.025,
      secondsPerLine: 40,
    },
    score: 5,
    hasNoiseTitle: false,
    hasLearnerTitle: false,
  } satisfies ScoredVideo;

  const prompt = formatReviewPrompt(video, 0, 16);

  equal(prompt.includes(video.title), true);
  equal(prompt.includes(video.webpageUrl), true);
  equal(prompt.includes("Label (GOOD/MID/BAD):"), true);
});

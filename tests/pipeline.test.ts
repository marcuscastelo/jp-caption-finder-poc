import { test } from "node:test";
import { equal, ok } from "node:assert/strict";
import { runPipeline } from "../src/pipeline.js";
import type { CaptionProbeResult, SearchHit } from "../src/types.js";
import type { SearchProvider } from "../src/search.js";
import type { CaptionProberLike } from "../src/pipeline.js";
import { createFixtureCommandRunner, readFixture } from "./helpers.js";

test("pipeline builds raw, filtered and full rankings with hard filters applied", async () => {
  const searchResults: SearchHit[] = [
    {
      videoId: "good",
      title: "海外生活 vlog",
      channelTitle: "Kana",
      webpageUrl: "https://www.youtube.com/watch?v=good",
      query: "vlog 日本",
      queryIndex: 0,
      matchedQueries: ["vlog 日本"],
      matchedQueryIndices: [0],
      searchRank: 0,
      sourceOrder: 0,
      source: "yt-dlp",
    },
    {
      videoId: "learning",
      title: "Japanese Listening Practice",
      channelTitle: "Teacher",
      webpageUrl: "https://www.youtube.com/watch?v=learning",
      query: "vlog 日本",
      queryIndex: 0,
      matchedQueries: ["vlog 日本"],
      matchedQueryIndices: [0],
      searchRank: 1,
      sourceOrder: 1,
      source: "yt-dlp",
    },
    {
      videoId: "good",
      title: "海外生活 vlog",
      channelTitle: "Kana",
      webpageUrl: "https://www.youtube.com/watch?v=good",
      query: "海外生活 日本人",
      queryIndex: 1,
      matchedQueries: ["海外生活 日本人"],
      matchedQueryIndices: [1],
      searchRank: 0,
      sourceOrder: 1000,
      source: "yt-dlp",
    },
  ];

  const searchProvider: SearchProvider = {
    async search(query, options) {
      void query;
      return searchResults.filter((item) => item.queryIndex === options.queryIndex);
    },
  };

  const captionProber: CaptionProberLike = {
    async probe(candidate): Promise<CaptionProbeResult> {
      if (candidate.videoId === "good") {
        return {
          status: "ok",
          captionState: "captions_japanese_manual",
          hasAnyCaptions: true,
          hasJapaneseCaptions: true,
          manualJapaneseCaptions: true,
          autoJapaneseCaptions: false,
          japaneseCaptionKind: "manual",
          availableLanguages: ["ja"],
          downloadedLanguage: "ja",
          downloadedKind: "manual",
        durationSeconds: 120,
        lines: 6,
        totalChars: 72,
        averageCharsPerLine: 12,
        speechDensity: 0.05,
        secondsPerLine: 20,
        subtitleSegmentCount: 6,
        subtitleTimedSegmentCount: 6,
        subtitleAverageCharsPerSegment: 12,
        subtitleAverageSegmentDurationSeconds: 2,
        subtitleSegmentsPerMinute: 3,
        subtitleOralityScore: 0.78,
        subtitleReadabilityPenalty: 0.18,
        speechPlausibilityScore: 0.76,
        suspiciousReadOnly: false,
        transcriptSample: "今日は東京に行きます。",
      };
      }

      return {
        status: "ok",
        captionState: "captions_japanese_manual",
        hasAnyCaptions: true,
        hasJapaneseCaptions: true,
        manualJapaneseCaptions: true,
        autoJapaneseCaptions: false,
        japaneseCaptionKind: "manual",
        availableLanguages: ["ja"],
        downloadedLanguage: "ja",
        downloadedKind: "manual",
        durationSeconds: 180,
        lines: 3,
        totalChars: 18,
        averageCharsPerLine: 6,
        speechDensity: 0.016,
        secondsPerLine: 60,
        subtitleSegmentCount: 3,
        subtitleTimedSegmentCount: 3,
        subtitleAverageCharsPerSegment: 6,
        subtitleAverageSegmentDurationSeconds: 6,
        subtitleSegmentsPerMinute: 1,
        subtitleOralityScore: 0.16,
        subtitleReadabilityPenalty: 0.82,
        speechPlausibilityScore: 0.14,
        suspiciousReadOnly: true,
        transcriptSample: "練習です",
      };
    },
  };

  const runner = createFixtureCommandRunner({
    searchJson: await readFixture("yt-dlp-search.json"),
    videoInfoJson: await readFixture("yt-dlp-video-info.json"),
    transcriptText: await readFixture("sample.vtt"),
  });

  const result = await runPipeline({
    queries: ["vlog 日本", "海外生活 日本人"],
    topK: 3,
    maxVideos: 10,
    commandRunner: runner,
    searchProvider,
    captionProber,
  });

  equal(result.candidates.length, 2);
  equal(result.candidates[0]?.matchedQueries.join("|"), "vlog 日本|海外生活 日本人");
  equal(result.candidates[0]?.matchedQueryIndices.join("|"), "0|1");
  equal(result.rawBaselineRanking[0]?.videoId, "good");
  equal(result.rawBaselineRanking[1]?.videoId, "learning");
  equal(result.filteredBaselineRanking.length, 1);
  equal(result.fullSystemRanking[0]?.videoId, "good");
  equal(result.filteredOutCount, 1);
  equal(result.probeStats.ok, 2);
  ok(result.probeStats.hasJapaneseCaptions >= 2);
});

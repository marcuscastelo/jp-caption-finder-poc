import { test } from "node:test";
import { equal, ok } from "node:assert/strict";
import { runPipeline } from "../src/pipeline.js";
import type { CaptionProbeResult, SearchHit } from "../src/types.js";
import type { SearchProvider } from "../src/search.js";
import type { CaptionProberLike } from "../src/pipeline.js";
import { createFixtureCommandRunner, readFixture } from "./helpers.js";

test("pipeline deduplicates candidates and sorts heuristic ranking ahead of baseline", async () => {
  const searchResults: SearchHit[] = [
    {
      videoId: "good",
      title: "海外生活 vlog",
      channelTitle: "Kana",
      webpageUrl: "https://www.youtube.com/watch?v=good",
      query: "vlog 日本",
      queryIndex: 0,
      searchRank: 0,
      sourceOrder: 0,
      source: "yt-dlp",
    },
    {
      videoId: "noise",
      title: "歌ってみた cover",
      channelTitle: "Music",
      webpageUrl: "https://www.youtube.com/watch?v=noise",
      query: "vlog 日本",
      queryIndex: 0,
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
      searchRank: 0,
      sourceOrder: 1000,
      source: "yt-dlp",
    },
  ];

  const searchProvider: SearchProvider = {
    async search(query, options) {
      void query;
      void options;
      return searchResults.filter((item) => item.queryIndex === options.queryIndex);
    },
  };

  const captionProber: CaptionProberLike = {
    async probe(candidate): Promise<CaptionProbeResult> {
      if (candidate.videoId === "good") {
        return {
          hasJp: true,
          hasManualJp: true,
          hasAutoJp: false,
          availableLanguages: ["ja"],
          downloadedLanguage: "ja",
          downloadedKind: "manual",
          durationSeconds: 120,
          lines: 3,
          totalChars: 18,
          averageCharsPerLine: 6,
          speechDensity: 0.025,
          secondsPerLine: 40,
          transcriptSample: "今日は東京に行きます。",
        };
      }

      return {
        hasJp: true,
        hasManualJp: false,
        hasAutoJp: true,
        availableLanguages: ["ja"],
        downloadedLanguage: "ja",
        downloadedKind: "auto",
        durationSeconds: 180,
        lines: 1,
        totalChars: 4,
        averageCharsPerLine: 4,
        speechDensity: 0.006,
        secondsPerLine: 180,
        transcriptSample: "歌詞",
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
  equal(result.heuristicRanking[0]?.videoId, "good");
  equal(result.baselineRanking[0]?.videoId, "good");
  ok(result.probeStats.hasJp >= 2);
});


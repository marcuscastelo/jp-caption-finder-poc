import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { equal, ok } from "node:assert/strict";
import { runPipeline } from "../src/pipeline.js";
import type { CaptionProbeResult, SearchHit } from "../src/types.js";
import type { SearchProvider } from "../src/search.js";
import type { CaptionProberLike } from "../src/pipeline.js";
import { getProbeRunStatePath } from "../src/storage.js";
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
    dataDir: await mkdtemp(join(tmpdir(), "jp-caption-pipeline-")),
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
  equal(result.probeStats.successRate, 1);
  equal(result.probeStats.errorBreakdown.rate_limited, 0);
  ok(result.probeStats.hasJapaneseCaptions >= 2);
});

test("pipeline reuses stable probe cache across runs", async () => {
  const tempDir = await mkdtemp(join(tmpdir(), "jp-caption-cache-"));
  const searchResults: SearchHit[] = [
    {
      videoId: "cached-video",
      title: "海外生活 vlog",
      channelTitle: "Kana",
      webpageUrl: "https://www.youtube.com/watch?v=cached-video",
      query: "vlog 日本",
      queryIndex: 0,
      matchedQueries: ["vlog 日本"],
      matchedQueryIndices: [0],
      searchRank: 0,
      sourceOrder: 0,
      source: "yt-dlp",
    },
  ];
  const searchProvider: SearchProvider = {
    async search(_query, options) {
      return searchResults.filter((item) => item.queryIndex === options.queryIndex);
    },
  };
  let probeCalls = 0;
  const stableProbe: CaptionProbeResult = {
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
    lines: 5,
    totalChars: 55,
    averageCharsPerLine: 11,
    speechDensity: 0.041,
    secondsPerLine: 24,
    subtitleSegmentCount: 5,
    subtitleTimedSegmentCount: 5,
    subtitleAverageCharsPerSegment: 11,
    subtitleAverageSegmentDurationSeconds: 2,
    subtitleSegmentsPerMinute: 2.5,
    subtitleOralityScore: 0.7,
    subtitleReadabilityPenalty: 0.2,
    speechPlausibilityScore: 0.75,
    suspiciousReadOnly: false,
    transcriptSample: "今日は東京に行きます。",
  };
  const captionProber: CaptionProberLike = {
    async probe() {
      probeCalls += 1;
      return stableProbe;
    },
  };
  const runner = createFixtureCommandRunner({
    searchJson: await readFixture("yt-dlp-search.json"),
    videoInfoJson: await readFixture("yt-dlp-video-info.json"),
    transcriptText: await readFixture("sample.vtt"),
  });

  await runPipeline({
    queries: ["vlog 日本"],
    topK: 3,
    maxVideos: 10,
    dataDir: tempDir,
    commandRunner: runner,
    searchProvider,
    captionProber,
  });

  const cachedOnlyProber: CaptionProberLike = {
    async probe() {
      probeCalls += 1;
      throw new Error("cache should have been used");
    },
  };

  const secondRun = await runPipeline({
    queries: ["vlog 日本"],
    topK: 3,
    maxVideos: 10,
    dataDir: tempDir,
    commandRunner: runner,
    searchProvider,
    captionProber: cachedOnlyProber,
  });

  equal(probeCalls, 1);
  equal(secondRun.probeStats.ok, 1);
});

test("pipeline leaves retryable probe failures pending and retries them on resume", async () => {
  const tempDir = await mkdtemp(join(tmpdir(), "jp-caption-resume-"));
  const queries = ["vlog 日本"];
  const searchResults: SearchHit[] = [
    {
      videoId: "resume-video",
      title: "海外生活 vlog",
      channelTitle: "Kana",
      webpageUrl: "https://www.youtube.com/watch?v=resume-video",
      query: "vlog 日本",
      queryIndex: 0,
      matchedQueries: ["vlog 日本"],
      matchedQueryIndices: [0],
      searchRank: 0,
      sourceOrder: 0,
      source: "yt-dlp",
    },
  ];
  const searchProvider: SearchProvider = {
    async search(_query, options) {
      return searchResults.filter((item) => item.queryIndex === options.queryIndex);
    },
  };
  const runner = createFixtureCommandRunner({
    searchJson: await readFixture("yt-dlp-search.json"),
    videoInfoJson: await readFixture("yt-dlp-video-info.json"),
    transcriptText: await readFixture("sample.vtt"),
  });
  let secondRunCalls = 0;

  await runPipeline({
    queries,
    topK: 3,
    maxVideos: 10,
    dataDir: tempDir,
    commandRunner: runner,
    searchProvider,
    captionProber: {
      async probe() {
        return {
          status: "error",
          captionState: "captions_unknown",
          hasAnyCaptions: null,
          hasJapaneseCaptions: null,
          manualJapaneseCaptions: null,
          autoJapaneseCaptions: null,
          japaneseCaptionKind: "unknown",
          availableLanguages: [],
          errorType: "rate_limited",
          errorMessage: "HTTP Error 429",
          lines: null,
          totalChars: null,
          averageCharsPerLine: null,
          speechDensity: null,
          secondsPerLine: null,
          subtitleSegmentCount: null,
          subtitleTimedSegmentCount: null,
          subtitleAverageCharsPerSegment: null,
          subtitleAverageSegmentDurationSeconds: null,
          subtitleSegmentsPerMinute: null,
          subtitleOralityScore: null,
          subtitleReadabilityPenalty: null,
          speechPlausibilityScore: null,
          suspiciousReadOnly: null,
        };
      },
    },
  });

  const statePath = getProbeRunStatePath(
    {
      queries,
      topK: 3,
      maxVideos: 10,
    },
    join(tempDir, "probe-runs")
  );
  const firstState = JSON.parse(await readFile(statePath, "utf8")) as {
    pendingVideos: string[];
    processedVideos: string[];
    completed: boolean;
  };

  equal(firstState.pendingVideos.includes("resume-video"), true);
  equal(firstState.processedVideos.includes("resume-video"), false);
  equal(firstState.completed, false);

  const resumedRun = await runPipeline({
    queries,
    topK: 3,
    maxVideos: 10,
    dataDir: tempDir,
    resume: true,
    commandRunner: runner,
    searchProvider,
    captionProber: {
      async probe() {
        secondRunCalls += 1;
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
          lines: 4,
          totalChars: 40,
          averageCharsPerLine: 10,
          speechDensity: 0.033,
          secondsPerLine: 30,
          subtitleSegmentCount: 4,
          subtitleTimedSegmentCount: 4,
          subtitleAverageCharsPerSegment: 10,
          subtitleAverageSegmentDurationSeconds: 2,
          subtitleSegmentsPerMinute: 2,
          subtitleOralityScore: 0.7,
          subtitleReadabilityPenalty: 0.2,
          speechPlausibilityScore: 0.8,
          suspiciousReadOnly: false,
          transcriptSample: "今日は東京に行きます。",
        };
      },
    },
  });

  const secondState = JSON.parse(await readFile(statePath, "utf8")) as {
    pendingVideos: string[];
    processedVideos: string[];
    completed: boolean;
  };

  equal(secondRunCalls, 1);
  equal(resumedRun.probeStats.ok, 1);
  equal(secondState.pendingVideos.includes("resume-video"), false);
  equal(secondState.processedVideos.includes("resume-video"), true);
  equal(secondState.completed, true);
});

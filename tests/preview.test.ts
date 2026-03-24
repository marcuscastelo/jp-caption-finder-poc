import { test } from "node:test";
import { equal, match } from "node:assert/strict";
import { buildPreviewReport, renderPreviewReport } from "../src/preview.js";
import type { PipelineResult, ScoredVideo } from "../src/types.js";

function makeVideo(options: {
  videoId: string;
  title?: string;
  query: string;
  queryIndex: number;
  matchedQueries?: string[];
  matchedQueryIndices?: number[];
  score: number;
  plausibility: number | null;
  suspicious?: boolean | null;
  isHardFiltered?: boolean;
}): ScoredVideo {
  return {
    videoId: options.videoId,
    title: options.title ?? options.videoId,
    channelTitle: "Channel",
    webpageUrl: `https://www.youtube.com/watch?v=${options.videoId}`,
    query: options.query,
    queryIndex: options.queryIndex,
    matchedQueries: options.matchedQueries ?? [options.query],
    matchedQueryIndices: options.matchedQueryIndices ?? [options.queryIndex],
    searchRank: 0,
    sourceOrder: options.queryIndex,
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
      speechPlausibilityScore: options.plausibility,
      suspiciousReadOnly: options.suspicious ?? false,
    },
    score: options.score,
    contentType: "narrative_personal",
    isHardFiltered: options.isHardFiltered ?? false,
    avgCharsNormalized: 0,
  };
}

function makePipelineResult(videos: ScoredVideo[], queries: string[]): PipelineResult {
  return {
    queries,
    topK: 30,
    maxVideos: 300,
    candidates: videos,
    scoredVideos: videos,
    rawBaselineRanking: videos,
    filteredBaselineRanking: videos.filter((video) => !video.isHardFiltered),
    fullSystemRanking: videos.filter((video) => !video.isHardFiltered),
    probeStats: {
      total: videos.length,
      ok: videos.length,
      error: 0,
      unknown: 0,
      successRate: videos.length > 0 ? 1 : 0,
      errorRate: 0,
      hasJapaneseCaptions: videos.length,
      japaneseManualCount: videos.length,
      japaneseAutoCount: 0,
      captionsNonJapaneseCount: 0,
      noCaptionsCount: 0,
      captionsUnknownCount: 0,
      errorBreakdown: {
        rate_limited: 0,
        network_error: 0,
        yt_dlp_error: 0,
        parse_error: 0,
        geo_blocked: 0,
        login_required: 0,
        unknown: 0,
      },
    },
    filteredOutCount: videos.filter((video) => video.isHardFiltered).length,
  };
}

test("preview report keeps strict metrics on unique high-confidence videos while preserving query membership", () => {
  const shared = makeVideo({
    videoId: "shared",
    query: "vlog 日本",
    queryIndex: 0,
    matchedQueries: ["vlog 日本", "海外生活 日本人"],
    matchedQueryIndices: [0, 1],
    score: 8.4,
    plausibility: 0.62,
  });
  const nearOnly = makeVideo({
    videoId: "near",
    query: "vlog 日本",
    queryIndex: 0,
    score: 7.2,
    plausibility: 0.46,
  });
  const suspicious = makeVideo({
    videoId: "suspect",
    query: "vlog 日本",
    queryIndex: 0,
    score: 8.8,
    plausibility: 0.71,
    suspicious: true,
  });
  const result = makePipelineResult([shared, nearOnly, suspicious], ["vlog 日本", "海外生活 日本人"]);

  const report = buildPreviewReport(result, "strict");

  equal(report.uniqueHighConfidenceCount, 1);
  equal(report.totalCandidates, 3);
  equal(report.coverageAt3Count, 0);
  equal(report.emptyQueriesCount, 0);
  equal(report.sections[0]?.candidateCount, 3);
  equal(report.sections[0]?.highConfidenceVideos.length, 1);
  equal(report.sections[0]?.highConfidenceVideos[0]?.videoId, "shared");
  equal(report.sections[1]?.candidateCount, 1);
  equal(report.sections[1]?.highConfidenceVideos.length, 1);
  equal(report.sections[1]?.highConfidenceVideos[0]?.videoId, "shared");
});

test("preview render shows empty strict results, balanced near-good fallback and clickable links", () => {
  const nearOnly = makeVideo({
    videoId: "near",
    title: "海外生活の本音を話す",
    query: "日本人の考え",
    queryIndex: 0,
    score: 7.1,
    plausibility: 0.46,
  });
  const hardFiltered = makeVideo({
    videoId: "music",
    query: "日本人の考え",
    queryIndex: 0,
    score: 9.0,
    plausibility: 0.9,
    isHardFiltered: true,
  });
  const result = makePipelineResult([nearOnly, hardFiltered], ["日本人の考え"]);

  const report = buildPreviewReport(result, "balanced");
  const rendered = renderPreviewReport(report);

  equal(report.sections[0]?.highConfidenceVideos.length, 0);
  equal(report.sections[0]?.nearGoodVideos.length, 1);
  match(rendered, /No high-confidence results\./);
  match(rendered, /Near-good results:/);
  match(rendered, /https:\/\/www\.youtube\.com\/watch\?v=near/);
  match(rendered, /query_results: 0 videos/);
  match(rendered, /coverage: 0\/2 candidates/);
});

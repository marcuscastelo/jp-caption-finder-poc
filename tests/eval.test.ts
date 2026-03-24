import { test } from "node:test";
import { deepEqual, equal, match, ok } from "node:assert/strict";
import { buildEvaluationReport, computePrecisionAt10, computeTop10TypeMix } from "../src/eval.js";
import type { ReviewLabel, ScoredVideo } from "../src/types.js";

function makeVideo(videoId: string, contentType: ScoredVideo["contentType"] = "unknown"): ScoredVideo {
  return {
    videoId,
    title: videoId,
    channelTitle: "Channel",
    webpageUrl: `https://www.youtube.com/watch?v=${videoId}`,
    query: "vlog 日本",
    queryIndex: 0,
    matchedQueries: ["vlog 日本"],
    matchedQueryIndices: [0],
    searchRank: 0,
    sourceOrder: Number(videoId.slice(-1)),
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
    contentType,
    isHardFiltered: false,
    avgCharsNormalized: 0,
  };
}

test("precision@10 counts GOOD labels only and tracks label coverage", () => {
  const ranking = [makeVideo("v1"), makeVideo("v2"), makeVideo("v3")];
  const labels = new Map<string, ReviewLabel>([
    ["v1", "GOOD"],
    ["v2", "MID"],
    ["v3", "BAD"],
  ]);

  const metric = computePrecisionAt10(ranking, labels);

  equal(metric.precisionAt10, 1 / 3);
  equal(metric.labeledGood, 1);
  equal(metric.labeledMid, 1);
  equal(metric.labeledBad, 1);
  equal(metric.labeledCount, 3);
  equal(metric.falsePositiveRate, 1 / 3);
});

test("top10 type mix counts the full system distribution", () => {
  const mix = computeTop10TypeMix([
    makeVideo("v1", "narrative_personal"),
    makeVideo("v2", "reflective_personal"),
    makeVideo("v3", "vlog_routine"),
  ]);

  deepEqual(mix, {
    narrative_personal: 1,
    reflective_personal: 1,
    vlog_routine: 1,
    vlog_shopping: 0,
    vlog_travel: 0,
    learning: 0,
    music: 0,
    unknown: 0,
  });
});

test("evaluation report passes when full system beats both baselines and hits the v3 target", () => {
  const report = buildEvaluationReport({
    raw: {
      precisionAt10: 0.1,
      labeledGood: 1,
      labeledMid: 1,
      labeledBad: 8,
      evaluatedCount: 10,
      labeledCount: 10,
      falsePositiveRate: 0.8,
    },
    filtered: {
      precisionAt10: 0.2,
      labeledGood: 2,
      labeledMid: 4,
      labeledBad: 4,
      evaluatedCount: 10,
      labeledCount: 10,
      falsePositiveRate: 0.4,
    },
    full: {
      precisionAt10: 0.4,
      labeledGood: 4,
      labeledMid: 3,
      labeledBad: 3,
      evaluatedCount: 10,
      labeledCount: 10,
      falsePositiveRate: 0.3,
    },
    captionDetectionRate: 0.85,
    removalRate: 0.3,
    positiveTypePrecisionAt10: 0.75,
    negativeTypeFalsePositiveRate: 0.2,
    top10TypeMix: {
      narrative_personal: 4,
      reflective_personal: 3,
      vlog_routine: 1,
      vlog_shopping: 0,
      vlog_travel: 1,
      learning: 0,
      music: 0,
      unknown: 2,
    },
  });

  equal(report.pass, true);
  ok(Math.abs(report.deltaFilter - 0.1) < 1e-9);
  ok(Math.abs(report.deltaRanking - 0.2) < 1e-9);
  ok(Math.abs(report.deltaTotal - 0.3) < 1e-9);
  equal(report.falsePositiveRate, 0.3);
  equal(report.positiveTypePrecisionAt10, 0.75);
  equal(report.negativeTypeFalsePositiveRate, 0.2);
  equal(report.validRun, true);
});

test("evaluation report calls out the stretch goal when full system reaches 50 percent", () => {
  const report = buildEvaluationReport({
    raw: {
      precisionAt10: 0.1,
      labeledGood: 1,
      labeledMid: 1,
      labeledBad: 8,
      evaluatedCount: 10,
      labeledCount: 10,
      falsePositiveRate: 0.8,
    },
    filtered: {
      precisionAt10: 0.3,
      labeledGood: 3,
      labeledMid: 3,
      labeledBad: 4,
      evaluatedCount: 10,
      labeledCount: 10,
      falsePositiveRate: 0.4,
    },
    full: {
      precisionAt10: 0.5,
      labeledGood: 5,
      labeledMid: 3,
      labeledBad: 2,
      evaluatedCount: 10,
      labeledCount: 10,
      falsePositiveRate: 0.2,
    },
    captionDetectionRate: 0.85,
    removalRate: 0.3,
    positiveTypePrecisionAt10: 0.8,
    negativeTypeFalsePositiveRate: 0.1,
    top10TypeMix: {
      narrative_personal: 4,
      reflective_personal: 4,
      vlog_routine: 1,
      vlog_shopping: 0,
      vlog_travel: 1,
      learning: 0,
      music: 0,
      unknown: 0,
    },
  });

  equal(report.pass, true);
  match(report.verdict, /stretch goal/);
});

test("evaluation report marks invalid runs when caption detection rate collapses", () => {
  const report = buildEvaluationReport({
    raw: {
      precisionAt10: 0.3,
      labeledGood: 3,
      labeledMid: 2,
      labeledBad: 5,
      evaluatedCount: 10,
      labeledCount: 10,
      falsePositiveRate: 0.5,
    },
    filtered: {
      precisionAt10: 0.3,
      labeledGood: 3,
      labeledMid: 2,
      labeledBad: 5,
      evaluatedCount: 10,
      labeledCount: 10,
      falsePositiveRate: 0.5,
    },
    full: {
      precisionAt10: 0.1,
      labeledGood: 1,
      labeledMid: 1,
      labeledBad: 8,
      evaluatedCount: 10,
      labeledCount: 10,
      falsePositiveRate: 0.8,
    },
    captionDetectionRate: 0.12,
    removalRate: 0.2,
    positiveTypePrecisionAt10: 0.2,
    negativeTypeFalsePositiveRate: 0.8,
    top10TypeMix: {
      narrative_personal: 10,
      reflective_personal: 0,
      vlog_routine: 0,
      vlog_shopping: 0,
      vlog_travel: 0,
      learning: 0,
      music: 0,
      unknown: 0,
    },
  });

  equal(report.validRun, false);
  match(report.verdict, /INVALID_RUN/);
});

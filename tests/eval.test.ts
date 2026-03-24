import { test } from "node:test";
import { deepEqual, equal, match, ok } from "node:assert/strict";
import { buildEvaluationReport, computePrecisionAt10, computeTop10TypeMix } from "../src/eval.js";
import type { ReviewLabel, ScoredVideo } from "../src/types.js";

function makeVideo(videoId: string, contentType: ScoredVideo["contentType"] = "vlog_personal"): ScoredVideo {
  return {
    videoId,
    title: videoId,
    channelTitle: "Channel",
    webpageUrl: `https://www.youtube.com/watch?v=${videoId}`,
    query: "vlog 日本",
    queryIndex: 0,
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
    makeVideo("v1", "thinking_narrative"),
    makeVideo("v2", "thinking_narrative"),
    makeVideo("v3", "vlog_personal"),
  ]);

  deepEqual(mix, {
    vlog_personal: 1,
    thinking_narrative: 2,
    travel_aesthetic: 0,
    learning: 0,
    music: 0,
    unknown: 0,
  });
});

test("evaluation report passes when full system beats both baselines and hits target", () => {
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
      precisionAt10: 0.4,
      labeledGood: 4,
      labeledMid: 3,
      labeledBad: 3,
      evaluatedCount: 10,
      labeledCount: 10,
      falsePositiveRate: 0.3,
    },
    full: {
      precisionAt10: 0.6,
      labeledGood: 6,
      labeledMid: 2,
      labeledBad: 2,
      evaluatedCount: 10,
      labeledCount: 10,
      falsePositiveRate: 0.2,
    },
    captionDetectionRate: 0.85,
    removalRate: 0.3,
    top10TypeMix: {
      vlog_personal: 4,
      thinking_narrative: 3,
      travel_aesthetic: 1,
      learning: 0,
      music: 0,
      unknown: 2,
    },
  });

  equal(report.pass, true);
  ok(Math.abs(report.deltaFilter - 0.3) < 1e-9);
  ok(Math.abs(report.deltaRanking - 0.2) < 1e-9);
  ok(Math.abs(report.deltaTotal - 0.5) < 1e-9);
  equal(report.falsePositiveRate, 0.2);
  equal(report.validRun, true);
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
    top10TypeMix: {
      vlog_personal: 10,
      thinking_narrative: 0,
      travel_aesthetic: 0,
      learning: 0,
      music: 0,
      unknown: 0,
    },
  });

  equal(report.validRun, false);
  match(report.verdict, /INVALID_RUN/);
});

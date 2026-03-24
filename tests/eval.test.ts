import { test } from "node:test";
import { equal } from "node:assert/strict";
import { buildEvaluationReport, computePrecisionAt10 } from "../src/eval.js";
import type { ReviewLabel, ScoredVideo } from "../src/types.js";

function makeVideo(videoId: string): ScoredVideo {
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
  };
}

test("precision@10 counts GOOD labels only", () => {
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
});

test("evaluation report passes when heuristic beats baseline and captions are stable", () => {
  const report = buildEvaluationReport({
    heuristic: {
      precisionAt10: 0.6,
      labeledGood: 6,
      labeledMid: 2,
      labeledBad: 2,
      evaluatedCount: 10,
    },
    baseline: {
      precisionAt10: 0.2,
      labeledGood: 2,
      labeledMid: 3,
      labeledBad: 5,
      evaluatedCount: 10,
    },
    captionDetectionRate: 0.85,
  });

  equal(report.pass, true);
});


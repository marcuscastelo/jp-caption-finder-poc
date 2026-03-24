import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { equal, ok } from "node:assert/strict";
import {
  labelsFromDataset,
  loadReviewDataset,
  mergeDatasetLabels,
  saveReviewDataset,
  saveRunSnapshot,
} from "../src/storage.js";
import type { EvaluationReport, ReviewDeckEntry } from "../src/types.js";

function makeDeckEntry(videoId: string): ReviewDeckEntry {
  return {
    videoId,
    title: `Video ${videoId}`,
    channelTitle: "Channel",
    webpageUrl: `https://www.youtube.com/watch?v=${videoId}`,
    query: "vlog 日本",
    queryIndex: 0,
    matchedQueries: ["vlog 日本"],
    matchedQueryIndices: [0],
    searchRank: 0,
    sourceOrder: 0,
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
    inRawTop10: true,
    inFilteredTop10: true,
    inFullTop10: true,
  };
}

test("dataset persistence reuses labels by video id", async () => {
  const tempDir = await mkdtemp(join(tmpdir(), "jp-caption-finder-"));
  const datasetPath = join(tempDir, "dataset.json");
  const entry = makeDeckEntry("abc123");

  const initialDataset = await loadReviewDataset(datasetPath);
  const merged = mergeDatasetLabels(initialDataset, [entry], new Map([["abc123", "GOOD"]]));
  await saveReviewDataset(merged, datasetPath);

  const reloaded = await loadReviewDataset(datasetPath);
  const labels = labelsFromDataset(reloaded);

  equal(labels.get("abc123"), "GOOD");
  equal(reloaded.labelsByVideoId.abc123?.features.contentType, "narrative_personal");
  equal(reloaded.labelsByVideoId.abc123?.features.subtitleSegmentCount, 3);
  equal(reloaded.labelsByVideoId.abc123?.features.speechPlausibilityScore, 0.78);
  equal(reloaded.labelsByVideoId.abc123?.features.suspiciousReadOnly, false);
});

test("run snapshots are written under the target directory", async () => {
  const tempDir = await mkdtemp(join(tmpdir(), "jp-caption-finder-run-"));
  const entry = makeDeckEntry("abc123");
  const evaluation: EvaluationReport = {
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
      labeledMid: 3,
      labeledBad: 5,
      evaluatedCount: 10,
      labeledCount: 10,
      falsePositiveRate: 0.5,
    },
    full: {
      precisionAt10: 0.3,
      labeledGood: 3,
      labeledMid: 3,
      labeledBad: 4,
      evaluatedCount: 10,
      labeledCount: 10,
      falsePositiveRate: 0.4,
    },
    deltaFilter: 0.1,
    deltaRanking: 0.1,
    deltaTotal: 0.2,
    captionDetectionRate: 0.85,
    removalRate: 0.3,
    falsePositiveRate: 0.4,
    positiveTypePrecisionAt10: 0.5,
    negativeTypeFalsePositiveRate: 0.25,
    top10TypeMix: {
      narrative_personal: 1,
      reflective_personal: 1,
      vlog_routine: 0,
      vlog_shopping: 0,
      vlog_travel: 0,
      learning: 0,
      music: 0,
      unknown: 0,
    },
    validRun: true,
    pass: true,
    verdict: "GO: full system reached the v3 target.",
  };

  const snapshotPath = await saveRunSnapshot(
    {
      queries: ["vlog 日本"],
      topK: 10,
      maxVideos: 20,
      rawTop10: [entry],
      filteredTop10: [entry],
      fullTop10: [entry],
      reviewDeck: [entry],
      probeStats: {
        total: 1,
        ok: 1,
        error: 0,
        unknown: 0,
        hasJapaneseCaptions: 1,
        japaneseManualCount: 1,
        japaneseAutoCount: 0,
        captionsNonJapaneseCount: 0,
        noCaptionsCount: 0,
        captionsUnknownCount: 0,
      },
      filteredOutCount: 0,
      evaluation,
    },
    tempDir
  );

  ok(snapshotPath.startsWith(tempDir));

  const snapshot = JSON.parse(await readFile(snapshotPath, "utf8")) as {
    rawTop10: Array<ReviewDeckEntry>;
    reviewDeck: Array<ReviewDeckEntry>;
  };
  equal(snapshot.rawTop10[0]?.probe.subtitleSegmentCount, 3);
  equal(snapshot.reviewDeck[0]?.probe.speechPlausibilityScore, 0.78);
});

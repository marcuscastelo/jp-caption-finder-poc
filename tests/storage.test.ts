import { mkdtemp } from "node:fs/promises";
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
import type { ReviewDeckEntry } from "../src/types.js";

function makeDeckEntry(videoId: string): ReviewDeckEntry {
  return {
    videoId,
    title: `Video ${videoId}`,
    channelTitle: "Channel",
    webpageUrl: `https://www.youtube.com/watch?v=${videoId}`,
    query: "vlog 日本",
    queryIndex: 0,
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
    },
    score: 5,
    contentType: "vlog_personal",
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
  equal(reloaded.labelsByVideoId.abc123?.features.contentType, "vlog_personal");
});

test("run snapshots are written under the target directory", async () => {
  const tempDir = await mkdtemp(join(tmpdir(), "jp-caption-finder-run-"));
  const entry = makeDeckEntry("abc123");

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
      evaluation: { pass: true },
    },
    tempDir
  );

  ok(snapshotPath.startsWith(tempDir));
});

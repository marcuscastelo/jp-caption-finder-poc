import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { EvaluationReport, ReviewDataset, ReviewDeckEntry, ReviewLabel, StoredReviewLabel } from "./types.js";

export function getDefaultDataDir(): string {
  return join(process.cwd(), "data");
}

export function getDefaultDatasetPath(dataDir = getDefaultDataDir()): string {
  return join(dataDir, "dataset.json");
}

export function getDefaultRunsDir(dataDir = getDefaultDataDir()): string {
  return join(dataDir, "runs");
}

function createEmptyDataset(): ReviewDataset {
  return {
    version: 2,
    labelsByVideoId: {},
  };
}

export async function loadReviewDataset(datasetPath = getDefaultDatasetPath()): Promise<ReviewDataset> {
  try {
    const raw = await readFile(datasetPath, "utf8");
    const parsed = JSON.parse(raw) as Partial<ReviewDataset>;
    if (parsed.version === 2 && parsed.labelsByVideoId && typeof parsed.labelsByVideoId === "object") {
      return {
        version: 2,
        labelsByVideoId: parsed.labelsByVideoId,
      };
    }
  } catch (error: unknown) {
    const code = typeof error === "object" && error && "code" in error ? String((error as { code?: unknown }).code) : "";
    if (code !== "ENOENT") {
      throw error;
    }
  }

  return createEmptyDataset();
}

export function labelsFromDataset(dataset: ReviewDataset): Map<string, ReviewLabel> {
  return new Map(
    Object.values(dataset.labelsByVideoId).map((entry) => [entry.videoId, entry.label] as const)
  );
}

function buildStoredReviewLabel(video: ReviewDeckEntry, label: ReviewLabel, updatedAt: string): StoredReviewLabel {
  return {
    videoId: video.videoId,
    title: video.title,
    webpageUrl: video.webpageUrl,
    label,
    updatedAt,
    features: {
      hasJapaneseCaptions: video.probe.hasJapaneseCaptions,
      manualJapaneseCaptions: video.probe.manualJapaneseCaptions,
      captionProbeStatus: video.probe.status,
      captionState: video.probe.captionState,
      density: video.probe.speechDensity,
      avgChars: video.probe.averageCharsPerLine,
      subtitleSegmentCount: video.probe.subtitleSegmentCount,
      subtitleTimedSegmentCount: video.probe.subtitleTimedSegmentCount,
      subtitleAverageCharsPerSegment: video.probe.subtitleAverageCharsPerSegment,
      subtitleAverageSegmentDurationSeconds: video.probe.subtitleAverageSegmentDurationSeconds,
      subtitleSegmentsPerMinute: video.probe.subtitleSegmentsPerMinute,
      subtitleOralityScore: video.probe.subtitleOralityScore,
      subtitleReadabilityPenalty: video.probe.subtitleReadabilityPenalty,
      speechPlausibilityScore: video.probe.speechPlausibilityScore,
      suspiciousReadOnly: video.probe.suspiciousReadOnly,
      contentType: video.contentType,
    },
  };
}

export function mergeDatasetLabels(
  dataset: ReviewDataset,
  deck: ReviewDeckEntry[],
  labels: Map<string, ReviewLabel>,
  now = new Date().toISOString()
): ReviewDataset {
  const labelsByVideoId = { ...dataset.labelsByVideoId };

  for (const video of deck) {
    const label = labels.get(video.videoId);
    if (!label) {
      continue;
    }

    labelsByVideoId[video.videoId] = buildStoredReviewLabel(video, label, now);
  }

  return {
    version: 2,
    labelsByVideoId,
  };
}

export async function saveReviewDataset(
  dataset: ReviewDataset,
  datasetPath = getDefaultDatasetPath()
): Promise<void> {
  await mkdir(dirname(datasetPath), { recursive: true });
  await writeFile(datasetPath, `${JSON.stringify(dataset, null, 2)}\n`, "utf8");
}

export interface RunSnapshotOptions {
  queries: string[];
  topK: number;
  maxVideos: number;
  rawTop10: ReviewDeckEntry[];
  filteredTop10: ReviewDeckEntry[];
  fullTop10: ReviewDeckEntry[];
  reviewDeck: ReviewDeckEntry[];
  probeStats: {
    total: number;
    ok: number;
    error: number;
    unknown: number;
    hasJapaneseCaptions: number;
    japaneseManualCount: number;
    japaneseAutoCount: number;
    captionsNonJapaneseCount: number;
    noCaptionsCount: number;
    captionsUnknownCount: number;
  };
  filteredOutCount: number;
  evaluation: EvaluationReport;
}

export async function saveRunSnapshot(
  snapshot: RunSnapshotOptions,
  runsDir = getDefaultRunsDir()
): Promise<string> {
  await mkdir(runsDir, { recursive: true });
  const timestamp = new Date().toISOString();
  const filename = `${timestamp.replace(/[:.]/g, "-")}.json`;
  const filepath = join(runsDir, filename);
  await writeFile(
    filepath,
    `${JSON.stringify(
      {
        createdAt: timestamp,
        ...snapshot,
      },
      null,
      2
    )}\n`,
    "utf8"
  );
  return filepath;
}

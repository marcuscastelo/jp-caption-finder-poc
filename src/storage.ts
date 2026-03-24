import { createHash } from "crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type {
  CaptionProbeResult,
  EvaluationReport,
  ProbeErrorType,
  ReviewDataset,
  ReviewDeckEntry,
  ReviewLabel,
  StoredReviewLabel,
} from "./types.js";

export function getDefaultDataDir(): string {
  return join(process.cwd(), "data");
}

export function getDefaultDatasetPath(dataDir = getDefaultDataDir()): string {
  return join(dataDir, "dataset.json");
}

export function getDefaultRunsDir(dataDir = getDefaultDataDir()): string {
  return join(dataDir, "runs");
}

export function getDefaultProbeCachePath(dataDir = getDefaultDataDir()): string {
  return join(dataDir, "probe-cache.json");
}

export function getDefaultProbeRunsDir(dataDir = getDefaultDataDir()): string {
  return join(dataDir, "probe-runs");
}

function createEmptyDataset(): ReviewDataset {
  return {
    version: 2,
    labelsByVideoId: {},
  };
}

export interface StoredProbeCacheEntry {
  videoId: string;
  updatedAt: string;
  probe: CaptionProbeResult;
}

export interface ProbeCacheFile {
  version: 1;
  entriesByVideoId: Record<string, StoredProbeCacheEntry>;
}

export interface StoredRunProbeResult {
  updatedAt: string;
  stable: boolean;
  source: "live" | "cache";
  probe: CaptionProbeResult;
}

export interface ProbeRunState {
  version: 1;
  runKey: string;
  updatedAt: string;
  completed: boolean;
  queries: string[];
  topK: number;
  maxVideos: number;
  totalCandidates: number;
  processedVideos: string[];
  pendingVideos: string[];
  resultsByVideoId: Record<string, StoredRunProbeResult>;
}

export interface ProbeCacheStore {
  get(videoId: string, now?: number): CaptionProbeResult | undefined;
  set(videoId: string, probe: CaptionProbeResult, now?: string): Promise<void>;
  path: string;
}

export interface ProbeRunStateStore {
  initialize(videoIds: string[], resume: boolean): Promise<void>;
  markResult(
    videoId: string,
    probe: CaptionProbeResult,
    options: { stable: boolean; source: "live" | "cache"; now?: string }
  ): Promise<void>;
  complete(now?: string): Promise<void>;
  path: string;
}

const PROBE_CACHE_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const STABLE_PROBE_ERROR_TYPES: ProbeErrorType[] = ["geo_blocked", "login_required"];

function createEmptyProbeCache(): ProbeCacheFile {
  return {
    version: 1,
    entriesByVideoId: {},
  };
}

function createEmptyProbeRunState(options: {
  runKey: string;
  queries: string[];
  topK: number;
  maxVideos: number;
  totalCandidates: number;
  videoIds: string[];
}): ProbeRunState {
  return {
    version: 1,
    runKey: options.runKey,
    updatedAt: new Date().toISOString(),
    completed: false,
    queries: options.queries,
    topK: options.topK,
    maxVideos: options.maxVideos,
    totalCandidates: options.totalCandidates,
    processedVideos: [],
    pendingVideos: [...options.videoIds],
    resultsByVideoId: {},
  };
}

async function writeJson(filepath: string, payload: unknown): Promise<void> {
  await mkdir(dirname(filepath), { recursive: true });
  await writeFile(filepath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
}

export function isStableProbeResult(probe: CaptionProbeResult): boolean {
  if (probe.status !== "error") {
    return true;
  }

  return probe.errorType ? STABLE_PROBE_ERROR_TYPES.includes(probe.errorType) : false;
}

export function buildProbeRunKey(options: {
  queries: string[];
  topK: number;
  maxVideos: number;
}): string {
  return createHash("sha1")
    .update(JSON.stringify(options))
    .digest("hex")
    .slice(0, 12);
}

export function getProbeRunStatePath(
  options: { queries: string[]; topK: number; maxVideos: number },
  runsDir = getDefaultProbeRunsDir()
): string {
  return join(runsDir, `${buildProbeRunKey(options)}.json`);
}

export async function loadProbeCache(cachePath = getDefaultProbeCachePath()): Promise<ProbeCacheFile> {
  try {
    const raw = await readFile(cachePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<ProbeCacheFile>;
    if (parsed.version === 1 && parsed.entriesByVideoId && typeof parsed.entriesByVideoId === "object") {
      return {
        version: 1,
        entriesByVideoId: parsed.entriesByVideoId,
      };
    }
  } catch (error: unknown) {
    const code = typeof error === "object" && error && "code" in error ? String((error as { code?: unknown }).code) : "";
    if (code !== "ENOENT") {
      throw error;
    }
  }

  return createEmptyProbeCache();
}

export async function loadProbeRunState(statePath: string): Promise<ProbeRunState | undefined> {
  try {
    const raw = await readFile(statePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<ProbeRunState>;
    if (
      parsed.version === 1 &&
      Array.isArray(parsed.processedVideos) &&
      Array.isArray(parsed.pendingVideos) &&
      parsed.resultsByVideoId &&
      typeof parsed.resultsByVideoId === "object"
    ) {
      return {
        version: 1,
        runKey: String(parsed.runKey ?? ""),
        updatedAt: String(parsed.updatedAt ?? ""),
        completed: Boolean(parsed.completed),
        queries: Array.isArray(parsed.queries) ? parsed.queries.map(String) : [],
        topK: Number(parsed.topK ?? 0),
        maxVideos: Number(parsed.maxVideos ?? 0),
        totalCandidates: Number(parsed.totalCandidates ?? 0),
        processedVideos: parsed.processedVideos.map(String),
        pendingVideos: parsed.pendingVideos.map(String),
        resultsByVideoId: parsed.resultsByVideoId,
      };
    }
  } catch (error: unknown) {
    const code = typeof error === "object" && error && "code" in error ? String((error as { code?: unknown }).code) : "";
    if (code !== "ENOENT") {
      throw error;
    }
  }

  return undefined;
}

export async function saveProbeCache(cache: ProbeCacheFile, cachePath = getDefaultProbeCachePath()): Promise<void> {
  await writeJson(cachePath, cache);
}

export async function saveProbeRunState(state: ProbeRunState, statePath: string): Promise<void> {
  await writeJson(statePath, state);
}

export async function createProbeCacheStore(cachePath = getDefaultProbeCachePath()): Promise<ProbeCacheStore> {
  const cache = await loadProbeCache(cachePath);
  let writeQueue = Promise.resolve();

  return {
    path: cachePath,
    get(videoId, now = Date.now()) {
      const entry = cache.entriesByVideoId[videoId];
      if (!entry) {
        return undefined;
      }

      const updatedAtMs = Date.parse(entry.updatedAt);
      if (!Number.isFinite(updatedAtMs) || now - updatedAtMs > PROBE_CACHE_TTL_MS) {
        return undefined;
      }

      return entry.probe;
    },
    async set(videoId, probe, now = new Date().toISOString()) {
      cache.entriesByVideoId[videoId] = {
        videoId,
        updatedAt: now,
        probe,
      };

      writeQueue = writeQueue.then(() => saveProbeCache(cache, cachePath));
      await writeQueue;
    },
  };
}

export async function createProbeRunStateStore(options: {
  queries: string[];
  topK: number;
  maxVideos: number;
  dataDir?: string;
}): Promise<ProbeRunStateStore> {
  const statePath = getProbeRunStatePath(
    {
      queries: options.queries,
      topK: options.topK,
      maxVideos: options.maxVideos,
    },
    getDefaultProbeRunsDir(options.dataDir)
  );
  let state = await loadProbeRunState(statePath);
  let writeQueue = Promise.resolve();

  async function persist(): Promise<void> {
    writeQueue = writeQueue.then(() => saveProbeRunState(state!, statePath));
    await writeQueue;
  }

  return {
    path: statePath,
    async initialize(videoIds, resume) {
      if (!resume || !state) {
        state = createEmptyProbeRunState({
          runKey: buildProbeRunKey({
            queries: options.queries,
            topK: options.topK,
            maxVideos: options.maxVideos,
          }),
          queries: options.queries,
          topK: options.topK,
          maxVideos: options.maxVideos,
          totalCandidates: videoIds.length,
          videoIds,
        });
        await persist();
        return;
      }

      const processed = new Set(state.processedVideos.filter((videoId) => videoIds.includes(videoId)));
      const pending = videoIds.filter((videoId) => !processed.has(videoId));
      state = {
        ...state,
        updatedAt: new Date().toISOString(),
        completed: false,
        totalCandidates: videoIds.length,
        processedVideos: [...processed],
        pendingVideos: pending,
      };
      await persist();
    },
    async markResult(videoId, probe, optionsForResult) {
      if (!state) {
        return;
      }

      const processed = new Set(state.processedVideos);
      const pending = new Set(state.pendingVideos);

      if (optionsForResult.stable) {
        processed.add(videoId);
        pending.delete(videoId);
      } else {
        processed.delete(videoId);
        pending.add(videoId);
      }

      state = {
        ...state,
        updatedAt: optionsForResult.now ?? new Date().toISOString(),
        completed: false,
        processedVideos: Array.from(processed),
        pendingVideos: Array.from(pending),
        resultsByVideoId: {
          ...state.resultsByVideoId,
          [videoId]: {
            updatedAt: optionsForResult.now ?? new Date().toISOString(),
            stable: optionsForResult.stable,
            source: optionsForResult.source,
            probe,
          },
        },
      };
      await persist();
    },
    async complete(now = new Date().toISOString()) {
      if (!state) {
        return;
      }

      state = {
        ...state,
        updatedAt: now,
        completed: state.pendingVideos.length === 0,
      };
      await persist();
    },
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

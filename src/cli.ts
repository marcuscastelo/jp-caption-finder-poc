import type { ReviewDeckEntry, ReviewLabel, ScoredVideo } from "./types.js";
import { formatDecimal, truncate } from "./utils.js";
import { renderTable, type TableColumn } from "./render.js";
import { createSpawnCommandRunner } from "./command-runner.js";
import { runPipeline } from "./pipeline.js";
import { loadEnvFile } from "./env.js";
import { buildReviewDeck, collectReviewLabels } from "./review.js";
import { buildEvaluationReport, computePrecisionAt10, computeTop10TypeMix } from "./eval.js";
import { isNegativeContentType, isPositiveContentType } from "./scoring.js";
import { buildPreviewReport, renderPreviewReport } from "./preview.js";
import { parseArgs, resolveQueries } from "./cli-options.js";
import {
  labelsFromDataset,
  loadReviewDataset,
  mergeDatasetLabels,
  saveReviewDataset,
  saveRunSnapshot,
} from "./storage.js";
type DisplayVideo = ScoredVideo & { label: string };

function createLogger() {
  return (message: string): void => {
    console.error(`[${new Date().toISOString()}] ${message}`);
  };
}

function printUsage(): void {
  console.log(`jp-caption-finder

Usage:
  jp-caption-finder [--mode eval|preview] [--query "text"]... [--top-k 30] [--max-videos 300] [--preview-quality strict|balanced] [--resume] [--no-review] [--caption-debug] [--api-key KEY]

Examples:
  jp-caption-finder --mode preview
  jp-caption-finder --mode=preview --preview-quality balanced --query "vlog 日本" --query "海外生活 日本人"
  jp-caption-finder --mode preview --resume
  jp-caption-finder --mode eval --top-k 20 --max-videos 60

Environment:
  YOUTUBE_API_KEY=...
  cookies.txt in the project root is picked up automatically, or set YTDLP_COOKIES_FILE=/path/to/cookies.txt
`);
}

function formatNullableFlag(value: boolean | null): string {
  if (value === true) {
    return "yes";
  }
  if (value === false) {
    return "no";
  }
  return "unknown";
}

function formatManual(video: ScoredVideo): string {
  if (video.probe.japaneseCaptionKind === "both") {
    return "both";
  }
  if (video.probe.japaneseCaptionKind === "manual") {
    return "manual";
  }
  if (video.probe.japaneseCaptionKind === "auto") {
    return "auto";
  }
  if (video.probe.japaneseCaptionKind === "unknown") {
    return "unknown";
  }
  return "-";
}

function createVideoTableColumns(): TableColumn<DisplayVideo>[] {
  return [
    {
      header: "video_id",
      value: (video) => video.videoId,
    },
    {
      header: "title",
      value: (video) => truncate(video.title, 54),
    },
    {
      header: "type",
      value: (video) => video.contentType,
    },
    {
      header: "has_jp",
      value: (video) => formatNullableFlag(video.probe.hasJapaneseCaptions),
    },
    {
      header: "manual",
      value: (video) => formatManual(video),
    },
    {
      header: "density",
      value: (video) => formatDecimal(video.probe.speechDensity ?? undefined, 3),
    },
    {
      header: "avg_chars",
      value: (video) => formatDecimal(video.probe.averageCharsPerLine ?? undefined, 1),
    },
    {
      header: "seg_s",
      value: (video) => formatDecimal(video.probe.subtitleAverageSegmentDurationSeconds ?? undefined, 1),
    },
    {
      header: "orality",
      value: (video) => formatDecimal(video.probe.subtitleOralityScore ?? undefined, 3),
    },
    {
      header: "read_pen",
      value: (video) => formatDecimal(video.probe.subtitleReadabilityPenalty ?? undefined, 3),
    },
    {
      header: "plaus",
      value: (video) => formatDecimal(video.probe.speechPlausibilityScore ?? undefined, 3),
    },
    {
      header: "suspect",
      value: (video) => formatNullableFlag(video.probe.suspiciousReadOnly),
    },
    {
      header: "score",
      value: (video) => formatDecimal(video.score, 2),
      align: "right",
    },
    {
      header: "label",
      value: (video) => video.label,
    },
  ];
}

function toDisplayRows(videos: ScoredVideo[], labels: Map<string, ReviewLabel>): DisplayVideo[] {
  return videos.map((video) => ({
    ...video,
    label: labels.get(video.videoId) ?? "-",
  }));
}

function printSection(title: string, rows: ScoredVideo[], labels: Map<string, ReviewLabel>): void {
  console.log(`\n${title}`);
  console.log(renderTable(toDisplayRows(rows, labels), createVideoTableColumns()));
}

function countMissingLabels(deck: ReviewDeckEntry[], labels: Map<string, ReviewLabel>): number {
  return deck.filter((video) => !labels.has(video.videoId)).length;
}

function formatTypeMix(mix: Record<string, number>): string {
  return Object.entries(mix)
    .filter(([, count]) => count > 0)
    .map(([type, count]) => `${type}=${count}`)
    .join(", ") || "-";
}

function decorateForSnapshot(
  videos: ScoredVideo[],
  deck: ReviewDeckEntry[],
  labels: Map<string, ReviewLabel>
): Array<ScoredVideo & { label?: ReviewLabel; inRawTop10: boolean; inFilteredTop10: boolean; inFullTop10: boolean }> {
  const deckById = new Map(deck.map((video) => [video.videoId, video] as const));

  return videos.map((video) => {
    const reviewEntry = deckById.get(video.videoId);
    return {
      ...video,
      label: labels.get(video.videoId),
      inRawTop10: reviewEntry?.inRawTop10 ?? false,
      inFilteredTop10: reviewEntry?.inFilteredTop10 ?? false,
      inFullTop10: reviewEntry?.inFullTop10 ?? false,
    };
  });
}

async function runEvalMode(
  result: Awaited<ReturnType<typeof runPipeline>>,
  queries: string[],
  args: ReturnType<typeof parseArgs>,
  reviewEnabled: boolean,
  log: (message: string) => void
): Promise<number> {
  const rawTop10 = result.rawBaselineRanking.slice(0, 10);
  const filteredTop10 = result.filteredBaselineRanking.slice(0, 10);
  const fullTop10 = result.fullSystemRanking.slice(0, 10);
  const reviewDeck = buildReviewDeck(result.rawBaselineRanking, result.filteredBaselineRanking, result.fullSystemRanking, 10);

  const existingDataset = await loadReviewDataset();
  const existingLabels = labelsFromDataset(existingDataset);
  const missingLabelCount = countMissingLabels(reviewDeck, existingLabels);
  log(
    `[storage] dataset_labels=${existingLabels.size} review_deck=${reviewDeck.length} missing_labels=${missingLabelCount}`
  );

  let labels = existingLabels;
  if (reviewEnabled && missingLabelCount > 0) {
    console.log(
      `\nManual review deck: ${reviewDeck.length} videos. Reusing ${reviewDeck.length - missingLabelCount} stored labels and asking for ${missingLabelCount} new labels.`
    );
    labels = await collectReviewLabels(reviewDeck, existingLabels);
  } else if (reviewEnabled) {
    console.log("\nManual review skipped because all videos in the review deck already have stored labels.");
  } else {
    log("[review] skipped interactive review disabled or stdin is not a TTY");
    console.log("\nManual review skipped because stdin is not interactive or --no-review was provided.");
  }

  const mergedDataset = mergeDatasetLabels(existingDataset, reviewDeck, labels);
  await saveReviewDataset(mergedDataset);
  log(`[storage] dataset saved labels=${Object.keys(mergedDataset.labelsByVideoId).length}`);

  const rawMetric = computePrecisionAt10(result.rawBaselineRanking, labels);
  const filteredMetric = computePrecisionAt10(result.filteredBaselineRanking, labels);
  const fullMetric = computePrecisionAt10(result.fullSystemRanking, labels);
  const positiveTypeMetric = computePrecisionAt10(
    result.fullSystemRanking.filter((video) => isPositiveContentType(video.contentType)),
    labels
  );
  const negativeTypeMetric = computePrecisionAt10(
    result.fullSystemRanking.filter((video) => isNegativeContentType(video.contentType)),
    labels
  );
  const evaluation = buildEvaluationReport({
    raw: rawMetric,
    filtered: filteredMetric,
    full: fullMetric,
    captionDetectionRate:
      result.probeStats.total > 0 ? result.probeStats.hasJapaneseCaptions / result.probeStats.total : 0,
    removalRate: result.candidates.length > 0 ? result.filteredOutCount / result.candidates.length : 0,
    positiveTypePrecisionAt10: positiveTypeMetric.precisionAt10,
    negativeTypeFalsePositiveRate: negativeTypeMetric.falsePositiveRate,
    top10TypeMix: computeTop10TypeMix(result.fullSystemRanking),
  });

  console.log(`Queries: ${queries.join(" | ")}`);
  console.log(`Candidates collected: ${result.candidates.length}`);
  console.log(`Caption probe status: ok=${result.probeStats.ok}, error=${result.probeStats.error}, unknown=${result.probeStats.unknown}`);
  console.log(`Probe success rate: ${formatDecimal(result.probeStats.successRate * 100, 1)}%`);
  console.log(`Probe error rate: ${formatDecimal(result.probeStats.errorRate * 100, 1)}%`);
  console.log(
    `Probe error breakdown: ${formatTypeMix(result.probeStats.errorBreakdown)}`
  );
  console.log(
    `Captions: ${result.probeStats.hasJapaneseCaptions}/${result.probeStats.total} JP, ${result.probeStats.japaneseManualCount} manual, ${result.probeStats.japaneseAutoCount} auto`
  );
  console.log(
    `Caption states: non_japanese=${result.probeStats.captionsNonJapaneseCount}, no_captions=${result.probeStats.noCaptionsCount}, unknown=${result.probeStats.captionsUnknownCount}`
  );
  console.log(
    `Read-only suspicious: ${result.scoredVideos.filter((video) => video.probe.suspiciousReadOnly === true).length}/${result.scoredVideos.length}`
  );
  console.log(`Hard-filtered: ${result.filteredOutCount}/${result.candidates.length}`);

  printSection("Raw baseline top 10", rawTop10, labels);
  printSection("Filtered baseline top 10", filteredTop10, labels);
  printSection("Full system top 10", fullTop10, labels);

  log(
    `[eval] raw_p10=${formatDecimal(rawMetric.precisionAt10 * 100, 1)}% filtered_p10=${formatDecimal(filteredMetric.precisionAt10 * 100, 1)}% full_p10=${formatDecimal(fullMetric.precisionAt10 * 100, 1)}% removal_rate=${formatDecimal(evaluation.removalRate * 100, 1)}% verdict=${evaluation.verdict}`
  );
  console.log("\nEvaluation");
  console.log(
    `Caption probe ok rate: ${formatDecimal(result.probeStats.successRate * 100, 1)}%`
  );
  console.log(
    `Caption probe error rate: ${formatDecimal(result.probeStats.errorRate * 100, 1)}%`
  );
  console.log(
    `Caption probe unknown rate: ${formatDecimal((result.probeStats.unknown / Math.max(result.probeStats.total, 1)) * 100, 1)}%`
  );
  if (!evaluation.validRun) {
    console.log(
      `[eval] INVALID_RUN: ${evaluation.invalidReason ?? "caption detection rate too low"}`
    );
    console.log("Diagnostic metrics below are not trustworthy.");
  }
  console.log(
    `Raw baseline precision@10: ${formatDecimal(rawMetric.precisionAt10 * 100, 1)}% (${rawMetric.labeledCount}/${rawMetric.evaluatedCount} labeled)`
  );
  console.log(
    `Filtered baseline precision@10: ${formatDecimal(filteredMetric.precisionAt10 * 100, 1)}% (${filteredMetric.labeledCount}/${filteredMetric.evaluatedCount} labeled)`
  );
  console.log(
    `Full system precision@10: ${formatDecimal(fullMetric.precisionAt10 * 100, 1)}% (${fullMetric.labeledCount}/${fullMetric.evaluatedCount} labeled)`
  );
  console.log(`Delta (filter): ${formatDecimal(evaluation.deltaFilter * 100, 1)}%`);
  console.log(`Delta (ranking): ${formatDecimal(evaluation.deltaRanking * 100, 1)}%`);
  console.log(`Delta (total): ${formatDecimal(evaluation.deltaTotal * 100, 1)}%`);
  console.log(`Caption detection rate: ${formatDecimal(evaluation.captionDetectionRate * 100, 1)}%`);
  console.log(`Removal rate: ${formatDecimal(evaluation.removalRate * 100, 1)}%`);
  console.log(
    `False positive rate: ${evaluation.falsePositiveRate === undefined ? "-" : `${formatDecimal(evaluation.falsePositiveRate * 100, 1)}%`}`
  );
  console.log(`Top10 type mix: ${formatTypeMix(evaluation.top10TypeMix)}`);
  console.log(
    `Positive-type precision@10 (narrative/reflective): ${formatDecimal(evaluation.positiveTypePrecisionAt10 * 100, 1)}%`
  );
  console.log(
    `Negative-type false positive rate (routine/shopping/travel): ${formatDecimal(evaluation.negativeTypeFalsePositiveRate * 100, 1)}%`
  );
  console.log(`Verdict: ${evaluation.verdict}`);

  const snapshotPath = await saveRunSnapshot({
    queries,
    topK: args.topK,
    maxVideos: args.maxVideos,
    rawTop10: decorateForSnapshot(rawTop10, reviewDeck, labels),
    filteredTop10: decorateForSnapshot(filteredTop10, reviewDeck, labels),
    fullTop10: decorateForSnapshot(fullTop10, reviewDeck, labels),
    reviewDeck: decorateForSnapshot(reviewDeck, reviewDeck, labels),
    probeStats: result.probeStats,
    filteredOutCount: result.filteredOutCount,
    evaluation,
  });
  log(`[storage] run snapshot saved ${snapshotPath}`);

  return 0;
}

async function main(): Promise<number> {
  loadEnvFile();
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printUsage();
    return 0;
  }

  const queries = resolveQueries(args.queries);
  const commandRunner = createSpawnCommandRunner();
  const reviewEnabled = args.review && Boolean(process.stdin?.isTTY);
  const log = createLogger();

  log(
    `[cli] start mode=${args.mode} queries=${queries.length} topK=${args.topK} maxVideos=${args.maxVideos} review=${reviewEnabled ? "on" : "off"} preview_quality=${args.previewQuality} resume=${args.resume ? "on" : "off"}`
  );

  const result = await runPipeline({
    queries,
    topK: args.topK,
    maxVideos: args.maxVideos,
    apiKey: args.apiKey,
    commandRunner,
    logger: log,
    captionDebug: args.captionDebug,
    resume: args.resume,
  });

  if (args.mode === "preview") {
    const previewReport = buildPreviewReport(result, args.previewQuality);
    log(
      `[preview] quality=${previewReport.quality} unique_high_confidence=${previewReport.uniqueHighConfidenceCount}/${previewReport.totalCandidates} coverage_at_3=${previewReport.coverageAt3Count}/${previewReport.sections.length}`
    );
    console.log(`Queries: ${queries.join(" | ")}`);
    console.log(`Probe success rate: ${formatDecimal(result.probeStats.successRate * 100, 1)}%`);
    console.log(`Probe error rate: ${formatDecimal(result.probeStats.errorRate * 100, 1)}%`);
    console.log(`Probe error breakdown: ${formatTypeMix(result.probeStats.errorBreakdown)}`);
    console.log(renderPreviewReport(previewReport));
    return 0;
  }

  return runEvalMode(result, queries, args, reviewEnabled, log);
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});

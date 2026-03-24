import type { ScoredVideo } from "./types.js";
import { formatDecimal, formatDuration, truncate } from "./utils.js";
import { renderTable, type TableColumn } from "./render.js";
import { createSpawnCommandRunner } from "./command-runner.js";
import { runPipeline } from "./pipeline.js";
import { buildReviewDeck, collectReviewLabels } from "./review.js";
import { computePrecisionAt10, buildEvaluationReport } from "./eval.js";
import type { ReviewLabel } from "./types.js";

interface ParsedArgs {
  queries: string[];
  topK: number;
  maxVideos: number;
  review: boolean;
  apiKey?: string;
  help: boolean;
}

const DEFAULT_QUERIES = ["vlog 日本", "海外生活 日本人", "一日 密着", "日本 生活 vlog"];
type DisplayVideo = ScoredVideo & { label: string };

function createLogger() {
  return (message: string): void => {
    console.error(`[${new Date().toISOString()}] ${message}`);
  };
}

function printUsage(): void {
  console.log(`jp-caption-finder

Usage:
  jp-caption-finder [--query "text"]... [--top-k 30] [--max-videos 100] [--no-review] [--api-key KEY]

Examples:
  jp-caption-finder --query "vlog 日本" --query "海外生活 日本人"
  jp-caption-finder --top-k 20 --max-videos 60
`);
}

function parseArgs(argv: string[]): ParsedArgs {
  const queries: string[] = [];
  let topK = 30;
  let maxVideos = 100;
  let review = true;
  let apiKey = process.env.YOUTUBE_API_KEY;
  let help = false;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg === "--help" || arg === "-h") {
      help = true;
      continue;
    }
    if (arg === "--no-review") {
      review = false;
      continue;
    }
    if (arg === "--review") {
      review = true;
      continue;
    }
    if (arg === "--query") {
      const value = argv[index + 1];
      if (value) {
        queries.push(value);
        index += 1;
      }
      continue;
    }
    if (arg === "--top-k") {
      const value = Number(argv[index + 1]);
      if (Number.isFinite(value) && value > 0) {
        topK = Math.floor(value);
      }
      index += 1;
      continue;
    }
    if (arg === "--max-videos") {
      const value = Number(argv[index + 1]);
      if (Number.isFinite(value) && value > 0) {
        maxVideos = Math.floor(value);
      }
      index += 1;
      continue;
    }
    if (arg === "--api-key") {
      apiKey = argv[index + 1] || apiKey;
      index += 1;
      continue;
    }
  }

  return {
    queries,
    topK,
    maxVideos,
    review,
    apiKey,
    help,
  };
}

function formatLabel(video: ScoredVideo): string {
  if (video.probe.hasManualJp) {
    return "manual";
  }
  if (video.probe.hasAutoJp) {
    return "auto";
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
      header: "has_jp",
      value: (video) => (video.probe.hasJp ? "yes" : "no"),
    },
    {
      header: "manual",
      value: (video) => formatLabel(video),
    },
    {
      header: "duration",
      value: (video) => formatDuration(video.probe.durationSeconds ?? video.durationSeconds),
    },
    {
      header: "density",
      value: (video) => formatDecimal(video.probe.speechDensity, 3),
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

function printSection(
  title: string,
  rows: ScoredVideo[],
  labels: Map<string, ReviewLabel> = new Map<string, ReviewLabel>()
): void {
  console.log(`\n${title}`);
  console.log(renderTable(toDisplayRows(rows, labels), createVideoTableColumns()));
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printUsage();
    return 0;
  }

  const queries = args.queries.length > 0 ? args.queries : DEFAULT_QUERIES;
  const commandRunner = createSpawnCommandRunner();
  const reviewEnabled = args.review && Boolean(process.stdin?.isTTY);
  const log = createLogger();

  log(
    `[cli] start queries=${queries.length} topK=${args.topK} maxVideos=${args.maxVideos} review=${reviewEnabled ? "on" : "off"}`
  );

  const result = await runPipeline({
    queries,
    topK: args.topK,
    maxVideos: args.maxVideos,
    apiKey: args.apiKey,
    commandRunner,
    logger: log,
  });

  console.log(`Queries: ${queries.join(" | ")}`);
  console.log(`Candidates collected: ${result.candidates.length}`);
  console.log(
    `Captions: ${result.probeStats.hasJp}/${result.probeStats.total} JP, ${result.probeStats.manualJp} manual, ${result.probeStats.autoJp} auto`
  );
  log(
    `[cli] finished candidates=${result.candidates.length} scored=${result.scoredVideos.length} jp=${result.probeStats.hasJp}/${result.probeStats.total} manual=${result.probeStats.manualJp} auto=${result.probeStats.autoJp}`
  );

  const heuristicTop10 = result.heuristicRanking.slice(0, 10);
  const baselineTop10 = result.baselineRanking.slice(0, 10);

  printSection("Heuristic top 10", heuristicTop10);
  printSection("Baseline top 10", baselineTop10);

  if (!reviewEnabled) {
    log("[review] skipped interactive review disabled or stdin is not a TTY");
    console.log("\nManual review skipped because stdin is not interactive or --no-review was provided.");
    return 0;
  }

  const reviewDeck = buildReviewDeck(heuristicTop10, baselineTop10, 10);
  log(
    `[review] deck_size=${reviewDeck.length} heuristic_top10=${heuristicTop10.length} baseline_top10=${baselineTop10.length}`
  );
  console.log(
    `\nManual review deck: ${reviewDeck.length} videos. Label each item as GOOD, MID or BAD.`
  );
  const labels = await collectReviewLabels(reviewDeck);

  const heuristicMetric = computePrecisionAt10(result.heuristicRanking, labels);
  const baselineMetric = computePrecisionAt10(result.baselineRanking, labels);
  const evaluation = buildEvaluationReport({
    heuristic: heuristicMetric,
    baseline: baselineMetric,
    captionDetectionRate: result.probeStats.total > 0 ? result.probeStats.hasJp / result.probeStats.total : 0,
  });

  const labeledHeuristicTop10 = toDisplayRows(heuristicTop10, labels);
  const labeledBaselineTop10 = toDisplayRows(baselineTop10, labels);

  printSection("Heuristic top 10 (labeled)", labeledHeuristicTop10, labels);
  printSection("Baseline top 10 (labeled)", labeledBaselineTop10, labels);

  log(
    `[eval] heuristic_p10=${formatDecimal(heuristicMetric.precisionAt10 * 100, 1)}% baseline_p10=${formatDecimal(baselineMetric.precisionAt10 * 100, 1)}% caption_rate=${formatDecimal(evaluation.captionDetectionRate * 100, 1)}% verdict=${evaluation.verdict}`
  );
  console.log("\nEvaluation");
  console.log(`Heuristic precision@10: ${formatDecimal(heuristicMetric.precisionAt10 * 100, 1)}%`);
  console.log(`Baseline precision@10: ${formatDecimal(baselineMetric.precisionAt10 * 100, 1)}%`);
  console.log(`Caption detection rate: ${formatDecimal(evaluation.captionDetectionRate * 100, 1)}%`);
  console.log(`Verdict: ${evaluation.verdict}`);

  return 0;
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});

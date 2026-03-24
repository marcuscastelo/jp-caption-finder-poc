import type {
  ContentType,
  EvaluationMetric,
  EvaluationReport,
  ReviewLabel,
  ScoredVideo,
} from "./types.js";

function createEmptyTypeMix(): Record<ContentType, number> {
  return {
    vlog_personal: 0,
    thinking_narrative: 0,
    travel_aesthetic: 0,
    learning: 0,
    music: 0,
    unknown: 0,
  };
}

export function computePrecisionAt10(
  ranking: ScoredVideo[],
  labels: Map<string, ReviewLabel>
): EvaluationMetric {
  const top = ranking.slice(0, 10);
  const evaluatedCount = top.length;

  let labeledGood = 0;
  let labeledMid = 0;
  let labeledBad = 0;
  let labeledCount = 0;

  for (const video of top) {
    const label = labels.get(video.videoId);
    if (!label) {
      continue;
    }

    labeledCount += 1;
    if (label === "GOOD") {
      labeledGood += 1;
    } else if (label === "MID") {
      labeledMid += 1;
    } else if (label === "BAD") {
      labeledBad += 1;
    }
  }

  return {
    precisionAt10: evaluatedCount > 0 ? labeledGood / evaluatedCount : 0,
    labeledGood,
    labeledMid,
    labeledBad,
    evaluatedCount,
    labeledCount,
    falsePositiveRate: evaluatedCount > 0 ? labeledBad / evaluatedCount : 0,
  };
}

export function computeTop10TypeMix(ranking: ScoredVideo[]): Record<ContentType, number> {
  const mix = createEmptyTypeMix();

  for (const video of ranking.slice(0, 10)) {
    mix[video.contentType] += 1;
  }

  return mix;
}

export function buildEvaluationReport(options: {
  raw: EvaluationMetric;
  filtered: EvaluationMetric;
  full: EvaluationMetric;
  captionDetectionRate: number;
  removalRate: number;
  top10TypeMix: Record<ContentType, number>;
}): EvaluationReport {
  const deltaFilter = options.filtered.precisionAt10 - options.raw.precisionAt10;
  const deltaRanking = options.full.precisionAt10 - options.filtered.precisionAt10;
  const deltaTotal = options.full.precisionAt10 - options.raw.precisionAt10;
  const validRun = options.captionDetectionRate >= 0.5;
  const invalidReason = validRun
    ? undefined
    : `caption detection rate too low (${(options.captionDetectionRate * 100).toFixed(1)}%)`;

  const pass =
    validRun &&
    options.full.precisionAt10 >= 0.6 &&
    options.filtered.precisionAt10 > options.raw.precisionAt10 &&
    options.full.precisionAt10 >= options.filtered.precisionAt10;

  const verdict = !validRun
    ? `INVALID_RUN: ${invalidReason}. Reason: subtitle probe regression or incompatible candidate set.`
    : pass
      ? "GO: full system reached the target precision and improved over raw + filtered baselines."
      : "NO-GO: ranking or filtering still is not strong enough to hit the v2 target.";

  return {
    raw: options.raw,
    filtered: options.filtered,
    full: options.full,
    deltaFilter,
    deltaRanking,
    deltaTotal,
    captionDetectionRate: options.captionDetectionRate,
    removalRate: options.removalRate,
    falsePositiveRate: options.full.labeledCount > 0 ? options.full.falsePositiveRate : undefined,
    top10TypeMix: options.top10TypeMix,
    validRun,
    invalidReason,
    pass,
    verdict,
  };
}

import type { EvaluationMetric, EvaluationReport, ReviewLabel, ScoredVideo } from "./types.js";

export function computePrecisionAt10(
  ranking: ScoredVideo[],
  labels: Map<string, ReviewLabel>
): EvaluationMetric {
  const top = ranking.slice(0, 10);
  const evaluatedCount = top.length;

  let labeledGood = 0;
  let labeledMid = 0;
  let labeledBad = 0;

  for (const video of top) {
    const label = labels.get(video.videoId);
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
  };
}

export function buildEvaluationReport(options: {
  heuristic: EvaluationMetric;
  baseline: EvaluationMetric;
  captionDetectionRate: number;
}): EvaluationReport {
  const pass =
    options.captionDetectionRate >= 0.8 &&
    options.heuristic.precisionAt10 > options.baseline.precisionAt10;

  const verdict = pass
    ? "GO: the heuristic ranking beats baseline and caption detection is stable enough."
    : "NO-GO: one or more kill criteria still look weak.";

  return {
    heuristic: options.heuristic,
    baseline: options.baseline,
    captionDetectionRate: options.captionDetectionRate,
    pass,
    verdict,
  };
}


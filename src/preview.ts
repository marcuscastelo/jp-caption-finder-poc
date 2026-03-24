import type { PipelineResult, ScoredVideo } from "./types.js";
import type { PreviewQuality } from "./cli-options.js";
import { formatDecimal } from "./utils.js";

export interface PreviewQuerySection {
  query: string;
  queryIndex: number;
  candidateCount: number;
  highConfidenceVideos: ScoredVideo[];
  nearGoodVideos: ScoredVideo[];
  coverage: number;
  yield: number;
}

export interface PreviewReport {
  quality: PreviewQuality;
  totalCandidates: number;
  uniqueHighConfidenceCount: number;
  batchYield: number;
  coverageAt3Count: number;
  emptyQueriesCount: number;
  sections: PreviewQuerySection[];
}

function qualifiesForStrictPreview(video: ScoredVideo): boolean {
  return (
    video.score >= 7.5 &&
    (video.probe.speechPlausibilityScore ?? -Infinity) >= 0.5 &&
    video.probe.suspiciousReadOnly !== true &&
    video.isHardFiltered === false
  );
}

function qualifiesForNearGoodPreview(video: ScoredVideo): boolean {
  return (
    video.score >= 7.0 &&
    (video.probe.speechPlausibilityScore ?? -Infinity) >= 0.45 &&
    video.probe.suspiciousReadOnly !== true &&
    video.isHardFiltered === false
  );
}

function includesQuery(video: ScoredVideo, queryIndex: number): boolean {
  return video.matchedQueryIndices.includes(queryIndex);
}

function toPreviewTier(
  video: ScoredVideo,
  quality: PreviewQuality
): "high_confidence" | "near_good" | undefined {
  if (qualifiesForStrictPreview(video)) {
    return "high_confidence";
  }

  if (quality === "balanced" && qualifiesForNearGoodPreview(video)) {
    return "near_good";
  }

  return undefined;
}

export function buildPreviewReport(
  result: PipelineResult,
  quality: PreviewQuality
): PreviewReport {
  const sections: PreviewQuerySection[] = result.queries.map((query, queryIndex) => {
    const candidateCount = result.candidates.filter((candidate) =>
      candidate.matchedQueryIndices.includes(queryIndex)
    ).length;
    const highConfidenceVideos: ScoredVideo[] = [];
    const nearGoodVideos: ScoredVideo[] = [];

    for (const video of result.fullSystemRanking) {
      if (!includesQuery(video, queryIndex)) {
        continue;
      }

      const tier = toPreviewTier(video, quality);
      if (tier === "high_confidence") {
        highConfidenceVideos.push(video);
      } else if (tier === "near_good") {
        nearGoodVideos.push(video);
      }
    }

    const coverage = candidateCount > 0 ? highConfidenceVideos.length / candidateCount : 0;

    return {
      query,
      queryIndex,
      candidateCount,
      highConfidenceVideos,
      nearGoodVideos,
      coverage,
      yield: coverage,
    };
  });

  const uniqueHighConfidenceCount = new Set(
    sections.flatMap((section) => section.highConfidenceVideos.map((video) => video.videoId))
  ).size;

  return {
    quality,
    totalCandidates: result.candidates.length,
    uniqueHighConfidenceCount,
    batchYield: result.candidates.length > 0 ? uniqueHighConfidenceCount / result.candidates.length : 0,
    coverageAt3Count: sections.filter((section) => section.highConfidenceVideos.length >= 3).length,
    emptyQueriesCount: sections.filter((section) => section.highConfidenceVideos.length === 0).length,
    sections,
  };
}

function formatManualFlag(video: ScoredVideo): string {
  if (video.probe.manualJapaneseCaptions === true) {
    return "yes";
  }
  if (video.probe.manualJapaneseCaptions === false) {
    return "no";
  }
  return "unknown";
}

function renderPreviewVideo(video: ScoredVideo, index: number): string[] {
  return [
    `[${index + 1}] ${video.title}`,
    video.webpageUrl,
    `Score: ${formatDecimal(video.score, 2)} | Type: ${video.contentType} | Manual: ${formatManualFlag(video)} | Plausibility: ${formatDecimal(video.probe.speechPlausibilityScore ?? undefined, 3)}`,
  ];
}

export function renderPreviewReport(report: PreviewReport): string {
  const lines: string[] = [
    `Preview mode: ${report.quality}`,
    `Candidates collected: ${report.totalCandidates}`,
    `yield: ${report.uniqueHighConfidenceCount}/${report.totalCandidates} unique high-confidence videos (${formatDecimal(report.batchYield * 100, 1)}%)`,
    `coverage>=3: ${report.coverageAt3Count}/${report.sections.length} queries`,
    `empty_queries_rate: ${report.emptyQueriesCount}/${report.sections.length} (${formatDecimal((report.sections.length > 0 ? report.emptyQueriesCount / report.sections.length : 0) * 100, 1)}%)`,
  ];

  for (const section of report.sections) {
    lines.push("");
    lines.push("========================================");
    lines.push(`QUERY: ${section.query}`);
    lines.push("========================================");
    lines.push(`query_results: ${section.highConfidenceVideos.length} videos`);
    lines.push(`coverage: ${section.highConfidenceVideos.length}/${section.candidateCount} candidates`);
    lines.push(`yield: ${formatDecimal(section.yield * 100, 1)}%`);

    if (section.highConfidenceVideos.length === 0) {
      lines.push("");
      lines.push("No high-confidence results.");
    } else {
      for (const [index, video] of section.highConfidenceVideos.entries()) {
        lines.push("");
        lines.push(...renderPreviewVideo(video, index));
      }
    }

    if (report.quality === "balanced" && section.nearGoodVideos.length > 0) {
      lines.push("");
      lines.push("Near-good results:");
      for (const [index, video] of section.nearGoodVideos.entries()) {
        lines.push("");
        lines.push(...renderPreviewVideo(video, index));
      }
    }
  }

  return lines.join("\n");
}

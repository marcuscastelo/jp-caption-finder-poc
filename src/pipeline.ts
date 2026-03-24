import { createCaptionProber } from "./captions.js";
import type { CaptionProbeResult, PipelineResult, ScoredVideo, SearchHit } from "./types.js";
import { compareByBaseline, compareByFullSystem, scoreVideo } from "./scoring.js";
import { mapLimit } from "./utils.js";
import { createSearchProvider, type SearchProvider } from "./search.js";
import type { CommandRunner } from "./command-runner.js";
import {
  createProbeCacheStore,
  createProbeRunStateStore,
  getDefaultDataDir,
  getDefaultProbeCachePath,
  isStableProbeResult,
} from "./storage.js";

export interface PipelineOptions {
  queries: string[];
  topK: number;
  maxVideos: number;
  apiKey?: string;
  fetchImpl?: typeof fetch;
  commandRunner: CommandRunner;
  searchProvider?: SearchProvider;
  captionProber?: CaptionProberLike;
  concurrency?: number;
  logger?: (message: string) => void;
  captionDebug?: boolean;
  captionDebugSampleSize?: number;
  resume?: boolean;
  dataDir?: string;
}

export interface CaptionProberLike {
  probe(candidate: SearchHit): Promise<CaptionProbeResult>;
}

function mergeByVideoId(hits: SearchHit[]): SearchHit[] {
  const seen = new Map<string, SearchHit>();

  for (const hit of hits) {
    const existing = seen.get(hit.videoId);
    if (!existing) {
      seen.set(hit.videoId, {
        ...hit,
        matchedQueries: [...hit.matchedQueries],
        matchedQueryIndices: [...hit.matchedQueryIndices],
      });
      continue;
    }

    for (const [index, query] of hit.matchedQueryIndices.map((queryIndex, itemIndex) => [queryIndex, hit.matchedQueries[itemIndex] ?? hit.query] as const)) {
      if (!existing.matchedQueryIndices.includes(index)) {
        existing.matchedQueryIndices.push(index);
        existing.matchedQueries.push(query);
      }
    }

    if (hit.sourceOrder < existing.sourceOrder) {
      seen.set(hit.videoId, {
        ...hit,
        matchedQueries: existing.matchedQueries,
        matchedQueryIndices: existing.matchedQueryIndices,
      });
    }
  }

  return Array.from(seen.values())
    .map((hit) => ({
      ...hit,
      matchedQueries: hit.matchedQueries
        .map((query, index) => ({ query, queryIndex: hit.matchedQueryIndices[index] ?? hit.queryIndex }))
        .sort((a, b) => a.queryIndex - b.queryIndex)
        .map((entry) => entry.query),
      matchedQueryIndices: [...hit.matchedQueryIndices].sort((a, b) => a - b),
    }))
    .sort((a, b) => a.sourceOrder - b.sourceOrder);
}

async function collectSearchHits(
  provider: SearchProvider,
  queries: string[],
  topK: number,
  logger?: (message: string) => void
): Promise<SearchHit[]> {
  const perQueryHits: SearchHit[][] = [];

  for (let queryIndex = 0; queryIndex < queries.length; queryIndex += 1) {
    const query = queries[queryIndex]!;
    logger?.(`[search] ${queryIndex + 1}/${queries.length} ${query}`);
    const hits = await provider.search(query, { queryIndex, topK });
    logger?.(`[search] ${queryIndex + 1}/${queries.length} -> ${hits.length} hits`);
    perQueryHits.push(hits);
  }

  return mergeByVideoId(perQueryHits.flat());
}

export async function runPipeline(options: PipelineOptions): Promise<PipelineResult> {
  options.logger?.(
    `[pipeline] start queries=${options.queries.length} topK=${options.topK} maxVideos=${options.maxVideos} resume=${options.resume === true ? "on" : "off"}`
  );
  const searchProvider =
    options.searchProvider ??
    createSearchProvider({
      apiKey: options.apiKey,
      commandRunner: options.commandRunner,
      fetchImpl: options.fetchImpl,
      logger: options.logger,
    });

  const prober =
    options.captionProber ??
    createCaptionProber({
      commandRunner: options.commandRunner,
      logger: options.logger,
      debugMode: options.captionDebug,
      debugSampleSize: options.captionDebugSampleSize,
    });
  const searchHits = (await collectSearchHits(searchProvider, options.queries, options.topK, options.logger)).slice(
    0,
    options.maxVideos
  );
  options.logger?.(`[pipeline] unique candidates=${searchHits.length}`);
  options.logger?.(`[probe] scoring ${searchHits.length} videos`);

  const dataDir = options.dataDir ?? getDefaultDataDir();
  const probeCache = await createProbeCacheStore(getDefaultProbeCachePath(dataDir));
  const probeRunState = await createProbeRunStateStore({
    queries: options.queries,
    topK: options.topK,
    maxVideos: options.maxVideos,
    dataDir,
  });
  await probeRunState.initialize(
    searchHits.map((candidate) => candidate.videoId),
    options.resume === true
  );
  options.logger?.(`[storage] probe_cache=${probeCache.path}`);
  options.logger?.(`[storage] probe_run_state=${probeRunState.path}`);

  const scoredVideos = await mapLimit(
    searchHits,
    options.concurrency ?? 2,
    async (candidate) => {
      const cachedProbe = probeCache.get(candidate.videoId);
      if (cachedProbe) {
        options.logger?.(
          `[probe-cache] hit video=${candidate.videoId} status=${cachedProbe.status} errorType=${cachedProbe.errorType ?? "none"}`
        );
        await probeRunState.markResult(candidate.videoId, cachedProbe, {
          stable: true,
          source: "cache",
        });
        return scoreVideo(candidate, cachedProbe);
      }

      const probe = await prober.probe(candidate);
      const stable = isStableProbeResult(probe);

      if (stable) {
        await probeCache.set(candidate.videoId, probe);
      }

      await probeRunState.markResult(candidate.videoId, probe, {
        stable,
        source: "live",
      });

      return scoreVideo(candidate, probe);
    }
  );
  options.logger?.(`[probe] completed ${scoredVideos.length}/${searchHits.length} videos`);
  await probeRunState.complete();

  const rawBaselineRanking = [...scoredVideos].sort(compareByBaseline);
  const filteredBaselineRanking = rawBaselineRanking.filter((video) => !video.isHardFiltered);
  const fullSystemRanking = [...filteredBaselineRanking].sort(compareByFullSystem);
  const filteredOutCount = scoredVideos.filter((video) => video.isHardFiltered).length;
  options.logger?.(
    `[rank] raw=${rawBaselineRanking.length} filtered=${filteredBaselineRanking.length} full=${fullSystemRanking.length} filtered_out=${filteredOutCount}`
  );

  const probeStats = scoredVideos.reduce(
    (acc, video) => {
      acc.total += 1;
      if (video.probe.status === "ok") {
        acc.ok += 1;
      } else if (video.probe.status === "error") {
        acc.error += 1;
        acc.errorBreakdown[video.probe.errorType ?? "unknown"] += 1;
      } else {
        acc.unknown += 1;
      }

      if (video.probe.hasJapaneseCaptions === true) {
        acc.hasJapaneseCaptions += 1;
      }

      if (video.probe.manualJapaneseCaptions === true) {
        acc.japaneseManualCount += 1;
      }

      if (video.probe.autoJapaneseCaptions === true) {
        acc.japaneseAutoCount += 1;
      }

      if (video.probe.captionState === "captions_non_japanese") {
        acc.captionsNonJapaneseCount += 1;
      } else if (video.probe.captionState === "no_captions") {
        acc.noCaptionsCount += 1;
      } else if (video.probe.captionState === "captions_unknown") {
        acc.captionsUnknownCount += 1;
      }
      return acc;
    },
    {
      total: 0,
      ok: 0,
      error: 0,
      unknown: 0,
      successRate: 0,
      errorRate: 0,
      hasJapaneseCaptions: 0,
      japaneseManualCount: 0,
      japaneseAutoCount: 0,
      captionsNonJapaneseCount: 0,
      noCaptionsCount: 0,
      captionsUnknownCount: 0,
      errorBreakdown: {
        rate_limited: 0,
        network_error: 0,
        yt_dlp_error: 0,
        parse_error: 0,
        geo_blocked: 0,
        login_required: 0,
        unknown: 0,
      },
    }
  );

  probeStats.successRate = probeStats.total > 0 ? probeStats.ok / probeStats.total : 0;
  probeStats.errorRate = probeStats.total > 0 ? probeStats.error / probeStats.total : 0;

  return {
    queries: options.queries,
    topK: options.topK,
    maxVideos: options.maxVideos,
    candidates: searchHits,
    scoredVideos,
    rawBaselineRanking,
    filteredBaselineRanking,
    fullSystemRanking,
    probeStats,
    filteredOutCount,
  };
}

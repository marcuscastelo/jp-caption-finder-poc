import { parseIsoDuration } from "./utils.js";
import type { CommandRunner } from "./command-runner.js";
import type { SearchHit, SearchSource } from "./types.js";
import { getYtDlpCookieArgs } from "./yt-dlp.js";

export interface SearchProvider {
  search(
    query: string,
    options: {
      queryIndex: number;
      topK: number;
    }
  ): Promise<SearchHit[]>;
}

export interface SearchProviderOptions {
  apiKey?: string;
  commandRunner: CommandRunner;
  fetchImpl?: typeof fetch;
  logger?: (message: string) => void;
}

function extractVideoId(candidate: any): string | undefined {
  if (!candidate) {
    return undefined;
  }

  const directId = typeof candidate.id === "string" ? candidate.id.trim() : "";
  if (directId) {
    return directId;
  }

  const url = typeof candidate.webpage_url === "string" ? candidate.webpage_url : typeof candidate.url === "string" ? candidate.url : "";
  if (!url) {
    return undefined;
  }

  try {
    const parsed = new URL(url);
    const watchId = parsed.searchParams.get("v");
    if (watchId) {
      return watchId;
    }
    const pathMatch = parsed.pathname.match(/\/shorts\/([A-Za-z0-9_-]{6,})/);
    if (pathMatch?.[1]) {
      return pathMatch[1];
    }
  } catch {
    // Fall back to a simple regex below.
  }

  const fallback = url.match(/[?&]v=([A-Za-z0-9_-]{6,})/);
  return fallback?.[1];
}

function normalizeString(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }

  return value.trim();
}

function normalizeDuration(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === "string") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }

  return undefined;
}

function toIsoDate(value: unknown): string | undefined {
  if (typeof value === "string" && value) {
    if (/^\d{4}-\d{2}-\d{2}T/.test(value)) {
      return value;
    }
    if (/^\d{8}$/.test(value)) {
      const year = value.slice(0, 4);
      const month = value.slice(4, 6);
      const day = value.slice(6, 8);
      return `${year}-${month}-${day}T00:00:00.000Z`;
    }
  }

  if (typeof value === "number" && Number.isFinite(value)) {
    return new Date(value * 1000).toISOString();
  }

  return undefined;
}

function mergeVideoDetails(items: any[]): Record<string, any> {
  const byId: Record<string, any> = {};

  for (const item of items) {
    const id = typeof item?.id === "string" ? item.id.trim() : "";
    if (!id) {
      continue;
    }
    byId[id] = item;
  }

  return byId;
}

class YouTubeApiSearchProvider implements SearchProvider {
  constructor(
    private readonly apiKey: string,
    private readonly fetchImpl: typeof fetch,
    private readonly logger: (message: string) => void
  ) {}

  async search(
    query: string,
    options: { queryIndex: number; topK: number }
  ): Promise<SearchHit[]> {
    const topK = Math.min(Math.max(1, Math.floor(options.topK)), 50);

    const searchUrl = new URL("https://www.googleapis.com/youtube/v3/search");
    searchUrl.searchParams.set("part", "snippet");
    searchUrl.searchParams.set("type", "video");
    searchUrl.searchParams.set("maxResults", String(topK));
    searchUrl.searchParams.set("q", query);
    searchUrl.searchParams.set("key", this.apiKey);

    const searchResponse = await this.fetchImpl(searchUrl.toString());
    if (!searchResponse.ok) {
      throw new Error(`YouTube search failed (${searchResponse.status}): ${await searchResponse.text()}`);
    }

    const searchJson = (await searchResponse.json()) as any;
    const searchItems = Array.isArray(searchJson?.items) ? searchJson.items : [];
    const candidateVideoIds = searchItems.map((item: any) => normalizeString(item?.id?.videoId)) as string[];
    const videoIds = Array.from(new Set(candidateVideoIds.filter((videoId) => Boolean(videoId))));

    const details = await this.fetchVideoDetails(videoIds);

    return searchItems
      .map((item: any, index: number) => {
        const videoId = normalizeString(item?.id?.videoId);
        if (!videoId) {
          return undefined;
        }

        const detail = details[videoId] ?? {};
        const snippet = item?.snippet ?? {};
        const detailSnippet = detail?.snippet ?? {};
        const contentDetails = detail?.contentDetails ?? {};

        return {
          videoId,
          title: normalizeString(snippet.title ?? detailSnippet.title ?? videoId),
          channelTitle: normalizeString(snippet.channelTitle ?? detailSnippet.channelTitle),
          channelId: normalizeString(snippet.channelId ?? detailSnippet.channelId) || undefined,
          durationSeconds:
            normalizeDuration(contentDetails.durationSeconds) ??
            parseIsoDuration(contentDetails.duration) ??
            normalizeDuration(detail?.duration) ??
            normalizeDuration(item?.duration),
          publishedAt: toIsoDate(snippet.publishedAt ?? detailSnippet.publishedAt),
          webpageUrl: `https://www.youtube.com/watch?v=${videoId}`,
          query,
          queryIndex: options.queryIndex,
          matchedQueries: [query],
          matchedQueryIndices: [options.queryIndex],
          searchRank: index,
          sourceOrder: options.queryIndex * 1000 + index,
          source: "youtube-api" as SearchSource,
        };
      })
      .filter((hit: SearchHit | undefined): hit is SearchHit => Boolean(hit));
  }

  private async fetchVideoDetails(videoIds: string[]): Promise<Record<string, any>> {
    const results: Record<string, any> = {};

    for (let index = 0; index < videoIds.length; index += 50) {
      const batch = videoIds.slice(index, index + 50);
      if (batch.length === 0) {
        continue;
      }

      const detailsUrl = new URL("https://www.googleapis.com/youtube/v3/videos");
      detailsUrl.searchParams.set("part", "snippet,contentDetails");
      detailsUrl.searchParams.set("id", batch.join(","));
      detailsUrl.searchParams.set("key", this.apiKey);

      const response = await this.fetchImpl(detailsUrl.toString());
      if (!response.ok) {
        throw new Error(`YouTube details failed (${response.status}): ${await response.text()}`);
      }

      const json = (await response.json()) as any;
      const items = Array.isArray(json?.items) ? json.items : [];
      const merged = mergeVideoDetails(items);
      Object.assign(results, merged);
    }

    return results;
  }
}

class YtDlpSearchProvider implements SearchProvider {
  constructor(private readonly commandRunner: CommandRunner) {}

  async search(
    query: string,
    options: { queryIndex: number; topK: number }
  ): Promise<SearchHit[]> {
    const topK = Math.max(1, Math.floor(options.topK));
    const result = await this.commandRunner.run(
      "yt-dlp",
      [
        "--flat-playlist",
        "--dump-single-json",
        "--skip-download",
        ...getYtDlpCookieArgs(),
        `ytsearch${topK}:${query}`,
      ],
      { timeoutMs: 90_000 }
    );

    const json = JSON.parse(result.stdout) as any;
    const entries = Array.isArray(json?.entries) ? json.entries : [];

    return entries
      .map((entry: any, index: number) => {
        const videoId = extractVideoId(entry);
        if (!videoId) {
          return undefined;
        }

        const title = normalizeString(entry?.title ?? entry?.fulltitle ?? videoId);
        const channelTitle = normalizeString(entry?.channel ?? entry?.uploader ?? entry?.channel_id);
        const channelId = normalizeString(entry?.channel_id ?? entry?.uploader_id) || undefined;
        const durationSeconds = normalizeDuration(entry?.duration);
        const publishedAt = toIsoDate(entry?.timestamp ?? entry?.upload_date);
        const webpageUrl = normalizeString(entry?.webpage_url) || `https://www.youtube.com/watch?v=${videoId}`;

        return {
          videoId,
          title,
          channelTitle,
          channelId,
          durationSeconds,
          publishedAt,
          webpageUrl,
          query,
          queryIndex: options.queryIndex,
          matchedQueries: [query],
          matchedQueryIndices: [options.queryIndex],
          searchRank: index,
          sourceOrder: options.queryIndex * 1000 + index,
          source: "yt-dlp" as SearchSource,
        };
      })
      .filter((hit: SearchHit | undefined): hit is SearchHit => Boolean(hit));
  }
}

class HybridSearchProvider implements SearchProvider {
  constructor(
    private readonly primary: SearchProvider | undefined,
    private readonly fallback: SearchProvider,
    private readonly logger: (message: string) => void
  ) {}

  async search(
    query: string,
    options: { queryIndex: number; topK: number }
  ): Promise<SearchHit[]> {
    if (this.primary) {
      try {
        return await this.primary.search(query, options);
      } catch (error) {
        this.logger(`Primary search failed for "${query}", falling back to yt-dlp: ${String(error)}`);
      }
    }

    return this.fallback.search(query, options);
  }
}

export function createSearchProvider(options: SearchProviderOptions): SearchProvider {
  const logger = options.logger ?? (() => undefined);
  const fallback = new YtDlpSearchProvider(options.commandRunner);

  if (!options.apiKey) {
    logger("[search] Using yt-dlp search fallback (no YOUTUBE_API_KEY found)");
    return fallback;
  }

  logger("[search] Using hybrid search (YouTube API primary, yt-dlp fallback)");
  const primary = new YouTubeApiSearchProvider(options.apiKey, options.fetchImpl ?? fetch, logger);
  return new HybridSearchProvider(primary, fallback, logger);
}

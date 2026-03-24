import { test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { createSearchProvider } from "../src/search.js";
import { createFixtureCommandRunner, readFixture } from "./helpers.js";

test("yt-dlp search provider parses fixture results", async () => {
  const searchJson = await readFixture("yt-dlp-search.json");
  const runner = createFixtureCommandRunner({
    searchJson,
    videoInfoJson: "{}",
    transcriptText: "",
  });

  const provider = createSearchProvider({ commandRunner: runner });
  const hits = await provider.search("vlog 日本", { queryIndex: 0, topK: 3 });

  equal(hits.length, 3);
  equal(hits[0]?.videoId, "abc123");
  deepEqual(hits[0]?.matchedQueries, ["vlog 日本"]);
  deepEqual(hits[0]?.matchedQueryIndices, [0]);
  equal(hits[0]?.source, "yt-dlp");
  equal(hits[1]?.title, "歌ってみた cover");
  ok((hits[2]?.durationSeconds ?? 0) > 0);
});

test("YouTube API provider uses search and video details", async () => {
  const searchPayload = {
    items: [
      {
        id: { videoId: "api123" },
        snippet: {
          title: "海外生活 vlog",
          channelTitle: "API Channel",
          channelId: "channel-1",
          publishedAt: "2025-01-01T00:00:00Z",
        },
      },
    ],
  };

  const detailsPayload = {
    items: [
      {
        id: "api123",
        contentDetails: { duration: "PT2M3S" },
        snippet: {
          title: "海外生活 vlog",
          channelTitle: "API Channel",
          channelId: "channel-1",
        },
      },
    ],
  };

  const fetchImpl: typeof fetch = async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/search")) {
      return new Response(JSON.stringify(searchPayload), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.includes("/videos")) {
      return new Response(JSON.stringify(detailsPayload), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response("unexpected", { status: 500 });
  };

  const runner = createFixtureCommandRunner({
    searchJson: await readFixture("yt-dlp-search.json"),
    videoInfoJson: "{}",
    transcriptText: "",
  });

  const provider = createSearchProvider({
    apiKey: "test-api-key",
    commandRunner: runner,
    fetchImpl,
  });

  const hits = await provider.search("vlog 日本", { queryIndex: 1, topK: 3 });

  equal(hits.length, 1);
  equal(hits[0]?.videoId, "api123");
  deepEqual(hits[0]?.matchedQueries, ["vlog 日本"]);
  deepEqual(hits[0]?.matchedQueryIndices, [1]);
  equal(hits[0]?.channelTitle, "API Channel");
  equal(hits[0]?.durationSeconds, 123);
});

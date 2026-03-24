import { test } from "node:test";
import { equal, ok } from "node:assert/strict";
import { createCaptionProber } from "../src/captions.js";
import type { SearchHit } from "../src/types.js";
import { createFixtureCommandRunner, readFixture } from "./helpers.js";

const candidate: SearchHit = {
  videoId: "abc123",
  title: "海外生活 vlog",
  channelTitle: "Kana Channel",
  channelId: "kana-1",
  durationSeconds: 120,
  publishedAt: "2025-01-01T00:00:00.000Z",
  webpageUrl: "https://www.youtube.com/watch?v=abc123",
  query: "vlog 日本",
  queryIndex: 0,
  searchRank: 0,
  sourceOrder: 0,
  source: "yt-dlp",
};

test("caption prober extracts manual/auto availability and transcript stats", async () => {
  const runner = createFixtureCommandRunner({
    searchJson: "{}",
    videoInfoJson: await readFixture("yt-dlp-video-info.json"),
    transcriptText: await readFixture("sample.vtt"),
  });

  const prober = createCaptionProber({ commandRunner: runner });
  const probe = await prober.probe(candidate);

  ok(probe.hasJp);
  ok(probe.hasManualJp);
  ok(probe.hasAutoJp);
  equal(probe.downloadedKind, "manual");
  equal(probe.lines, 3);
  equal(probe.totalChars > 0, true);
  ok(probe.speechDensity > 0);
  ok((probe.availableLanguages ?? []).includes("ja"));
});


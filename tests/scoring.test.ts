import { test } from "node:test";
import { equal, ok } from "node:assert/strict";
import {
  classifyContentType,
  isHardFilteredContentType,
  normalizeAverageChars,
  scoreVideo,
} from "../src/scoring.js";
import type { CaptionProbeResult, SearchHit } from "../src/types.js";

const baseCandidate: SearchHit = {
  videoId: "good",
  title: "海外生活 vlog",
  channelTitle: "Kana",
  webpageUrl: "https://www.youtube.com/watch?v=good",
  query: "vlog 日本",
  queryIndex: 0,
  searchRank: 0,
  sourceOrder: 0,
  source: "yt-dlp",
};

const probe: CaptionProbeResult = {
  hasJp: true,
  hasManualJp: true,
  hasAutoJp: false,
  availableLanguages: ["ja"],
  durationSeconds: 120,
  lines: 3,
  totalChars: 18,
  averageCharsPerLine: 6,
  speechDensity: 0.025,
  secondsPerLine: 40,
  transcriptSample: "今日は東京に行きます。",
};

test("classifier detects expected content types with precedence", () => {
  equal(classifyContentType("Japanese Listening Practice VLOG"), "learning");
  equal(classifyContentType("歌ってみた cover MV"), "music");
  equal(classifyContentType("Tokyo travel vlog cinematic 4K"), "travel_aesthetic");
  equal(classifyContentType("なぜ東京で暮らすのか話す"), "thinking_narrative");
  equal(classifyContentType("一人暮らしの休日VLOG"), "vlog_personal");
  equal(classifyContentType("私"), "unknown");
});

test("average chars normalization penalizes short lines and saturates high values", () => {
  equal(normalizeAverageChars(4), -1 / 6);
  equal(normalizeAverageChars(18), 1);
  equal(normalizeAverageChars(30), 1);
});

test("hard filters remove learning and music, while positive types outrank travel", () => {
  const thinking = scoreVideo(
    { ...baseCandidate, videoId: "thinking", title: "なぜ日本で暮らすのか話す" },
    { ...probe, averageCharsPerLine: 14 }
  );
  const vlog = scoreVideo(
    { ...baseCandidate, videoId: "vlog", title: "日常VLOG 一日ルーティン" },
    { ...probe, averageCharsPerLine: 14 }
  );
  const travel = scoreVideo(
    { ...baseCandidate, videoId: "travel", title: "Kyoto travel vlog cinematic 4K" },
    { ...probe, averageCharsPerLine: 14 }
  );
  const learning = scoreVideo(
    { ...baseCandidate, videoId: "learning", title: "Japanese Listening Practice" },
    probe
  );
  const music = scoreVideo(
    { ...baseCandidate, videoId: "music", title: "歌ってみた cover" },
    probe
  );

  ok(thinking.score > vlog.score);
  ok(vlog.score > travel.score);
  equal(learning.isHardFiltered, true);
  equal(music.isHardFiltered, true);
  ok(isHardFilteredContentType(learning.contentType));
  ok(isHardFilteredContentType(music.contentType));
});

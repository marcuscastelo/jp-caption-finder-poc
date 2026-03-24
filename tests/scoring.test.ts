import { test } from "node:test";
import { ok } from "node:assert/strict";
import { hasLearnerTitle, hasNoiseTitle, scoreVideo } from "../src/scoring.js";
import type { CaptionProbeResult, SearchHit } from "../src/types.js";

const goodCandidate: SearchHit = {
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

const noisyCandidate: SearchHit = {
  ...goodCandidate,
  videoId: "noise",
  title: "歌ってみた cover MV",
  webpageUrl: "https://www.youtube.com/watch?v=noise",
};

const learnerCandidate: SearchHit = {
  ...goodCandidate,
  videoId: "learner",
  title: "JLPT 日本語 勉強 for beginners",
  webpageUrl: "https://www.youtube.com/watch?v=learner",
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

test("noise and learner heuristics are detected", () => {
  ok(hasNoiseTitle(noisyCandidate.title));
  ok(hasLearnerTitle(learnerCandidate.title));
});

test("scoring rewards captions and penalizes noise", () => {
  const good = scoreVideo(goodCandidate, probe);
  const noisy = scoreVideo(noisyCandidate, probe);
  const learner = scoreVideo(learnerCandidate, probe);

  ok(good.score > noisy.score);
  ok(good.score > learner.score);
  ok(noisy.hasNoiseTitle);
  ok(learner.hasLearnerTitle);
});


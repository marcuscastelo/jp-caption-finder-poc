import { test } from "node:test";
import { equal, ok } from "node:assert/strict";
import { createCaptionProber } from "../src/captions.js";
import {
  classifyContentType,
  isHardFilteredContentType,
  normalizeAverageChars,
  scoreVideo,
} from "../src/scoring.js";
import type { CaptionProbeResult, SearchHit } from "../src/types.js";
import { createFixtureCommandRunner, readFixture } from "./helpers.js";

const baseCandidate: SearchHit = {
  videoId: "good",
  title: "海外生活 vlog",
  channelTitle: "Kana",
  webpageUrl: "https://www.youtube.com/watch?v=good",
  query: "vlog 日本",
  queryIndex: 0,
  matchedQueries: ["vlog 日本"],
  matchedQueryIndices: [0],
  searchRank: 0,
  sourceOrder: 0,
  source: "yt-dlp",
};

const probe: CaptionProbeResult = {
  status: "ok",
  captionState: "captions_japanese_manual",
  hasAnyCaptions: true,
  hasJapaneseCaptions: true,
  manualJapaneseCaptions: true,
  autoJapaneseCaptions: false,
  japaneseCaptionKind: "manual",
  availableLanguages: ["ja"],
  durationSeconds: 120,
  lines: 3,
  totalChars: 18,
  averageCharsPerLine: 6,
  speechDensity: 0.025,
  secondsPerLine: 40,
  subtitleSegmentCount: 3,
  subtitleTimedSegmentCount: 3,
  subtitleAverageCharsPerSegment: 6,
  subtitleAverageSegmentDurationSeconds: 2,
  subtitleSegmentsPerMinute: 1.5,
  subtitleOralityScore: 0.8,
  subtitleReadabilityPenalty: 0.15,
  speechPlausibilityScore: 0.78,
  suspiciousReadOnly: false,
  transcriptSample: "今日は東京に行きます。",
};

test("classifier splits narrative, reflective, routine, shopping and travel titles", () => {
  equal(classifyContentType("Japanese Listening Practice VLOG"), "learning");
  equal(classifyContentType("歌ってみた cover MV"), "music");
  equal(classifyContentType("Tokyo travel vlog cinematic 4K"), "vlog_travel");
  equal(classifyContentType("スーパーで買い物する日"), "vlog_shopping");
  equal(classifyContentType("なぜ東京で暮らすのか話す"), "reflective_personal");
  equal(classifyContentType("【突然の解雇】この先どうやって生きていけばいいのだろう"), "narrative_personal");
  equal(classifyContentType("日常VLOG 一日ルーティン"), "vlog_routine");
  equal(classifyContentType("tokyo diaries : relaxing alone at a café is perfect🍈"), "narrative_personal");
  equal(classifyContentType("School vlog | A day in the life of a late high school girl 🏫🔖"), "narrative_personal");
  equal(
    classifyContentType("【中国の実態】今の中国に一般人が行くとこうなります…中国旅行の現実を見てきた【上海】"),
    "narrative_personal"
  );
  equal(classifyContentType("Tokyo Vlog"), "unknown");
  equal(classifyContentType("私"), "unknown");
});

test("average chars normalization stays nullable and saturates high values", () => {
  equal(normalizeAverageChars(null), null);
  equal(normalizeAverageChars(4), -1 / 6);
  equal(normalizeAverageChars(18), 1);
  equal(normalizeAverageChars(30), 1);
});

test("hard filters remove learning and music, while type penalties still hold back filler", () => {
  const narrative = scoreVideo(
    { ...baseCandidate, videoId: "narrative", title: "【突然の解雇】この先どうやって生きていけばいいのだろう" },
    { ...probe, averageCharsPerLine: 14 }
  );
  const reflective = scoreVideo(
    { ...baseCandidate, videoId: "reflective", title: "なぜ日本で暮らすのか話す" },
    { ...probe, averageCharsPerLine: 14 }
  );
  const routine = scoreVideo(
    { ...baseCandidate, videoId: "routine", title: "日常VLOG 一日ルーティン" },
    { ...probe, averageCharsPerLine: 14 }
  );
  const shopping = scoreVideo(
    { ...baseCandidate, videoId: "shopping", title: "フランスのスーパーで買い物" },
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
  const unknownCaptionProbe = scoreVideo(
    { ...baseCandidate, videoId: "unknown", title: "日常VLOG 一日ルーティン" },
    {
      ...probe,
      status: "error",
      captionState: "captions_unknown",
      hasAnyCaptions: null,
      hasJapaneseCaptions: null,
      manualJapaneseCaptions: null,
      autoJapaneseCaptions: null,
      japaneseCaptionKind: "unknown",
      lines: null,
      totalChars: null,
      averageCharsPerLine: null,
      speechDensity: null,
      secondsPerLine: null,
      subtitleSegmentCount: null,
      subtitleTimedSegmentCount: null,
      subtitleAverageCharsPerSegment: null,
      subtitleAverageSegmentDurationSeconds: null,
      subtitleSegmentsPerMinute: null,
      subtitleOralityScore: null,
      subtitleReadabilityPenalty: null,
      speechPlausibilityScore: null,
      suspiciousReadOnly: null,
    }
  );

  ok(narrative.score > reflective.score);
  ok(reflective.score > routine.score);
  ok(routine.score > shopping.score);
  ok(shopping.score > travel.score);
  equal(learning.isHardFiltered, true);
  equal(music.isHardFiltered, true);
  ok(isHardFilteredContentType(learning.contentType));
  ok(isHardFilteredContentType(music.contentType));
  equal(unknownCaptionProbe.avgCharsNormalized, null);
  ok(unknownCaptionProbe.score < routine.score);
});

test("spoken captions outrank editorial read-only captions and the latter are flagged suspicious", async () => {
  const listSubsOutput = `
[info] Available subtitles for abc123:
Language Name                    Formats
ja       Japanese                vtt, ttml
`;

  const spokenRunner = createFixtureCommandRunner({
    searchJson: "{}",
    listSubsOutput,
    transcriptText: await readFixture("sample.vtt"),
  });

  const editorialRunner = createFixtureCommandRunner({
    searchJson: "{}",
    listSubsOutput,
    transcriptText: await readFixture("read-only.vtt"),
  });

  const spokenProbe = await createCaptionProber({ commandRunner: spokenRunner }).probe({
    ...baseCandidate,
    videoId: "spoken",
    durationSeconds: 120,
  });
  const editorialProbe = await createCaptionProber({ commandRunner: editorialRunner }).probe({
    ...baseCandidate,
    videoId: "editorial",
    durationSeconds: 120,
  });

  const spoken = scoreVideo({ ...baseCandidate, videoId: "spoken" }, spokenProbe);
  const editorial = scoreVideo({ ...baseCandidate, videoId: "editorial" }, editorialProbe);

  ok((spoken.probe.speechPlausibilityScore ?? 0) > (editorial.probe.speechPlausibilityScore ?? 0));
  ok(spoken.score > editorial.score);
  equal(spoken.probe.suspiciousReadOnly, false);
  equal(editorial.probe.suspiciousReadOnly, true);
});

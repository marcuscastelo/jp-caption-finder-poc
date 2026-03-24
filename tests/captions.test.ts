import { test } from "node:test";
import { equal, match, ok } from "node:assert/strict";
import type { CommandRunner } from "../src/command-runner.js";
import { createCaptionProber, parseListSubsOutput, parseTranscriptText } from "../src/captions.js";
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
  matchedQueries: ["vlog 日本"],
  matchedQueryIndices: [0],
  searchRank: 0,
  sourceOrder: 0,
  source: "yt-dlp",
};

const LIST_SUBS_WITH_MANUAL_AND_AUTO = `
[info] Available subtitles for abc123:
Language Name                    Formats
en       English                 vtt, ttml
ja-JP    Japanese                vtt, ttml
[info] Available automatic captions for abc123:
Language Name                    Formats
ja-orig  Japanese (Original)     vtt, ttml
`;

const LIST_SUBS_NO_CAPTIONS = `
abc123 has no subtitles
abc123 has no automatic captions
`;

test("list-subs parser detects japanese manual and auto tracks conservatively", () => {
  const parsed = parseListSubsOutput(LIST_SUBS_WITH_MANUAL_AND_AUTO);

  equal(parsed.status, "ok");
  equal(parsed.hasAnyCaptions, true);
  equal(parsed.hasJapaneseCaptions, true);
  equal(parsed.manualJapaneseCaptions, true);
  equal(parsed.autoJapaneseCaptions, true);
  equal(parsed.japaneseCaptionKind, "both");
  equal(parsed.captionState, "captions_japanese_manual");
  ok(parsed.availableLanguages.includes("ja-JP"));
  ok(parsed.availableLanguages.includes("ja-orig"));
});

test("caption prober extracts nullable caption features without collapsing unknowns", async () => {
  const runner = createFixtureCommandRunner({
    searchJson: "{}",
    listSubsOutput: LIST_SUBS_WITH_MANUAL_AND_AUTO,
    transcriptText: await readFixture("sample.vtt"),
  });

  const prober = createCaptionProber({ commandRunner: runner });
  const probe = await prober.probe(candidate);

  equal(probe.status, "ok");
  equal(probe.hasJapaneseCaptions, true);
  equal(probe.manualJapaneseCaptions, true);
  equal(probe.autoJapaneseCaptions, true);
  equal(probe.japaneseCaptionKind, "both");
  equal(probe.downloadedKind, "manual");
  equal(probe.lines, 3);
  equal(probe.totalChars !== null && probe.totalChars > 0, true);
  equal(probe.subtitleSegmentCount, 3);
  equal(probe.subtitleTimedSegmentCount, 3);
  equal(probe.subtitleAverageSegmentDurationSeconds, 2);
  equal(probe.subtitleSegmentsPerMinute, 1.5);
  ok((probe.subtitleOralityScore ?? 0) > 0);
  ok((probe.subtitleReadabilityPenalty ?? 0) >= 0);
  ok((probe.speechPlausibilityScore ?? 0) > 0);
  equal(probe.suspiciousReadOnly, false);
  ok((probe.speechDensity ?? 0) > 0);
  ok((probe.availableLanguages ?? []).includes("ja-JP"));
});

test("transcript parser extracts cue timing and falls back conservatively when timing is missing", async () => {
  const parsed = parseTranscriptText(await readFixture("sample.vtt"), 120);

  equal(parsed.lines, 3);
  equal(parsed.subtitleSegmentCount, 3);
  equal(parsed.subtitleTimedSegmentCount, 3);
  equal(parsed.subtitleAverageSegmentDurationSeconds, 2);
  equal(parsed.subtitleSegmentsPerMinute, 1.5);
  ok((parsed.subtitleAverageCharsPerSegment ?? 0) > 0);
  ok((parsed.subtitleOralityScore ?? 0) > 0);
  ok((parsed.speechPlausibilityScore ?? 0) > 0);
  equal(parsed.suspiciousReadOnly, false);

  const fallback = parseTranscriptText(
    `
WEBVTT

静かな午後、窓辺に落ちる光はゆっくりと色を変えていく。

言葉にならない余白が、街の輪郭をやわらかくほどいていく。
`,
    120
  );

  equal(fallback.subtitleTimedSegmentCount, 0);
  equal(fallback.subtitleAverageSegmentDurationSeconds, null);
  ok((fallback.subtitleAverageCharsPerSegment ?? 0) > 0);
  ok((fallback.subtitleOralityScore ?? 0) >= 0);
  ok((fallback.subtitleReadabilityPenalty ?? 0) >= 0);
  ok((fallback.speechPlausibilityScore ?? 0) >= 0);
  equal(fallback.suspiciousReadOnly, true);
});

test("caption prober returns explicit absence when list-subs confirms no captions", async () => {
  const runner = createFixtureCommandRunner({
    searchJson: "{}",
    listSubsOutput: LIST_SUBS_NO_CAPTIONS,
    transcriptText: "",
  });

  const prober = createCaptionProber({ commandRunner: runner });
  const probe = await prober.probe(candidate);

  equal(probe.status, "ok");
  equal(probe.captionState, "no_captions");
  equal(probe.hasAnyCaptions, false);
  equal(probe.hasJapaneseCaptions, false);
  equal(probe.japaneseCaptionKind, null);
  equal(probe.lines, null);
  equal(probe.speechDensity, null);
});

test("caption prober keeps probe failures as error/unknown instead of false/zero", async () => {
  const runner: CommandRunner = {
    async run(command, args) {
      if (command !== "yt-dlp") {
        throw new Error(`Unexpected command: ${command}`);
      }

      if (args.includes("--list-subs")) {
        const error = new Error("yt-dlp list-subs failed") as Error & { stdout?: string; stderr?: string };
        error.stdout = "";
        error.stderr = "HTTP Error 429";
        throw error;
      }

      throw new Error(`Unexpected yt-dlp args: ${args.join(" ")}`);
    },
  };

  const prober = createCaptionProber({ commandRunner: runner });
  const probe = await prober.probe(candidate);

  equal(probe.status, "error");
  equal(probe.captionState, "captions_unknown");
  equal(probe.hasJapaneseCaptions, null);
  equal(probe.manualJapaneseCaptions, null);
  equal(probe.lines, null);
  equal(probe.speechDensity, null);
  match(probe.errorMessage ?? "", /list-subs failed/i);
});

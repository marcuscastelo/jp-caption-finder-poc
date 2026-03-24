import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { equal, match, ok } from "node:assert/strict";
import { CommandError, type CommandRunner } from "../src/command-runner.js";
import {
  classifyProbeError,
  createCaptionProber,
  parseListSubsOutput,
  parseTranscriptText,
} from "../src/captions.js";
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

  const prober = createCaptionProber({
    commandRunner: runner,
    maxRetries: 0,
    minCommandIntervalMs: 0,
  });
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
  equal(probe.errorType, "rate_limited");
  equal(probe.hasJapaneseCaptions, null);
  equal(probe.manualJapaneseCaptions, null);
  equal(probe.lines, null);
  equal(probe.speechDensity, null);
  match(probe.errorMessage ?? "", /list-subs failed/i);
});

test("probe error classifier distinguishes throttling, network and login failures", () => {
  equal(classifyProbeError({ errorMessage: "HTTP Error 429: Too Many Requests" }), "rate_limited");
  equal(classifyProbeError({ errorMessage: "Command timed out after 120s" }), "network_error");
  equal(classifyProbeError({ errorMessage: "Sign in to confirm your age" }), "login_required");
});

test("caption prober retries transient throttling, opens the circuit breaker and recovers", async () => {
  let listSubsAttempts = 0;
  const logs: string[] = [];

  const runner: CommandRunner = {
    async run(command, args) {
      if (command !== "yt-dlp") {
        throw new Error(`Unexpected command: ${command}`);
      }

      if (!args.includes("--list-subs")) {
        throw new Error(`Unexpected yt-dlp args: ${args.join(" ")}`);
      }

      listSubsAttempts += 1;
      if (listSubsAttempts < 3) {
        throw new CommandError("yt-dlp", args, 1, "", "HTTP Error 429");
      }

      return {
        exitCode: 0,
        stdout: LIST_SUBS_NO_CAPTIONS,
        stderr: "",
      };
    },
  };

  const prober = createCaptionProber({
    commandRunner: runner,
    logger: (message) => {
      logs.push(message);
    },
    maxRetries: 3,
    baseBackoffMs: 1,
    backoffJitterMs: 0,
    minCommandIntervalMs: 0,
    circuitBreakerThreshold: 2,
    circuitBreakerCooldownMs: 1,
    sleep: async () => {},
    random: () => 0,
  });

  const probe = await prober.probe(candidate);

  equal(probe.status, "ok");
  equal(listSubsAttempts, 3);
  ok(logs.some((message) => message.includes("[probe-error]") && message.includes("type=rate_limited")));
  ok(logs.some((message) => message.includes("[probe-retry]") && message.includes("next_attempt=2/4")));
  ok(logs.some((message) => message.includes("[circuit-breaker] state=OPEN")));
  ok(logs.some((message) => message.includes("[circuit-breaker] state=CLOSED")));
});

test("caption prober keeps partial caption info when transcript download fails after list-subs succeeds", async () => {
  const runner: CommandRunner = {
    async run(command, args) {
      if (command !== "yt-dlp") {
        throw new Error(`Unexpected command: ${command}`);
      }

      if (args.includes("--list-subs")) {
        return {
          exitCode: 0,
          stdout: LIST_SUBS_WITH_MANUAL_AND_AUTO,
          stderr: "",
        };
      }

      if (args.includes("--write-subs") || args.includes("--write-auto-subs")) {
        const outputIndex = args.indexOf("--output");
        const outputTemplate = outputIndex >= 0 ? args[outputIndex + 1] : undefined;
        if (!outputTemplate) {
          throw new Error("Missing output template");
        }

        const outputDir = outputTemplate.split("/").slice(0, -1).join("/") || ".";
        await mkdir(outputDir, { recursive: true });
        await writeFile(join(outputDir, "not-a-subtitle.txt"), "oops", "utf8");
        return { exitCode: 0, stdout: "", stderr: "" };
      }

      throw new Error(`Unexpected yt-dlp args: ${args.join(" ")}`);
    },
  };

  const prober = createCaptionProber({
    commandRunner: runner,
    maxRetries: 0,
    minCommandIntervalMs: 0,
  });
  const probe = await prober.probe(candidate);

  equal(probe.status, "error");
  equal(probe.errorType, "yt_dlp_error");
  equal(probe.hasJapaneseCaptions, true);
  equal(probe.captionState, "captions_japanese_manual");
  equal(probe.lines, null);
});

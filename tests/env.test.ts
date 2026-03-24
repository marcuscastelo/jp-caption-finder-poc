import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { homedir, tmpdir } from "node:os";
import { test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { loadEnvFile } from "../src/env.js";
import { getYtDlpCookieArgs } from "../src/yt-dlp.js";
import { createSearchProvider } from "../src/search.js";
import { createCaptionProber } from "../src/captions.js";
import type { CommandRunner } from "../src/command-runner.js";
import type { SearchHit } from "../src/types.js";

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

test("loadEnvFile parses local .env values without overriding existing env", async () => {
  const tempDir = await mkdtemp(join(tmpdir(), "jp-caption-finder-env-"));
  try {
    const envPath = join(tempDir, ".env");
    await writeFile(
      envPath,
      [
        "YOUTUBE_API_KEY=from-file",
        "YTDLP_COOKIES_FILE=./cookies.txt",
        'QUOTED="hello world"',
        "COMMENTED=plain # trailing comment",
        "export SPACED = spaced-value",
      ].join("\n"),
      "utf8"
    );

    const env: Record<string, string | undefined> = {
      YOUTUBE_API_KEY: "existing",
    };

    loadEnvFile(envPath, env);

    equal(env.YOUTUBE_API_KEY, "existing");
    equal(env.YTDLP_COOKIES_FILE, "./cookies.txt");
    equal(env.QUOTED, "hello world");
    equal(env.COMMENTED, "plain");
    equal(env.SPACED, "spaced-value");
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test("getYtDlpCookieArgs resolves file paths", () => {
  deepEqual(getYtDlpCookieArgs({ YTDLP_COOKIES_FILE: "~/cookies.txt" }), [
    "--cookies",
    join(homedir(), "cookies.txt"),
  ]);
});

test("getYtDlpCookieArgs falls back to a local cookies.txt file", async () => {
  const tempDir = await mkdtemp(join(tmpdir(), "jp-caption-finder-cookies-local-"));
  try {
    const localCookies = join(tempDir, "cookies.txt");
    await writeFile(localCookies, "# Netscape HTTP Cookie File\n", "utf8");

    deepEqual(getYtDlpCookieArgs({}, tempDir), ["--cookies", localCookies]);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test("yt-dlp calls receive cookies file when configured", async () => {
  const tempDir = await mkdtemp(join(tmpdir(), "jp-caption-finder-cookies-"));
  const cookiesFile = join(tempDir, "cookies.txt");
  const calls: Array<{ command: string; args: string[] }> = [];

  try {
    await writeFile(
      cookiesFile,
      "# Netscape HTTP Cookie File\n",
      "utf8"
    );

    const runner: CommandRunner = {
      async run(command, args) {
        calls.push({ command, args: [...args] });

        if (command !== "yt-dlp") {
          throw new Error(`Unexpected command: ${command}`);
        }

        if (args.includes("--flat-playlist")) {
          return {
            exitCode: 0,
            stdout: await readFile(join(process.cwd(), "tests", "fixtures", "yt-dlp-search.json"), "utf8"),
            stderr: "",
          };
        }

        if (args.includes("--dump-single-json")) {
          return {
            exitCode: 0,
            stdout: await readFile(join(process.cwd(), "tests", "fixtures", "yt-dlp-video-info.json"), "utf8"),
            stderr: "",
          };
        }

        if (args.includes("--list-subs")) {
          return {
            exitCode: 0,
            stdout: [
              "[info] Available subtitles for abc123:",
              "Language Name Formats",
              "ja       Japanese vtt, ttml",
              "[info] Available automatic captions for abc123:",
              "Language Name Formats",
              "en       English vtt, ttml",
            ].join("\n"),
            stderr: "",
          };
        }

        if (args.includes("--write-subs") || args.includes("--write-auto-subs")) {
          const outputIndex = args.indexOf("--output");
          const outputTemplate = outputIndex >= 0 ? args[outputIndex + 1] : undefined;
          if (!outputTemplate) {
            throw new Error("Missing output template");
          }

          const outputDir = dirname(outputTemplate);
          await mkdir(outputDir, { recursive: true });
          await writeFile(
            join(outputDir, "sample.vtt"),
            await readFile(join(process.cwd(), "tests", "fixtures", "sample.vtt"), "utf8"),
            "utf8"
          );
          return { exitCode: 0, stdout: "", stderr: "" };
        }

        throw new Error(`Unexpected yt-dlp args: ${args.join(" ")}`);
      },
    };

    const previousCookieFile = process.env.YTDLP_COOKIES_FILE;
    process.env.YTDLP_COOKIES_FILE = cookiesFile;

    try {
      const provider = createSearchProvider({ commandRunner: runner });
      await provider.search("vlog 日本", { queryIndex: 0, topK: 3 });

      const prober = createCaptionProber({ commandRunner: runner });
      await prober.probe(candidate);
    } finally {
      process.env.YTDLP_COOKIES_FILE = previousCookieFile;
    }

    ok(calls.length >= 3);
    for (const call of calls) {
      equal(call.command, "yt-dlp");
      const cookiesIndex = call.args.indexOf("--cookies");
      ok(cookiesIndex >= 0);
      equal(call.args[cookiesIndex + 1], cookiesFile);
    }
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

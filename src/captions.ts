import { readFile, readdir, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import type { CaptionProbeResult, CaptionKind, SearchHit } from "./types.js";
import type { CommandRunner } from "./command-runner.js";
import { clamp, stripCaptionDecorations } from "./utils.js";
import { getYtDlpCookieArgs } from "./yt-dlp.js";

export interface CaptionProber {
  probe(candidate: SearchHit): Promise<CaptionProbeResult>;
}

export interface CaptionProberOptions {
  commandRunner: CommandRunner;
  logger?: (message: string) => void;
}

const YT_DLP_TIMEOUT_MS = 120_000;

function isJapaneseLanguage(language: string): boolean {
  const normalized = language.trim().toLowerCase();
  return normalized.startsWith("ja") || normalized.startsWith("jpn");
}

function languagePriority(language: string): number {
  const normalized = language.trim().toLowerCase();
  if (normalized === "ja") {
    return 0;
  }
  if (normalized.startsWith("ja-")) {
    return 1;
  }
  if (normalized === "jpn") {
    return 2;
  }
  if (normalized.includes("ja")) {
    return 3;
  }
  return 100;
}

function findJapaneseTrack(trackMap: any): string | undefined {
  if (!trackMap || typeof trackMap !== "object") {
    return undefined;
  }

  const keys = Object.keys(trackMap).filter((language) => isJapaneseLanguage(language));
  if (keys.length === 0) {
    return undefined;
  }

  return keys.sort((a, b) => languagePriority(a) - languagePriority(b))[0];
}

function collectLanguages(trackMap: any): string[] {
  if (!trackMap || typeof trackMap !== "object") {
    return [];
  }

  return Object.keys(trackMap).sort((a, b) => a.localeCompare(b));
}

function parseTranscriptText(rawText: string): { lines: number; totalChars: number; sample: string } {
  const cleanedLines: string[] = [];
  const rawLines = rawText.split(/\r?\n/);

  for (const rawLine of rawLines) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }

    if (
      /^WEBVTT/i.test(line) ||
      /^Kind:/i.test(line) ||
      /^Language:/i.test(line) ||
      /^NOTE\b/i.test(line) ||
      /^STYLE\b/i.test(line) ||
      /^REGION\b/i.test(line) ||
      /^\d+$/.test(line) ||
      /^\d{1,2}:\d{2}:\d{2}[.,]\d{3}\s*-->\s*\d{1,2}:\d{2}:\d{2}[.,]\d{3}/.test(line)
    ) {
      continue;
    }

    const cleaned = stripCaptionDecorations(line);
    if (!cleaned) {
      continue;
    }

    cleanedLines.push(cleaned);
  }

  const totalChars = cleanedLines.reduce((sum, line) => sum + line.length, 0);
  return {
    lines: cleanedLines.length,
    totalChars,
    sample: cleanedLines.slice(0, 5).join(" | "),
  };
}

async function makeTempDir(prefix: string): Promise<string> {
  const root = process.env.TMPDIR ?? "/tmp";
  const dir = join(root, `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  await mkdir(dir, { recursive: true });
  return dir;
}

async function downloadCaptionSample(
  candidate: SearchHit,
  kind: "manual" | "auto",
  language: string,
  commandRunner: CommandRunner
): Promise<string | undefined> {
  const tempDir = await makeTempDir("jp-caption-finder");

  try {
    const outputTemplate = join(tempDir, "%(id)s.%(ext)s");
    const result = await commandRunner.run(
      "yt-dlp",
      [
        "--skip-download",
        kind === "manual" ? "--write-subs" : "--write-auto-subs",
        "--sub-langs",
        language,
        "--convert-subs",
        "vtt",
        "--output",
        outputTemplate,
        ...getYtDlpCookieArgs(),
        candidate.webpageUrl,
      ],
      {
        timeoutMs: YT_DLP_TIMEOUT_MS,
      }
    );

    void result;

    const files = await readdir(tempDir);
    const subtitleFile = files.find((file: string) => /\.(vtt|srt|ass|json3)$/i.test(file));
    if (!subtitleFile) {
      return undefined;
    }

    return readFile(join(tempDir, subtitleFile), "utf8");
  } catch {
    return undefined;
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

async function loadVideoInfo(
  candidate: SearchHit,
  commandRunner: CommandRunner,
  logger?: (message: string) => void
): Promise<any | undefined> {
  try {
    const result = await commandRunner.run(
      "yt-dlp",
      [
        "--dump-single-json",
        "--skip-download",
        "--no-playlist",
        ...getYtDlpCookieArgs(),
        candidate.webpageUrl,
      ],
      {
        timeoutMs: YT_DLP_TIMEOUT_MS,
      }
    );

    return JSON.parse(result.stdout) as any;
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    logger?.(`[probe] ${candidate.videoId} metadata unavailable via yt-dlp: ${message}`);
    return undefined;
  }
}

function pickJapaneseKindAndLanguage(
  info: any
): { manualLanguage?: string; autoLanguage?: string; availableLanguages: string[] } {
  const subtitles = info?.subtitles ?? {};
  const automaticCaptions = info?.automatic_captions ?? {};
  const manualLanguage = findJapaneseTrack(subtitles);
  const autoLanguage = findJapaneseTrack(automaticCaptions);
  const availableLanguages = Array.from(
    new Set([...collectLanguages(subtitles), ...collectLanguages(automaticCaptions)])
  );

  return {
    manualLanguage,
    autoLanguage,
    availableLanguages,
  };
}

export function createCaptionProber(options: CaptionProberOptions): CaptionProber {
  return {
    async probe(candidate: SearchHit): Promise<CaptionProbeResult> {
      const info = await loadVideoInfo(candidate, options.commandRunner, options.logger);
      const durationSeconds = candidate.durationSeconds ?? Number(info?.duration);
      const { manualLanguage, autoLanguage, availableLanguages } = pickJapaneseKindAndLanguage(info);

      let downloadedKind: CaptionKind | undefined;
      let downloadedLanguage: string | undefined;
      let transcriptText: string | undefined;

      if (manualLanguage) {
        transcriptText = await downloadCaptionSample(candidate, "manual", manualLanguage, options.commandRunner);
        if (transcriptText) {
          downloadedKind = "manual";
          downloadedLanguage = manualLanguage;
        }
      }

      if (!transcriptText && autoLanguage) {
        transcriptText = await downloadCaptionSample(candidate, "auto", autoLanguage, options.commandRunner);
        if (transcriptText) {
          downloadedKind = "auto";
          downloadedLanguage = autoLanguage;
        }
      }

      if (!transcriptText && manualLanguage) {
        transcriptText = await downloadCaptionSample(candidate, "manual", "ja", options.commandRunner);
        if (transcriptText) {
          downloadedKind = "manual";
          downloadedLanguage = manualLanguage;
        }
      }

      if (!transcriptText && autoLanguage) {
        transcriptText = await downloadCaptionSample(candidate, "auto", "ja", options.commandRunner);
        if (transcriptText) {
          downloadedKind = "auto";
          downloadedLanguage = autoLanguage;
        }
      }

      const transcriptStats = transcriptText
        ? parseTranscriptText(transcriptText)
        : { lines: 0, totalChars: 0, sample: "" };

      const speechDensity =
        durationSeconds && durationSeconds > 0
          ? transcriptStats.lines / durationSeconds
          : 0;

      const secondsPerLine =
        transcriptStats.lines > 0 && durationSeconds && durationSeconds > 0
          ? durationSeconds / transcriptStats.lines
          : 0;

      const averageCharsPerLine =
        transcriptStats.lines > 0 ? transcriptStats.totalChars / transcriptStats.lines : 0;

      const probe = {
        hasJp: Boolean(manualLanguage || autoLanguage),
        hasManualJp: Boolean(manualLanguage),
        hasAutoJp: Boolean(autoLanguage),
        availableLanguages,
        downloadedLanguage,
        downloadedKind,
        durationSeconds: Number.isFinite(durationSeconds) ? clamp(Number(durationSeconds), 0, Number.MAX_SAFE_INTEGER) : undefined,
        lines: transcriptStats.lines,
        totalChars: transcriptStats.totalChars,
        averageCharsPerLine,
        speechDensity,
        secondsPerLine,
        transcriptSample: transcriptStats.sample || undefined,
      };

      options.logger?.(
        [
          "[probe]",
          candidate.videoId,
          `jp=${probe.hasJp ? "yes" : "no"}`,
          `manual=${probe.hasManualJp ? "yes" : "no"}`,
          `auto=${probe.hasAutoJp ? "yes" : "no"}`,
          `kind=${probe.downloadedKind ?? "-"}`,
          `lang=${probe.downloadedLanguage ?? "-"}`,
          `lines=${probe.lines}`,
          `density=${probe.speechDensity.toFixed(3)}`,
        ].join(" ")
      );

      return probe;
    },
  };
}

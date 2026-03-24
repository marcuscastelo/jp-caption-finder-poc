import { readFile, readdir, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import type {
  CaptionKind,
  CaptionProbeResult,
  CaptionState,
  CaptionTrackSummary,
  JapaneseCaptionKind,
  SearchHit,
} from "./types.js";
import type { CommandError, CommandRunner } from "./command-runner.js";
import { clamp, stripCaptionDecorations } from "./utils.js";
import { getYtDlpCookieArgs } from "./yt-dlp.js";

export interface CaptionProber {
  probe(candidate: SearchHit): Promise<CaptionProbeResult>;
}

export interface CaptionProberOptions {
  commandRunner: CommandRunner;
  logger?: (message: string) => void;
  debugMode?: boolean;
  debugSampleSize?: number;
}

interface ParsedCaptionList {
  status: "ok" | "unknown";
  hasAnyCaptions: boolean | null;
  hasJapaneseCaptions: boolean | null;
  manualJapaneseCaptions: boolean | null;
  autoJapaneseCaptions: boolean | null;
  japaneseCaptionKind: JapaneseCaptionKind | null;
  captionState: CaptionState;
  availableLanguages: string[];
  tracks: CaptionTrackSummary[];
  manualJapaneseLanguages: string[];
  autoJapaneseLanguages: string[];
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
  if (normalized.startsWith("ja_")) {
    return 2;
  }
  if (normalized === "jpn") {
    return 3;
  }
  if (normalized.includes("ja")) {
    return 4;
  }
  return 100;
}

function uniqueSortedLanguages(languages: string[]): string[] {
  return Array.from(new Set(languages)).sort((a, b) => languagePriority(a) - languagePriority(b) || a.localeCompare(b));
}

function pickPreferredJapaneseLanguage(languages: string[]): string | undefined {
  const matches = uniqueSortedLanguages(languages.filter((language) => isJapaneseLanguage(language)));
  return matches[0];
}

function extractLanguageCode(line: string): string | undefined {
  const match = line.match(/^([A-Za-z0-9][A-Za-z0-9_-]*)\b/);
  return match?.[1];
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

function buildEmptyProbe(
  candidate: SearchHit,
  options: {
    status: "error" | "unknown";
    rawSource?: string;
    errorMessage?: string;
  }
): CaptionProbeResult {
  return {
    status: options.status,
    captionState: "captions_unknown",
    hasAnyCaptions: null,
    hasJapaneseCaptions: null,
    manualJapaneseCaptions: null,
    autoJapaneseCaptions: null,
    japaneseCaptionKind: "unknown",
    availableLanguages: [],
    rawSource: options.rawSource,
    errorMessage: options.errorMessage,
    durationSeconds:
      candidate.durationSeconds !== undefined && Number.isFinite(candidate.durationSeconds)
        ? clamp(candidate.durationSeconds, 0, Number.MAX_SAFE_INTEGER)
        : undefined,
    lines: null,
    totalChars: null,
    averageCharsPerLine: null,
    speechDensity: null,
    secondsPerLine: null,
  };
}

function combineCommandOutput(stdout: string, stderr: string): string {
  return [stdout, stderr].filter((value) => value.trim().length > 0).join("\n").trim();
}

// yt-dlp prints a human-readable table, so we parse only section headers and
// the first token of each row. If the output shape is unfamiliar, we keep the
// result as unknown instead of guessing absence.
export function parseListSubsOutput(rawSource: string): ParsedCaptionList {
  const lines = rawSource.split(/\r?\n/);
  const manualTracks: CaptionTrackSummary[] = [];
  const autoTracks: CaptionTrackSummary[] = [];
  let section: "manual" | "auto" | null = null;
  let sawRelevantHeader = false;
  let sawExplicitNoSubtitles = false;
  let sawExplicitNoAutomaticCaptions = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }

    if (/available subtitles for/i.test(line)) {
      section = "manual";
      sawRelevantHeader = true;
      continue;
    }

    if (/available automatic captions for/i.test(line)) {
      section = "auto";
      sawRelevantHeader = true;
      continue;
    }

    if (/has no subtitles/i.test(line)) {
      sawExplicitNoSubtitles = true;
      continue;
    }

    if (/has no automatic captions/i.test(line)) {
      sawExplicitNoAutomaticCaptions = true;
      continue;
    }

    if (/^language\b/i.test(line) || /^\[info\]/i.test(line) || /^warning:/i.test(line)) {
      continue;
    }

    if (!section) {
      continue;
    }

    const language = extractLanguageCode(line);
    if (!language) {
      continue;
    }

    const track: CaptionTrackSummary = {
      language,
      kind: section === "manual" ? "manual" : "auto",
    };

    if (section === "manual") {
      manualTracks.push(track);
    } else {
      autoTracks.push(track);
    }
  }

  const allTracks = [...manualTracks, ...autoTracks];
  const availableLanguages = uniqueSortedLanguages(allTracks.map((track) => track.language));
  const manualJapaneseLanguages = uniqueSortedLanguages(
    manualTracks.map((track) => track.language).filter((language) => isJapaneseLanguage(language))
  );
  const autoJapaneseLanguages = uniqueSortedLanguages(
    autoTracks.map((track) => track.language).filter((language) => isJapaneseLanguage(language))
  );

  if (!sawRelevantHeader && !sawExplicitNoSubtitles && !sawExplicitNoAutomaticCaptions && allTracks.length === 0) {
    return {
      status: "unknown",
      hasAnyCaptions: null,
      hasJapaneseCaptions: null,
      manualJapaneseCaptions: null,
      autoJapaneseCaptions: null,
      japaneseCaptionKind: "unknown",
      captionState: "captions_unknown",
      availableLanguages: [],
      tracks: [],
      manualJapaneseLanguages: [],
      autoJapaneseLanguages: [],
    };
  }

  const manualJapaneseCaptions = manualJapaneseLanguages.length > 0;
  const autoJapaneseCaptions = autoJapaneseLanguages.length > 0;
  const hasJapaneseCaptions = manualJapaneseCaptions || autoJapaneseCaptions;
  const hasAnyCaptions = allTracks.length > 0;

  let japaneseCaptionKind: JapaneseCaptionKind | null = null;
  if (manualJapaneseCaptions && autoJapaneseCaptions) {
    japaneseCaptionKind = "both";
  } else if (manualJapaneseCaptions) {
    japaneseCaptionKind = "manual";
  } else if (autoJapaneseCaptions) {
    japaneseCaptionKind = "auto";
  }

  let captionState: CaptionState;
  if (hasJapaneseCaptions) {
    captionState = manualJapaneseCaptions ? "captions_japanese_manual" : "captions_japanese_auto";
  } else if (hasAnyCaptions) {
    captionState = "captions_non_japanese";
  } else {
    captionState = "no_captions";
  }

  return {
    status: "ok",
    hasAnyCaptions,
    hasJapaneseCaptions,
    manualJapaneseCaptions,
    autoJapaneseCaptions,
    japaneseCaptionKind,
    captionState,
    availableLanguages,
    tracks: allTracks,
    manualJapaneseLanguages,
    autoJapaneseLanguages,
  };
}

async function listCaptions(
  candidate: SearchHit,
  commandRunner: CommandRunner
): Promise<{ ok: true; rawSource: string } | { ok: false; rawSource: string; errorMessage: string }> {
  try {
    const result = await commandRunner.run(
      "yt-dlp",
      ["--list-subs", "--no-playlist", ...getYtDlpCookieArgs(), candidate.webpageUrl],
      {
        timeoutMs: YT_DLP_TIMEOUT_MS,
      }
    );

    return {
      ok: true,
      rawSource: combineCommandOutput(result.stdout, result.stderr),
    };
  } catch (error: unknown) {
    const commandError = error as Partial<CommandError>;
    return {
      ok: false,
      rawSource: combineCommandOutput(String(commandError.stdout ?? ""), String(commandError.stderr ?? "")),
      errorMessage: error instanceof Error ? error.message : String(error),
    };
  }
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
    await commandRunner.run(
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

function formatNullableBoolean(value: boolean | null): string {
  if (value === true) {
    return "yes";
  }
  if (value === false) {
    return "no";
  }
  return "unknown";
}

function formatCaptionDebugOutput(candidate: SearchHit, probe: CaptionProbeResult): string {
  return [
    "[caption-debug]",
    `video=${candidate.videoId}`,
    `title=${candidate.title}`,
    "raw:",
    probe.rawSource || "<empty>",
    "",
    "parsed:",
    `status=${probe.status}`,
    `captionState=${probe.captionState}`,
    `hasAnyCaptions=${String(probe.hasAnyCaptions)}`,
    `hasJapaneseCaptions=${String(probe.hasJapaneseCaptions)}`,
    `japaneseCaptionKind=${probe.japaneseCaptionKind ?? "null"}`,
    `availableLanguages=[${probe.availableLanguages.join(",")}]`,
  ].join("\n");
}

export function createCaptionProber(options: CaptionProberOptions): CaptionProber {
  let debugSamplesLogged = 0;
  const debugSampleSize = options.debugSampleSize ?? 5;

  return {
    async probe(candidate: SearchHit): Promise<CaptionProbeResult> {
      const listResult = await listCaptions(candidate, options.commandRunner);
      if (!listResult.ok) {
        const failedProbe = buildEmptyProbe(candidate, {
          status: "error",
          rawSource: listResult.rawSource || undefined,
          errorMessage: listResult.errorMessage,
        });
        options.logger?.(
          `[probe] ${candidate.videoId} status=error state=${failedProbe.captionState} jp=unknown kind=unknown`
        );
        if (options.debugMode && debugSamplesLogged < debugSampleSize) {
          debugSamplesLogged += 1;
          options.logger?.(formatCaptionDebugOutput(candidate, failedProbe));
        }
        return failedProbe;
      }

      const parsed = parseListSubsOutput(listResult.rawSource);
      const durationSeconds =
        candidate.durationSeconds !== undefined && Number.isFinite(candidate.durationSeconds)
          ? clamp(candidate.durationSeconds, 0, Number.MAX_SAFE_INTEGER)
          : undefined;

      let downloadedKind: CaptionKind | undefined;
      let downloadedLanguage: string | undefined;
      let transcriptText: string | undefined;

      const manualLanguage = pickPreferredJapaneseLanguage(parsed.manualJapaneseLanguages);
      const autoLanguage = pickPreferredJapaneseLanguage(parsed.autoJapaneseLanguages);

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

      if (!transcriptText && manualLanguage && manualLanguage !== "ja") {
        transcriptText = await downloadCaptionSample(candidate, "manual", "ja", options.commandRunner);
        if (transcriptText) {
          downloadedKind = "manual";
          downloadedLanguage = manualLanguage;
        }
      }

      if (!transcriptText && autoLanguage && autoLanguage !== "ja") {
        transcriptText = await downloadCaptionSample(candidate, "auto", "ja", options.commandRunner);
        if (transcriptText) {
          downloadedKind = "auto";
          downloadedLanguage = autoLanguage;
        }
      }

      const transcriptStats = transcriptText ? parseTranscriptText(transcriptText) : undefined;
      const speechDensity =
        transcriptStats && durationSeconds && durationSeconds > 0 ? transcriptStats.lines / durationSeconds : null;
      const secondsPerLine =
        transcriptStats && transcriptStats.lines > 0 && durationSeconds && durationSeconds > 0
          ? durationSeconds / transcriptStats.lines
          : null;
      const averageCharsPerLine =
        transcriptStats && transcriptStats.lines > 0 ? transcriptStats.totalChars / transcriptStats.lines : null;

      const errorMessage =
        parsed.hasJapaneseCaptions === true && !transcriptStats
          ? "Japanese captions detected but transcript download failed."
          : undefined;

      const probe: CaptionProbeResult = {
        status: parsed.status,
        captionState: parsed.captionState,
        hasAnyCaptions: parsed.hasAnyCaptions,
        hasJapaneseCaptions: parsed.hasJapaneseCaptions,
        manualJapaneseCaptions: parsed.manualJapaneseCaptions,
        autoJapaneseCaptions: parsed.autoJapaneseCaptions,
        japaneseCaptionKind: parsed.japaneseCaptionKind,
        availableLanguages: parsed.availableLanguages,
        downloadedLanguage,
        downloadedKind,
        rawSource: listResult.rawSource || undefined,
        errorMessage,
        durationSeconds,
        lines: transcriptStats?.lines ?? null,
        totalChars: transcriptStats?.totalChars ?? null,
        averageCharsPerLine,
        speechDensity,
        secondsPerLine,
        transcriptSample: transcriptStats?.sample || undefined,
      };

      options.logger?.(
        [
          "[probe]",
          candidate.videoId,
          `status=${probe.status}`,
          `state=${probe.captionState}`,
          `jp=${formatNullableBoolean(probe.hasJapaneseCaptions)}`,
          `kind=${probe.japaneseCaptionKind ?? "null"}`,
          `lines=${probe.lines ?? "-"}`,
          `density=${probe.speechDensity === null ? "-" : probe.speechDensity.toFixed(3)}`,
        ].join(" ")
      );

      if (options.debugMode && debugSamplesLogged < debugSampleSize) {
        debugSamplesLogged += 1;
        options.logger?.(formatCaptionDebugOutput(candidate, probe));
      }

      return probe;
    },
  };
}

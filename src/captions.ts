import { readFile, readdir, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import type {
  CaptionKind,
  CaptionProbeResult,
  CaptionState,
  CaptionTrackSummary,
  JapaneseCaptionKind,
  ProbeErrorType,
  SearchHit,
} from "./types.js";
import { CommandError, type CommandRunner, type CommandRunResult } from "./command-runner.js";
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
  maxRetries?: number;
  baseBackoffMs?: number;
  backoffJitterMs?: number;
  minCommandIntervalMs?: number;
  circuitBreakerThreshold?: number;
  circuitBreakerCooldownMs?: number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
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

interface TranscriptCue {
  startSeconds: number | null;
  endSeconds: number | null;
  text: string;
}

interface ProbeCommandFailure {
  errorType: ProbeErrorType;
  errorMessage: string;
  rawSource: string;
  retryable: boolean;
}

interface ProbeCommandSuccess {
  result: CommandRunResult;
  attempts: number;
}

interface ProbeFailureResult extends ProbeCommandFailure {
  attempts: number;
}

export interface TranscriptStats {
  lines: number;
  totalChars: number;
  sample: string;
  subtitleSegmentCount: number;
  subtitleTimedSegmentCount: number;
  subtitleAverageCharsPerSegment: number | null;
  subtitleAverageSegmentDurationSeconds: number | null;
  subtitleSegmentsPerMinute: number | null;
  subtitleOralityScore: number | null;
  subtitleReadabilityPenalty: number | null;
  speechPlausibilityScore: number | null;
  suspiciousReadOnly: boolean | null;
}

const YT_DLP_TIMEOUT_MS = 120_000;
const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_BASE_BACKOFF_MS = 2_500;
const DEFAULT_BACKOFF_JITTER_MS = 1_000;
const DEFAULT_MIN_COMMAND_INTERVAL_MS = 200;
const DEFAULT_CIRCUIT_BREAKER_THRESHOLD = 5;
const DEFAULT_CIRCUIT_BREAKER_COOLDOWN_MS = 60_000;
const ORAL_FILLER_TOKENS = [
  "えっと",
  "えーと",
  "なんか",
  "ちょっと",
  "ほんと",
  "ほんとう",
  "ていうか",
  "っていうか",
  "あの",
  "まあ",
  "まぁ",
  "その",
  "じゃあ",
  "って感じ",
  "うん",
];

const ORAL_PUNCTUATION_PATTERN = /[〜…!?！？]/g;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export function isRetryableProbeErrorType(errorType: ProbeErrorType): boolean {
  return errorType === "rate_limited" || errorType === "network_error" || errorType === "yt_dlp_error";
}

export function classifyProbeError(options: {
  error?: unknown;
  rawSource?: string;
  errorMessage?: string;
}): ProbeErrorType {
  const directErrorType =
    typeof options.error === "object" &&
    options.error &&
    "errorType" in options.error &&
    typeof (options.error as { errorType?: unknown }).errorType === "string"
      ? ((options.error as { errorType: ProbeErrorType }).errorType as ProbeErrorType)
      : undefined;

  if (directErrorType) {
    return directErrorType;
  }

  const haystack = [options.errorMessage, options.rawSource]
    .filter((value): value is string => typeof value === "string" && value.length > 0)
    .join("\n")
    .toLowerCase();

  if (
    haystack.includes("429") ||
    haystack.includes("too many requests") ||
    haystack.includes("rate limit") ||
    haystack.includes("throttl")
  ) {
    return "rate_limited";
  }

  if (
    haystack.includes("timeout") ||
    haystack.includes("timed out") ||
    haystack.includes("econn") ||
    haystack.includes("eai_again") ||
    haystack.includes("enotfound") ||
    haystack.includes("network is unreachable") ||
    haystack.includes("temporary failure") ||
    haystack.includes("connection reset")
  ) {
    return "network_error";
  }

  if (
    haystack.includes("sign in to confirm your age") ||
    haystack.includes("login required") ||
    haystack.includes("authentication required") ||
    haystack.includes("cookies") ||
    haystack.includes("confirm you’re not a bot")
  ) {
    return "login_required";
  }

  if (
    haystack.includes("not available in your country") ||
    haystack.includes("geo-restricted") ||
    haystack.includes("geo restricted") ||
    haystack.includes("this video is not available in your region")
  ) {
    return "geo_blocked";
  }

  if (
    haystack.includes("parse") ||
    haystack.includes("unexpected output") ||
    haystack.includes("subtitle file missing")
  ) {
    return "parse_error";
  }

  if (options.error instanceof CommandError || haystack.includes("yt-dlp")) {
    return "yt_dlp_error";
  }

  return "unknown";
}

class ProbeStageError extends Error {
  readonly errorType?: ProbeErrorType;
  readonly rawSource?: string;

  constructor(message: string, options: { errorType?: ProbeErrorType; rawSource?: string } = {}) {
    super(message);
    this.errorType = options.errorType;
    this.rawSource = options.rawSource;
  }
}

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

function countLiteralOccurrences(text: string, needle: string): number {
  if (!needle) {
    return 0;
  }

  let count = 0;
  let index = 0;
  while (true) {
    const nextIndex = text.indexOf(needle, index);
    if (nextIndex === -1) {
      break;
    }

    count += 1;
    index = nextIndex + needle.length;
  }

  return count;
}

function countPatternMatches(text: string, pattern: RegExp): number {
  return text.match(pattern)?.length ?? 0;
}

function normalizeRange(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }

  if (max <= min) {
    return 0;
  }

  return clamp((value - min) / (max - min), 0, 1);
}

function parseVttTimestamp(value: string): number | null {
  const match = value.trim().match(/^(?:(\d{1,2}):)?(\d{2}):(\d{2})([.,](\d{3}))?$/);
  if (!match) {
    return null;
  }

  const hours = Number(match[1] ?? 0);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const milliseconds = Number(match[5] ?? 0);

  if (![hours, minutes, seconds, milliseconds].every((component) => Number.isFinite(component))) {
    return null;
  }

  return hours * 3600 + minutes * 60 + seconds + milliseconds / 1000;
}

function parseTimingLine(line: string): { startSeconds: number | null; endSeconds: number | null } | null {
  const match = line.match(/^(\S+)\s*-->\s*(\S+)/);
  if (!match) {
    return null;
  }

  const startSeconds = parseVttTimestamp(match[1]!);
  const endSeconds = parseVttTimestamp(match[2]!);
  if (startSeconds === null || endSeconds === null || endSeconds <= startSeconds) {
    return null;
  }

  return { startSeconds, endSeconds };
}

function analyzeCueText(text: string): { oralityScore: number; readabilityPenalty: number } {
  const charCount = text.length;
  const oralMarkerCount = ORAL_FILLER_TOKENS.reduce((count, token) => count + countLiteralOccurrences(text, token), 0);
  const punctuationHitCount = countPatternMatches(text, ORAL_PUNCTUATION_PATTERN);
  const compactnessScore = clamp((24 - charCount) / 24, 0, 1);
  const fillerScore = clamp(oralMarkerCount / 2, 0, 1);
  const punctuationScore = clamp(punctuationHitCount / 2, 0, 1);
  const fragmentScore = text.endsWith("。") ? 0 : 0.35;
  const oralityScore = clamp(0.45 * fillerScore + 0.3 * punctuationScore + 0.25 * compactnessScore + fragmentScore, 0, 1);
  const longCuePenalty = normalizeRange(charCount, 18, 44);
  const sentenceCompletionPenalty = text.endsWith("。") ? 1 : 0;
  const noOralMarkersPenalty = oralMarkerCount === 0 && punctuationHitCount === 0 && charCount >= 22 ? 1 : 0;
  const readabilityPenalty = clamp(
    0.5 * longCuePenalty + 0.35 * sentenceCompletionPenalty + 0.15 * noOralMarkersPenalty,
    0,
    1
  );

  return {
    oralityScore,
    readabilityPenalty,
  };
}

export function parseTranscriptText(rawText: string, durationSeconds?: number): TranscriptStats {
  const rawLines = rawText.split(/\r?\n/);
  const cleanedLines: string[] = [];
  const cues: TranscriptCue[] = [];
  let currentCue: { startSeconds: number | null; endSeconds: number | null; textLines: string[] } | null = null;

  function finalizeCue(): void {
    if (!currentCue) {
      return;
    }

    const text = currentCue.textLines.join(" ").trim();
    if (text.length > 0) {
      cues.push({
        startSeconds: currentCue.startSeconds,
        endSeconds: currentCue.endSeconds,
        text,
      });
    }

    currentCue = null;
  }

  function startCue(startSeconds: number | null, endSeconds: number | null): void {
    finalizeCue();
    currentCue = {
      startSeconds,
      endSeconds,
      textLines: [],
    };
  }

  for (const rawLine of rawLines) {
    const line = rawLine.trim();
    if (!line) {
      finalizeCue();
      continue;
    }

    if (
      /^WEBVTT/i.test(line) ||
      /^Kind:/i.test(line) ||
      /^Language:/i.test(line) ||
      /^NOTE\b/i.test(line) ||
      /^STYLE\b/i.test(line) ||
      /^REGION\b/i.test(line)
    ) {
      continue;
    }

    if (/^\d+$/.test(line)) {
      continue;
    }

    if (line.includes("-->")) {
      const timing = parseTimingLine(line);
      finalizeCue();
      if (timing) {
        startCue(timing.startSeconds, timing.endSeconds);
      }
      continue;
    }

    const cleaned = stripCaptionDecorations(line);
    if (!cleaned) {
      continue;
    }

    if (!currentCue) {
      currentCue = {
        startSeconds: null,
        endSeconds: null,
        textLines: [],
      };
    }

    currentCue.textLines.push(cleaned);
    cleanedLines.push(cleaned);
  }

  finalizeCue();

  const totalChars = cleanedLines.reduce((sum, line) => sum + line.length, 0);
  const subtitleSegmentCount = cues.length;
  const timedCues = cues.filter(
    (cue) => cue.startSeconds !== null && cue.endSeconds !== null && cue.endSeconds > cue.startSeconds
  );
  const subtitleTimedSegmentCount = timedCues.length;
  const averageCharsPerSegment = subtitleSegmentCount > 0 ? totalChars / subtitleSegmentCount : null;
  const totalTimedSegmentDurationSeconds = timedCues.reduce((sum, cue) => {
    if (cue.startSeconds === null || cue.endSeconds === null) {
      return sum;
    }

    return sum + (cue.endSeconds - cue.startSeconds);
  }, 0);
  const subtitleAverageSegmentDurationSeconds =
    subtitleTimedSegmentCount > 0 ? totalTimedSegmentDurationSeconds / subtitleTimedSegmentCount : null;
  const subtitleSegmentsPerMinute =
    subtitleSegmentCount > 0 && durationSeconds !== undefined && Number.isFinite(durationSeconds) && durationSeconds > 0
      ? subtitleSegmentCount / (durationSeconds / 60)
      : null;

  const cueSignals = cues.map((cue) => analyzeCueText(cue.text));
  const cueSignalCount = cueSignals.length;
  const averageCueOralityScore =
    cueSignalCount > 0 ? cueSignals.reduce((sum, signal) => sum + signal.oralityScore, 0) / cueSignalCount : null;
  const averageCueReadabilityPenalty =
    cueSignalCount > 0 ? cueSignals.reduce((sum, signal) => sum + signal.readabilityPenalty, 0) / cueSignalCount : null;

  const compactnessScore =
    averageCharsPerSegment !== null ? clamp((24 - averageCharsPerSegment) / 24, 0, 1) : null;
  const slowPacePenalty =
    subtitleAverageSegmentDurationSeconds !== null
      ? normalizeRange(subtitleAverageSegmentDurationSeconds, 2.5, 7)
      : null;
  const paceScore =
    subtitleAverageSegmentDurationSeconds !== null
      ? clamp((4.5 - subtitleAverageSegmentDurationSeconds) / 4.5, 0, 1)
      : null;
  const churnScore =
    subtitleSegmentsPerMinute !== null ? clamp((subtitleSegmentsPerMinute - 4) / 8, 0, 1) : null;

  const subtitleOralityScore =
    averageCueOralityScore !== null
      ? clamp(
          averageCueOralityScore * 0.55 +
            (compactnessScore ?? 0) * 0.2 +
            (churnScore ?? 0) * 0.15 +
            (paceScore ?? 0) * 0.1,
          0,
          1
        )
      : null;
  const subtitleReadabilityPenalty =
    averageCueReadabilityPenalty !== null
      ? clamp(
          averageCueReadabilityPenalty * 0.55 +
            (averageCharsPerSegment !== null ? clamp((averageCharsPerSegment - 18) / 18, 0, 1) * 0.25 : 0) +
            (slowPacePenalty ?? 0) * 0.2,
          0,
          1
        )
      : null;
  const speechPlausibilityScore =
    subtitleOralityScore !== null
      ? clamp(
          subtitleOralityScore * 0.6 +
            (subtitleReadabilityPenalty !== null ? (1 - subtitleReadabilityPenalty) * 0.25 : 0.25) +
            (churnScore ?? 0) * 0.15,
          0,
          1
        )
      : null;

  let suspiciousReadOnly: boolean | null = null;
  if (cueSignalCount > 0) {
    let suspicionPoints = 0;
    if (averageCharsPerSegment !== null && averageCharsPerSegment >= 22) {
      suspicionPoints += 1;
    }
    if (subtitleAverageSegmentDurationSeconds !== null && subtitleAverageSegmentDurationSeconds >= 4.5) {
      suspicionPoints += 1;
    }
    if (subtitleOralityScore !== null && subtitleOralityScore <= 0.35) {
      suspicionPoints += 1;
    }
    if (subtitleReadabilityPenalty !== null && subtitleReadabilityPenalty >= 0.6) {
      suspicionPoints += 1;
    }
    if (speechPlausibilityScore !== null && speechPlausibilityScore <= 0.35) {
      suspicionPoints += 1;
    }

    suspiciousReadOnly = suspicionPoints >= 3;
  }

  return {
    lines: cleanedLines.length,
    totalChars,
    sample: cleanedLines.slice(0, 5).join(" | "),
    subtitleSegmentCount,
    subtitleTimedSegmentCount,
    subtitleAverageCharsPerSegment: averageCharsPerSegment,
    subtitleAverageSegmentDurationSeconds,
    subtitleSegmentsPerMinute,
    subtitleOralityScore,
    subtitleReadabilityPenalty,
    speechPlausibilityScore,
    suspiciousReadOnly,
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
    errorType?: ProbeErrorType;
    attempts?: number;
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
    errorType: options.errorType,
    attempts: options.attempts,
    durationSeconds:
      candidate.durationSeconds !== undefined && Number.isFinite(candidate.durationSeconds)
        ? clamp(candidate.durationSeconds, 0, Number.MAX_SAFE_INTEGER)
        : undefined,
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
  };
}

function combineCommandOutput(stdout: string, stderr: string): string {
  return [stdout, stderr].filter((value) => value.trim().length > 0).join("\n").trim();
}

function extractErrorRawSource(error: unknown): string {
  if (error instanceof CommandError) {
    return combineCommandOutput(error.stdout, error.stderr);
  }

  if (typeof error === "object" && error) {
    const stdout =
      "stdout" in error && typeof (error as { stdout?: unknown }).stdout === "string"
        ? String((error as { stdout?: string }).stdout ?? "")
        : "";
    const stderr =
      "stderr" in error && typeof (error as { stderr?: unknown }).stderr === "string"
        ? String((error as { stderr?: string }).stderr ?? "")
        : "";
    const rawSource =
      "rawSource" in error && typeof (error as { rawSource?: unknown }).rawSource === "string"
        ? String((error as { rawSource?: string }).rawSource ?? "")
        : "";

    return combineCommandOutput(combineCommandOutput(stdout, stderr), rawSource);
  }

  return "";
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
  executeYtDlp: (candidate: SearchHit, stage: string, args: string[]) => Promise<ProbeCommandSuccess>
): Promise<{ ok: true; rawSource: string; attempts: number } | { ok: false; failure: ProbeFailureResult }> {
  try {
    const { result, attempts } = await executeYtDlp(candidate, "list-subs", [
      "--list-subs",
      "--no-playlist",
      ...getYtDlpCookieArgs(),
      candidate.webpageUrl,
    ]);

    return {
      ok: true,
      rawSource: combineCommandOutput(result.stdout, result.stderr),
      attempts,
    };
  } catch (error: unknown) {
    return {
      ok: false,
      failure: {
        attempts:
          typeof error === "object" && error && "attempts" in error && Number.isFinite((error as { attempts: number }).attempts)
            ? (error as { attempts: number }).attempts
            : 1,
        errorType: classifyProbeError({
          error,
          rawSource:
            typeof error === "object" && error && "rawSource" in error
              ? String((error as { rawSource?: string }).rawSource ?? "")
              : "",
          errorMessage: error instanceof Error ? error.message : String(error),
        }),
        rawSource:
          typeof error === "object" && error && "rawSource" in error
            ? String((error as { rawSource?: string }).rawSource ?? "")
            : "",
        errorMessage: error instanceof Error ? error.message : String(error),
        retryable: isRetryableProbeErrorType(
          classifyProbeError({
            error,
            rawSource:
              typeof error === "object" && error && "rawSource" in error
                ? String((error as { rawSource?: string }).rawSource ?? "")
                : "",
            errorMessage: error instanceof Error ? error.message : String(error),
          })
        ),
      },
    };
  }
}

async function downloadCaptionSample(
  candidate: SearchHit,
  kind: "manual" | "auto",
  language: string,
  executeYtDlp: (candidate: SearchHit, stage: string, args: string[]) => Promise<ProbeCommandSuccess>
): Promise<
  | { ok: true; transcriptText?: string; attempts: number }
  | { ok: false; failure: ProbeFailureResult }
> {
  const tempDir = await makeTempDir("jp-caption-finder");

  try {
    const outputTemplate = join(tempDir, "%(id)s.%(ext)s");
    const { attempts } = await executeYtDlp(candidate, `${kind}-download`, [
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
      ]);

    const files = await readdir(tempDir);
    const subtitleFile = files.find((file: string) => /\.(vtt|srt|ass|json3)$/i.test(file));
    if (!subtitleFile) {
      throw new ProbeStageError("Subtitle file missing after yt-dlp download.", {
        errorType: "yt_dlp_error",
      });
    }

    return {
      ok: true,
      transcriptText: await readFile(join(tempDir, subtitleFile), "utf8"),
      attempts,
    };
  } catch (error: unknown) {
    const errorType = classifyProbeError({
      error,
      rawSource:
        typeof error === "object" && error && "rawSource" in error
          ? String((error as { rawSource?: string }).rawSource ?? "")
          : "",
      errorMessage: error instanceof Error ? error.message : String(error),
    });
    return {
      ok: false,
      failure: {
        attempts:
          typeof error === "object" && error && "attempts" in error && Number.isFinite((error as { attempts: number }).attempts)
            ? (error as { attempts: number }).attempts
            : 1,
        errorType,
        rawSource:
          typeof error === "object" && error && "rawSource" in error
            ? String((error as { rawSource?: string }).rawSource ?? "")
            : "",
        errorMessage: error instanceof Error ? error.message : String(error),
        retryable: isRetryableProbeErrorType(errorType),
      },
    };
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
    `subtitleSegmentCount=${probe.subtitleSegmentCount ?? "-"}`,
    `subtitleTimedSegmentCount=${probe.subtitleTimedSegmentCount ?? "-"}`,
    `subtitleAverageCharsPerSegment=${probe.subtitleAverageCharsPerSegment === null ? "-" : probe.subtitleAverageCharsPerSegment.toFixed(1)}`,
    `subtitleAverageSegmentDurationSeconds=${probe.subtitleAverageSegmentDurationSeconds === null ? "-" : probe.subtitleAverageSegmentDurationSeconds.toFixed(1)}`,
    `subtitleSegmentsPerMinute=${probe.subtitleSegmentsPerMinute === null ? "-" : probe.subtitleSegmentsPerMinute.toFixed(1)}`,
    `subtitleOralityScore=${probe.subtitleOralityScore === null ? "-" : probe.subtitleOralityScore.toFixed(3)}`,
    `subtitleReadabilityPenalty=${probe.subtitleReadabilityPenalty === null ? "-" : probe.subtitleReadabilityPenalty.toFixed(3)}`,
    `speechPlausibilityScore=${probe.speechPlausibilityScore === null ? "-" : probe.speechPlausibilityScore.toFixed(3)}`,
    `suspiciousReadOnly=${probe.suspiciousReadOnly === null ? "null" : String(probe.suspiciousReadOnly)}`,
  ].join("\n");
}

export function createCaptionProber(options: CaptionProberOptions): CaptionProber {
  let debugSamplesLogged = 0;
  const debugSampleSize = options.debugSampleSize ?? 5;
  const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  const baseBackoffMs = options.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS;
  const backoffJitterMs = options.backoffJitterMs ?? DEFAULT_BACKOFF_JITTER_MS;
  const minCommandIntervalMs = options.minCommandIntervalMs ?? DEFAULT_MIN_COMMAND_INTERVAL_MS;
  const circuitBreakerThreshold = options.circuitBreakerThreshold ?? DEFAULT_CIRCUIT_BREAKER_THRESHOLD;
  const circuitBreakerCooldownMs = options.circuitBreakerCooldownMs ?? DEFAULT_CIRCUIT_BREAKER_COOLDOWN_MS;
  const sleepImpl = options.sleep ?? sleep;
  const random = options.random ?? Math.random;
  let lastCommandStartMs = 0;
  let commandGate = Promise.resolve();
  let consecutiveRetryableFailures = 0;
  let circuitOpenUntilMs = 0;

  async function awaitCommandSlot(): Promise<void> {
    let release: (() => void) | undefined;
    const previousGate = commandGate;
    commandGate = new Promise<void>((resolve) => {
      release = resolve;
    });

    await previousGate;

    try {
      const now = Date.now();
      if (circuitOpenUntilMs > now) {
        await sleepImpl(circuitOpenUntilMs - now);
        circuitOpenUntilMs = 0;
        consecutiveRetryableFailures = 0;
        options.logger?.("[circuit-breaker] state=CLOSED resume processing");
      }

      const nowForPacing = Date.now();
      const waitMs = Math.max(0, lastCommandStartMs + minCommandIntervalMs - nowForPacing);
      if (waitMs > 0) {
        await sleepImpl(waitMs);
      }
      lastCommandStartMs = Date.now();
    } finally {
      release?.();
    }
  }

  function noteCommandSuccess(): void {
    consecutiveRetryableFailures = 0;
  }

  function noteCommandFailure(failure: ProbeCommandFailure): void {
    if (!failure.retryable) {
      consecutiveRetryableFailures = 0;
      return;
    }

    consecutiveRetryableFailures += 1;
    if (consecutiveRetryableFailures < circuitBreakerThreshold) {
      return;
    }

    circuitOpenUntilMs = Date.now() + circuitBreakerCooldownMs;
    consecutiveRetryableFailures = 0;
    options.logger?.(
      `[circuit-breaker] state=OPEN reason=${failure.errorType === "rate_limited" ? "rate_limit_detected" : "error_burst_detected"} cooldown=${Math.ceil(circuitBreakerCooldownMs / 1000)}s`
    );
  }

  function computeRetryDelayMs(attempt: number): number {
    const jitter = Math.floor(random() * backoffJitterMs);
    return baseBackoffMs * 2 ** (attempt - 1) + jitter;
  }

  async function executeYtDlp(candidate: SearchHit, stage: string, args: string[]): Promise<ProbeCommandSuccess> {
    for (let attempt = 1; attempt <= maxRetries + 1; attempt += 1) {
      await awaitCommandSlot();

      try {
        const result = await options.commandRunner.run("yt-dlp", args, {
          timeoutMs: YT_DLP_TIMEOUT_MS,
        });
        noteCommandSuccess();
        return {
          result,
          attempts: attempt,
        };
      } catch (error: unknown) {
        const rawSource = extractErrorRawSource(error);
        const errorMessage = error instanceof Error ? error.message : String(error);
        const errorType = classifyProbeError({ error, rawSource, errorMessage });
        const failure: ProbeCommandFailure = {
          errorType,
          errorMessage,
          rawSource,
          retryable: isRetryableProbeErrorType(errorType),
        };

        noteCommandFailure(failure);
        options.logger?.(
          `[probe-error] video=${candidate.videoId} stage=${stage} type=${failure.errorType} attempt=${attempt}/${maxRetries + 1} message=${failure.errorMessage}`
        );

        if (!failure.retryable || attempt > maxRetries) {
          const finalError = new ProbeStageError(failure.errorMessage, {
            errorType: failure.errorType,
            rawSource: failure.rawSource,
          }) as ProbeStageError & { attempts?: number };
          finalError.attempts = attempt;
          throw finalError;
        }

        const delayMs = computeRetryDelayMs(attempt);
        options.logger?.(
          `[probe-retry] video=${candidate.videoId} stage=${stage} type=${failure.errorType} next_attempt=${attempt + 1}/${maxRetries + 1} delay=${delayMs}ms`
        );
        await sleepImpl(delayMs);
      }
    }

    throw new ProbeStageError("Unreachable yt-dlp retry state.", { errorType: "unknown" });
  }

  function logProbeSummary(candidate: SearchHit, probe: CaptionProbeResult): void {
    options.logger?.(
      [
        "[probe]",
        candidate.videoId,
        `status=${probe.status}`,
        `state=${probe.captionState}`,
        `jp=${formatNullableBoolean(probe.hasJapaneseCaptions)}`,
        `kind=${probe.japaneseCaptionKind ?? "null"}`,
        `errorType=${probe.errorType ?? "none"}`,
        `attempts=${probe.attempts ?? 1}`,
        `lines=${probe.lines ?? "-"}`,
        `density=${probe.speechDensity === null ? "-" : probe.speechDensity.toFixed(3)}`,
        `plaus=${probe.speechPlausibilityScore === null ? "-" : probe.speechPlausibilityScore.toFixed(3)}`,
        `suspicious=${probe.suspiciousReadOnly === null ? "null" : String(probe.suspiciousReadOnly)}`,
      ].join(" ")
    );
  }

  return {
    async probe(candidate: SearchHit): Promise<CaptionProbeResult> {
      const listResult = await listCaptions(candidate, executeYtDlp);
      if (!listResult.ok) {
        const failedProbe = buildEmptyProbe(candidate, {
          status: "error",
          rawSource: listResult.failure.rawSource || undefined,
          errorMessage: listResult.failure.errorMessage,
          errorType: listResult.failure.errorType,
          attempts: listResult.failure.attempts,
        });
        logProbeSummary(candidate, failedProbe);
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
      let attempts = listResult.attempts;

      const manualLanguage = pickPreferredJapaneseLanguage(parsed.manualJapaneseLanguages);
      const autoLanguage = pickPreferredJapaneseLanguage(parsed.autoJapaneseLanguages);

      if (parsed.status === "unknown") {
        const parseProbe = buildEmptyProbe(candidate, {
          status: "error",
          rawSource: listResult.rawSource || undefined,
          errorMessage: "Unexpected --list-subs output.",
          errorType: "parse_error",
          attempts,
        });
        logProbeSummary(candidate, parseProbe);
        if (options.debugMode && debugSamplesLogged < debugSampleSize) {
          debugSamplesLogged += 1;
          options.logger?.(formatCaptionDebugOutput(candidate, parseProbe));
        }
        return parseProbe;
      }

      let transcriptFailure: ProbeFailureResult | undefined;

      if (manualLanguage) {
        const downloadResult = await downloadCaptionSample(candidate, "manual", manualLanguage, executeYtDlp);
        attempts = Math.max(attempts, downloadResult.ok ? downloadResult.attempts : downloadResult.failure.attempts);
        if (downloadResult.ok && downloadResult.transcriptText) {
          transcriptText = downloadResult.transcriptText;
          downloadedKind = "manual";
          downloadedLanguage = manualLanguage;
        } else if (!downloadResult.ok) {
          transcriptFailure = downloadResult.failure;
        }
      }

      if (!transcriptText && !transcriptFailure && autoLanguage) {
        const downloadResult = await downloadCaptionSample(candidate, "auto", autoLanguage, executeYtDlp);
        attempts = Math.max(attempts, downloadResult.ok ? downloadResult.attempts : downloadResult.failure.attempts);
        if (downloadResult.ok && downloadResult.transcriptText) {
          transcriptText = downloadResult.transcriptText;
          downloadedKind = "auto";
          downloadedLanguage = autoLanguage;
        } else if (!downloadResult.ok) {
          transcriptFailure = downloadResult.failure;
        }
      }

      if (!transcriptText && !transcriptFailure && manualLanguage && manualLanguage !== "ja") {
        const downloadResult = await downloadCaptionSample(candidate, "manual", "ja", executeYtDlp);
        attempts = Math.max(attempts, downloadResult.ok ? downloadResult.attempts : downloadResult.failure.attempts);
        if (downloadResult.ok && downloadResult.transcriptText) {
          transcriptText = downloadResult.transcriptText;
          downloadedKind = "manual";
          downloadedLanguage = "ja";
        } else if (!downloadResult.ok) {
          transcriptFailure = downloadResult.failure;
        }
      }

      if (!transcriptText && !transcriptFailure && autoLanguage && autoLanguage !== "ja") {
        const downloadResult = await downloadCaptionSample(candidate, "auto", "ja", executeYtDlp);
        attempts = Math.max(attempts, downloadResult.ok ? downloadResult.attempts : downloadResult.failure.attempts);
        if (downloadResult.ok && downloadResult.transcriptText) {
          transcriptText = downloadResult.transcriptText;
          downloadedKind = "auto";
          downloadedLanguage = "ja";
        } else if (!downloadResult.ok) {
          transcriptFailure = downloadResult.failure;
        }
      }

      const transcriptStats = transcriptText ? parseTranscriptText(transcriptText, durationSeconds) : undefined;
      const speechDensity =
        transcriptStats && durationSeconds && durationSeconds > 0 ? transcriptStats.lines / durationSeconds : null;
      const secondsPerLine =
        transcriptStats && transcriptStats.lines > 0 && durationSeconds && durationSeconds > 0
          ? durationSeconds / transcriptStats.lines
          : null;
      const averageCharsPerLine =
        transcriptStats && transcriptStats.lines > 0 ? transcriptStats.totalChars / transcriptStats.lines : null;

      const errorMessage =
        transcriptFailure?.errorMessage ??
        (parsed.hasJapaneseCaptions === true && !transcriptStats
          ? "Japanese captions detected but transcript download failed."
          : undefined);

      const probe: CaptionProbeResult = {
        status: transcriptFailure ? "error" : parsed.status,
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
        errorType: transcriptFailure?.errorType,
        attempts,
        durationSeconds,
        lines: transcriptStats?.lines ?? null,
        totalChars: transcriptStats?.totalChars ?? null,
        averageCharsPerLine,
        speechDensity,
        secondsPerLine,
        subtitleSegmentCount: transcriptStats?.subtitleSegmentCount ?? null,
        subtitleTimedSegmentCount: transcriptStats?.subtitleTimedSegmentCount ?? null,
        subtitleAverageCharsPerSegment: transcriptStats?.subtitleAverageCharsPerSegment ?? null,
        subtitleAverageSegmentDurationSeconds: transcriptStats?.subtitleAverageSegmentDurationSeconds ?? null,
        subtitleSegmentsPerMinute: transcriptStats?.subtitleSegmentsPerMinute ?? null,
        subtitleOralityScore: transcriptStats?.subtitleOralityScore ?? null,
        subtitleReadabilityPenalty: transcriptStats?.subtitleReadabilityPenalty ?? null,
        speechPlausibilityScore: transcriptStats?.speechPlausibilityScore ?? null,
        suspiciousReadOnly: transcriptStats?.suspiciousReadOnly ?? null,
        transcriptSample: transcriptStats?.sample || undefined,
      };

      logProbeSummary(candidate, probe);

      if (options.debugMode && debugSamplesLogged < debugSampleSize) {
        debugSamplesLogged += 1;
        options.logger?.(formatCaptionDebugOutput(candidate, probe));
      }

      return probe;
    },
  };
}

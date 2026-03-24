export type RunMode = "eval" | "preview";
export type PreviewQuality = "strict" | "balanced";

export interface ParsedArgs {
  queries: string[];
  topK: number;
  maxVideos: number;
  review: boolean;
  captionDebug: boolean;
  resume: boolean;
  apiKey?: string;
  help: boolean;
  mode: RunMode;
  previewQuality: PreviewQuality;
}

export const DEFAULT_QUERIES_V1 = [
  "vlog 日本",
  "海外生活 日本人",
  "国際結婚",
  "日本 一日 密着",
  "日本人 海外 生活",
  "日本人の考え",
  "海外生活 本音",
  "日本 仕事 生活",
  "移住 日本人",
  "日本 生活 リアル",
] as const;

function parseMode(value: string | undefined): RunMode | undefined {
  if (value === "eval" || value === "preview") {
    return value;
  }
  return undefined;
}

function parsePreviewQuality(value: string | undefined): PreviewQuality | undefined {
  if (value === "strict" || value === "balanced") {
    return value;
  }
  return undefined;
}

export function parseArgs(
  argv: string[],
  env: Record<string, string | undefined> = process.env
): ParsedArgs {
  const queries: string[] = [];
  let topK = 30;
  let maxVideos = 300;
  let review = true;
  let captionDebug = false;
  let resume = false;
  let apiKey = env.YOUTUBE_API_KEY;
  let help = false;
  let mode: RunMode = "eval";
  let previewQuality: PreviewQuality = "strict";

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;

    if (arg === "--help" || arg === "-h") {
      help = true;
      continue;
    }

    if (arg === "--no-review") {
      review = false;
      continue;
    }

    if (arg === "--review") {
      review = true;
      continue;
    }

    if (arg === "--caption-debug") {
      captionDebug = true;
      continue;
    }

    if (arg === "--resume") {
      resume = true;
      continue;
    }

    if (arg === "--query") {
      const value = argv[index + 1];
      if (value) {
        queries.push(value);
        index += 1;
      }
      continue;
    }

    if (arg === "--top-k") {
      const value = Number(argv[index + 1]);
      if (Number.isFinite(value) && value > 0) {
        topK = Math.floor(value);
      }
      index += 1;
      continue;
    }

    if (arg === "--max-videos") {
      const value = Number(argv[index + 1]);
      if (Number.isFinite(value) && value > 0) {
        maxVideos = Math.floor(value);
      }
      index += 1;
      continue;
    }

    if (arg === "--api-key") {
      apiKey = argv[index + 1] || apiKey;
      index += 1;
      continue;
    }

    if (arg === "--mode") {
      const parsed = parseMode(argv[index + 1]);
      if (parsed) {
        mode = parsed;
      }
      index += 1;
      continue;
    }

    if (arg.startsWith("--mode=")) {
      const parsed = parseMode(arg.slice("--mode=".length));
      if (parsed) {
        mode = parsed;
      }
      continue;
    }

    if (arg === "--preview-quality") {
      const parsed = parsePreviewQuality(argv[index + 1]);
      if (parsed) {
        previewQuality = parsed;
      }
      index += 1;
      continue;
    }

    if (arg.startsWith("--preview-quality=")) {
      const parsed = parsePreviewQuality(arg.slice("--preview-quality=".length));
      if (parsed) {
        previewQuality = parsed;
      }
    }
  }

  return {
    queries,
    topK,
    maxVideos,
    review,
    captionDebug,
    resume,
    apiKey,
    help,
    mode,
    previewQuality,
  };
}

export function resolveQueries(queries: string[]): string[] {
  return queries.length > 0 ? queries : [...DEFAULT_QUERIES_V1];
}

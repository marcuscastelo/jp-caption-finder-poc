import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { MutableEnv } from "./env.js";

function normalizeEnvValue(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function resolveCookiePath(value: string): string {
  if (value === "~") {
    return homedir();
  }

  if (value.startsWith("~/")) {
    return join(homedir(), value.slice(2));
  }

  return resolve(value);
}

function findLocalCookiesFile(cwd: string): string | undefined {
  const localCookiesFile = join(cwd, "cookies.txt");
  return existsSync(localCookiesFile) ? localCookiesFile : undefined;
}

export function getYtDlpCookieArgs(env: MutableEnv = process.env, cwd = process.cwd()): string[] {
  const cookiesFile = normalizeEnvValue(env.YTDLP_COOKIES_FILE);
  if (cookiesFile) {
    return ["--cookies", resolveCookiePath(cookiesFile)];
  }

  const localCookiesFile = findLocalCookiesFile(cwd);
  if (localCookiesFile) {
    return ["--cookies", localCookiesFile];
  }

  return [];
}

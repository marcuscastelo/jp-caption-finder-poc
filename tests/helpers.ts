import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { CommandRunner } from "../src/command-runner.js";

export function fixturePath(name: string): string {
  return join(process.cwd(), "tests", "fixtures", name);
}

export async function readFixture(name: string): Promise<string> {
  return readFile(fixturePath(name), "utf8");
}

export function createFixtureCommandRunner(options: {
  searchJson: string;
  videoInfoJson?: string;
  listSubsOutput?: string;
  transcriptText: string;
}): CommandRunner {
  return {
    async run(command, args) {
      if (command !== "yt-dlp") {
        throw new Error(`Unexpected command: ${command}`);
      }

      if (args.includes("--flat-playlist")) {
        return { exitCode: 0, stdout: options.searchJson, stderr: "" };
      }

      if (args.includes("--dump-single-json")) {
        return { exitCode: 0, stdout: options.videoInfoJson ?? "{}", stderr: "" };
      }

      if (args.includes("--list-subs")) {
        return { exitCode: 0, stdout: options.listSubsOutput ?? "", stderr: "" };
      }

      if (args.includes("--write-subs") || args.includes("--write-auto-subs")) {
        const outputIndex = args.indexOf("--output");
        const outputTemplate = outputIndex >= 0 ? args[outputIndex + 1] : undefined;
        if (!outputTemplate) {
          throw new Error("Missing output template");
        }

        const outputDir = dirname(outputTemplate);
        await mkdir(outputDir, { recursive: true });
        await writeFile(join(outputDir, "sample.vtt"), options.transcriptText, "utf8");
        return { exitCode: 0, stdout: "", stderr: "" };
      }

      throw new Error(`Unexpected yt-dlp args: ${args.join(" ")}`);
    },
  };
}

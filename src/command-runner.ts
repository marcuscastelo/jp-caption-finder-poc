import { spawn } from "node:child_process";

export interface CommandRunOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
}

export interface CommandRunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface CommandRunner {
  run(command: string, args: string[], options?: CommandRunOptions): Promise<CommandRunResult>;
}

export class CommandError extends Error {
  readonly command: string;
  readonly args: string[];
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;

  constructor(
    command: string,
    args: string[],
    exitCode: number,
    stdout: string,
    stderr: string,
    message?: string
  ) {
    super(message ?? `Command failed: ${command} ${args.join(" ")}`);
    this.command = command;
    this.args = args;
    this.exitCode = exitCode;
    this.stdout = stdout;
    this.stderr = stderr;
  }
}

export function createSpawnCommandRunner(): CommandRunner {
  return {
    run(command, args, options = {}) {
      return new Promise<CommandRunResult>((resolve, reject) => {
        const child = spawn(command, args, {
          cwd: options.cwd,
          env: {
            ...process.env,
            ...options.env,
          },
          stdio: ["ignore", "pipe", "pipe"],
        });

        let stdout = "";
        let stderr = "";
        let finished = false;
        let timeoutHandle: ReturnType<typeof setTimeout> | undefined;

        if (typeof options.timeoutMs === "number" && options.timeoutMs > 0) {
          timeoutHandle = setTimeout(() => {
            if (!finished) {
              child.kill("SIGKILL");
              reject(new CommandError(command, args, 124, stdout, stderr, "Command timed out"));
            }
          }, options.timeoutMs);
        }

        child.stdout?.setEncoding?.("utf8");
        child.stderr?.setEncoding?.("utf8");

        child.stdout?.on("data", (chunk: string) => {
          stdout += chunk;
        });

        child.stderr?.on("data", (chunk: string) => {
          stderr += chunk;
        });

        child.on("error", (error: Error) => {
          if (timeoutHandle) {
            clearTimeout(timeoutHandle);
          }
          reject(error);
        });

        child.on("close", (exitCode: number | null) => {
          if (timeoutHandle) {
            clearTimeout(timeoutHandle);
          }

          finished = true;
          const code = exitCode ?? 0;
          if (code === 0) {
            resolve({ exitCode: code, stdout, stderr });
            return;
          }

          reject(new CommandError(command, args, code, stdout, stderr));
        });
      });
    },
  };
}


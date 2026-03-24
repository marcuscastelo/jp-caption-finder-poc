declare const process: {
  argv: string[];
  env: Record<string, string | undefined>;
  cwd(): string;
  exit(code?: number): never;
  exitCode?: number;
  stdin: any;
  stdout: any;
  stderr: any;
};

declare module "node:child_process" {
  export const spawn: any;
}

declare module "crypto" {
  export const createHash: any;
}

declare module "node:fs/promises" {
  export const access: any;
  export const mkdir: any;
  export const mkdtemp: any;
  export const readFile: any;
  export const readdir: any;
  export const rm: any;
  export const stat: any;
  export const writeFile: any;
}

declare module "node:fs" {
  export const existsSync: any;
  export const readFileSync: any;
}

declare module "node:path" {
  export const basename: any;
  export const dirname: any;
  export const extname: any;
  export const join: any;
  export const resolve: any;
}

declare module "node:os" {
  export const homedir: any;
  export const tmpdir: any;
}

declare module "node:readline/promises" {
  export const createInterface: any;
}

declare module "node:test" {
  export const test: any;
}

declare module "node:assert/strict" {
  export const deepEqual: any;
  export const equal: any;
  export const match: any;
  export const ok: any;
}

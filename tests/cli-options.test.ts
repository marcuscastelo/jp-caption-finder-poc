import { test } from "node:test";
import { deepEqual, equal } from "node:assert/strict";
import { DEFAULT_QUERIES_V1, parseArgs, resolveQueries } from "../src/cli-options.js";

test("cli options parse preview flags in both supported forms", () => {
  const args = parseArgs([
    "--mode=preview",
    "--preview-quality",
    "balanced",
    "--query",
    "vlog 日本",
    "--query",
    "海外生活 日本人",
  ]);

  equal(args.mode, "preview");
  equal(args.previewQuality, "balanced");
  deepEqual(args.queries, ["vlog 日本", "海外生活 日本人"]);
});

test("cli options keep eval defaults and resolve the v1 query preset", () => {
  const args = parseArgs(["--mode", "eval"]);

  equal(args.mode, "eval");
  equal(args.previewQuality, "strict");
  equal(args.resume, false);
  equal(args.topK, 30);
  equal(args.maxVideos, 300);
  deepEqual(resolveQueries(args.queries), [...DEFAULT_QUERIES_V1]);
});

test("cli options parse resume without affecting the chosen mode", () => {
  const args = parseArgs(["--mode", "preview", "--resume"]);

  equal(args.mode, "preview");
  equal(args.resume, true);
});

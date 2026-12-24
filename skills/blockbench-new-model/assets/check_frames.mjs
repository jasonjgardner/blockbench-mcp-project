/** Validate Blender's numbered PNGs before resuming a render or starting FFmpeg. */
import { randomUUID } from "node:crypto";
import { lstatSync, readFileSync, renameSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";

const [directory, first, last, mode] = process.argv.slice(2);
const start = Number(first);
const end = Number(last);
if (!directory || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start ||
    (mode !== undefined && mode !== "--clean")) {
  throw new Error("Usage: node check_frames.mjs <frames> <first> <last> [--clean]");
}

let firstGap;
for (let n = start; n <= end; n++) {
  const file = join(directory, `frame_${String(n).padStart(4, "0")}.png`);
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (stat) {
    if (!stat.isFile()) throw new Error(`Expected a regular frame file: ${file}`);
    const bytes = readFileSync(file);
    try {
      PNG.sync.read(bytes);
      continue;
    } catch {
      // Keep interrupted renders for inspection. Only discard empty placeholders.
      if (mode === "--clean") {
        if (bytes.length) renameSync(file, `${file}.damaged-${randomUUID()}`);
        else unlinkSync(file);
      }
    }
  }
  firstGap ??= file;
}
if (firstGap) {
  console.error(`Missing or damaged frame: ${firstGap}`);
  process.exitCode = 2;
}

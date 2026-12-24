import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";

const check = fileURLToPath(new URL("../skills/blockbench-new-model/assets/check_frames.mjs", import.meta.url));

test("encoding requires every PNG, while resume cleans only damaged frames in range", (t) => {
  const root = fs.mkdtempSync(join(tmpdir(), "render frames-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const run = (...args) => spawnSync(process.execPath, [check, root, "1", "3", ...args], { encoding: "utf8" });
  const frame = n => join(root, `frame_000${n}.png`);
  const png = PNG.sync.write(new PNG({ width: 2, height: 2 }));
  fs.writeFileSync(frame(1), png);
  fs.writeFileSync(frame(2), png);
  const missing = run();
  assert.equal(missing.status, 2, missing.stderr);
  assert.match(missing.stderr, /frame_0003\.png/);
  fs.writeFileSync(frame(3), png);
  assert.equal(run().status, 0);

  const partial = png.subarray(0, -4);
  fs.writeFileSync(frame(1), "");
  fs.writeFileSync(frame(3), partial);
  fs.writeFileSync(frame(4), "");
  assert.equal(run().status, 2);
  assert.deepEqual(fs.readFileSync(frame(3)), partial);
  assert.equal(run("--clean").status, 2);
  assert.equal(fs.existsSync(frame(1)), false);
  assert.deepEqual(fs.readFileSync(frame(2)), png);
  assert.equal(fs.existsSync(frame(3)), false);
  assert.equal(fs.existsSync(frame(4)), true);
  const saved = fs.readdirSync(root).find(file => file.startsWith("frame_0003.png.damaged-"));
  assert.ok(saved);
  assert.deepEqual(fs.readFileSync(join(root, saved)), partial);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const scriptUrl = new URL("../skills/blockbench-vanilla-textures/scripts/vanilla_texture.mjs", import.meta.url);
const script = fileURLToPath(scriptUrl);
const runner = `
  import fs from "node:fs";
  const png = Buffer.alloc(24);
  png.writeUInt32BE(16, 16);
  png.writeUInt32BE(16, 20);
  globalThis.fetch = async (url) => {
    if (url.includes("/git/trees/")) {
      if (process.env.TEST_CACHE_RACE) fs.writeFileSync(process.env.TEST_CACHE_RACE, process.env.TEST_CACHE_DATA, { flag: "wx" });
      return Response.json({ tree: [{ path: "resource_pack/textures/blocks/stone.png" }] });
    }
    if (url.endsWith("/blocks.json")) return new Response("{}");
    if (url.endsWith("/terrain_texture.json") || url.endsWith("/item_texture.json")) return new Response('{"texture_data":{}}');
    if (url.endsWith("/flipbook_textures.json")) return new Response("[]");
    if (url.endsWith("/brick.texture_set.json")) return Response.json({
      "minecraft:texture_set": { color: "stone_texture", normal: "#abcd12" },
    });
    if (url.endsWith(".texture_set.json")) return Response.json({
      "minecraft:texture_set": { color: "valid_first", normal: "../../outside" },
    });
    return new Response(png);
  };
  process.argv = [process.execPath, ${JSON.stringify(script)}, ...JSON.parse(process.env.TEST_ARGS)];
  await import(${JSON.stringify(scriptUrl.href)});
`;

function run(args, competingCache = "", cacheData = '["blocks/stone_cached.png"]') {
  return spawnSync(process.execPath, ["--input-type=module", "-e", runner], {
    encoding: "utf8",
    env: { ...process.env, TEST_ARGS: JSON.stringify(args), TEST_CACHE_RACE: competingCache, TEST_CACHE_DATA: cacheData },
  });
}

test("tree search creates a cache exclusively and reuses regular files", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vanilla-tree-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const cache = path.join(root, "bedrock-samples-tree-main.json");
  const args = ["search", "stone", "--tree", "--out", root];
  const first = run(args);
  assert.equal(first.status, 0, first.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(cache, "utf8")), ["blocks/stone.png"]);

  // Simulate a competing writer creating the cache during the tree request.
  fs.unlinkSync(cache);
  const racing = run(args, cache);
  assert.equal(racing.status, 0, racing.stderr);
  assert.deepEqual(JSON.parse(racing.stdout).files, ["blocks/stone_cached.png"]);
  assert.deepEqual(JSON.parse(fs.readFileSync(cache, "utf8")), ["blocks/stone_cached.png"]);
  const reused = run(args, cache);
  assert.equal(reused.status, 0, reused.stderr);
  assert.deepEqual(JSON.parse(reused.stdout).files, ["blocks/stone_cached.png"]);
});

test("repairs interrupted and competing partial caches without leaking temporary files", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vanilla-repair-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const cache = path.join(root, "bedrock-samples-tree-main.json");
  const args = ["search", "stone", "--tree", "--out", root];
  for (const contents of ['["unfinished', '[null]']) {
    fs.writeFileSync(cache, contents);
    const result = run(args);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(fs.readFileSync(cache, "utf8")), ["blocks/stone.png"]);
  }
  fs.unlinkSync(cache);
  const result = run(args, cache, '["partial');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(cache, "utf8")), ["blocks/stone.png"]);
  assert.deepEqual(fs.readdirSync(root), [path.basename(cache)]);
});

test("tree search refuses existing and dangling cache symlinks", { skip: process.platform === "win32" }, (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vanilla-tree-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const out = path.join(root, "out");
  const target = path.join(root, "outside.json");
  fs.mkdirSync(out);
  fs.symlinkSync(target, path.join(out, "bedrock-samples-tree-main.json"));
  const args = ["search", "stone", "--tree", "--out", out];
  assert.notEqual(run(args).status, 0);
  assert.equal(fs.existsSync(target), false);
  fs.writeFileSync(target, '["blocks/stone_private.png"]');
  const existing = run(args);
  assert.notEqual(existing.status, 0);
  assert.match(existing.stderr, /regular file/);
  assert.equal(existing.stdout, "");
});

test("downloads valid paths and rejects traversal and encoded paths", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vanilla-texture-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const out = path.join(root, "out");
  assert.equal(run(["fetch", "blocks/stone", "--out", out]).status, 0);
  assert.ok(fs.existsSync(path.join(out, "blocks", "stone.png")));
  const manifest = JSON.parse(fs.readFileSync(path.join(out, "vanilla_manifest.json"), "utf8"));
  assert.equal(manifest.textures[0].texture, "blocks/stone");
  for (const spec of ["../../outside", "/absolute", "blocks/../outside", "blocks/%2e%2e/outside", "blocks\\..\\outside", "C:\\outside"]) {
    const result = run(["fetch", spec, "--out", out]);
    assert.notEqual(result.status, 0, spec);
    assert.match(result.stderr, /Invalid texture path/);
  }
  assert.equal(fs.existsSync(path.join(root, "outside.png")), false);
});

test("rejects manifest symlinks without overwriting their targets", { skip: process.platform === "win32" }, (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vanilla-texture-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const out = path.join(root, "out");
  const target = path.join(root, "outside.json");
  const manifest = path.join(out, "vanilla_manifest.json");
  fs.mkdirSync(out);
  fs.writeFileSync(target, "untouched");
  fs.symlinkSync(target, manifest);
  const result = run(["fetch", "blocks/stone", "--out", out]);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Texture path is a symlink/);
  assert.equal(fs.readFileSync(target, "utf8"), "untouched");
  fs.unlinkSync(target);
  assert.notEqual(run(["fetch", "blocks/stone", "--out", out]).status, 0);
  assert.equal(fs.existsSync(target), false);
});

test("validates all PBR layers before writing files and resolves bare names beside the set", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vanilla-pbr-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const out = path.join(root, "out");
  const result = run(["fetch", "blocks/stone", "--out", out, "--pbr"]);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Invalid texture path: blocks\/\.\.\/\.\.\/outside/);
  assert.deepEqual(fs.readdirSync(root), []);
  const valid = run(["fetch", "blocks/brick", "--out", out, "--pbr"]);
  assert.equal(valid.status, 0, valid.stderr);
  const color = path.join(out, "blocks", "stone_texture.png");
  assert.ok(fs.existsSync(color));
  assert.deepEqual(JSON.parse(valid.stdout).textures[0].texture_set.layers, { color });
});

test("rejects output symlinks", { skip: process.platform === "win32" }, (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vanilla-texture-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const out = path.join(root, "out");
  const outside = path.join(root, "outside");
  fs.mkdirSync(out);
  fs.mkdirSync(outside);
  fs.symlinkSync(outside, path.join(out, "linked"));
  assert.notEqual(run(["fetch", "linked/new/stone", "--out", out]).status, 0);
  assert.equal(fs.existsSync(path.join(outside, "new")), false);
  fs.symlinkSync(path.join(outside, "stone.png"), path.join(out, "stone.png"));
  assert.notEqual(run(["fetch", "stone", "--out", out]).status, 0);
  assert.equal(fs.existsSync(path.join(outside, "stone.png")), false);
});

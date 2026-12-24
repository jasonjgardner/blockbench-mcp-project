import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

test("format template round-trips root and grouped cube faces and uses the native writer", () => {
  let plugin;
  let codec;
  let importAction;
  let file;
  let message;
  let projects = 0;
  let nextTexture = 0;
  class Texture {
    static all = [];
    constructor(data) { Object.assign(this, data); this.uuid = `new-${nextTexture++}`; }
    fromDataURL(data) { this.data = data; }
    add() { Texture.all.push(this); }
    getDataURL() { return this.data; }
  }
  class Group {
    static all = [];
    constructor(data) { Object.assign(this, data); this.children = []; }
    init() { Group.all.push(this); outliner.root.push(this); return this; }
    addTo(parent) { parent.children.push(this); }
  }
  class Cube {
    constructor(data) {
      Object.assign(this, data);
      this.faces = Object.fromEntries(["north", "south", "east"].map(key => [key, {}]));
    }
    init() { return this; }
    addTo(parent) { (parent ? parent.children : outliner.root).push(this); }
  }
  const outliner = { root: [] };
  const context = {
    Plugin: { register: (_name, value) => { plugin = value; } },
    Codec: class {
      constructor(_name, value) { Object.assign(this, value); codec = this; }
      load(model, file) {
        assert.ok(this.format instanceof context.ModelFormat);
        context.newProject();
        context.Project.export_path = file.path;
        this.parse(model, file.path);
      }
    },
    ModelFormat: class {},
    Action: class { constructor(id, action) { if (id === "import_my_format") importAction = action; } },
    MenuBar: { addAction() {} },
    Project: { name: "model" },
    Texture, Group, Cube, Outliner: outliner,
    newProject() { projects++; context.Project = {}; Texture.all = []; Group.all = []; outliner.root = []; },
    Canvas: { updateAll() {} },
    Blockbench: { showQuickMessage(text) { message = text; }, import(_, callback) { callback([file]); } },
  };
  vm.runInNewContext(readFileSync(new URL("../skills/blockbench-plugins/assets/format_plugin.js", import.meta.url), "utf8"), context);
  plugin.onload();
  assert.equal(Object.hasOwn(codec, "write"), false);
  const texture = new Texture({ name: "test", data: "data:image/png;base64,eA==" });
  texture.add();
  const cube = new Cube({
    name: "cube", from: [0, 0, 0], to: [1, 2, 3], origin: [0, 0, 0],
    rotation: [0, 0, 0], inflate: 0.5, box_uv: false,
  });
  cube.faces = {
    north: { uv: [1, 2, 3, 4], rotation: 90, texture: texture.uuid },
    south: { uv: [0, 0, 1, 1], rotation: 180, texture: null },
    east: { uv: [0, 0, 1, 1], rotation: 270, texture: false },
  };
  const group = new Group({ name: "bone", origin: [0, 0, 0], rotation: [0, 0, 0] });
  group.children.push(cube);
  outliner.root.push(cube, group);
  const exported = codec.compile();
  for (const input of [exported, JSON.parse(exported)]) {
    const before = projects;
    codec.load(input, { path: "test.mymodel" });
    assert.equal(projects, before + 1);
    assert.equal(context.Project.export_path, "test.mymodel");
    const root = outliner.root.find(element => element instanceof Cube);
    assert.equal(root.inflate, 0.5);
    assert.equal(root.faces.north.rotation, 90);
    assert.equal(root.faces.north.texture, Texture.all[0].uuid);
    assert.equal(root.faces.south.texture, null);
    assert.equal(root.faces.east.texture, false);
    assert.equal(Group.all[0].children[0].faces.north.texture, Texture.all[0].uuid);
    assert.equal(Group.all[0].children[0].faces.north.rotation, 90);
  }
  const legacy = JSON.parse(exported);
  legacy.model.bones.find(b => b.name === "bone").cubes[0].faces.north.texture = "old-uuid";
  file = { path: "legacy.mymodel", content: JSON.stringify(legacy) };
  importAction.click();
  assert.equal(projects, 3);
  assert.equal(context.Project.export_path, file.path);
  assert.match(message, /1 missing texture/);
  assert.equal(Group.all[0].children[0].faces.north.texture, false);
  const faces = JSON.parse(codec.compile()).model.bones.find(b => b.name === "bone").cubes[0].faces;
  assert.equal(faces.north.texture, false);
  assert.equal(faces.south.texture, null);
});

"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { resolveWorkspace } = require("../electron/workspace-path.cjs");

const root = path.resolve(__dirname, "..");
const source = { isPackaged: false, appPath: root };
const build = {
  isPackaged: true,
  execPath: path.join(root, "release", "win-unpacked", "SuperNote.exe"),
};

test("source and in-tree build share a workspace outside release", () => {
  for (const opts of [source, build]) {
    assert.equal(resolveWorkspace(opts, undefined, {}), path.join(root, "workspace"));
  }
});

test("standalone app follows its executable even when moved", () => {
  for (const folder of ["portable", "其他位置"]) {
    const dir = path.join(root, folder);
    const opts = { isPackaged: true, execPath: path.join(dir, "SuperNote.exe") };
    assert.equal(resolveWorkspace(opts, "   ", {}), path.join(dir, "workspace"));
  }
});

test("custom folders take priority, with relative paths based on the app", () => {
  const other = path.resolve(root, "..", "custom");
  assert.equal(resolveWorkspace(build, other, {}), other);
  assert.equal(resolveWorkspace(build, "Notes", {}), path.join(root, "Notes"));
});

test("environment overrides take precedence, including the legacy variable", () => {
  const env = { SUPERNOTE_WORKSPACE: "new", MILA_WORKSPACE: "old" };
  assert.equal(resolveWorkspace(source, "custom", env), path.join(root, "new"));
  assert.equal(resolveWorkspace(source, "custom", { MILA_WORKSPACE: "old" }), path.join(root, "old"));
});

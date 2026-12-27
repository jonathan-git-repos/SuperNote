"use strict";

const fs = require("node:fs");
const path = require("node:path");

// Keep user files out of build outputs: electron-builder replaces win-unpacked.
function workspaceBase({ isPackaged, appPath, execPath }) {
  if (!isPackaged) return appPath;
  const bin = path.dirname(execPath);
  const root = path.resolve(bin, "../..");
  if (
    bin === path.join(root, "release", "win-unpacked") &&
    fs.existsSync(path.join(root, "electron", "main.cjs")) &&
    fs.existsSync(path.join(root, "package.json"))
  ) {
    return root;
  }
  return bin;
}

function resolveWorkspace(options, configuredDir, env = process.env) {
  const base = workspaceBase(options);
  const override = env.SUPERNOTE_WORKSPACE?.trim() || env.MILA_WORKSPACE?.trim();
  const selected = typeof configuredDir === "string" ? configuredDir.trim() : "";
  return path.resolve(base, override || selected || "workspace");
}

module.exports = { resolveWorkspace };

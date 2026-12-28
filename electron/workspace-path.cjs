"use strict";

const fs = require("node:fs");
const path = require("node:path");

function isRepoRoot(dir) {
  return (
    fs.existsSync(path.join(dir, "electron", "main.cjs")) &&
    fs.existsSync(path.join(dir, "package.json"))
  );
}

/**
 * Resolve the base directory for the default `./workspace` folder:
 * - Source runs (`!isPackaged`): the repository root (`appPath`).
 * - In-tree packaged builds (`release/win-unpacked/...`, `release/mac-arm64/SuperNote.app/...`, `release/mac/...`):
 *   the repository root, so user files never live inside build outputs that electron-builder replaces.
 * - Installed macOS `.app` bundles (e.g. `/Applications/SuperNote.app/Contents/MacOS/SuperNote`):
 *   `userDataPath` (`~/Library/Application Support/SuperNote`) so we never attempt to write inside the read-only `.app` bundle.
 * - Standalone Windows portable/installed copies: the directory beside `SuperNote.exe`.
 */
function workspaceBase({ isPackaged, appPath, execPath, platform = process.platform, userDataPath }) {
  if (!isPackaged) return appPath;
  const bin = path.dirname(execPath);

  if (platform === "darwin") {
    // Inside a .app bundle: <parent>/<App>.app/Contents/MacOS/<binary>
    const contentsDir = path.dirname(bin);
    const appBundleDir = path.dirname(contentsDir);
    if (path.basename(bin) === "MacOS" && path.basename(contentsDir) === "Contents" && /\.app$/i.test(appBundleDir)) {
      const releaseTargetDir = path.dirname(appBundleDir); // e.g. <repo>/release/mac-arm64
      const releaseDir = path.dirname(releaseTargetDir);   // e.g. <repo>/release
      const repoRoot = path.dirname(releaseDir);
      if (path.basename(releaseDir) === "release" && isRepoRoot(repoRoot)) {
        return repoRoot;
      }
      if (typeof userDataPath === "string" && userDataPath.trim()) {
        return path.resolve(userDataPath);
      }
      return path.dirname(appBundleDir);
    }
    if (typeof userDataPath === "string" && userDataPath.trim()) {
      return path.resolve(userDataPath);
    }
    return bin;
  }

  const root = path.resolve(bin, "../..");
  if (bin === path.join(root, "release", "win-unpacked") && isRepoRoot(root)) {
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

// Bundles tests/suite.ts with esbuild (already installed with Vite) and runs it in Node.
import { build } from "esbuild";
import { fileURLToPath, pathToFileURL } from "node:url";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "tests", ".tmp");
const outFile = path.join(outDir, "mila-suite.mjs");
fs.mkdirSync(outDir, { recursive: true });

await build({
  entryPoints: [path.join(root, "tests", "suite.ts")],
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node20",
  outfile: outFile,
  logLevel: "silent",
});

try {
  const mod = await import(`${pathToFileURL(outFile).href}?t=${Date.now()}`);
  const failed = await mod.run();
  process.exitCode = failed > 0 ? 1 : 0;
} finally {
  try {
    fs.rmSync(outDir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

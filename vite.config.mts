import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import fs from "node:fs";
import path from "node:path";

/** Serve pdfjs-dist CMaps and standard fonts in dev and copy them into dist/pdfjs on build so CJK PDFs render offline. */
function pdfjsAssetsPlugin(): Plugin {
  const pkgRoot = path.resolve(__dirname, "node_modules/pdfjs-dist");
  const subdirs = ["cmaps", "standard_fonts"];
  return {
    name: "supernote-pdfjs-assets",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const urlPath = (req.url || "").split("?")[0];
        const match = /^\/pdfjs\/(cmaps|standard_fonts)\/([^/]+)$/.exec(urlPath);
        if (!match) return next();
        const file = path.join(pkgRoot, match[1], path.basename(decodeURIComponent(match[2])));
        if (!fs.existsSync(file)) return next();
        res.setHeader("Content-Type", file.endsWith(".bcmap") ? "application/octet-stream" : "application/octet-stream");
        fs.createReadStream(file).pipe(res);
      });
    },
    writeBundle(options) {
      const outDir = options.dir || path.resolve(__dirname, "dist");
      for (const dir of subdirs) {
        const src = path.join(pkgRoot, dir);
        const dest = path.join(outDir, "pdfjs", dir);
        if (fs.existsSync(src)) {
          fs.mkdirSync(dest, { recursive: true });
          fs.cpSync(src, dest, { recursive: true, force: true });
        }
      }
    },
  };
}

// Electron loads the production build from ./dist using relative asset paths.
export default defineConfig({
  base: "./",
  plugins: [react(), pdfjsAssetsPlugin()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "chrome130",
    sourcemap: false,
  },
});

import { createReadStream, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

// Use matching wasm and JS from the installed SDK. The browser loads one variant on demand.
function localVisionRuntime(): Plugin {
  const dir = resolve("node_modules/@mediapipe/tasks-vision/wasm");
  const names = readdirSync(dir).filter((name) => /\.(js|wasm)$/.test(name));
  return {
    name: "local-mediapipe-assets",
    configureServer(server) {
      server.middlewares.use("/vision", (req, res, next) => {
        const name = req.url?.split("?")[0].slice(1) ?? "";
        if (!names.includes(name)) return next();
        res.setHeader(
          "Content-Type",
          name.endsWith(".wasm") ? "application/wasm" : "text/javascript",
        );
        createReadStream(resolve(dir, name)).pipe(res);
      });
    },
    generateBundle() {
      for (const name of names)
        this.emitFile({
          type: "asset",
          fileName: "vision/" + name,
          source: readFileSync(resolve(dir, name)),
        });
    },
  };
}

// Keep the vendor-distributed runtime byte-for-byte intact. Only SLAM is used.
function localWorldTracking(): Plugin {
  const dir = resolve("node_modules/@8thwall/engine-binary/dist");
  const files: Record<string, string> = {
    "xr.js": "text/javascript",
    "xr-slam.js": "text/javascript",
    "resources/powered-by.svg": "image/svg+xml",
    LICENSE: "text/plain; charset=utf-8",
  };
  return {
    name: "local-world-tracking",
    configureServer(server) {
      server.middlewares.use("/ar-engine", (req, res, next) => {
        const name = req.url?.split("?")[0].slice(1) ?? "";
        if (!Object.hasOwn(files, name)) return next();
        res.setHeader("Content-Type", files[name]);
        createReadStream(resolve(dir, name)).pipe(res);
      });
    },
    generateBundle() {
      for (const name of Object.keys(files)) {
        this.emitFile({
          type: "asset",
          fileName: "ar-engine/" + name,
          source: readFileSync(resolve(dir, name)),
        });
      }
    },
  };
}
const cert = process.env.WILDFIELD_TLS_CERT;
const key = process.env.WILDFIELD_TLS_KEY;
export default defineConfig({
  plugins: [react(), localVisionRuntime(), localWorldTracking()],
  server: {
    https:
      cert && key
        ? { cert: readFileSync(cert), key: readFileSync(key) }
        : undefined,
  },
  build: {
    chunkSizeWarningLimit: 650,
    rollupOptions: { output: { manualChunks: { three: ["three"] } } },
  },
});

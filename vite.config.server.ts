import { defineConfig } from "vite";
import path from "path";

// Server build configuration
export default defineConfig({
  build: {
    lib: {
      entry: {
        "node-build": path.resolve(__dirname, "server/node-build.ts"),
        worker: path.resolve(__dirname, "server/worker.ts"),
        "gpu-scaler": path.resolve(__dirname, "server/gpu-scaler.ts"),
      },
      name: "server",
      fileName: (_format, entryName) => `${entryName}.mjs`,
      formats: ["es"],
    },
    outDir: "dist/server",
    target: "node22",
    ssr: true,
    rollupOptions: {
      external: [
        // Node.js built-ins
        "fs",
        "path",
        "url",
        "http",
        "https",
        "os",
        "crypto",
        "stream",
        "util",
        "events",
        "buffer",
        "querystring",
        "child_process",
        // External dependencies that should not be bundled
        "express",
        "cors",
        // Optional GCS adapter is dynamically imported and gracefully unavailable
        // when the runtime does not install the provider SDK.
        "@google-cloud/storage",
      ],
      output: {
        format: "es",
        entryFileNames: "[name].mjs",
      },
    },
    minify: false, // Keep readable for debugging
    sourcemap: true,
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./client"),
      "@shared": path.resolve(__dirname, "./shared"),
    },
  },
  define: {
    "process.env.NODE_ENV": '"production"',
  },
});

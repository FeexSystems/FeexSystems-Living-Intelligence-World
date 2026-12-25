import { defineConfig, Plugin } from "vite";
import react from "@vitejs/plugin-react-swc";
import { compression } from "vite-plugin-compression2";
import "rollup-plugin-visualizer";
import type { Request, Response } from "express";
import fs from "node:fs";
import path from "path";

// https://vitejs.dev/config/
export default defineConfig(({ mode: _mode }) => ({
  // CRITICAL: base must be "/" for Firebase Hosting / SPA routing
  // Without this, assets use relative paths that break on deep routes
  base: "/",
  server: {
    host: "::",
    port: 8080,
    // Allow Cloudflare quick tunnels (trycloudflare.com) so the Deepgram
    // voice agent can reach the muse-think proxy during local dev.
    allowedHosts: [".trycloudflare.com"],
  },
  build: {
    outDir: "dist/spa",
    // Sourcemaps aid production debugging (Lighthouse valid-source-maps) but add
    // ~28 MB of publicly downloadable .map files. Set VITE_SOURCEMAP=false to omit
    // them from deploy builds; local/CI builds keep them by default.
    sourcemap: process.env.VITE_SOURCEMAP !== "false",
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      output: {
        manualChunks: {
          // React core — always loaded first
          "react-vendor": ["react", "react-dom", "react-router-dom"],
          // Three.js is huge — split it to its own chunk
          "three-vendor": ["three"],
          // React Three Fiber ecosystem
          "r3f-vendor": ["@react-three/fiber", "@react-three/drei"],
          // UI component libraries
          "ui-vendor": ["@radix-ui/react-dialog", "@radix-ui/react-dropdown-menu", "@radix-ui/react-tooltip", "@radix-ui/react-accordion", "lucide-react"],
          // TanStack Query
          "query-vendor": ["@tanstack/react-query"],
        },
      },
    },
  },
  plugins: [
    react(),
    glslPlugin(),
    llmsBlueprintPlugin(),
    expressPlugin(),
    compression(),
  ],
  define: {
    "process.env": {},
  },
  resolve: {
    extensions: [".tsx", ".ts", ".jsx", ".js", ".mjs", ".json"],
    alias: {
      "@": path.resolve(__dirname, "./client"),
      "@shared": path.resolve(__dirname, "./shared"),
      "@react-three/cannon": path.resolve(__dirname, "./node_modules/@react-three/cannon/dist/index.js"),
    },
  },
}));

export function glslPlugin(): Plugin {
  return {
    name: "vite-plugin-glsl-raw",
    transform(code, id) {
      const cleanId = id.split("?")[0];
      if (cleanId.endsWith(".vert") || cleanId.endsWith(".frag") || cleanId.endsWith(".glsl")) {
        return {
          code: `export default ${JSON.stringify(code)};`,
          map: null,
        };
      }
    },
  };
}

// Root llms.txt is the canonical FEEX-SORL implementation specification
// (AGENTS.md preservation rule — do not repurpose). The cross-product
// Master Implementation Blueprint lives in llms-implementation-blueprint.txt
// and is published at /llms-implementation-blueprint.txt (copied to
// dist/spa on build, served from source during dev); the public site
// index stays at public/llms.txt.
function llmsBlueprintPlugin(): Plugin {
  const source = path.resolve(__dirname, "llms-implementation-blueprint.txt");
  return {
    name: "feex-llms-blueprint",
    configureServer(server) {
      server.middlewares.use("/llms-implementation-blueprint.txt", (req, res, next) => {
        if (req.method !== "GET" && req.method !== "HEAD") return next();
        if (!fs.existsSync(source)) return next();
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.end(fs.readFileSync(source));
      });
    },
    generateBundle() {
      if (!fs.existsSync(source)) return;
      this.emitFile({
        type: "asset",
        fileName: "llms-implementation-blueprint.txt",
        source: fs.readFileSync(source),
      });
    },
  };
}

function expressPlugin(): Plugin {
  return {
    name: "express-plugin",
    apply: "serve", // Only apply during development (serve mode)
    async configureServer(server) {
      try {
        const { createServer } = await import("./server");
        const app = createServer();
        // Add Express app as middleware to Vite dev server before internal HTML fallback.
        // Only forward API, health, and upload requests to Express so Vite handles frontend requests.
        server.middlewares.use((req, res, next) => {
          if (
            req.url?.startsWith("/api") ||
            req.url?.startsWith("/health") ||
            req.url?.startsWith("/uploads") ||
            req.url?.startsWith("/llms-implementation-blueprint.txt")
          ) {
            // Connect's middleware hands us raw Node objects; Express expects the
            // express-shaped Request/Response. Narrow at the boundary only.
            app(req as unknown as Request, res as unknown as Response, next);
          } else {
            next();
          }
        });
      } catch (error) {
        console.error("Failed to load server:", error);
      }
    },
  };
}

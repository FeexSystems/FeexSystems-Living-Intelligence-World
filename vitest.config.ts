import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react-swc';
import path from 'path';
import fs from 'fs';

// Configure Temp Fallback on Windows to prevent EPERM issues
if (process.platform === 'win32') {
  const localTemp = path.resolve(__dirname, '.temp');
  if (!fs.existsSync(localTemp)) {
    fs.mkdirSync(localTemp, {
      recursive: true
    });
  }
  process.env.TEMP = localTemp;
  process.env.TMP = localTemp;
}
import { glslPlugin } from './vite.config';
import { fileURLToPath } from 'node:url';
import { storybookTest } from '@storybook/addon-vitest/vitest-plugin';
import { playwright } from '@vitest/browser-playwright';
const dirname = typeof __dirname !== 'undefined' ? __dirname : path.dirname(fileURLToPath(import.meta.url));

// More info at: https://storybook.js.org/docs/next/writing-tests/integrations/vitest-addon

export default defineConfig({
  plugins: [react(), glslPlugin()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./client"),
      "@shared": path.resolve(__dirname, "./shared"),
      "@server": path.resolve(__dirname, "./server"),
      "@test": path.resolve(__dirname, "./test"),
      "@react-three/cannon": path.resolve(__dirname, "./node_modules/@react-three/cannon/dist/index.js")
    }
  },
  test: {
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      exclude: ['node_modules/**', 'dist/**', 'coverage/**', '**/*.d.ts', 'test/**']
    },
    projects: [{
      extends: true,
      test: {
        name: 'unit',
        globals: true,
        environment: 'jsdom',
        // The `unit` project runs 232 files / ~2350 tests. Under that parallel
        // load a jsdom instance routinely takes >5 s to spin up, so Vitest's
        // 5000 ms default timeout fired on tests that pass in isolation
        // (observed: `tabs.interaction.test.tsx` failing at exactly
        // "Test timed out in 5000ms", and `HumanoidLabAudit` failing only in
        // the full suite). Both are load flakes, not regressions — the fix is
        // to give the jsdom project the same generous budget the `live`
        // project already uses.
        testTimeout: 60_000,
        hookTimeout: 30_000,
        // Bounded worker parallelism for the jsdom project. The default
        // (≈1 worker per logical CPU) spawns 8 forks on an 8-core / 8 GB
        // host; under that load a worker can miss Vitest's 60 s START_TIMEOUT
        // while spinning up a jsdom instance, which saw
        // `protected-route-flow.test.tsx` time out in the full run while
        // passing in isolation (and surfaced as "Timeout waiting for worker to
        // respond" errors in the pool). Two workers keep the suite green and
        // the failure mode gone — a ~37 min run on that host, an
        // infrastructure limit documented alongside
        // docs/cinematic-hero-lut-pipeline.md §4. CI can raise it with
        // `--maxWorkers=N`.
        maxWorkers: 2,
        setupFiles: ['./client/test/setup.ts', './client/test/canvas-polyfill.ts', './server/test/prisma-mock.ts'],
        include: ['client/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}', 'server/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}', 'packages/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
        exclude: ['node_modules', 'dist', '.git', '.cache', '.agent-mining',
          // Guard against compiled test artifacts. A stale build previously emitted
          // `.test.js` copies alongside the `.test.ts` sources; Vitest collected
          // BOTH, so every suite ran (and failed) twice. Test sources are TypeScript
          // only — see the cleanup in the 2026-10-03 audit.
          '**/*.test.js', '**/*.spec.js',
          // Live infrastructure tests (Firecracker/KVM etc.) run only via
          // `--project live` / `npm run validate:firecracker` — never in npm test.
          'server/test/live/**'],
        env: {
          NODE_ENV: 'test',
          DATABASE_URL: 'postgresql://test:test@localhost:5432/testdb',
          REDIS_URL: 'redis://localhost:6379',
          ENCRYPTION_KEY: 'test-encryption-key-at-least-32-chars!',
        }
      },
      // Dedicated cache dir so the jsdom project never shares transformed-module
      // state with the Storybook browser runner.
      cacheDir: path.resolve(dirname, 'node_modules/.vite-unit')
    }, {
      extends: true,
      plugins: [
        // The plugin will run tests for the stories defined in your Storybook config
        // See options at: https://storybook.js.org/docs/next/writing-tests/integrations/vitest-addon#storybooktest
        storybookTest({
          configDir: path.join(dirname, '.storybook')
        })],
      test: {
        name: 'storybook',
        browser: {
          enabled: true,
          headless: true,
          provider: playwright({}),
          instances: [{
            browser: 'chromium'
          }]
        },
        // Run the Storybook browser suite in its own process so it never shares a
        // browser context / localStorage with the jsdom project during `vitest --run`.
        fileParallelism: false,
      },
      cacheDir: path.resolve(dirname, 'node_modules/.vite-storybook')
    }, {
      extends: true,
      test: {
        name: 'authoring',
        environment: 'node',
        // Authoring-pipeline unit tests (scripts/authoring/**). Node env —
        // no jsdom/prisma setup; these exercise FBX/GLB conversion helpers.
        include: ['scripts/**/*.test.{js,mjs,cjs,ts,mts,cts}'],
        exclude: ['node_modules', 'dist', '.git', '.cache', '.agent-mining'],
      },
      cacheDir: path.resolve(dirname, 'node_modules/.vite-authoring')
    }, {
      extends: true,
      test: {
        name: 'live',
        environment: 'node',
        // Gated live-infrastructure tests (Firecracker microVM on /dev/kvm).
        // Never collected by `npm test` — run via `npm run validate:firecracker`
        // or `npx vitest --run --project live` with FIRECRACKER_ENABLED=1.
        include: ['server/test/live/**/*.test.ts'],
        testTimeout: 180_000,
        hookTimeout: 60_000,
      },
      cacheDir: path.resolve(dirname, 'node_modules/.vite-live')
    }]
  }
});
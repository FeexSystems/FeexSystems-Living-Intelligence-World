// For more info, see https://github.com/storybookjs/eslint-plugin-storybook#configuration-flat-config-format
import storybook from "eslint-plugin-storybook";

// ESLint 9 flat config — Task 62, Sprint 16, Phase 4 of docs/FRONTEND_MODERNIZATION_PLAN.md
//
// Baseline policy (see "Lint baseline" in docs/FRONTEND_MODERNIZATION_PLAN.md):
// - Errors: only rules that catch real bugs (unused vars, no-undef on JS, etc.).
// - Warnings: style / a11y rules that have known existing violations, so the
//   baseline stays green while surfacing debt. Tighten incrementally.
//
// Deliberately NOT enabled yet (would flood the baseline):
// - `import/*` ordering rules (large existing surface).
// - `react-hooks/exhaustive-deps` as an error (kept as warn).

import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import jsxA11y from "eslint-plugin-jsx-a11y";
import importPlugin from "eslint-plugin-import";
import globals from "globals";

export default tseslint.config(
  // ---------------------------------------------------------------------------
  // Global ignores — generated output, vendor, fixtures, native builds.
  // ---------------------------------------------------------------------------
  {
    ignores: [
      "dist/**",
      "node_modules/**",
      "coverage/**",
      ".temp/**",
      ".build-metrics/**",
      ".agent-mining/**",
      ".agents/worktrees/**",
      "playwright-report/**",
      "playwright-report-*/**",
      "test-results/**",
      "**/*.min.js",
      // Native / vendored demo bundles
      "client/components/ui/text-animations/**",
      "client/components/ui/halftone-patterns/**",
      // Vendored Draco decoder (emscripten output shipped verbatim from the
      // three.js distribution; not ours to lint or reformat).
      "public/draco/**",
      // Vendored WebMCP polyfill is a third-party browser bundle shipped verbatim.
      "public/vendor/webmcp/**",
      "client/public/vendor/**",
      // Generated / compiled artifacts
      "**/*.test.js",
      "**/*.spec.js",
      // Stale compiled copies of .ts sources (mirror the vitest exclude guard)
      "client/hooks/*.js",
      "client/landing/**/*.js",
      // Same artifact class across the rest of client/: every one of these has a
      // .ts twin and is never imported (Vite resolves the .ts). Linting the
      // compiled output only reports errors that don't exist in the source.
      "client/lib/**/*.js",
      "client/config/**/*.js",
      "client/services/**/*.js",
      "client/utils/**/*.js",
      "client/contexts/**/*.js",
      "client/components/**/*.js",
      "server/**/*.js",
      // packages/: the same artifact class. `packages/feex-eil/**/*.js` are
      // compiled mirrors of the .ts sources (e.g. renderer/animation-profile.js),
      // and linting them only reports errors that do not exist in the source.
      "packages/**/*.js",
      // Generated DataConnect SDK bundles
      "client/lib/dataconnect/**",
    ],
  },
  // ---------------------------------------------------------------------------
  // Base JS recommended — ONLY plain JS files (TS handles its own scope/globals).
  // ---------------------------------------------------------------------------
  {
    ...js.configs.recommended,
    files: ["**/*.{js,mjs,cjs}"],
    languageOptions: {
      ...js.configs.recommended.languageOptions,
      globals: { ...globals.node, ...globals.browser },
    },
    rules: {
      ...js.configs.recommended.rules,
      "no-empty": ["warn", { allowEmptyCatch: true }],
    },
  },
  // ---------------------------------------------------------------------------
  // TypeScript files — non-type-aware recommended (fast, no project service).
  // Type-aware linting is intentionally deferred (see plan Task 62 note).
  // ---------------------------------------------------------------------------
  ...tseslint.configs.recommended,
  // ---------------------------------------------------------------------------
  // Global TS baseline: no-undef off (TS checks it) + known-debt rules → warn.
  // These apply to every .ts/.tsx file so coverage is uniform; per-directory
  // blocks below only ADD React/a11y/node specifics.
  // ---------------------------------------------------------------------------
  {
    files: ["**/*.{ts,tsx}"],
    rules: {
      "no-undef": "off",
      "@typescript-eslint/no-explicit-any": "warn",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/ban-ts-comment": "warn",
      "@typescript-eslint/no-require-imports": "off",
      "@typescript-eslint/no-empty-object-type": "off",
      "@typescript-eslint/no-namespace": "warn",
      "@typescript-eslint/no-unused-expressions": "warn",
      "no-empty": ["warn", { allowEmptyCatch: true }],
      "no-useless-escape": "warn",
      "prefer-const": "warn",
      "no-constant-binary-expression": "warn",
      "@typescript-eslint/prefer-as-const": "warn",
    },
  },
  // ---------------------------------------------------------------------------
  // React + a11y + import for client TS/TSX
  // ---------------------------------------------------------------------------
  {
    // packages/feex-eil ships React/three renderers (ParticleField, humanoid
    // adapters). Without them in this scope, their `react-hooks` disable
    // comments referenced a rule no block defined — "Definition for rule not
    // found" errors that were not code defects.
    files: ["client/**/*.{ts,tsx}", "packages/**/*.{ts,tsx}"],
    languageOptions: {
      globals: { ...globals.browser, ...globals.es2021 },
    },
    plugins: {
      "react-hooks": reactHooks,
      "jsx-a11y": jsxA11y,
      import: importPlugin,
    },
    rules: {
      ...jsxA11y.configs.recommended.rules,

      // --- React hooks: keep the classic correctness rule as an error ---
      "react-hooks/rules-of-hooks": "error",

      // --- Real-bug rules kept as errors ---
      "no-debugger": "error",
      "no-unreachable": "error",

      // --- Downgraded to warnings to hold a green baseline ---
      // react-hooks v7 ships React-Compiler-era rules as errors; they flag a
      // large pre-existing surface. Warn now, tighten incrementally.
      "react-hooks/exhaustive-deps": "warn",
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/refs": "warn",
      "react-hooks/immutability": "warn",
      "react-hooks/purity": "warn",
      "react-hooks/preserve-manual-memoization": "warn",
      "react-hooks/static-components": "warn",
      "react-hooks/globals": "warn",
      "react-hooks/unsupported-syntax": "warn",
      "react-hooks/incompatible-library": "warn",
      "react-hooks/use-memo": "warn",
      "react-hooks/error-boundaries": "warn",
      "react-hooks/component-hook-factories": "warn",
      "react-hooks/config": "warn",
      "react-hooks/gating": "warn",
      "react-hooks/set-state-in-render": "warn",

      "@typescript-eslint/no-explicit-any": "warn",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/ban-ts-comment": "warn",
      "no-empty": ["warn", { allowEmptyCatch: true }],

      // --- jsx-a11y: real debt, warn to hold baseline ---
      "jsx-a11y/label-has-associated-control": "warn",
      "jsx-a11y/click-events-have-key-events": "warn",
      "jsx-a11y/no-static-element-interactions": "warn",

      // --- Off: handled by TypeScript or noisy in this codebase ---
      "no-undef": "off", // TS handles this; false positives on JSX globals
      "no-unused-vars": "off", // superseded by @typescript-eslint/no-unused-vars
      "@typescript-eslint/no-require-imports": "off",
      "@typescript-eslint/no-empty-object-type": "off",
      "jsx-a11y/no-autofocus": "off",
    },
  },
  // ---------------------------------------------------------------------------
  // Decorative mouse-effect wrappers — documented false positives.
  // These use onMouseEnter/onMouseMove purely to drive visual effects (spotlight
  // tracking, dock magnification, pill animation, text scramble). The actual
  // interactive controls are real <Link>/<button> elements rendered INSIDE these
  // wrappers, so requiring a role/tabIndex on the wrapper would be incorrect
  // (and would create duplicate/empty focus stops). See docs/LINT_BASELINE.md.
  // ---------------------------------------------------------------------------
  {
    files: [
      "client/components/motion/CursorSpotlightCard.tsx",
      "client/components/motion/TextScrambleMorph.tsx",
      "client/components/motion/MagneticGlowButton.tsx",
      "client/landing/cinematic/AppleDock.tsx",
      "client/landing/cinematic/FullWidthNav.tsx",
      "client/landing/cinematic/SushCinematicCarousel.tsx",
    ],
    rules: {
      "jsx-a11y/no-static-element-interactions": "off",
    },
  },
  // ---------------------------------------------------------------------------
  // Pointer-driven 3D joystick — documented exception.
  // The pad responds to touch/mouse drag; keyboard users navigate the scene with
  // WASD/arrows (handled by the scene, not this element). It is intentionally
  // NOT a focus stop, so no role/tabIndex is applied. See docs/LINT_BASELINE.md.
  // ---------------------------------------------------------------------------
  {
    files: ["client/components/sovereign/SovereignControls.tsx"],
    rules: {
      "jsx-a11y/no-static-element-interactions": "off",
      "jsx-a11y/no-noninteractive-element-interactions": "off",
    },
  },
  // ---------------------------------------------------------------------------
  // ErrorBoundary dev stack trace — documented exception.
  // The dev-only <pre> is a scrollable region (overflow-auto). WCAG requires
  // scrollable regions to be keyboard-focusable so keyboard users can scroll
  // them (axe rule `scrollable-region-focusable`), which mandates tabIndex={0}
  // on a non-interactive element — hence the no-noninteractive-tabindex opt-out.
  // The element carries an aria-label and a visible focus ring. See
  // docs/LINT_BASELINE.md and client/test/components/error-boundary.a11y.test.tsx.
  // ---------------------------------------------------------------------------
  {
    files: ["client/components/ui/ErrorBoundary.tsx"],
    rules: {
      "jsx-a11y/no-noninteractive-tabindex": "off",
    },
  },

  // ---------------------------------------------------------------------------
  // Server TS — node globals, no React/a11y
  // ---------------------------------------------------------------------------
  {
    files: ["server/**/*.ts"],
    languageOptions: {
      globals: { ...globals.node, ...globals.es2021 },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "warn",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/no-require-imports": "off",
      "@typescript-eslint/ban-ts-comment": "warn",
      "no-empty": ["warn", { allowEmptyCatch: true }],
      "no-undef": "off",
      "no-unused-vars": "off",
      // Server logging debt: warn (not error) so the baseline stays green
      // while the console.* call sites burn down incrementally. P4-5.
      "no-console": "warn",
    },
  },
  // ---------------------------------------------------------------------------
  // Tests — Vitest globals + relaxed rules
  // ---------------------------------------------------------------------------
  {
    files: ["**/*.test.{ts,tsx}", "**/*.spec.{ts,tsx}", "client/test/**/*.{ts,tsx,js}", "**/*.test.js", "**/*.spec.js"],
    languageOptions: {
      globals: { ...globals.node, ...globals.browser, vi: "readonly", describe: "readonly", it: "readonly", expect: "readonly", beforeEach: "readonly", afterEach: "readonly", beforeAll: "readonly", afterAll: "readonly" },
    },
    plugins: {
      "react-hooks": reactHooks,
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unused-vars": "off",
      "react-hooks/exhaustive-deps": "off",
      "react-hooks/rules-of-hooks": "warn",
      "no-undef": "off",
      "no-unused-vars": "off",
    },
  },
  // ---------------------------------------------------------------------------
  // Agent tooling (.agents/**)
  //
  // These are Node scripts (CommonJS and ESM) invoked directly by the agent
  // harness — not part of the application build, not typechecked, not bundled.
  // The repo-wide `tseslint.configs.recommended` spread applies TypeScript
  // rules to them, which reports errors that are not defects in their own
  // runtime (e.g. `require` resolution, `module` assignment). They are held to
  // the Node/JS baseline above instead, with real-bug rules kept on.
  // ---------------------------------------------------------------------------
  {
    files: [".agents/**/*.{js,mjs,cjs}"],
    languageOptions: {
      sourceType: "commonjs",
      globals: { ...globals.node },
    },
    rules: {
      // These two are genuinely not applicable: the scripts use `require`
      // (CommonJS) and reference identifiers only available at harness runtime.
      "@typescript-eslint/no-require-imports": "off",
      "@typescript-eslint/no-unused-vars": "off",
      "no-empty": ["warn", { allowEmptyCatch: true }],
    },
  },
  // ---------------------------------------------------------------------------
  // Vendored Hyperiux effects (client/components/effects/**)
  //
  // Third-party code pulled in by scripts/vendor-hyperiux.mjs. Upstream style is
  // not ours to police: re-vendoring would re-apply every local edit. Same
  // policy as the other vendored bundles in the global ignores above.
  //
  // Deliberately KEPT on (they catch real bugs even in vendored code):
  //   react-hooks/exhaustive-deps, react-hooks/set-state-in-effect, prefer-const,
  //   @typescript-eslint/no-unused-vars
  // ---------------------------------------------------------------------------
  {
    files: ["client/components/effects/**/*.{ts,tsx}"],
    // Vendored files carry directives for rules we don't enable (or that no
    // longer fire). Reporting them as "unused" is pure noise.
    linterOptions: { reportUnusedDisableDirectives: "off" },
    plugins: {
      // Vendored files carry `// eslint-disable-next-line @next/next/no-img-element`
      // directives from their Next.js origin. The plugin isn't installed here, so
      // register a no-op rule to keep those directives resolvable instead of
      // erroring with "Definition for rule ... was not found".
      "@next/next": {
        rules: {
          "no-img-element": { create: () => ({}) },
        },
      },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/ban-ts-comment": "off",
      "jsx-a11y/no-static-element-interactions": "off",
      "jsx-a11y/click-events-have-key-events": "off",
      "jsx-a11y/mouse-events-have-key-events": "off",
      "jsx-a11y/no-noninteractive-tabindex": "off",
      "jsx-a11y/no-noninteractive-element-interactions": "off",
      "jsx-a11y/img-redundant-alt": "off",
      "jsx-a11y/anchor-is-valid": "off",
      // Several effects intentionally mutate refs during render (transition
      // router phase bookkeeping, PRNG state) — upstream design, not a bug.
      "react-hooks/refs": "off",
      "react-hooks/immutability": "off",
      "react-hooks/purity": "off",
      "react-hooks/static-components": "off",
    },
  },
  // ---------------------------------------------------------------------------
  // Config + scripts — node context, CJS allowed
  // ---------------------------------------------------------------------------
  {
    files: ["*.config.{ts,js,mjs}", "*.{cjs,js}", "scripts/**/*.{js,mjs,cjs,ts}", "e2e/**/*.ts"],
    languageOptions: {
      globals: { ...globals.node, ...globals.browser },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_" }],
      "@typescript-eslint/no-require-imports": "off",
      "no-undef": "off",
    },
  },
  ...storybook.configs["flat/recommended"]
);

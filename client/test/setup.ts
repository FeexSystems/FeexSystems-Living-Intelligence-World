/**
 * Test Setup File
 *
 * Global setup for Vitest including:
 * - @testing-library/jest-dom matchers
 * - Global mocks
 * - Environment configuration
 */

import { vi, afterEach } from 'vitest';
import '@testing-library/jest-dom';
import { cleanup } from '@testing-library/react';

// Deterministic voice stack in tests: the developer .env may enable the live
// ElevenLabs/Deepgram runtimes, which would fire real /api/lab/voice/* fetches
// from jsdom. Unit tests exercise the labeled speechSynthesis fallback path;
// provider-selection logic is covered by voice-contract.test.ts with explicit
// env arguments.
vi.stubEnv('VITE_SORL_VOICE_RUNTIME', '');
vi.stubEnv('VITE_SORL_ASR', '');

// Explicit DOM teardown between tests.
//
// RTL only auto-registers its `afterEach(cleanup)` when `globals` is enabled AND
// the module is loaded through RTL's own entrypoint. The `unit` project does set
// `globals: true`, but relying on that implicit registration is fragile: if it
// ever stops applying, containers accumulate inside a file and role queries
// resolve to MULTIPLE elements. That is exactly the failure seen as
// `getMultipleElementsFoundError` on getByRole("button", {name:"LAB OVERVIEW"})
// in HumanoidLabAudit.test.tsx, which describes two humanoid scenes rendered
// into one document.
//
// Calling cleanup unconditionally makes the isolation explicit and independent
// of the globals flag.
afterEach(() => {
  if (typeof document !== 'undefined') cleanup();
});

// This setup file is registered globally in vitest.config.ts, so it also runs
// for ``// @vitest-environment node`` suites (e.g. server route tests). Those
// suites have no DOM and referencing `window` at module scope aborted them with
// "ReferenceError: window is not defined" before a single test could collect.
// Guard every DOM-only polyfill behind an environment check.
const hasDom = typeof window !== 'undefined';

// Mock window.matchMedia
if (hasDom) Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(), // deprecated
    removeListener: vi.fn(), // deprecated
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

// ── DOM-only polyfills ───────────────────────────────────────────────────────
// Everything below depends on a DOM. Wrapped in `if (hasDom)` so the file stays
// inert (and does not throw) under ``// @vitest-environment node`` suites.
if (hasDom) {
  // Mock IntersectionObserver
  class MockIntersectionObserver {
    observe = vi.fn();
    disconnect = vi.fn();
    unobserve = vi.fn();
  }

  Object.defineProperty(window, 'IntersectionObserver', {
    writable: true,
    configurable: true,
    value: MockIntersectionObserver,
  });

  // P1.11: Global speechSynthesis mock for SORL voice tests
  class MockSpeechSynthesisUtterance {
    text: string;
    lang = "en-US";
    voice: any = null;
    volume = 1;
    rate = 1;
    pitch = 1;
    onstart: (() => void) | null = null;
    onend: (() => void) | null = null;
    onboundary: ((event: any) => void) | null = null;
    onerror: ((event: any) => void) | null = null;

    constructor(text: string) {
      this.text = text;
    }
  }

  class MockSpeechSynthesis {
    private _voices: any[] = [];
    speaking = false;
    pending = false;
    paused = false;

    speak(utterance: MockSpeechSynthesisUtterance) {
      this.speaking = true;
      // Simulate async speech lifecycle. The jsdom global can be torn down
      // before these timers fire (worker moves to the next file), so swallow
      // late-callback errors instead of surfacing them as unhandled.
      const fire = (cb: (() => void) | null | undefined) => {
        try {
          cb?.();
        } catch {
          // environment already gone — nothing left to notify
        }
      };
      setTimeout(() => {
        fire(() => utterance.onstart?.());
        setTimeout(() => {
          fire(() => utterance.onend?.());
          this.speaking = false;
        }, 100);
      }, 10);
    }

    cancel() {
      this.speaking = false;
      this.pending = false;
    }

    pause() { this.paused = true; }
    resume() { this.paused = false; }

    getVoices() { return this._voices; }
    addVoice(voice: any) { this._voices.push(voice); }
  }

  Object.defineProperty(window, 'speechSynthesis', {
    writable: true,
    configurable: true,
    value: new MockSpeechSynthesis(),
  });

  Object.defineProperty(window, 'SpeechSynthesisUtterance', {
    writable: true,
    configurable: true,
    value: MockSpeechSynthesisUtterance,
  });

  // Mock ResizeObserver
  class MockResizeObserver {
    observe = vi.fn();
    disconnect = vi.fn();
    unobserve = vi.fn();
  }

  Object.defineProperty(window, 'ResizeObserver', {
    writable: true,
    configurable: true,
    value: MockResizeObserver,
  });

  // Mock DOM methods not implemented in jsdom
  HTMLElement.prototype.hasPointerCapture = vi.fn();
  HTMLElement.prototype.setPointerCapture = vi.fn();
  HTMLElement.prototype.releasePointerCapture = vi.fn();
  HTMLElement.prototype.scrollIntoView = vi.fn();

  // Mock scrollTo
  window.scrollTo = vi.fn();

  // Mock localStorage with a real in-memory store. Bare vi.fn() stubs made
  // setItem/getItem inert, so persistence assertions (e.g. auth-storage tests)
  // could never read back what was written.
  const localStorageStore = new Map<string, string>();
  const localStorageMock = {
    getItem: vi.fn((key: string) => (localStorageStore.has(key) ? localStorageStore.get(key)! : null)),
    setItem: vi.fn((key: string, value: string) => {
      localStorageStore.set(key, String(value));
    }),
    removeItem: vi.fn((key: string) => {
      localStorageStore.delete(key);
    }),
    clear: vi.fn(() => {
      localStorageStore.clear();
    }),
    key: vi.fn((index: number) => Array.from(localStorageStore.keys())[index] ?? null),
    get length() {
      return localStorageStore.size;
    },
  };
  Object.defineProperty(window, 'localStorage', { value: localStorageMock });
}

// Mock HTMLCanvasElement.getContext for axe-core (Task 17: Phase 2, Sprint 5)
if (hasDom) {
  // The stub is CONTEXT-TYPE-AWARE: it only answers '2d' requests with the
  // 2D drawing stub. Every other context id (webgl, webgl2, experimental-webgl,
  // bitmaprenderer) returns null, mirroring a headless browser with no GPU.
  //
  // Returning the 2D stub for webgl requests (the old behaviour) made
  // `probeWebGL()` in landing/effects/capabilities.ts report WebGL as
  // available, so gated effects (milky-way, …) mounted in jsdom
  // and crashed on `gl.createShader`, failing whole page-level suites.
  const twoDStub: Record<string, unknown> = {
    createLinearGradient: vi.fn(),
    createRadialGradient: vi.fn(),
    fillText: vi.fn(),
    fillRect: vi.fn(),
    clearRect: vi.fn(),
    strokeRect: vi.fn(),
    arc: vi.fn(),
    rect: vi.fn(),
    quadraticCurveTo: vi.fn(),
    bezierCurveTo: vi.fn(),
    clip: vi.fn(),
    getImageData: vi.fn(),
    putImageData: vi.fn(),
    createImageData: vi.fn(),
    drawImage: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    closePath: vi.fn(),
    stroke: vi.fn(),
    fill: vi.fn(),
    measureText: vi.fn(() => ({ width: 0 })),
    save: vi.fn(),
    restore: vi.fn(),
    scale: vi.fn(),
    rotate: vi.fn(),
    translate: vi.fn(),
    transform: vi.fn(),
    setTransform: vi.fn(),
    resetTransform: vi.fn(),
    canvas: {
      width: 0,
      height: 0,
    },
  };

  const mockGetContext = vi.fn(
    (contextId: string) => (contextId === '2d' ? twoDStub : null)
  );

  HTMLCanvasElement.prototype.getContext = mockGetContext as unknown as typeof HTMLCanvasElement.prototype.getContext;
}

// Suppress console errors during tests (optional)
// Uncomment if you want cleaner test output
// global.console = {
//   ...console,
//   error: vi.fn(),
//   warn: vi.fn(),
// };

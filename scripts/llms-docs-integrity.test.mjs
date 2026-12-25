/**
 * llms-docs-integrity.test.mjs — documentation authority guard.
 *
 * AGENTS.md preservation rule: the root llms.txt is the FEEX-SORL
 * implementation specification and must never be repurposed as a generic
 * index. The cross-product Master Implementation Blueprint is published
 * separately at /llms-implementation-blueprint.txt from its own source
 * file. This test fails if the authorities are ever conflated again.
 * Runs under the `authoring` vitest project (node environment).
 */

import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8");

const SORL_MARKER = "# FEEX-SORL";
const BLUEPRINT_MARKER = "Master `llms.txt` Implementation Blueprint";

describe("llms.txt documentation authority", () => {
  it("root llms.txt is the FEEX-SORL implementation specification", () => {
    const doc = read("llms.txt");
    expect(doc).toContain(SORL_MARKER);
    expect(doc).toContain("Seven-Zone");
  });

  it("root llms.txt does not carry the Master Blueprint", () => {
    const doc = read("llms.txt");
    expect(doc).not.toContain(BLUEPRINT_MARKER);
    expect(doc).not.toContain("FEEX-LLMS-MASTER");
  });

  it("blueprint source file exists with the blueprint document", () => {
    const blueprintPath = path.join(ROOT, "llms-implementation-blueprint.txt");
    expect(existsSync(blueprintPath)).toBe(true);
    const doc = readFileSync(blueprintPath, "utf8");
    expect(doc).toContain(BLUEPRINT_MARKER);
    expect(doc).toContain("FEEX-LLMS-MASTER");
  });

  it("vite blueprint plugin sources the dedicated file, not root llms.txt", () => {
    const config = read("vite.config.ts");
    const pluginStart = config.indexOf("llmsBlueprintPlugin");
    expect(pluginStart).toBeGreaterThan(-1);
    const pluginBody = config.slice(pluginStart, pluginStart + 2500);
    expect(pluginBody).toContain("llms-implementation-blueprint.txt");
    // The plugin must not read root llms.txt as its source anymore.
    expect(pluginBody).not.toMatch(/resolve\(__dirname,\s*"llms\.txt"\)/);
  });

  it("public discovery index links the blueprint route", () => {
    const index = read("public/llms.txt");
    expect(index).toContain("/llms-implementation-blueprint.txt");
  });

  it("blueprint source is un-ignored so it ships in CI/production builds", () => {
    // /*.txt ignores root-level txt files; without a negation the plugin's
    // emitFile source is absent in clean checkouts and the public link 404s.
    const gi = read(".gitignore");
    expect(gi).toMatch(/!\s*llms-implementation-blueprint\.txt/);
  });
});

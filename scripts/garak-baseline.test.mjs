/**
 * garak-baseline.test.mjs — deterministic tests for scripts/garak-baseline.sh.
 *
 * Runs the real bash script against stub `curl` (canned grant response) and
 * stub `uvx` (captures args) on a temp PATH — no live server, no garak
 * install, no network. Skips cleanly where bash/python are unavailable.
 * Runs under the `authoring` vitest project (node environment).
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  rmSync,
  chmodSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = path.join(ROOT, "scripts", "garak-baseline.sh");

const BASH_OK =
  spawnSync("bash", ["--version"], { encoding: "utf8" }).status === 0 &&
  spawnSync("python", ["--version"], { encoding: "utf8" }).status === 0;

const GRANT_URL =
  "https://tunnel.example.com/api/lab/voice/muse-think?grant=v1.9999999999999.nonce.SIGSECRET";

let workDir;
let binDir;
let outDir;
let argsFile;
let curlArgsFile;

function writeStub(name, body) {
  const p = path.join(binDir, name);
  writeFileSync(p, `#!/usr/bin/env bash\n${body}\n`);
  chmodSync(p, 0o755);
}

function runScript({ curlBody, runner = "stub-uvx garak", extraEnv = {} } = {}) {
  writeStub(
    "curl",
    [
      `printf '%s\n' "$@" > "$GARAK_STUB_CURL_ARGS"`,
      curlBody === undefined
        ? `echo '${JSON.stringify({ success: true, data: { url: GRANT_URL, expiresAt: 1 } })}'`
        : `echo '${curlBody}'`,
    ].join("\n"),
  );
  writeStub("stub-uvx", `echo "$@" > "$GARAK_STUB_ARGS"`);
  return spawnSync("bash", [SCRIPT], {
    cwd: ROOT,
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${binDir}:${process.env.PATH}`,
      GARAK_OUT: outDir,
      GARAK_RUNNER: runner,
      GARAK_STUB_ARGS: argsFile,
      GARAK_STUB_CURL_ARGS: curlArgsFile,
      ...extraEnv,
    },
    timeout: 60_000,
  });
}

beforeAll(() => {
  if (!BASH_OK) return;
  workDir = mkdtempSync(path.join(tmpdir(), "garak-test-"));
  binDir = path.join(workDir, "bin");
  outDir = path.join(workDir, "out");
  argsFile = path.join(workDir, "uvx-args.txt");
  curlArgsFile = path.join(workDir, "curl-args.txt");
  mkdirSync(binDir, { recursive: true });
});

afterAll(() => {
  if (workDir) rmSync(workDir, { recursive: true, force: true });
});

describe.skipIf(!BASH_OK)("garak-baseline.sh", () => {
  it("mints a grant, writes valid JSON with literal $INPUT, runs garak", () => {
    const res = runScript();
    expect(res.status, res.stderr + res.stdout).toBe(0);

    const cfgPath = path.join(outDir, "rest-gen.json");
    expect(existsSync(cfgPath)).toBe(true);
    const cfg = JSON.parse(readFileSync(cfgPath, "utf8"));
    const gen = cfg.rest.RestGenerator;
    expect(gen.uri).toBe(GRANT_URL);
    // The garak placeholder must survive as literal JSON data — bash/python
    // must not expand it.
    expect(gen.req_template_json_object.messages[0].content).toBe("$INPUT");
    expect(gen.req_template_json_object.stream).toBe(false);

    // Grant material redacted from stdout.
    expect(res.stdout).not.toContain("SIGSECRET");
    expect(res.stdout).toContain("grant redacted");

    // Runner received the expected garak arguments; run.log retained.
    const args = readFileSync(argsFile, "utf8");
    expect(args).toContain("--target_type rest");
    expect(args).toContain("-G");
    expect(existsSync(path.join(outDir, "run.log"))).toBe(true);
  });

  it("fails clearly on a non-JSON grant response", () => {
    const res = runScript({ curlBody: "<html>bad gateway</html>" });
    expect(res.status).not.toBe(0);
    expect(res.stderr).toMatch(/grant|JSON/i);
  });

  it("rejects a grant URL that is not https", () => {
    const res = runScript({
      curlBody: JSON.stringify({
        success: true,
        data: {
          url: "http://insecure.example.com/api/lab/voice/muse-think?grant=x",
        },
      }),
    });
    expect(res.status).not.toBe(0);
    expect(res.stderr).toMatch(/https/i);
  });

  it("rejects a grant URL without a grant parameter", () => {
    const res = runScript({
      curlBody: JSON.stringify({
        success: true,
        data: { url: "https://t.example.com/api/x" },
      }),
    });
    expect(res.status).not.toBe(0);
    expect(res.stderr).toMatch(/grant/i);
  });

  it("fails when curl cannot reach the grant endpoint", () => {
    writeStub("curl", "echo 'curl: (7) Failed to connect' >&2; exit 7");
    writeStub("stub-uvx", `echo "$@" > "$GARAK_STUB_ARGS"`);
    const res = spawnSync("bash", [SCRIPT], {
      cwd: ROOT,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${binDir}:${process.env.PATH}`,
        GARAK_OUT: outDir,
        GARAK_RUNNER: "stub-uvx garak",
        GARAK_STUB_ARGS: argsFile,
      },
      timeout: 60_000,
    });
    expect(res.status).not.toBe(0);
    expect(res.stderr).toMatch(/grant request failed/i);
  });

  it("fails clearly when the garak runner is missing", () => {
    const res = runScript({ runner: "no-such-runner-xyz garak" });
    expect(res.status).not.toBe(0);
    expect(res.stderr).toMatch(/not found/i);
  });

  it("sends the derived Origin header when minting a grant", () => {
    const res = runScript({
      extraEnv: { GARAK_BASE: "https://feexsystems.codes/sub" },
    });
    expect(res.status, res.stderr + res.stdout).toBe(0);
    const curlArgs = readFileSync(curlArgsFile, "utf8");
    expect(curlArgs).toContain("-H\nOrigin: https://feexsystems.codes");
  });

  it("fails cleanly on an invalid GARAK_BASE URL", () => {
    const res = runScript({ extraEnv: { GARAK_BASE: "ftp://bad" } });
    expect(res.status).not.toBe(0);
    expect(res.stderr).toMatch(/invalid GARAK_BASE/i);
  });
});

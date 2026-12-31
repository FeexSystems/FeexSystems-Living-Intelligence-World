#!/usr/bin/env node
/**
 * audit-secrets.mjs — REQ-SEC-030 secret-hygiene gate (design §4.4).
 *
 * Zero-dependency scanner that fails (exit 1) when secret-looking literals
 * appear in deploy artifacts, tracked env files, or server sources.
 *
 * Scanned surfaces:
 *   - deploy tree: *.hcl files plus everything under deploy/caddy,
 *     deploy/postgres, deploy/sandbox, deploy/nomad
 *   - tracked *.env* files (via `git ls-files`, so .gitignore is respected)
 *   - server tree TypeScript sources — secret literals, prefixed key shapes,
 *     and file-path secret reads (design §4.1 last row)
 *
 * Patterns:
 *   - -----BEGIN [A-Z ]*PRIVATE KEY-----
 *   - (password|passwd|secret|api[_-]?key|token|credential)\s*[:=]\s*["']?[A-Za-z0-9/+_\-]{12,}
 *   - server TS only: hardcoded =(sk-|ghp_|AIza|-----BEGIN) literals and
 *     readFile-family calls whose path mentions secret material
 *
 * Documented placeholders are excluded: values containing ${...}, <...>,
 * "...", or marker words (your/example/changeme/xxx/placeholder/dummy/...).
 * Additional per-line suppressions live in .secrets-audit-allowlist — one
 * substring per line, matched against "path:line:text".
 *
 * Usage: node scripts/audit-secrets.mjs   (npm run audit:secrets)
 */

import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const PRIVATE_KEY_RE = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;
const SECRET_ASSIGN_RE =
  /(password|passwd|secret|api[_-]?key|token|credential)(\s*[:=]\s*)(["']?)([A-Za-z0-9/+_-]{12,})/i;
const PREFIXED_KEY_RE = /=(sk-|ghp_|AIza|-----BEGIN)/;
const SECRET_FILE_READ_RE =
  /(readFileSync|readFile|createReadStream|createReadStreamSync)\s*\([^)]*(secret|credential|\.pem|\.key|id_rsa|id_ed25519)/i;

/** Values that are documentation placeholders, never real secrets. */
const PLACEHOLDER_RE =
  /\.\.\.|<[^>\n]*>|\$\{|^your|your[_-]|_your|example|changeme|xxx|placeholder|dummy|sample|fake|redacted|generate-with|^\*+|^\[/i;
/** CamelCase/UPPER placeholder markers (Your…, YOUR_…, EXAMPLE…). */
const PLACEHOLDER_CASE_RE = /Your|YOUR|EXAMPLE|CHANGE|XXX|PLACEHOLDER|DUMMY|SAMPLE|FAKE/;

/** Lines that reference secrets indirectly rather than embedding them. */
const SECRET_REFERENCE_RE = /process\.env|nomadVar|\$\{|secrets\/|env\(|nomadVar|localhost|127\.0\.0\.1|example\.|\.example|\.template/i;

/** Test fixtures are not shipped artifacts — excluded from the TS scan. */
function isTestPath(relPath) {
  const p = relPath.split(path.sep).join('/');
  return (
    p.startsWith('server/test/') ||
    p.includes('/__tests__/') ||
    /\.(test|spec)\.tsx?$/.test(p)
  );
}

function loadAllowlist() {
  const file = path.join(ROOT, '.secrets-audit-allowlist');
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
}

function isAllowed(relPath, lineNo, text, allowlist) {
  const haystack = `${relPath}:${lineNo}:${text}`;
  return allowlist.some((entry) => haystack.includes(entry));
}

/** Extract tracked files via git (respects .gitignore); fall back to walk. */
function trackedFiles() {
  try {
    const out = execFileSync('git', ['ls-files', '-z'], {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    return out.split('\0').filter(Boolean);
  } catch {
    return null;
  }
}

function collectFiles() {
  const tracked = trackedFiles();
  if (tracked) return tracked;
  // Fallback: manual walk (git unavailable).
  const results = [];
  const skip = new Set(['node_modules', 'dist', '.git', 'coverage', '.temp']);
  const visit = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (skip.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(full);
      else results.push(path.relative(ROOT, full).split(path.sep).join('/'));
    }
  };
  for (const top of ['deploy', 'server', 'scripts']) {
    const abs = path.join(ROOT, top);
    if (existsSync(abs)) visit(abs);
  }
  return results;
}

function inScope(relPath) {
  const p = relPath.split(path.sep).join('/');
  if (p.startsWith('deploy/')) {
    return (
      /\.hcl$/.test(p) ||
      p.startsWith('deploy/caddy/') ||
      p.startsWith('deploy/postgres/') ||
      p.startsWith('deploy/sandbox/') ||
      p.startsWith('deploy/nomad/')
    );
  }
  // Tracked env files anywhere in the repo
  const base = p.split('/').pop();
  if (base === '.env' || base.startsWith('.env.') || base.endsWith('.env')) return true;
  if (/^server\/.*\.ts$/.test(p)) return true;
  return false;
}

function isServerTs(relPath) {
  const p = relPath.split(path.sep).join('/');
  return /^server\/.*\.ts$/.test(p) && !isTestPath(p);
}

const findings = [];

function scanFile(relPath) {
  if (isTestPath(relPath)) return;
  const abs = path.join(ROOT, relPath);
  let content;
  try {
    content = readFileSync(abs, 'utf8');
  } catch {
    return;
  }
  const lines = content.split(/\r?\n/);
  const serverTs = isServerTs(relPath);

  lines.forEach((text, idx) => {
    const lineNo = idx + 1;

    if (PRIVATE_KEY_RE.test(text)) {
      findings.push({ file: relPath, line: lineNo, kind: 'private-key-block', text: text.trim() });
      return;
    }

    const assign = SECRET_ASSIGN_RE.exec(text);
    if (assign) {
      const value = assign[4] ?? '';
      const quoted = Boolean(assign[3]);
      // In TS sources a hardcoded secret is a quoted string literal; bare
      // identifiers are variable references (refreshToken, generateSecret()).
      // Env/deploy files allow unquoted values.
      const literalOk = !serverTs || quoted;
      const ellipsis = /\.\.\./.test(text);
      if (
        value &&
        literalOk &&
        !ellipsis &&
        !PLACEHOLDER_RE.test(value) &&
        !PLACEHOLDER_CASE_RE.test(value) &&
        !SECRET_REFERENCE_RE.test(text)
      ) {
        findings.push({
          file: relPath,
          line: lineNo,
          kind: 'secret-assignment',
          text: `${assign[1]} = <${value.length}-char literal>`,
        });
      }
    }

    if (serverTs) {
      if (PREFIXED_KEY_RE.test(text)) {
        findings.push({ file: relPath, line: lineNo, kind: 'prefixed-key-literal', text: text.trim().slice(0, 160) });
      }
      if (SECRET_FILE_READ_RE.test(text)) {
        findings.push({ file: relPath, line: lineNo, kind: 'file-path-secret-read', text: text.trim().slice(0, 160) });
      }
    }
  });
}

// ── Edge upstream isolation check (REQ-SEC-039, design §5.2) ────────────────
// GPU inference services must never be reachable through the public edge.
const EDGE_FORBIDDEN = /gpustack|sonik|farmplug/i;

function checkEdgeIsolation(files) {
  const violations = [];
  for (const rel of files) {
    const p = rel.split(path.sep).join('/');
    if (!p.startsWith('deploy/caddy/')) continue;
    const abs = path.join(ROOT, rel);
    let content;
    try {
      content = readFileSync(abs, 'utf8');
    } catch {
      continue;
    }
    content.split(/\r?\n/).forEach((text, idx) => {
      // Comments documenting the rule are fine; flag only upstream/proxy refs.
      if (/^\s*#/.test(text)) return;
      if (EDGE_FORBIDDEN.test(text) && /(proxy|upstream|reverse_proxy|handle|route|dial|backend)/i.test(text)) {
        violations.push(`${rel}:${idx + 1}: ${text.trim()}`);
      }
    });
  }
  return violations;
}

// ── Beefree client-leak check (beefree-marketing-integration REQ-SEC-02/05) ──
const BEEFREE_PUBLIC_PREFIX_RE = /(?:VITE_BEEFREE_|NEXT_PUBLIC_BEEFREE_)/;
const BEEFREE_SECRET_NAME_RE = /(?:BEEFREE_CLIENT_SECRET|BEEFREE_CONTENT_API_TOKEN)/;

function isClientSource(relPath) {
  const p = relPath.split(path.sep).join('/');
  return (
    /^client\/.*\.(ts|tsx|js|jsx|html)$/.test(p) &&
    !p.includes('/__tests__/') &&
    !p.includes('/test/') &&
    !/\.(test|spec)\.[tj]sx?$/.test(p)
  );
}

function isEnvFile(relPath) {
  const base = relPath.split(path.sep).join('/').split('/').pop() ?? '';
  return base === '.env' || base.startsWith('.env.') || base.endsWith('.env');
}

function checkBeefreeSecretLeaks(allFiles) {
  const violations = [];

  for (const rel of allFiles) {
    const p = rel.split(path.sep).join('/');
    const envFile = isEnvFile(p);
    const clientFile = isClientSource(p);
    if (!envFile && !clientFile) continue;

    const abs = path.join(ROOT, rel);
    let content;
    try {
      content = readFileSync(abs, 'utf8');
    } catch {
      continue;
    }

    content.split(/\r?\n/).forEach((text, idx) => {
      if (envFile && /^\s*#/.test(text)) return;
      if (BEEFREE_PUBLIC_PREFIX_RE.test(text)) {
        violations.push(`${p}:${idx + 1}: public-prefixed Beefree env reference is forbidden`);
      } else if (clientFile && BEEFREE_SECRET_NAME_RE.test(text)) {
        violations.push(`${p}:${idx + 1}: server-only Beefree secret referenced in client source`);
      }
    });
  }

  const distAssetsDir = path.join(ROOT, 'dist', 'spa', 'assets');
  if (existsSync(distAssetsDir)) {
    for (const entry of readdirSync(distAssetsDir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.js')) continue;
      const full = path.join(distAssetsDir, entry.name);
      const rel = path.relative(ROOT, full).split(path.sep).join('/');
      let content;
      try {
        content = readFileSync(full, 'utf8');
      } catch {
        continue;
      }
      if (BEEFREE_PUBLIC_PREFIX_RE.test(content) || BEEFREE_SECRET_NAME_RE.test(content)) {
        violations.push(`${rel}:1: Beefree secret/public-prefix token leaked into dist/spa bundle`);
      }
    }
  }

  return violations;
}

// ── Main ────────────────────────────────────────────────────────────────────

const allowlist = loadAllowlist();
const allTrackedFiles = trackedFiles() ?? collectFiles();
const files = allTrackedFiles.filter(inScope);

for (const rel of files) scanFile(rel);

const reported = findings.filter(
  (f) => !isAllowed(f.file, f.line, `${f.file}:${f.line}:${f.text}`, allowlist)
);

const edgeViolations = checkEdgeIsolation(allTrackedFiles);
const beefreeViolations = checkBeefreeSecretLeaks(allTrackedFiles);

if (reported.length === 0 && edgeViolations.length === 0 && beefreeViolations.length === 0) {
  console.log(`audit-secrets: clean (${files.length} files scanned, ${allowlist.length} allowlist entries)`);
  process.exit(0);
}

for (const f of reported) {
  console.error(`SECRET? ${f.file}:${f.line} [${f.kind}] ${f.text}`);
}
for (const v of edgeViolations) {
  console.error(`EDGE-ISOLATION ${v}`);
}
for (const v of beefreeViolations) {
  console.error(`BEEFREE-SECRET-LEAK ${v}`);
}
console.error(
  `audit-secrets: ${reported.length} finding(s), ${edgeViolations.length} edge-isolation violation(s), ${beefreeViolations.length} Beefree leak(s)`
);
process.exit(1);

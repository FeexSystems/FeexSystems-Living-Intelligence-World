#!/usr/bin/env node
/**
 * API envelope codemod (api-envelope-migration §3.2) — OPTIONAL accelerator.
 *
 * Produces candidate `sendOk`/`sendError` rewrites for one route file at a
 * time. Dry-run by default (prints per-site proposals + optional JSON
 * report); `--write` applies text edits in place. NEVER commits, NEVER edits
 * client//e2e//scripts//workers/ consumer files.
 *
 * Every output is a *proposal*: the binding manual-review gate (§3.2) still
 * requires human review of every hunk plus `audit-api-envelope.mjs --check`.
 *
 * Usage:
 *   node scripts/api-envelope-codemod.mjs --file server/routes/omni-tasks.ts [--write] [--report out.json]
 *   node scripts/api-envelope-codemod.mjs --consumers /api/omni/tasks
 */

import ts from "typescript";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scanRouteFile, countByKind, nonconformingSites } from "./lib/envelope-scanner.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CONSUMER_DIRS = ["client", "e2e", "scripts", "workers", "shared"];

const args = process.argv.slice(2);
const WRITE = args.includes("--write");
const REPORT_IDX = args.indexOf("--report");
const REPORT_PATH = REPORT_IDX >= 0 ? args[REPORT_IDX + 1] : null;
const CONSUMERS_IDX = args.indexOf("--consumers");

// ── --consumers mode (T5 / Req 12 evidence) ─────────────────────────────────

function modeConsumers() {
  const prefix = args[CONSUMERS_IDX + 1];
  if (!prefix) {
    console.error("usage: --consumers <route-path-prefix>");
    process.exit(2);
  }
  const needle = prefix.replace(/\/+$/, "");
  // SPA clients call paths without the `/api` mount prefix (apiClient adds it).
  const needles = [needle];
  if (needle.startsWith("/api/")) needles.push(needle.slice(4));
  const hits = new Map(); // file -> Set<needle>
  const exts = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs"]);
  const skip = new Set(["node_modules", "dist", ".git", "coverage"]);
  const walk = (dir) => {
    for (const ent of readdirSyncSafe(dir)) {
      if (skip.has(ent.name)) continue;
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(p);
      else if (exts.has(path.extname(ent.name))) {
        try {
          const text = readFileSync(p, "utf-8");
          for (const n of needles) {
            if (text.includes(n)) {
              const rel = path.relative(ROOT, p);
              if (!hits.has(rel)) hits.set(rel, new Set());
              hits.get(rel).add(n);
            }
          }
        } catch { /* unreadable */ }
      }
    }
  };
  for (const d of CONSUMER_DIRS) {
    const abs = path.join(ROOT, d);
    if (existsSync(abs)) walk(abs);
  }
  console.log(`Consumers referencing "${needle}" (also tried ${needles.slice(1).join(", ") || "n/a"}):`);
  for (const [h, ns] of [...hits.entries()].sort()) {
    console.log(`  ${h}  [${[...ns].join(", ")}]`);
  }
  console.log(`(${hits.size} file(s))`);
}

function readdirSyncSafe(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}
import { readdirSync } from "node:fs";

// ── AST helpers ─────────────────────────────────────────────────────────────

function parseSource(filePath) {
  const source = readFileSync(filePath, "utf-8");
  const sf = ts.createSourceFile(
    filePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS,
  );
  return { source, sf };
}

/** Find the call expression node at a scanner-reported line (1-based). */
function findCalls(sf) {
  const calls = [];
  function visit(node) {
    if (ts.isCallExpression(node)) calls.push(node);
    ts.forEachChild(node, visit);
  }
  visit(sf);
  return calls;
}

function propName(prop) {
  if (!ts.isPropertyAssignment(prop) && !ts.isShorthandPropertyAssignment(prop)) return null;
  const n = prop.name;
  return ts.isIdentifier(n) || ts.isStringLiteral(n) ? n.text : null;
}

function hasLocalHelper(sf, names) {
  let found = false;
  function visit(node) {
    if (found) return;
    if (
      (ts.isFunctionDeclaration(node) || ts.isVariableDeclaration(node)) &&
      node.name && ts.isIdentifier(node.name) && names.has(node.name.text)
    ) found = true;
    ts.forEachChild(node, visit);
  }
  visit(sf);
  return found;
}

/** Does an ancestor-or-self function-like node bind `req`? Walk parents. */
function bindsReq(node) {
  let cur = node.parent;
  while (cur) {
    if (
      ts.isFunctionDeclaration(cur) || ts.isFunctionExpression(cur) ||
      ts.isArrowFunction(cur) || ts.isMethodDeclaration(cur)
    ) {
      return cur.parameters.some(
        (p) => ts.isIdentifier(p.name) && p.name.text === "req",
      );
    }
    cur = cur.parent;
  }
  return false;
}

const ENVELOPE_TOP_KEYS = new Set(["success", "error"]);
const META_LIKE_KEYS = new Set(["timestamp", "requestId"]);

/**
 * Build the PAYLOAD expression text for a success object literal per §2.2:
 * drop `success`, drop top-level `timestamp`/`requestId` (E2), drop `meta`
 * only when its keys ⊆ {timestamp,requestId} (E3). Returns
 * { payload, ambiguousNest, droppedFields }.
 */
function successPayloadProps(objLiteral) {
  const kept = [];
  const dropped = [];
  let ambiguousNest = false;
  const others = objLiteral.properties.filter(
    (p) => propName(p) !== "success",
  );
  const hasData = others.some((p) => propName(p) === "data");
  const nonDataOthers = others.filter((p) => propName(p) !== "data");

  for (const p of others) {
    const name = propName(p);
    if (name === "timestamp" || name === "requestId") {
      dropped.push(name);
      continue;
    }
    if (name === "meta" && ts.isPropertyAssignment(p)) {
      const init = p.initializer;
      if (ts.isObjectLiteralExpression(init)) {
        const metaKeys = init.properties.map(propName).filter(Boolean);
        if (metaKeys.every((k) => META_LIKE_KEYS.has(k)) && metaKeys.length > 0) {
          dropped.push("meta");
          continue;
        }
      }
      // E3: payload meta (e.g. pagination) stays inside data.
    }
    if (name === "data" && nonDataOthers.length === 0 && others.length === 1) {
      // E1 exception: {success:true,data:X} (+timestamp) → payload is X itself.
      if (ts.isPropertyAssignment(p)) {
        return {
          payload: p.initializer.getText(),
          ambiguousNest: false,
          droppedFields: dropped,
          unwrappedData: true,
        };
      }
    }
    kept.push(p);
  }
  if (hasData && nonDataOthers.length > 0) ambiguousNest = true;
  return {
    payload: `{ ${kept.map((p) => p.getText()).join(", ")} }`,
    ambiguousNest,
    droppedFields: dropped,
    unwrappedData: false,
  };
}

/** §2.3 error-literal → sendError args. Returns {statusArgs, manual?}. */
function errorPayload(objLiteral, statusExpr) {
  const props = new Map();
  for (const p of objLiteral.properties) {
    const n = propName(p);
    if (n && ts.isPropertyAssignment(p)) props.set(n, p.initializer);
  }
  const successVal = props.get("success");
  const isFailure =
    successVal &&
    (successVal.kind === ts.SyntaxKind.FalseKeyword ||
      (ts.isPrefixUnaryExpression(successVal) && successVal.operator === ts.SyntaxKind.ExclamationToken && successVal.operand.kind === ts.SyntaxKind.TrueKeyword));

  const errNode = props.get("error");
  const msgNode = props.get("message");
  const codeNode = props.get("code");
  const typeNode = props.get("type");

  if (isFailure || errNode || (!props.has("success") && (msgNode || codeNode))) {
    // Determine message + code + details.type
    let messageExpr = null;
    let codeExpr = null;
    let typeExpr = null;
    const extraDetails = [];

    if (errNode) {
      if (ts.isStringLiteral(errNode) || ts.isNoSubstitutionTemplateLiteral(errNode)) {
        messageExpr = errNode.getText();
      } else if (ts.isObjectLiteralExpression(errNode)) {
        for (const ep of errNode.properties) {
          const en = propName(ep);
          if (!en || !ts.isPropertyAssignment(ep)) continue;
          if (en === "message") messageExpr = ep.initializer.getText();
          else if (en === "code") codeExpr = ep.initializer.getText();
          else if (en === "type") typeExpr = ep.initializer.getText();
          else extraDetails.push(`${en}: ${ep.initializer.getText()}`);
        }
      } else {
        // error: <identifier> — passthrough message, can't inspect shape.
        messageExpr = errNode.getText();
      }
    } else if (msgNode) {
      messageExpr = msgNode.getText();
    }
    if (!codeExpr && codeNode) codeExpr = codeNode.getText();
    if (!typeExpr && typeNode) typeExpr = typeNode.getText();

    if (!messageExpr) return { manual: "ENVELOPE-MANUAL: error literal has no decodable message" };

    if (codeExpr || typeExpr || extraDetails.length) {
      const detailsParts = [];
      if (typeExpr) detailsParts.push(`type: ${typeExpr}`);
      detailsParts.push(...extraDetails);
      const errArg = codeExpr
        ? `{ code: ${codeExpr}, message: ${messageExpr}${detailsParts.length ? `, details: { ${detailsParts.join(", ")} }` : ""} }`
        : `{ message: ${messageExpr}${detailsParts.length ? `, details: { ${detailsParts.join(", ")} }` : ""} }`;
      // sendError requires code; if absent use status-derived by passing string? Prefer explicit:
      return { args: `req, res, ${statusExpr}, ${errArg}`, hadCode: !!codeExpr };
    }
    return { args: `req, res, ${statusExpr}, ${messageExpr}`, hadCode: false };
  }
  return null; // not an error literal → treat as success payload
}

// ── Main transform ──────────────────────────────────────────────────────────

function transformFile(filePath) {
  const { source, sf } = parseSource(filePath);
  const scan = scanRouteFile(filePath);
  const nonconf = nonconformingSites(scan);

  const report = {
    file: path.relative(ROOT, filePath),
    sites: [],
    refused: 0,
    transformed: 0,
    manual: 0,
  };

  if (nonconf.length === 0) {
    console.log(`${report.file}: already conformant (0 non-envelope sites).`);
    return { edits: [], report, source };
  }

  // Refusal: local sendOk/sendError declarations shadow the canonical imports.
  if (hasLocalHelper(sf, new Set(["sendOk", "sendError"]))) {
    console.error(
      `REFUSED: ${report.file} declares a local sendOk/sendError ` +
      `(§2.6 incompatible wrapper) — migrate manually.`,
    );
    report.refused = nonconf.length;
    return { edits: [], report, source };
  }

  // Map scanner sites (by line) to AST call nodes.
  const calls = findCalls(sf);
  const lineOf = (node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  const callByLine = new Map();
  for (const c of calls) {
    const l = lineOf(c);
    if (!callByLine.has(l)) callByLine.set(l, []);
    callByLine.get(l).push(c);
  }

  const edits = [];
  const markerLines = [];

  for (const site of nonconf) {
    const candidates = (callByLine.get(site.line) || []).filter((c) => {
      const m = ts.isPropertyAccessExpression(c.expression) ? c.expression.name.text : null;
      const isHelper = ts.isIdentifier(c.expression) && ["sendOk", "sendError"].includes(c.expression.text);
      return (m === site.method || isHelper) && !isHelper;
    });
    const call = candidates[0];
    if (!call) {
      report.manual++;
      report.sites.push({ line: site.line, kind: site.kind, status: "ENVELOPE-MANUAL: call node not resolved" });
      continue;
    }

    const method = ts.isPropertyAccessExpression(call.expression)
      ? call.expression.name.text
      : call.expression.getText(sf);
    const statusMatch = /status\((\d+)\)/.test(call.expression.getText(sf));
    const statusNum = statusMatch
      ? Number(call.expression.getText(sf).match(/status\((\d+)\)/)[1])
      : null;
    const arg = call.arguments[0];

    // Stream / non-json kinds never reach here (scanner excludes them), but guard anyway.
    if (["write", "end", "redirect", "download"].includes(method)) {
      report.manual++;
      continue;
    }

    if (!bindsReq(call)) {
      report.manual++;
      report.sites.push({ line: site.line, kind: site.kind, status: "ENVELOPE-MANUAL: no `req` binding in scope" });
      markerLines.push({ line: site.line, marker: "// ENVELOPE-MANUAL: no req binding" });
      continue;
    }

    // T2: error literal detection
    let replacement = null;
    let flags = [];
    if (arg && ts.isObjectLiteralExpression(arg)) {
      const err = errorPayload(arg, statusNum ?? 500);
      if (err?.manual) {
        report.manual++;
        report.sites.push({ line: site.line, kind: site.kind, status: err.manual });
        continue;
      }
      if (err?.args) {
        replacement = `sendError(${err.args})`;
        if (!err.hadCode) flags.push("status-derived code");
      } else {
        // T1 success literal
        const isExplicitSuccess = arg.properties.some(
          (p) => propName(p) === "success" &&
            (p.initializer?.kind === ts.SyntaxKind.TrueKeyword ||
              (ts.isPropertyAssignment(p) && p.initializer.kind === ts.SyntaxKind.TrueKeyword)),
        );
        const payload = successPayloadProps(arg);
        if (payload.ambiguousNest) flags.push("AMBIGUOUS-NEST");
        const statusArg = statusNum != null ? `, { status: ${statusNum} }` : "";
        replacement = `sendOk(req, res, ${payload.payload}${statusArg})`;
        if (payload.droppedFields.length) flags.push(`dropped: ${payload.droppedFields.join(",")}`);
        if (!isExplicitSuccess && method === "json") flags.push("REVIEW: no success flag — assumed success payload");
      }
    } else if (arg) {
      // Identifier / expression passthrough (T1) — flagged for review.
      const statusArg = statusNum != null ? `, { status: ${statusNum} }` : "";
      replacement = `sendOk(req, res, ${arg.getText(sf)}${statusArg})`;
      flags.push("REVIEW-IDENT: verify payload isn't already an envelope");
    } else {
      report.manual++;
      report.sites.push({ line: site.line, kind: site.kind, status: "ENVELOPE-MANUAL: no payload argument" });
      continue;
    }

    edits.push({
      start: call.getStart(sf),
      end: call.getEnd(),
      replacement,
      line: site.line,
      flags,
    });
    report.transformed++;
    report.sites.push({
      line: site.line, kind: site.kind,
      status: flags.length ? `proposed (${flags.join("; ")})` : "proposed",
      before: call.getText(sf).slice(0, 100).replace(/\s+/g, " "),
      after: replacement.slice(0, 100),
    });
  }

  // T4: import injection — only if ≥1 edit and not already imported.
  let importEdit = null;
  if (edits.length > 0 && !/api-response/.test(source)) {
    const lastImport = source.lastIndexOf("import ");
    // find end of last import statement
    const importRe = /^import[^;]*;/gm;
    let m, lastEnd = -1;
    while ((m = importRe.exec(source))) lastEnd = m.index + m[0].length;
    if (lastEnd > 0) {
      importEdit = {
        start: lastEnd,
        end: lastEnd,
        replacement: `\nimport { sendOk, sendError } from "../lib/api-response";`,
      };
    }
  }

  return { edits: importEdit ? [importEdit, ...edits] : edits, report, source, sf };
}

// ── CLI ─────────────────────────────────────────────────────────────────────

if (CONSUMERS_IDX >= 0) {
  modeConsumers();
  process.exit(0);
}

const FILE_IDX = args.indexOf("--file");
const fileArg = FILE_IDX >= 0 ? args[FILE_IDX + 1] : null;
if (!fileArg) {
  console.error("usage: --file <route-file> [--write] [--report out.json] | --consumers <prefix>");
  process.exit(2);
}
const filePath = path.isAbsolute(fileArg) ? fileArg : path.join(ROOT, fileArg);
if (!existsSync(filePath)) {
  console.error(`file not found: ${filePath}`);
  process.exit(2);
}
if (!filePath.includes(`${path.sep}server${path.sep}routes${path.sep}`)) {
  console.error("codemod only edits server/routes/*.ts — consumer files are manual (§3.2).");
  process.exit(2);
}

const { edits, report, source, sf } = transformFile(filePath);

// Print proposals (the "unified diff" — before/after per site).
for (const s of report.sites) {
  console.log(`  :${s.line} [${s.kind}] ${s.status}`);
  if (s.before) console.log(`      - ${s.before}`);
  if (s.after) console.log(`      + ${s.after}`);
}
console.log(
  `\n${report.file}: ${report.transformed} proposed, ${report.manual} manual, ` +
  `${report.refused} refused. ${WRITE ? "WRITING" : "DRY-RUN (pass --write to apply)"}.`,
);

if (REPORT_PATH) {
  writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
  console.log(`report → ${REPORT_PATH}`);
}

if (WRITE && edits.length) {
  const sorted = [...edits].sort((a, b) => b.start - a.start);
  let out = source;
  for (const e of sorted) out = out.slice(0, e.start) + e.replacement + out.slice(e.end);
  writeFileSync(filePath, out);
  console.log(`applied ${edits.length} edit(s) to ${filePath}`);
}

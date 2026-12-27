/**
 * Shared envelope-emission scanner (api-envelope-migration §3.3).
 *
 * Walks a route file's AST (TypeScript compiler API — zero new deps) and
 * classifies every response-emitting call site:
 *
 *   helper         := sendOk( | sendError(
 *   inline-envelope:= res.json/res.send literal containing top-level `success`
 *   bare-json      := res.json / res.status().json(object-or-expr) w/o envelope
 *   bare-send      := res.send(object-or-expr) w/o envelope
 *   stream         := res.write( | res.flushHeaders( | SSE responders
 *   non-json       := res.send(string|number|buffer), res.redirect, res.download
 *
 * Used by scripts/audit-api-envelope.mjs and
 * server/routes/__tests__/envelope-conformance.test.ts — keep this module
 * dependency-free (Node builtins + the `typescript` package only).
 */

import ts from "typescript";
import { readFileSync } from "node:fs";

const RESPONSE_METHODS = new Set([
  "json",
  "send",
  "write",
  "redirect",
  "download",
  "jsonp",
  "end",
]);

function isResIdentifier(node) {
  // Leftmost identifier of a property-access/call chain is `res` or `response`.
  let cur = node;
  while (cur) {
    if (ts.isIdentifier(cur)) return cur.text === "res" || cur.text === "response";
    if (ts.isPropertyAccessExpression(cur)) { cur = cur.expression; continue; }
    if (ts.isCallExpression(cur)) { cur = cur.expression; continue; }
    return false;
  }
  return false;
}

function methodNameOf(callExpr) {
  // Returns the terminal method name for `res.json(...)`, `res.status(200).json(...)`, etc.
  const expr = callExpr.expression;
  if (ts.isPropertyAccessExpression(expr)) return expr.name.text;
  return null;
}

function rootIsRes(callExpr) {
  const expr = callExpr.expression;
  if (!ts.isPropertyAccessExpression(expr)) return false;
  // res.json → expr.expression is `res`; res.status(200).json → expr.expression is CallExpression res.status(...)
  return isResIdentifier(expr.expression);
}

function hasSuccessProperty(objLiteral) {
  return objLiteral.properties.some(
    (p) =>
      (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) &&
      p.name &&
      (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) &&
      p.name.text === "success",
  );
}

function classifyResponseCall(callExpr) {
  const method = methodNameOf(callExpr);
  if (!method || !RESPONSE_METHODS.has(method)) return null;
  if (!rootIsRes(callExpr)) return null;

  const arg = callExpr.arguments[0];

  if (method === "write" || method === "end") return { kind: "stream" };
  if (method === "redirect" || method === "download") return { kind: "non-json" };

  if (method === "jsonp") return { kind: "bare-json" };

  // json / send / status().json / status().send
  if (!arg) return { kind: method === "send" ? "non-json" : "bare-json" };

  if (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg) ||
      ts.isNumericLiteral(arg) || arg.kind === ts.SyntaxKind.TrueKeyword ||
      arg.kind === ts.SyntaxKind.FalseKeyword || arg.kind === ts.SyntaxKind.NullKeyword) {
    return { kind: "non-json" };
  }

  if (ts.isObjectLiteralExpression(arg)) {
    if (hasSuccessProperty(arg)) return { kind: "inline-envelope" };
    return { kind: method === "send" ? "bare-send" : "bare-json" };
  }

  return { kind: method === "send" ? "bare-send" : "bare-json" };
}

function classifyHelperCall(callExpr) {
  const expr = callExpr.expression;
  if (ts.isIdentifier(expr) && (expr.text === "sendOk" || expr.text === "sendError")) {
    return { kind: "helper" };
  }
  return null;
}

/**
 * Scan one route file. Returns { file, sites: [{ line, kind, method, snippet }] }.
 * `sites` only includes response-emitting classifications (all kinds).
 */
export function scanRouteFile(filePath) {
  const source = readFileSync(filePath, "utf-8");
  const sf = ts.createSourceFile(
    filePath,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const sites = [];

  function visit(node) {
    if (ts.isCallExpression(node)) {
      const helper = classifyHelperCall(node);
      const response = helper ?? classifyResponseCall(node);
      if (response) {
        const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
        const method = ts.isPropertyAccessExpression(node.expression)
          ? node.expression.name.text
          : node.expression.getText(sf);
        sites.push({
          line: line + 1,
          kind: response.kind,
          method,
          snippet: node.getText(sf).slice(0, 120).replace(/\s+/g, " "),
        });
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
  return { file: filePath, sites };
}

/** Aggregate counts per kind for a scan result. */
export function countByKind(scanResult) {
  const counts = {};
  for (const site of scanResult.sites) counts[site.kind] = (counts[site.kind] || 0) + 1;
  return counts;
}

/** Sites that violate the canonical envelope (what `migrate` files must zero). */
export const NONCONFORMING_KINDS = new Set(["bare-json", "bare-send", "inline-envelope"]);

export function nonconformingSites(scanResult) {
  return scanResult.sites.filter((s) => NONCONFORMING_KINDS.has(s.kind));
}

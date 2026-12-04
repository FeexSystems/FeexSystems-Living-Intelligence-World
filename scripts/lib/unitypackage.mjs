/**
 * unitypackage.mjs — minimal .unitypackage reader.
 *
 * A .unitypackage is a gzipped POSIX tar whose top-level directories are
 * asset GUIDs; each contains `asset` (payload), `asset.meta`, `pathname`
 * (original project path, no trailing NUL) and optionally `preview.png`.
 *
 * Implements just enough ustar (+ GNU longname 'L'/'K' and POSIX pax 'x')
 * to list entries and extract payloads — no external deps.
 */

import { gunzipSync } from "node:zlib";

const BLOCK = 512;

function parseOctal(field) {
  const end = field.indexOf(0);
  const s = field.subarray(0, end === -1 ? field.length : end).toString("ascii").trim();
  if (!s) return 0;
  const n = parseInt(s, 8);
  return Number.isNaN(n) ? 0 : n;
}

function parsePaxPath(data) {
  // pax extended header body: "<len> key=value\n" records.
  let path;
  let i = 0;
  while (i < data.length) {
    const sp = data.indexOf(0x20, i);
    if (sp === -1) break;
    const len = parseInt(data.subarray(i, sp).toString("ascii"), 10);
    if (!Number.isFinite(len) || len <= 0) break;
    const rec = data.subarray(sp + 1, i + len).toString("utf8");
    const eq = rec.indexOf("=");
    if (eq !== -1 && rec.slice(0, eq) === "path") path = rec.slice(eq + 1).replace(/\n$/, "");
    i += len;
  }
  return path;
}

/**
 * Parse a (possibly gzipped) .unitypackage buffer into tar entries.
 * @returns {{name:string,size:number,type:string,data:Buffer}[]}
 */
export function readTarEntries(input) {
  const buf = input.length > 2 && input[0] === 0x1f && input[1] === 0x8b ? gunzipSync(input) : input;
  const entries = [];
  let offset = 0;
  let longName;
  let longLink;
  let paxPath;

  while (offset + BLOCK <= buf.length) {
    const header = buf.subarray(offset, offset + BLOCK);
    if (header.every((b) => b === 0)) break; // end-of-archive zero blocks

    const size = parseOctal(header.subarray(124, 136));
    const type = String.fromCharCode(header[156] || 0x30);
    let name = header.subarray(0, 100).toString("utf8").replace(/\0.*$/, "");
    const prefix = header.subarray(345, 500).toString("utf8").replace(/\0.*$/, "");
    if (prefix) name = `${prefix}/${name}`;

    const dataStart = offset + BLOCK;
    const data = buf.subarray(dataStart, dataStart + size);
    const padded = Math.ceil(size / BLOCK) * BLOCK;

    if (type === "L") longName = data.toString("utf8").replace(/\0.*$/, "");
    else if (type === "K") longLink = data.toString("utf8").replace(/\0.*$/, "");
    else if (type === "x" || type === "g") {
      const p = parsePaxPath(data);
      if (p) paxPath = p;
    } else {
      entries.push({
        name: paxPath ?? longName ?? name,
        size,
        type,
        data: type === "0" || type === "\0" || type === "7" ? Buffer.from(data) : undefined,
        linkname: longLink ?? header.subarray(157, 257).toString("utf8").replace(/\0.*$/, ""),
      });
      longName = undefined;
      longLink = undefined;
      paxPath = undefined;
    }

    offset = dataStart + padded;
  }
  return entries;
}

/**
 * Group a .unitypackage's tar entries into per-asset records.
 * Top-level path segment is the asset GUID.
 */
export function listPackageAssets(input) {
  const entries = readTarEntries(input);
  const assets = new Map();
  for (const e of entries) {
    const [guid, ...rest] = e.name.split("/");
    if (!guid || rest.length === 0) continue;
    const file = rest.join("/");
    if (!assets.has(guid)) assets.set(guid, { guid, files: {} });
    assets.get(guid).files[file] = e;
  }
  const out = [];
  for (const a of assets.values()) {
    const pathname = a.files.pathname?.data?.toString("utf8").replace(/\0+$/, "").trim();
    out.push({
      guid: a.guid,
      pathname: pathname || null,
      hasAsset: Boolean(a.files.asset?.data),
      assetSize: a.files.asset?.size ?? 0,
      hasMeta: Boolean(a.files["asset.meta"]),
      hasPreview: Boolean(a.files["preview.png"]),
    });
  }
  return out.sort((a, b) => (a.pathname ?? a.guid).localeCompare(b.pathname ?? b.guid));
}

/**
 * Extract one asset's payload by GUID.
 * @returns {{pathname:string|null, data:Buffer}|null}
 */
export function extractAsset(input, guid) {
  const entries = readTarEntries(input);
  const prefix = `${guid}/`;
  let pathname = null;
  let payload;
  for (const e of entries) {
    if (!e.name.startsWith(prefix)) continue;
    const file = e.name.slice(prefix.length);
    if (file === "pathname" && e.data) pathname = e.data.toString("utf8").replace(/\0+$/, "").trim();
    if (file === "asset") payload = e.data;
  }
  return payload ? { pathname, data: payload } : null;
}

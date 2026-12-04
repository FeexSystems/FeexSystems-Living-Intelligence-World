/**
 * zip.mjs — minimal ZIP reader (stored + deflate entries).
 *
 * AvatarSDK Move can return animations as a ZIP containing a single .glb
 * (the Unity plugin's ExtractGlb does the same). Only what we need: list
 * entry names and extract the first .glb payload.
 */

import { inflateRawSync } from "node:zlib";

const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;
const LOC_SIG = 0x04034b50;

function findEocd(buf) {
  // EOCD is within the last 64 KiB + 22 bytes (max comment length).
  const min = Math.max(0, buf.length - (22 + 0xffff));
  for (let i = buf.length - 22; i >= min; i -= 1) {
    if (buf.readUInt32LE(i) === EOCD_SIG) return i;
  }
  return -1;
}

/**
 * List ZIP entries: [{name, method, compressedSize, uncompressedSize}].
 */
export function listZipEntries(buf) {
  const eocd = findEocd(buf);
  if (eocd === -1) throw new Error("not a ZIP (no end-of-central-directory)");
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const entries = [];
  for (let i = 0; i < count; i += 1) {
    if (buf.readUInt32LE(off) !== CEN_SIG) break;
    const method = buf.readUInt16LE(off + 10);
    const compSize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    const name = buf.subarray(off + 46, off + 46 + nameLen).toString("utf8");
    entries.push({ name, method, compressedSize: compSize, localOffset: localOff });
    off += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function extractEntry(buf, entry) {
  const off = entry.localOffset;
  if (buf.readUInt32LE(off) !== LOC_SIG) throw new Error(`bad local header for ${entry.name}`);
  const nameLen = buf.readUInt16LE(off + 26);
  const extraLen = buf.readUInt16LE(off + 28);
  const dataStart = off + 30 + nameLen + extraLen;
  const comp = buf.subarray(dataStart, dataStart + entry.compressedSize);
  if (entry.method === 0) return Buffer.from(comp);
  if (entry.method === 8) return inflateRawSync(comp);
  throw new Error(`unsupported ZIP method ${entry.method} for ${entry.name}`);
}

/**
 * Return the first .glb payload inside a ZIP buffer, or null if absent.
 * @returns {Buffer|null}
 */
export function extractGlbFromZip(buf) {
  for (const entry of listZipEntries(buf)) {
    if (!/\.glb$/i.test(entry.name)) continue;
    return extractEntry(buf, entry);
  }
  return null;
}

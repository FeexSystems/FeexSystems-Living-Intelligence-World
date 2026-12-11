/** @vitest-environment node */
import { describe, it, expect, afterEach } from 'vitest';
import { gzipSync } from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import {
  readTarEntries,
  listPackageAssets,
  extractAsset,
} from '../../../../scripts/lib/unitypackage.mjs';
import {
  parseGlbJson,
  inspectGlb,
  compareRigNames,
  validateMoveClip,
} from '../../../../scripts/lib/avatarsdk-move-clip.mjs';
import { listZipEntries, extractGlbFromZip } from '../../../../scripts/lib/zip.mjs';

// ---------- helpers ----------

function tarHeader(name, size, type = '0') {
  const h = Buffer.alloc(512);
  h.write(name, 0, 'utf8');
  h.write('0000644\0', 100);
  h.write('0000000\0', 108);
  h.write('0000000\0', 116);
  h.write(size.toString(8).padStart(11, '0') + '\0', 124);
  h.write('00000000000\0', 136);
  h.write('        ', 148);
  h.write(type, 156);
  h.write('ustar\0', 257);
  h.write('00', 263);
  // checksum: sum of all header bytes with chksum field as spaces
  let sum = 0;
  for (let i = 0; i < 512; i += 1) sum += i >= 148 && i < 156 ? 0x20 : h[i];
  h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
  return h;
}

function tarFile(name, content) {
  const data = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
  const pad = (512 - (data.length % 512)) % 512;
  return Buffer.concat([tarHeader(name, data.length), data, Buffer.alloc(pad)]);
}

function makeUpkg() {
  const guidA = 'a'.repeat(32);
  const guidB = 'b'.repeat(32);
  return gzipSync(Buffer.concat([
    tarFile(`${guidA}/pathname`, 'Assets/Foo/Bar.cs'),
    tarFile(`${guidA}/asset`, 'using UnityEngine;'),
    tarFile(`${guidA}/asset.meta`, 'fileFormatVersion: 2'),
    tarFile(`${guidB}/pathname`, 'Assets/Foo/README.md'),
    tarFile(`${guidB}/asset`, '# hi'),
    Buffer.alloc(1024), // end blocks
  ]));
}

function glbWith(animations, joints) {
  const gltf = {
    asset: { version: '2.0' },
    nodes: joints.map((n) => ({ name: n })),
    skins: joints.length ? [{ joints: joints.map((_, i) => i) }] : [],
    animations: animations.map((name) => ({
      name,
      samplers: [{ input: 0, output: 0 }],
      channels: [{ sampler: 0, target: { node: 0 } }],
    })),
    accessors: [{ max: [5.5] }],
  };
  const json = Buffer.from(JSON.stringify(gltf), 'utf8');
  const pad = (4 - (json.length % 4)) % 4;
  const jsonChunk = Buffer.concat([json, Buffer.alloc(pad, 0x20)]);
  const total = 12 + 8 + jsonChunk.length;
  const out = Buffer.alloc(total);
  out.writeUInt32LE(0x46546c67, 0);
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(total, 8);
  out.writeUInt32LE(jsonChunk.length, 12);
  out.writeUInt32LE(0x4e4f534a, 16);
  jsonChunk.copy(out, 20);
  return out;
}

// ---------- unitypackage ----------

describe('unitypackage reader', () => {
  it('lists assets with pathnames', () => {
    const assets = listPackageAssets(makeUpkg());
    expect(assets).toHaveLength(2);
    expect(assets[0].pathname).toBe('Assets/Foo/Bar.cs');
    expect(assets[0].assetSize).toBe('using UnityEngine;'.length);
    expect(assets[0].hasMeta).toBe(true);
  });

  it('extracts an asset payload by guid', () => {
    const guid = 'a'.repeat(32);
    const got = extractAsset(makeUpkg(), guid);
    expect(got.pathname).toBe('Assets/Foo/Bar.cs');
    expect(got.data.toString()).toBe('using UnityEngine;');
  });

  it('returns null for unknown guid', () => {
    expect(extractAsset(makeUpkg(), 'z'.repeat(32))).toBeNull();
  });
});

// ---------- avatarsdk-move-clip ----------

describe('avatarsdk-move-clip', () => {
  const animGlb = glbWith(['Walk', 'Idle'], ['Hips', 'Spine', 'Head']);
  const charGlb = glbWith([], ['Hips', 'Spine', 'LeftHand', 'RightHand']);

  it('inspects clips, durations and joints', () => {
    const info = inspectGlb(animGlb);
    expect(info.clipNames).toEqual(['Walk', 'Idle']);
    expect(info.durations[0]).toBeCloseTo(5.5);
    expect(info.jointCount).toBe(3);
    expect(info.skinCount).toBe(1);
  });

  it('compares rig joint names', () => {
    const cmp = compareRigNames(animGlb, charGlb);
    expect(cmp.overlap).toBe(2); // Hips, Spine
    expect(cmp.totalTarget).toBe(4);
    expect(cmp.matchRatio).toBeCloseTo(0.5);
    expect(cmp.missingSample).toContain('LeftHand');
  });

  it('validates a good clip GLB', () => {
    const v = validateMoveClip(animGlb);
    expect(v.ok).toBe(true);
    expect(v.errors).toHaveLength(0);
  });

  it('rejects a GLB with no animations', () => {
    const v = validateMoveClip(charGlb);
    expect(v.ok).toBe(false);
    expect(v.errors.join(' ')).toContain('no animations');
  });

  it('rejects non-GLB input', () => {
    const v = validateMoveClip(Buffer.from('not a glb'));
    expect(v.ok).toBe(false);
    expect(v.errors[0]).toContain('invalid GLB');
  });
});

// ---------- ingest-avatarsdk-move-clip CLI ----------

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const INGEST_SCRIPT = path.join(REPO_ROOT, 'scripts/authoring/ingest-avatarsdk-move-clip.mjs');
const INCOMING_DIR = path.join(REPO_ROOT, 'assets/feex-sorl/character/incoming');
const STAGED_FILES: string[] = [];

function runIngest(args: string[]) {
  return spawnSync(process.execPath, [INGEST_SCRIPT, ...args], {
    encoding: 'utf8',
    timeout: 30000,
  });
}

afterEach(() => {
  for (const f of STAGED_FILES.splice(0)) {
    try { rmSync(f, { force: true }); } catch { /* best effort */ }
  }
});

describe('ingest-avatarsdk-move-clip CLI', () => {
  it('prints usage and exits 2 with no input', () => {
    const r = runIngest([]);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('usage: ingest-avatarsdk-move-clip.mjs');
  });

  it('rejects a non-GLB input with exit 1', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'ingest-'));
    const bad = path.join(dir, 'bad.glb');
    writeFileSync(bad, 'not a glb');
    const r = runIngest([bad]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('FAIL:');
    rmSync(dir, { recursive: true, force: true });
  });

  it('dry-run reports clips, joints and rig overlap', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'ingest-'));
    const clip = path.join(dir, 'walk.glb');
    writeFileSync(clip, glbWith(['Walk'], ['Hips', 'Spine', 'Head']));
    const r = runIngest([clip]);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('clips: 1');
    expect(r.stdout).toContain('joints=3');
    expect(r.stdout).toContain('rig overlap');
    expect(r.stdout).toContain('dry-run only');
    rmSync(dir, { recursive: true, force: true });
  });

  it('--install stages GLB + provenance sidecar with sha256, never into public/', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'ingest-'));
    const clip = path.join(dir, 'p03-test-clip.glb');
    const glb = glbWith(['Talk'], ['Hips']);
    writeFileSync(clip, glb);

    const name = 'p03-vitest-clip';
    const r = runIngest([clip, '--name', name, '--install']);
    expect(r.status).toBe(0);

    const dest = path.join(INCOMING_DIR, `${name}.glb`);
    const prov = path.join(INCOMING_DIR, `${name}.provenance.json`);
    STAGED_FILES.push(dest, prov);

    expect(existsSync(dest)).toBe(true);
    expect(existsSync(prov)).toBe(true);
    expect(readFileSync(dest)).toEqual(glb);

    const meta = JSON.parse(readFileSync(prov, 'utf8'));
    expect(meta.sha256).toBe(createHash('sha256').update(glb).digest('hex'));
    expect(meta.clipNames).toEqual(['Talk']);
    expect(meta.sizeBytes).toBe(glb.length);
    expect(meta.note).toContain('NOT in the public manifest');

    rmSync(dir, { recursive: true, force: true });
  });
});

// ---------- zip ----------

describe('zip reader', () => {
  it('extracts the first .glb from a stored-entry zip', () => {
    // Build a minimal zip: local header + data + central dir + eocd.
    const glb = glbWith(['Talk'], ['Hips']);
    const name = Buffer.from('anim.glb', 'utf8');
    const crc = 0; // CRC unused by our reader
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 8); // method stored
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(glb.length, 18);
    local.writeUInt32LE(glb.length, 22);
    local.writeUInt16LE(name.length, 26);
    const localRec = Buffer.concat([local, name, glb]);

    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(0, 10);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(glb.length, 20);
    cen.writeUInt32LE(glb.length, 24);
    cen.writeUInt16LE(name.length, 28);
    cen.writeUInt32LE(0, 42); // local offset
    const cenRec = Buffer.concat([cen, name]);

    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(1, 8);
    eocd.writeUInt16LE(1, 10);
    eocd.writeUInt32LE(cenRec.length, 12);
    eocd.writeUInt32LE(localRec.length, 16);

    const zip = Buffer.concat([localRec, cenRec, eocd]);
    expect(listZipEntries(zip)[0].name).toBe('anim.glb');
    const got = extractGlbFromZip(zip);
    expect(got).not.toBeNull();
    expect(inspectGlb(got).clipNames).toEqual(['Talk']);
  });
});

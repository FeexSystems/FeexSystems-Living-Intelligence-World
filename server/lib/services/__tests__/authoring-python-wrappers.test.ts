/** @vitest-environment node */
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const AUTHORING_DIR = path.join(REPO_ROOT, 'scripts/authoring');

interface WrapperContract {
  file: string;
  /** argv indices (after "--") the script reads, e.g. [0, 1] or [0, 1, 2] + [3:] specs */
  minArgs: number;
  usageNeedle: string;
}

const WRAPPERS: WrapperContract[] = [
  {
    file: 'retarget_avatarsdk_persona.py',
    minArgs: 2, // <in.glb> <out.glb>
    usageNeedle: 'blender -b -P retarget_avatarsdk_persona.py -- <in.glb> <out.glb>',
  },
  {
    file: 'retarget_avatarsdk_clips.py',
    minArgs: 3, // <avatar_contract.glb> <xbot.glb> <out.glb> <srcClip=TrackName> [...]
    usageNeedle: 'blender -b -P retarget_avatarsdk_clips.py --',
  },
  {
    file: 'author_avatarsdk_pose_clips.py',
    minArgs: 1, // <inout.glb>
    usageNeedle: 'blender -b -P author_avatarsdk_pose_clips.py -- <inout.glb>',
  },
];

describe('AvatarSDK Blender wrapper CLI contracts', () => {
  for (const w of WRAPPERS) {
    describe(w.file, () => {
      const src = readFileSync(path.join(AUTHORING_DIR, w.file), 'utf8');

      it('parses args after the "--" separator', () => {
        expect(src).toContain('sys.argv.index("--")');
      });

      it('documents its positional args in the header usage comment', () => {
        expect(src.slice(0, 800)).toContain(w.usageNeedle);
      });

      it(`reads at least argv[0..${w.minArgs - 1}] after "--"`, () => {
        for (let i = 0; i < w.minArgs; i += 1) {
          expect(src).toContain(`argv[${i}]`);
        }
      });
    });
  }
});

describe('AvatarSDK Blender wrapper arg validation (requires blender on PATH)', () => {
  const blender = spawnSync('blender', ['--version'], { encoding: 'utf8', timeout: 15000 });
  const hasBlender = blender.status === 0;

  for (const w of WRAPPERS) {
    it.skipIf(!hasBlender)(`${w.file} exits non-zero when required args are missing`, () => {
      // `blender -b -P <script>` with no "--" args: the script's
      // sys.argv.index("--") / argv[N] access must fail rather than hang.
      const r = spawnSync(
        'blender',
        ['-b', '--python', path.join(AUTHORING_DIR, w.file)],
        { encoding: 'utf8', timeout: 120000 },
      );
      expect(r.status).not.toBe(0);
    }, 130000);
  }
});

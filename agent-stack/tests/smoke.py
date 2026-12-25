#!/usr/bin/env python3
"""agent-stack smoke checks — verifies each stage's contract cheaply.

Run:  python tests/smoke.py [--stage N]
Does NOT require models/services beyond what's installed; stages that
need running satellites are reported as SKIP with the command to run.
"""
import importlib.util
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCRIPTS = ROOT / "scripts"


def has(module: str) -> bool:
    return importlib.util.find_spec(module) is not None


def run(cmd: list[str]) -> tuple[int, str]:
    p = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
    return p.returncode, (p.stdout + p.stderr).strip()


def check(stage: int, name: str, fn) -> bool:
    ok, detail = fn()
    print(f"[{'PASS' if ok else 'FAIL'}] stage {stage} {name}: {detail}")
    return ok


def main() -> int:
    only = None
    if "--stage" in sys.argv:
        only = int(sys.argv[sys.argv.index("--stage") + 1])
    results = []

    def want(n): return only is None or only == n

    if want(1):
        def s1():
            if not has("silero_vad"):
                return False, "pip install 'silero-vad[audio]'"
            code = "from silero_vad import load_silero_vad; load_silero_vad()"
            rc, out = run([sys.executable, "-c", code])
            return rc == 0, out[-200:] or "model loads"
        results.append(check(1, "silero-vad model load", s1))

    if want(4):
        def s4():
            if not has("piper_tts"):
                return False, "pip install piper-tts"
            code = "import piper_tts; print(piper_tts.__version__ if hasattr(piper_tts,'__version__') else 'ok')"
            rc, out = run([sys.executable, "-c", code])
            return rc == 0, out[-200:]
        results.append(check(4, "piper_tts import", s4))

        def s4w():
            if not has("wyoming_piper"):
                return False, "pip install wyoming-piper"
            return True, "wyoming_piper importable"
        results.append(check(4, "wyoming-piper import", s4w))

    if want(2):
        def s2():
            if shutil.which("wyoming-faster-whisper"):
                return True, "satellite binary present"
            return False, "SKIP: install wyoming-faster-whisper and run on :10300"
        results.append(check(2, "stt satellite", s2))

    if want(5):
        def s5():
            if not has("ultralytics"):
                return False, "pip install ultralytics (AGPL — dev only)"
            code = "import ultralytics; print(ultralytics.__version__)"
            rc, out = run([sys.executable, "-c", code])
            return rc == 0, out[-200:]
        results.append(check(5, "ultralytics import", s5))

    if want(6):
        def s6():
            if not has("paddleocr"):
                return False, "pip install paddleocr (+paddlepaddle first)"
            return True, "paddleocr importable"
        results.append(check(6, "paddleocr import", s6))

    if want(7):
        def s7():
            if not has("paddleclas"):
                return False, "pip install paddleclas (+paddlepaddle first)"
            return True, "paddleclas importable"
        results.append(check(7, "paddleclas import", s7))

    if want(3):
        def s3():
            return has("homeassistant"), \
                "homeassistant installed" if has("homeassistant") else \
                "SKIP: full HA optional — REST shortcut needs only HA_URL+HA_TOKEN"
        results.append(check(3, "home-assistant", s3))

    print(f"\n{sum(results)}/{len(results)} checks passed")
    return 0 if all(results) else 1


if __name__ == "__main__":
    raise SystemExit(main())

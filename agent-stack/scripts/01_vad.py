#!/usr/bin/env python3
"""Stage 1 — Voice Activity Detection (silero-vad).

Detects speech segments in a WAV file. This is the endpointing gate in the
voice pipeline: only voiced regions are forwarded to STT.

Usage:
    python scripts/01_vad.py --wav tests/sample.wav
    python scripts/01_vad.py --wav in.wav --threshold 0.5 --json

Deps:  pip install "silero-vad[audio]"
Source: agent-stack/research/silero-vad.md
"""
import argparse
import json
import sys


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--wav", required=True, help="input WAV (8/16 kHz)")
    ap.add_argument("--threshold", type=float, default=0.5)
    ap.add_argument("--min-speech-ms", type=int, default=250)
    ap.add_argument("--min-silence-ms", type=int, default=100)
    ap.add_argument("--json", action="store_true", help="emit JSON segments")
    args = ap.parse_args()

    from silero_vad import get_speech_timestamps, load_silero_vad, read_audio

    model = load_silero_vad()  # bundled JIT model; no downloads
    wav = read_audio(args.wav)
    segments = get_speech_timestamps(
        wav,
        model,
        threshold=args.threshold,
        min_speech_duration_ms=args.min_speech_ms,
        min_silence_duration_ms=args.min_silence_ms,
        return_seconds=True,
    )

    if args.json:
        print(json.dumps({"segments": segments}, indent=2))
    else:
        for s in segments:
            print(f"speech: {s['start']:.3f}s -> {s['end']:.3f}s "
                  f"({s['end'] - s['start']:.3f}s)")
        print(f"# {len(segments)} segment(s)", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

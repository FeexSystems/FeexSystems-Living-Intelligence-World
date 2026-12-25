#!/usr/bin/env python3
"""Stage 4 — Text-to-Speech via piper1-gpl (Python surface).

Synthesizes text to a 16-bit PCM WAV. For the Wyoming-protocol serving
variant used by Home Assistant, run `wyoming-piper` instead (see
configs/wyoming-piper.service and research/wyoming-piper.md).

Usage:
    python scripts/04_tts.py --text "hello world" --voice voices/en_US-lessac-medium.onnx --out out.wav
    python scripts/04_tts.py --text "..." --voice model.onnx --speaker 1 --length-scale 1.1

Deps:  pip install piper-tts
Voice: python3 -m piper_tts.download_voices en_US-lessac-medium
Source: agent-stack/research/piper1-gpl.md
"""
import argparse
import sys
import wave


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--text", required=True)
    ap.add_argument("--voice", required=True, help="path to .onnx voice model")
    ap.add_argument("--out", default="out.wav")
    ap.add_argument("--speaker", type=int, default=None, help="speaker id for multi-speaker voices")
    ap.add_argument("--length-scale", type=float, default=1.0, help="0.5-2.0, >1 slower")
    ap.add_argument("--sentence-silence", type=float, default=0.0, help="seconds between sentences")
    ap.add_argument("--volume", type=float, default=1.0)
    args = ap.parse_args()

    from piper_tts import PiperVoice, SynthesisConfig

    voice = PiperVoice.load(args.voice)  # auto-finds <model>.onnx.json config
    syn = SynthesisConfig(
        speaker_id=args.speaker,
        length_scale=args.length_scale,
        sentence_silence=args.sentence_silence,
        volume=args.volume,
    )
    with wave.open(args.out, "wb") as wav_file:
        voice.synthesize_wav(args.text, wav_file, syn_config=syn)

    print(f"wrote {args.out}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

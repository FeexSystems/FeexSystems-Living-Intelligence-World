#!/usr/bin/env python3
"""End-to-end voice loop smoke test (requires stages 1,2,4 running).

mic/wav -> VAD segments -> STT (wyoming) -> brain text -> TTS (wyoming) -> wav

This is a scaffold: it wires the wyoming client pattern from
snippets/04_wyoming_client.py. STT event names follow the Wyoming ASR
contract (transcribe -> transcript); verify against the chosen STT
satellite's Info in research/home-assistant-core.md §Wyoming protocol.
"""
import argparse
import asyncio
import sys
import wave
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "snippets"))


async def transcribe(stt_uri: str, pcm: bytes, rate: int = 16000) -> str:
    """Wyoming ASR: transcribe event -> transcript event."""
    from wyoming.asr import Transcribe, Transcript
    from wyoming.audio import AudioChunk, AudioStart, AudioStop
    from wyoming.client import AsyncClient
    from wyoming.error import Error

    async with AsyncClient.from_uri(stt_uri) as client:
        await client.write_event(Transcribe(language="en").event())
        await client.write_event(
            AudioStart(rate=rate, width=2, channels=1).event()
        )
        # feed PCM in chunks
        for i in range(0, len(pcm), 4096):
            await client.write_event(
                AudioChunk(
                    rate=rate, width=2, channels=1,
                    audio=pcm[i:i + 4096],
                ).event()
            )
        await client.write_event(AudioStop().event())
        while True:
            event = await client.read_event()
            if Transcript.is_type(event.type):
                return Transcript.from_event(event).text
            if Error.is_type(event.type):
                raise RuntimeError(Error.from_event(event).text)


async def synthesize(tts_uri: str, text: str, out: str) -> None:
    from wyoming.audio import AudioChunk, AudioStart, AudioStop
    from wyoming.client import AsyncClient
    from wyoming.error import Error
    from wyoming.tts import Synthesize

    async with AsyncClient.from_uri(tts_uri) as client:
        await client.write_event(Synthesize(text=text).event())
        with wave.open(out, "wb") as wav:
            wav.setsampwidth(2)
            wav.setnchannels(1)
            while True:
                event = await client.read_event()
                if AudioStart.is_type(event.type):
                    s = AudioStart.from_event(event)
                    wav.setframerate(s.rate)
                    wav.setnchannels(s.channels)
                elif AudioChunk.is_type(event.type):
                    wav.writeframes(AudioChunk.from_event(event).audio)
                elif AudioStop.is_type(event.type):
                    break
                elif Error.is_type(event.type):
                    raise RuntimeError(Error.from_event(event).text)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--in-wav", required=True, help="16kHz mono PCM wav")
    ap.add_argument("--stt", default="tcp://127.0.0.1:10300")
    ap.add_argument("--tts", default="tcp://127.0.0.1:10200")
    ap.add_argument("--brain", default=None,
                    help="optional 'module:fn' brain(text)->str; default=echo")
    ap.add_argument("--out", default="reply.wav")
    args = ap.parse_args()

    with wave.open(args.in_wav, "rb") as w:
        assert w.getsampwidth() == 2 and w.getnchannels() == 1, "need s16le mono"
        pcm = w.readframes(w.getnframes())

    async def run():
        text = await transcribe(args.stt, pcm)
        print(f"STT: {text}")
        if args.brain:
            mod, fn = args.brain.split(":")
            import importlib
            reply = getattr(importlib.import_module(mod), fn)(text)
        else:
            reply = f"You said: {text}"
        print(f"BRAIN: {reply}")
        await synthesize(args.tts, reply, args.out)
        print(f"TTS -> {args.out}")

    asyncio.run(run())
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

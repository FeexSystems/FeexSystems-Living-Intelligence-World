"""Stage 4 snippet — minimal Wyoming-protocol client.

Talks to ANY wyoming satellite (wyoming-piper for TTS, wyoming-faster-whisper
for STT) over TCP. Protocol: length-prefixed JSON events; this mirrors the
message types documented in research/wyoming-piper.md and
research/home-assistant-core.md.

Deps: pip install wyoming          # reference client lib
Verified against: .agent-mining/wyoming-piper + home-assistant/core wyoming client

Usage:
    python snippets/04_wyoming_client.py describe tcp://127.0.0.1:10200
    python snippets/04_wyoming_client.py synthesize tcp://127.0.0.1:10200 "hello"
"""
import asyncio
import sys

from wyoming.client import AsyncClient
from wyoming.piper import Synthesize
from wyoming.info import Describe, Info
from wyoming.audio import AudioChunk, AudioStart, AudioStop
from wyoming.error import Error


async def describe(uri: str) -> None:
    """Ask the satellite what it is (voices for TTS, models for STT)."""
    async with AsyncClient.from_uri(uri) as client:
        await client.write_event(Describe().event())
        while True:
            event = await client.read_event()
            if Info.is_type(event.type):
                info = Info.from_event(event)
                for tts in info.tts:
                    for voice in tts.voices:
                        print(f"voice: {voice.name} ({voice.language})")
                return
            if Error.is_type(event.type):
                print("ERROR:", Error.from_event(event).text)
                return


async def synthesize(uri: str, text: str, out_path: str = "tts.wav") -> None:
    """One-shot TTS: synthesize -> audio-start/chunk*/audio-stop -> WAV."""
    import wave

    async with AsyncClient.from_uri(uri) as client:
        await client.write_event(Synthesize(text=text).event())
        with wave.open(out_path, "wb") as wav:
            wav.setsampwidth(2)
            wav.setnchannels(1)
            while True:
                event = await client.read_event()
                if AudioStart.is_type(event.type):
                    start = AudioStart.from_event(event)
                    wav.setframerate(start.rate)
                    wav.setnchannels(start.channels)
                elif AudioChunk.is_type(event.type):
                    chunk = AudioChunk.from_event(event)
                    wav.writeframes(chunk.audio)
                elif AudioStop.is_type(event.type):
                    break
                elif Error.is_type(event.type):
                    print("ERROR:", Error.from_event(event).text)
                    return
    print(f"wrote {out_path}")


if __name__ == "__main__":
    cmd = sys.argv[1]
    if cmd == "describe":
        asyncio.run(describe(sys.argv[2]))
    elif cmd == "synthesize":
        asyncio.run(synthesize(sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else "hello"))

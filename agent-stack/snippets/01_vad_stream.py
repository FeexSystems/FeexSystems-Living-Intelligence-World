"""Stage 1 snippet — streaming VAD over a live mic/PCM stream.

Adapted from silero-vad's microphone example pattern
(.agent-mining/silero-vad/examples/microphone_and_webRTC_integration/).
The model is STATEFUL: reuse one instance per stream and call
reset_states() between utterances.

Deps: pip install "silero-vad[audio]" sounddevice   # or feed PCM yourself
"""
import numpy as np
import torch
from silero_vad import load_silero_vad

SR = 16000
CHUNK = 512          # 32 ms @ 16 kHz — rigid requirement
THRESHOLD = 0.5
# hysteresis: end-of-speech fires below this once triggered
NEG_THRESHOLD = THRESHOLD - 0.15
MIN_SILENCE_CHUNKS = 32   # ~1 s of silence closes an utterance

model = load_silero_vad()


def frames_from_mic():
    """Yield int16 chunks; replace with sounddevice InputStream callback."""
    import sounddevice as sd
    with sd.InputStream(samplerate=SR, channels=1, dtype="int16",
                        blocksize=CHUNK) as stream:
        while True:
            data, _ = stream.read(CHUNK)
            yield data[:, 0]


def vad_loop():
    speech_buf, silence_run = [], 0
    triggered = False
    for pcm in frames_from_mic():
        chunk = torch.from_numpy(pcm.astype(np.float32) / 32768.0)
        prob = model(chunk, SR).item()
        speech = prob >= (NEG_THRESHOLD if triggered else THRESHOLD)
        if speech:
            triggered = True
            silence_run = 0
            speech_buf.append(pcm)
        elif triggered:
            speech_buf.append(pcm)
            silence_run += 1
            if silence_run >= MIN_SILENCE_CHUNKS:
                utterance = np.concatenate(speech_buf)
                yield utterance          # -> hand to STT satellite
                speech_buf, silence_run, triggered = [], 0, False
                model.reset_states()     # do NOT bleed state across utterances


if __name__ == "__main__":
    for utt in vad_loop():
        print(f"utterance: {len(utt) / SR:.2f}s")

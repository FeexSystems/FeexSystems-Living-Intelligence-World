# BushFeexer — Deepgram STT and TTS scripts

These are standalone server-side CLI examples for the FeexSystems chatbot persona **BushFeexer**. They use the Deepgram models selected in `config/voice/feexsystems-deepgram-agent.settings.json`.

- STT: Flux `flux-general-en`, WebSocket `/v2/listen`, raw mono `linear16` PCM, 48 kHz by default.
- TTS: Flux `flux-ramon-en`, batch REST `POST /v2/speak`, MP3 output.
- Both scripts load `DEEPGRAM_API_KEY` from the process environment (or the project's local `.env` through `dotenv/config`). Never expose this key to browser code or commit it.

## Requirements

- Node.js 22 or newer.
- Existing project dependencies: `ws` and `dotenv`.
- FFmpeg for converting source audio into the raw PCM input expected by the STT example.
- A Deepgram API key with access to the selected Flux models.

## Environment

Add this to an untracked local `.env` file:

```dotenv
DEEPGRAM_API_KEY=your_deepgram_api_key
DEEPGRAM_STT_MODEL=flux-general-en
DEEPGRAM_STT_SAMPLE_RATE=48000
DEEPGRAM_TTS_MODEL=flux-ramon-en
```

Do not paste credentials into chat, source files, or commits.

## Speech-to-Text

Convert an audio file to mono signed 16-bit little-endian PCM at 48 kHz:

```bash
ffmpeg -i input.wav -f s16le -acodec pcm_s16le -ac 1 -ar 48000 input.pcm
```

Run the Flux STT script:

```bash
node scripts/voice/deepgram-stt.mjs input.pcm transcript.txt
```

The script sends approximately 80 ms audio chunks and uses Flux turn information to collect transcripts. Input must be raw PCM, not a WAV file with a header. Supported sample rates are 8, 16, 24, 44.1, and 48 kHz; keep the conversion rate and `DEEPGRAM_STT_SAMPLE_RATE` identical.

## Text-to-Speech

Generate a BushFeexer voice response:

```bash
node scripts/voice/deepgram-tts.mjs "Hello, I'm BushFeexer, the FeexSystems Living Intelligence chatbot." bushfeexer-greeting.mp3
```

Flux TTS batch accepts at most 2,000 characters per request. Split longer responses at sentence boundaries before calling the script.

## Integration boundary

These are CLI reference scripts, not production HTTP routes and not a browser microphone implementation. They do not alter the existing Nova-3 browser STT hook or ElevenLabs TTS proxy. Production integration should happen behind the existing server-side voice boundary, with authentication, tenant authorization, rate limits, request-size limits, cancellation, observability, and client-safe audio streaming. The Deepgram API key must remain server-side.

The TTS script uses the batch REST endpoint for a complete MP3 file. For interactive, low-latency playback and barge-in, use the Flux TTS v2 WebSocket or the configured Deepgram Voice Agent session instead.

## References

- [Flux STT quickstart](https://developers.deepgram.com/docs/flux/quickstart)
- [Flux TTS batch API](https://developers.deepgram.com/reference/speak/v-2/audio/generate)
- [Flux TTS streaming protocol](https://developers.deepgram.com/reference/text-to-speech/speak-flux)

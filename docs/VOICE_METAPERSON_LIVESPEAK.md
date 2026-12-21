# BushFeexer — MetaPerson LiveSpeak integration

## Architecture

MetaPerson LiveSpeak is an avatar presentation surface. It does not own the
BushFeexer conversation, retrieval, reasoning, or canonical ecosystem state.

```text
Microphone → existing STT hook → /api/world-model/navigator
           → World Model + Evidence Fabric → BushFeexer answer
           → Deepgram Flux TTS (server proxy)
           → linear16 PCM / 16 kHz → Float32 PCM / 16 kHz
           → MetaPerson LiveSpeak iframe (lip-sync + playback)
```

The World Model and Evidence Fabric remain authoritative. LiveSpeak receives
only generated audio for visual speech presentation. BushFeexer selects this
adapter only when `VITE_BUSHFEEXER_VOICE_RUNTIME=metaperson-livespeak`.

## Required configuration

Server-side secrets (never use the `VITE_` prefix):

- `METAPERSON_CLIENT_ID`
- `METAPERSON_CLIENT_SECRET`
- `DEEPGRAM_API_KEY`
- `DEEPGRAM_TTS_MODEL=flux-ramon-en` (or another enabled Flux voice)

Client build-time configuration:

- `VITE_BUSHFEEXER_VOICE_RUNTIME=metaperson-livespeak`
- Optional `VITE_BUSHFEEXER_ASR=deepgram` to select the existing live Deepgram Nova-3 microphone path instead of browser Web Speech.
- Optional `VITE_METAPERSON_MODEL_URL`: public GLB URL override, served with
  appropriate CORS headers. By default, the iframe loads the active Feex AvatarSDK
  v2 persona at `/models/feex-sorl/character/feex-character-avatarsdk-v2.glb`.
  The repository verifier confirms its 15 phoneme/viseme morph targets; the
  LiveSpeak-specific compatibility and lip-sync still require browser smoke
  testing. Any replacement GLB must have MetaPerson Creator **Visemes
  blendshapes** enabled.

The server exchanges MetaPerson client credentials for an OAuth access token
at `POST /api/lab/voice/metaperson/token`. The client secret never enters the
browser bundle. The resulting access token is sent to the iframe because that
is the authentication mechanism documented by MetaPerson. The endpoint is
rate-limited and responses are marked `no-store`.

## Audio contract

- Deepgram Flux TTS server proxy:
  `POST /api/lab/voice/metaperson/tts`
- Deepgram response: raw mono signed linear16 PCM, 16,000 Hz, no container.
- Browser bridge converts signed little-endian PCM16 to Float32 samples.
- LiveSpeak `raw_stream`: mono Float32 PCM, 16,000 Hz.
- Audio is transferred in 100 ms chunks; `audio_end` closes each utterance.
- The iframe uses `progressive_playback=1`.

**Current limitation:** this implementation uses Deepgram's batch REST TTS
request. Synthesis completes before the browser starts sending PCM chunks to
LiveSpeak. The iframe can progressively play the chunks it receives, but
this is not token-to-audio streaming from the LLM. A future low-latency gate
should replace the batch proxy with the Deepgram Flux TTS WebSocket transport
and stream binary audio frames through a cancellable server response.

## Runtime behavior

- `client/components/Bushfeexer.tsx` owns the chatbot voice controls, speech
  input, response speech, and the MetaPerson runtime selection.
- `LiveSpeakAvatar.tsx` mounts the iframe only when the BushFeexer MetaPerson
  runtime is selected and the chat is open.
- `metaperson-livespeak-bridge.ts` validates the iframe source/origin in the
  React host component, tracks avatar state, converts PCM, and sends chunks.
- `metaperson-livespeak-runtime.ts` exports the MetaPerson presentation runtime
  for the BushFeexer chat only; it is deliberately not registered as the SORL
  scene runtime.
- The existing `useConversationalSpeech` hook uses its Deepgram Nova-3 stream
  when `VITE_BUSHFEEXER_ASR=deepgram`; otherwise it retains browser Web Speech.
- BushFeexer continues to send user text to `/api/world-model/navigator`;
  Navigator/World Model orchestration is unchanged.
- Runtime failures reject synthesis and use BushFeexer's browser
  `speechSynthesis` fallback.
- Barge-in/stop aborts the active request and reloads the iframe. MetaPerson's
  documented LiveSpeak integration does not define a raw-stream interrupt
  command, so reload is the current hard-stop boundary.
- On iOS, LiveSpeak falls back from progressive to buffered playback. Browser
  autoplay policy may move the avatar to `WaitingForTouch`; the user must tap
  the iframe to enable playback.

## Security and operational boundaries

- Do not commit MetaPerson or Deepgram secrets.
- Do not expose MetaPerson client credentials or the Deepgram API key to client
  code. Only the MetaPerson OAuth access token is sent to its iframe.
- The iframe message listener accepts messages only from
  `https://metaperson.avatarsdk.com` and the exact iframe window.
- Outbound messages use the exact MetaPerson origin, not `*`.
- The custom GLB URL must be public to the iframe or served with correct CORS.
- The endpoints use the existing voice rate limiter. Production deployment
  should also apply the application's authenticated-user/tenant policy where
  the voice surface is access-controlled.
- This adapter does not change STT, Navigator request/response contracts,
  evidence provenance, or canonical World Model data.

## Verification gates

Before enabling this runtime in production:

1. Configure credentials in the deployment secret manager.
2. Confirm the MetaPerson account permits LiveSpeak and the chosen GLB export.
3. Confirm the model URL is reachable from the iframe and has viseme blendshapes.
4. Run token and Deepgram TTS API smoke tests in a non-production environment.
5. Verify iframe authentication, model load, audio playback, lip-sync, autoplay
   recovery, stop, barge-in, and fallback in Chrome, Safari, and iOS Safari.
6. Run repository typecheck, unit tests, build, and the voice smoke matrix.
7. Enable `VITE_BUSHFEEXER_VOICE_RUNTIME=metaperson-livespeak` only after those gates pass.

## Official references

- [MetaPerson LiveSpeak integration](https://docs.metaperson.avatarsdk.com/livespeak/integration/)
- [Deepgram Flux TTS batch API](https://developers.deepgram.com/reference/speak/v-2/audio/generate)
- [Deepgram Flux TTS streaming protocol](https://developers.deepgram.com/reference/text-to-speech/speak-flux)

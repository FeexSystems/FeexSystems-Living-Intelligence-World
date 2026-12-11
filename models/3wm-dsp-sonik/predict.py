"""
3wm-dsp-sonik — Sovereign Audio DSP predictor (Cog).

Child world: spatial-audio signal analysis for the 3WM scene engine.
Exposes a standardized OpenAPI HTTP endpoint via `cog predict`.

SCAFFOLD STATUS: weights are pending. `setup()` loads a checkpoint when
`SONIK_CHECKPOINT` points at a trained .pt artifact; until then predict()
falls back to a deterministic numpy DSP feature extractor so the endpoint
contract is verifiable end-to-end. Swap `_heuristic_features` for the model
forward pass once the checkpoint lands — the I/O contract does not change.
"""

import os
from pathlib import Path

import numpy as np
from cog import BasePredictor, Input
from pydantic import BaseModel
from scipy.io import wavfile


class SonicFeatures(BaseModel):
    """OpenAPI output schema for one audio analysis pass."""

    duration_seconds: float
    sample_rate: int
    rms_energy: float
    spectral_centroid_hz: float
    zero_crossing_rate: float
    peak_amplitude: float
    model_version: str = "sonik-dsp-scaffold-0.1"


class Predictor(BasePredictor):
    def setup(self) -> None:
        """Load the trained checkpoint when present; else stay heuristic."""
        self.checkpoint = os.environ.get("SONIK_CHECKPOINT")
        self.model = None
        if self.checkpoint and Path(self.checkpoint).exists():
            import torch  # noqa: delayed — only needed with real weights

            self.model = torch.jit.load(self.checkpoint, map_location="cpu")
            if torch.cuda.is_available():
                self.model = self.model.cuda()

    def _heuristic_features(self, samples: np.ndarray, sample_rate: int) -> SonicFeatures:
        """Deterministic DSP fallback — replace with model inference later."""
        mono = samples.astype(np.float64)
        if mono.ndim > 1:
            mono = mono.mean(axis=1)
        peak = float(np.max(np.abs(mono))) if mono.size else 0.0
        rms = float(np.sqrt(np.mean(mono**2))) if mono.size else 0.0
        zcr = (
            float(np.mean(np.abs(np.diff(np.signbit(mono)))))
            if mono.size > 1
            else 0.0
        )
        if mono.size > 1 and rms > 0:
            spectrum = np.abs(np.fft.rfft(mono - mono.mean()))
            freqs = np.fft.rfftfreq(mono.size, d=1.0 / sample_rate)
            centroid = float(np.sum(freqs * spectrum) / np.sum(spectrum))
        else:
            centroid = 0.0
        return SonicFeatures(
            duration_seconds=mono.size / sample_rate if sample_rate else 0.0,
            sample_rate=sample_rate,
            rms_energy=rms,
            spectral_centroid_hz=centroid,
            zero_crossing_rate=zcr,
            peak_amplitude=peak,
        )

    def predict(
        self,
        audio: Path = Input(description="WAV audio file to analyze"),
    ) -> SonicFeatures:
        sample_rate, samples = wavfile.read(str(audio))
        return self._heuristic_features(samples, int(sample_rate))

"""
farmplug-ai — Agricultural IoT yield/health predictor (Cog).

Child world: edge inference over farm sensor telemetry. Exposes a
standardized OpenAPI HTTP endpoint via `cog predict`.

SCAFFOLD STATUS: model artifact pending. `setup()` loads a joblib pipeline
when `FARMPLUG_MODEL` points at a trained estimator; until then predict()
returns a deterministic heuristic score so the endpoint contract is
verifiable end-to-end. Swap `_heuristic` for `self.model.predict_proba`
once the artifact lands — the I/O contract does not change.
"""

import json
import os
from pathlib import Path

from cog import BasePredictor, Input
from pydantic import BaseModel


class FarmReading(BaseModel):
    """Single sensor observation (soil moisture %, canopy temp C, etc.)."""

    soil_moisture_pct: float
    canopy_temp_c: float
    humidity_pct: float
    rainfall_mm_24h: float
    ndvi: float | None = None


class FarmPrediction(BaseModel):
    """OpenAPI output schema for one inference pass."""

    health_score: float
    stress_level: str
    irrigation_recommended: bool
    confidence: float
    model_version: str = "farmplug-scaffold-0.1"


REQUIRED_FIELDS = ("soil_moisture_pct", "canopy_temp_c", "humidity_pct", "rainfall_mm_24h")


class Predictor(BasePredictor):
    def setup(self) -> None:
        """Load the trained pipeline when present; else stay heuristic."""
        self.model_path = os.environ.get("FARMPLUG_MODEL")
        self.model = None
        if self.model_path and Path(self.model_path).exists():
            import joblib  # noqa: delayed — only needed with real weights

            self.model = joblib.load(self.model_path)

    def _heuristic(self, r: FarmReading) -> FarmPrediction:
        """Deterministic stress heuristic — replace with model inference."""
        # Moisture below 30% or high canopy temp drives stress.
        moisture_stress = max(0.0, (30.0 - r.soil_moisture_pct) / 30.0)
        heat_stress = max(0.0, (r.canopy_temp_c - 30.0) / 15.0)
        score = max(0.0, min(1.0, 1.0 - 0.5 * moisture_stress - 0.3 * heat_stress))
        return FarmPrediction(
            health_score=round(score, 4),
            stress_level="high" if score < 0.5 else ("moderate" if score < 0.8 else "low"),
            irrigation_recommended=r.soil_moisture_pct < 30.0 and r.rainfall_mm_24h < 5.0,
            confidence=0.4,
        )

    def predict(
        self,
        readings: str = Input(
            description="JSON array of FarmReading objects (one per zone/sensor)"
        ),
    ) -> FarmPrediction:
        parsed = json.loads(readings)
        if not isinstance(parsed, list) or not parsed:
            raise ValueError("readings must be a non-empty JSON array")
        # Aggregate zones by mean — per-zone predictions land with the model.
        agg = {k: float(sum(row[k] for row in parsed) / len(parsed)) for k in REQUIRED_FIELDS}
        reading = FarmReading(
            soil_moisture_pct=agg["soil_moisture_pct"],
            canopy_temp_c=agg["canopy_temp_c"],
            humidity_pct=agg["humidity_pct"],
            rainfall_mm_24h=agg["rainfall_mm_24h"],
            ndvi=parsed[0].get("ndvi") if parsed else None,
        )
        return self._heuristic(reading)

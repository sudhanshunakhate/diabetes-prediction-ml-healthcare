from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import joblib
import numpy as np

ROOT = Path(__file__).resolve().parents[3]
MODEL_PATH = ROOT / "backend" / "models" / "diabetes_model.joblib"
META_PATH = ROOT / "backend" / "models" / "model_meta.json"


class DiabetesPredictor:
    def __init__(self) -> None:
        self._artifact: dict[str, Any] | None = None
        self._meta: dict[str, Any] | None = None

    def load(self) -> None:
        if not MODEL_PATH.exists():
            raise FileNotFoundError(
                f"Model not found at {MODEL_PATH}. Run: python backend/app/ml/train_model.py"
            )
        self._artifact = joblib.load(MODEL_PATH)
        if META_PATH.exists():
            self._meta = json.loads(META_PATH.read_text(encoding="utf-8"))
        else:
            self._meta = {
                "selected_model": self._artifact.get("model_name", "unknown"),
                "feature_names": self._artifact["feature_names"],
            }

    @property
    def ready(self) -> bool:
        return self._artifact is not None

    @property
    def feature_names(self) -> list[str]:
        if not self._artifact:
            return []
        return list(self._artifact["feature_names"])

    @property
    def meta(self) -> dict[str, Any]:
        return self._meta or {}

    def predict_proba_row(self, features: dict[str, float]) -> tuple[float, np.ndarray]:
        if not self._artifact:
            raise RuntimeError("Model not loaded")
        names = self._artifact["feature_names"]
        X = np.array([[float(features[n]) for n in names]], dtype=np.float64)
        pipe = self._artifact["pipeline"]
        proba = float(pipe.predict_proba(X)[0, 1])
        return proba, X

    def feature_contributions(self, X: np.ndarray) -> list[dict[str, Any]]:
        """Approximate direction of influence via scaled feature deltas vs training median (lightweight)."""
        if not self._artifact:
            return []
        pipe = self._artifact["pipeline"]
        scaler = pipe.named_steps["scaler"]
        clf = pipe.named_steps["clf"]
        names = self._artifact["feature_names"]
        Xs = scaler.transform(X)[0]

        contributions: list[dict[str, Any]] = []
        if hasattr(clf, "feature_importances_"):
            for i, name in enumerate(names):
                contributions.append(
                    {
                        "feature": name,
                        "importance": float(clf.feature_importances_[i]),
                        "scaled_value": float(Xs[i]),
                    }
                )
            contributions.sort(key=lambda x: x["importance"], reverse=True)
        else:
            coef = getattr(clf, "coef_", None)
            if coef is not None:
                c = coef.ravel()
                for i, name in enumerate(names):
                    contributions.append(
                        {
                            "feature": name,
                            "importance": float(abs(c[i])),
                            "direction": "increases_risk" if c[i] > 0 else "decreases_risk",
                            "scaled_value": float(Xs[i]),
                        }
                    )
                contributions.sort(key=lambda x: x["importance"], reverse=True)
        return contributions


_predictor: DiabetesPredictor | None = None


def get_predictor() -> DiabetesPredictor:
    global _predictor
    if _predictor is None:
        _predictor = DiabetesPredictor()
        _predictor.load()
    return _predictor

"""
Train diabetes classifier on merged PIMA-style data from multiple sources
(UCI / public GitHub mirrors + optional local Kaggle CSVs + optional kagglehub).

Run from project root:
  python backend/app/ml/train_model.py
"""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path

import joblib
import pandas as pd
from sklearn.ensemble import (
    GradientBoostingClassifier,
    HistGradientBoostingClassifier,
    RandomForestClassifier,
)
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, classification_report, roc_auc_score
from sklearn.model_selection import train_test_split
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

from backend.app.ml.data_sources import (
    DEFAULT_KAGGLE_DATASETS,
    _kagglehub_env_mode,
    load_kagglehub_sources,
    load_local_extra_csvs,
    load_url_sources,
    merge_training_frames,
)

ROOT = Path(__file__).resolve().parents[3]
DATA_DIR = ROOT / "backend" / "data"
MODEL_DIR = ROOT / "backend" / "models"


def preprocess(df: pd.DataFrame) -> pd.DataFrame:
    df = df.copy()
    zero_cols = ["Glucose", "BloodPressure", "SkinThickness", "Insulin", "BMI"]
    for c in zero_cols:
        mask = df[c] == 0
        median = df.loc[~mask, c].median()
        if pd.isna(median):
            median = df[c].median()
        df.loc[mask, c] = median
    return df


def build_candidates() -> dict[str, Pipeline]:
    return {
        "random_forest": Pipeline(
            [
                ("scaler", StandardScaler()),
                (
                    "clf",
                    RandomForestClassifier(
                        n_estimators=400,
                        max_depth=12,
                        min_samples_leaf=2,
                        random_state=42,
                        class_weight="balanced",
                        n_jobs=-1,
                    ),
                ),
            ]
        ),
        "hist_gradient_boosting": Pipeline(
            [
                ("scaler", StandardScaler()),
                (
                    "clf",
                    HistGradientBoostingClassifier(
                        max_depth=10,
                        max_iter=300,
                        learning_rate=0.05,
                        min_samples_leaf=8,
                        l2_regularization=0.1,
                        random_state=42,
                    ),
                ),
            ]
        ),
        "gradient_boosting": Pipeline(
            [
                ("scaler", StandardScaler()),
                (
                    "clf",
                    GradientBoostingClassifier(
                        n_estimators=200,
                        max_depth=5,
                        learning_rate=0.08,
                        min_samples_leaf=4,
                        random_state=42,
                    ),
                ),
            ]
        ),
        "logistic_regression": Pipeline(
            [
                ("scaler", StandardScaler()),
                (
                    "clf",
                    LogisticRegression(
                        max_iter=2500,
                        class_weight="balanced",
                        random_state=42,
                    ),
                ),
            ]
        ),
    }


def load_all_frames() -> tuple[list[pd.DataFrame], dict]:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    frames: list[pd.DataFrame] = []
    info: dict = {
        "kagglehub_mode": _kagglehub_env_mode(),
        "kagglehub_datasets_env": os.environ.get("KAGGLEHUB_DATASETS", DEFAULT_KAGGLE_DATASETS),
        "local_csv": [],
    }

    frames.extend(load_url_sources())
    local = load_local_extra_csvs()
    frames.extend(local)
    info["local_csv"] = [str(f.attrs.get("source", "")) for f in local]

    kh = load_kagglehub_sources()
    info["kagglehub_frames_loaded"] = len(kh)
    frames.extend(kh)

    if not frames:
        print(
            "[train] No remote data; trying saved merge at backend/data/diabetes_merged.csv",
            file=sys.stderr,
        )
        merged_path = DATA_DIR / "diabetes_merged.csv"
        if merged_path.exists():
            df = pd.read_csv(merged_path)
            from backend.app.ml.data_sources import normalize_diabetes_frame

            norm = normalize_diabetes_frame(df, "diabetes_merged.csv")
            if norm is not None:
                frames.append(norm)

    return frames, info


def train() -> dict:
    frames, load_info = load_all_frames()
    merged, merge_meta = merge_training_frames(frames)
    merged.to_csv(DATA_DIR / "diabetes_merged.csv", index=False)

    df = preprocess(merged)
    X = df.drop(columns=["Outcome"])
    y = df["Outcome"]
    X_train, X_test, y_train, y_test = train_test_split(
        X, y, test_size=0.2, random_state=42, stratify=y
    )

    candidates = build_candidates()
    best_name = None
    best_auc = -1.0
    best_pipe = None
    metrics: dict = {}

    for name, pipe in candidates.items():
        pipe.fit(X_train, y_train)
        proba = pipe.predict_proba(X_test)[:, 1]
        pred = (proba >= 0.5).astype(int)
        acc = accuracy_score(y_test, pred)
        try:
            auc = roc_auc_score(y_test, proba)
        except ValueError:
            auc = 0.0
        metrics[name] = {
            "accuracy": float(acc),
            "roc_auc": float(auc),
            "report": classification_report(y_test, pred, output_dict=True),
        }
        if auc > best_auc:
            best_auc = auc
            best_name = name
            best_pipe = pipe

    assert best_pipe is not None
    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    artifact = {
        "pipeline": best_pipe,
        "feature_names": list(X.columns),
        "model_name": best_name,
    }
    joblib.dump(artifact, MODEL_DIR / "diabetes_model.joblib")

    meta = {
        "selected_model": best_name,
        "metrics": metrics,
        "feature_names": list(X.columns),
        "n_samples": int(len(df)),
        "training": {
            "description": "Merged PIMA-schema data from multiple URLs, optional local/Kaggle CSVs, optional kagglehub.",
            "merge": merge_meta,
            "load": load_info,
        },
    }
    with open(MODEL_DIR / "model_meta.json", "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2)

    print(json.dumps(meta, indent=2))
    return meta


if __name__ == "__main__":
    train()

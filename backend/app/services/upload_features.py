"""Parse CSV or JSON uploads into PIMA-style feature dicts."""
from __future__ import annotations

import io
import json
import re
from typing import Any

import pandas as pd

FEATURE_ORDER = [
    "Pregnancies",
    "Glucose",
    "BloodPressure",
    "SkinThickness",
    "Insulin",
    "BMI",
    "DiabetesPedigreeFunction",
    "Age",
]

HEADER_ALIASES: dict[str, str] = {
    "pregnancies": "Pregnancies",
    "glucose": "Glucose",
    "glucose_level": "Glucose",
    "glucose_mg_dl": "Glucose",
    "blood_pressure": "BloodPressure",
    "bloodpressure": "BloodPressure",
    "bp": "BloodPressure",
    "skin_thickness": "SkinThickness",
    "skinthickness": "SkinThickness",
    "triceps_skin_fold": "SkinThickness",
    "insulin": "Insulin",
    "insulin_level": "Insulin",
    "2h_serum_insulin": "Insulin",
    "bmi": "BMI",
    "body_mass_index": "BMI",
    "diabetes_pedigree_function": "DiabetesPedigreeFunction",
    "diabetespedigreefunction": "DiabetesPedigreeFunction",
    "pedigree": "DiabetesPedigreeFunction",
    "dpf": "DiabetesPedigreeFunction",
    "diabetes_pedigree": "DiabetesPedigreeFunction",
    "age": "Age",
    "age_years": "Age",
    "outcome": "_ignore",
}


def _normalize_header(name: str) -> str:
    s = str(name).strip().lower()
    s = re.sub(r"[\s\-/]+", "_", s)
    s = re.sub(r"[^a-z0-9_]", "", s)
    return s


def _build_colmap_from_keys(keys: list[str]) -> dict[str, str]:
    mapping: dict[str, str] = {}
    for raw in keys:
        key = _normalize_header(raw)
        if key in HEADER_ALIASES:
            t = HEADER_ALIASES[key]
            if t != "_ignore":
                mapping[str(raw)] = t
        else:
            for f in FEATURE_ORDER:
                if f.lower() == key:
                    mapping[str(raw)] = f
                    break
    return mapping


def _row_to_features(row: dict[str, Any], source_cols: dict[str, str]) -> dict[str, float]:
    out: dict[str, float] = {}
    for raw_key, val in row.items():
        if str(raw_key) not in source_cols:
            continue
        canon = source_cols[str(raw_key)]
        if canon == "_ignore":
            continue
        if pd.isna(val):
            raise ValueError(f"Missing value for '{raw_key}'")
        out[canon] = float(val)
    return out


def _features_from_row_dict(row: dict[str, Any]) -> dict[str, float]:
    colmap = _build_colmap_from_keys(list(row.keys()))
    feats = _row_to_features(row, colmap)
    need = set(FEATURE_ORDER)
    have = set(feats.keys())
    if have != need:
        missing = list(need - have)
        raise ValueError(
            f"Incomplete data. Missing fields: {missing}. "
            f"Required columns/keys: {FEATURE_ORDER}."
        )
    return feats


def parse_upload_bytes(data: bytes, filename: str) -> tuple[dict[str, float], dict[str, Any]]:
    name = (filename or "").lower()
    meta: dict[str, Any] = {"filename": filename or "upload", "format": None, "row_index": 0}

    is_json = name.endswith(".json") or (data[:1] in (b"{", b"[") and not name.endswith(".csv"))

    if is_json:
        meta["format"] = "json"
        try:
            parsed = json.loads(data.decode("utf-8-sig"))
        except (UnicodeDecodeError, json.JSONDecodeError) as e:
            raise ValueError("Invalid JSON. Use UTF-8 and a single object or array of one object.") from e
        if isinstance(parsed, list):
            if not parsed:
                raise ValueError("JSON array is empty.")
            parsed = parsed[0]
        if not isinstance(parsed, dict):
            raise ValueError("JSON root must be an object (or array containing one object).")
        feats = _features_from_row_dict(parsed)
        return feats, meta

    meta["format"] = "csv"
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError as e:
        raise ValueError("CSV must be UTF-8 encoded.") from e
    df = pd.read_csv(io.StringIO(text))
    if df.empty:
        raise ValueError("CSV has no data rows.")
    meta["rows_in_file"] = len(df)
    if len(df) > 1:
        meta["note"] = f"File has {len(df)} rows; only the first data row was used for prediction."

    row = df.iloc[0].to_dict()
    feats = _features_from_row_dict(row)
    return feats, meta

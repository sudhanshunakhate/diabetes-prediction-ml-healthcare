"""
Load and harmonize diabetes classification CSVs from multiple sources (PIMA mirrors,
optional Kaggle Hub downloads). All must map to the same eight features + Outcome.
"""
from __future__ import annotations

import io
import os
import sys
from pathlib import Path
from typing import Any
from urllib.request import urlopen

import pandas as pd

ROOT = Path(__file__).resolve().parents[3]
DATA_DIR = ROOT / "backend" / "data"

FEATURES = [
    "Pregnancies",
    "Glucose",
    "BloodPressure",
    "SkinThickness",
    "Insulin",
    "BMI",
    "DiabetesPedigreeFunction",
    "Age",
]
TARGET = "Outcome"

# Normalized header -> canonical name
HEADER_MAP: dict[str, str] = {
    "pregnancies": "Pregnancies",
    "preg": "Pregnancies",
    "glucose": "Glucose",
    "bloodpressure": "BloodPressure",
    "blood_pressure": "BloodPressure",
    "bp": "BloodPressure",
    "skinthickness": "SkinThickness",
    "skin_thickness": "SkinThickness",
    "insulin": "Insulin",
    "bmi": "BMI",
    "diabetespedigreefunction": "DiabetesPedigreeFunction",
    "diabetes_pedigree_function": "DiabetesPedigreeFunction",
    "pedigree": "DiabetesPedigreeFunction",
    "dpf": "DiabetesPedigreeFunction",
    "age": "Age",
    "outcome": "Outcome",
    "diabetes": "Outcome",
    "class": "Outcome",
    "label": "Outcome",
    "target": "Outcome",
}


def _norm_header(h: str) -> str:
    s = str(h).strip().lower().replace(" ", "_").replace("-", "_")
    while "__" in s:
        s = s.replace("__", "_")
    return s


def normalize_diabetes_frame(df: pd.DataFrame, source_name: str) -> pd.DataFrame | None:
    """Rename columns to canonical PIMA-style names; return None if unusable."""
    if df is None or df.empty:
        return None
    rename: dict[str, str] = {}
    for c in df.columns:
        key = _norm_header(c)
        if key in HEADER_MAP:
            rename[c] = HEADER_MAP[key]
        elif key in {x.lower() for x in FEATURES}:
            for f in FEATURES:
                if f.lower() == key:
                    rename[c] = f
                    break
    df = df.rename(columns=rename)

    missing = [f for f in FEATURES + [TARGET] if f not in df.columns]
    if TARGET in missing:
        return None
    missing_feats = [f for f in FEATURES if f not in df.columns]
    if missing_feats:
        # Kaggle variants sometimes omit Pregnancies (assume 0 for screening cohorts)
        if missing_feats == ["Pregnancies"]:
            df = df.copy()
            df["Pregnancies"] = 0.0
        else:
            return None

    out = df[[c for c in FEATURES + [TARGET] if c in df.columns]].copy()
    # Outcome: allow 0/1, bool, or string
    t = out[TARGET]
    if t.dtype == bool:
        out[TARGET] = t.astype(int)
    else:
        tnum = pd.to_numeric(t, errors="coerce")
        if tnum.notna().mean() < 0.5:
            out[TARGET] = t.map(lambda x: 1 if str(x).strip().lower() in ("1", "true", "yes", "pos", "diabetic") else 0)
        else:
            out[TARGET] = tnum
    for c in FEATURES:
        out[c] = pd.to_numeric(out[c], errors="coerce")
    out = out.dropna(subset=[TARGET])
    out = out.dropna(subset=FEATURES, how="any")
    if len(out) < 50:
        return None
    out[TARGET] = out[TARGET].astype(int).clip(0, 1)
    out.attrs["source"] = source_name
    return out


def _fetch_url_csv(url: str, header: int | None, names: list[str] | None = None) -> pd.DataFrame:
    with urlopen(url, timeout=60) as resp:
        raw = resp.read()
    bio = io.BytesIO(raw)
    if names is not None:
        return pd.read_csv(bio, header=None, names=names)
    return pd.read_csv(bio, header=header)


def load_url_sources() -> list[pd.DataFrame]:
    """Public mirrors (PIMA / Kaggle-style exports with identical schema)."""
    frames: list[pd.DataFrame] = []
    specs: list[tuple[str, str, Any]] = [
        (
            "pima_jbrownlee",
            "https://raw.githubusercontent.com/jbrownlee/Datasets/master/pima-indians-diabetes.data.csv",
            {"header": None, "names": FEATURES + [TARGET]},
        ),
        (
            "pima_csv_github",
            "https://raw.githubusercontent.com/npradaschnor/Pima-Indians-Diabetes-Dataset/master/diabetes.csv",
            {"header": 0},
        ),
        (
            "pima_plotly_mirror",
            "https://raw.githubusercontent.com/plotly/datasets/master/diabetes.csv",
            {"header": 0},
        ),
    ]
    for name, url, kw in specs:
        try:
            if kw.get("names"):
                df = _fetch_url_csv(url, header=None, names=kw["names"])
            else:
                df = _fetch_url_csv(url, header=0)
            norm = normalize_diabetes_frame(df, name)
            if norm is not None:
                frames.append(norm)
        except Exception as e:
            print(f"[data] URL {name} skipped: {e}", file=sys.stderr)
    return frames


def load_local_extra_csvs() -> list[pd.DataFrame]:
    """User-provided files: backend/data/kaggle*.csv, extra*.csv, custom*.csv"""
    frames: list[pd.DataFrame] = []
    if not DATA_DIR.is_dir():
        return frames
    patterns = ("kaggle*.csv", "extra*.csv", "custom*.csv", "diabetes_kaggle*.csv")
    seen: set[Path] = set()
    for pat in patterns:
        for path in DATA_DIR.glob(pat):
            if path in seen or path.name == "diabetes_merged.csv":
                continue
            seen.add(path)
            try:
                df = pd.read_csv(path)
                norm = normalize_diabetes_frame(df, f"local:{path.name}")
                if norm is not None:
                    frames.append(norm)
            except Exception as e:
                print(f"[data] Local {path.name} skipped: {e}", file=sys.stderr)
    return frames


def _kaggle_api_configured() -> bool:
    """True if Kaggle CLI/API credentials are present (not a guarantee downloads succeed)."""
    if (Path.home() / ".kaggle" / "kaggle.json").is_file():
        return True
    u = os.environ.get("KAGGLE_USERNAME", "").strip()
    k = os.environ.get("KAGGLE_KEY", "").strip()
    return bool(u and k)


def _kagglehub_env_mode() -> str:
    """
    off  — never call Kaggle Hub
    on   — always try (warn if no credentials)
    auto — try only when ~/.kaggle/kaggle.json (or env keys) exists (default when unset)
    """
    flag = os.environ.get("USE_KAGGLEHUB", "").strip().lower()
    if flag in ("0", "false", "no", "off"):
        return "off"
    if flag in ("1", "true", "yes", "on"):
        return "on"
    return "auto"


DEFAULT_KAGGLE_DATASETS = "mathchi/diabetes-data-set"


def load_kagglehub_sources() -> list[pd.DataFrame]:
    """
    Downloads PIMA-style diabetes CSVs from Kaggle via kagglehub.

    **Default behavior (USE_KAGGLEHUB unset):** *auto* — always attempts to download
    `mathchi/diabetes-data-set` (override with `KAGGLEHUB_DATASETS`). Many public
    datasets work via kagglehub without `kaggle.json`; gated datasets need credentials
    and accepting terms on kaggle.com.

    **USE_KAGGLEHUB=1** — same, with an extra notice if `kaggle.json` is missing.

    **USE_KAGGLEHUB=0** — never call Hub.

    403 errors usually mean: open the dataset on kaggle.com once and accept terms.
    """
    frames: list[pd.DataFrame] = []
    mode = _kagglehub_env_mode()
    if mode == "off":
        return frames

    if mode == "on" and not _kaggle_api_configured():
        print(
            "[data] KaggleHub: USE_KAGGLEHUB=1 but no ~/.kaggle/kaggle.json — still trying (some public datasets work without auth).",
            file=sys.stderr,
        )

    try:
        import kagglehub  # type: ignore
    except ImportError:
        print("[data] KaggleHub: pip install kagglehub", file=sys.stderr)
        return frames

    raw = os.environ.get("KAGGLEHUB_DATASETS", DEFAULT_KAGGLE_DATASETS).strip()
    slugs = [s.strip() for s in raw.split(",") if s.strip()]
    forbidden: list[str] = []
    other_errors: list[str] = []

    for slug in slugs:
        loaded_slug = False
        try:
            print(f"[data] KaggleHub: downloading {slug}...", file=sys.stderr)
            root = Path(str(kagglehub.dataset_download(slug)))
            for csv in sorted(root.rglob("*.csv")):
                if "example" in csv.name.lower() or "sample_submission" in csv.name.lower():
                    continue
                try:
                    df = pd.read_csv(csv)
                    norm = normalize_diabetes_frame(df, f"kagglehub:{slug}")
                    if norm is not None and len(norm) >= 50:
                        frames.append(norm)
                        print(
                            f"[data] KaggleHub: using {csv.name} from {slug} ({len(norm)} rows).",
                            file=sys.stderr,
                        )
                        loaded_slug = True
                        break
                except Exception:
                    continue
            if not loaded_slug:
                other_errors.append(f"{slug}: no PIMA-schema CSV found after download")
        except Exception as e:
            msg = str(e).strip().split("\n")[0]
            if "403" in msg or "permission" in msg.lower():
                forbidden.append(slug)
            else:
                other_errors.append(f"{slug}: {msg}")

    if forbidden:
        print(
            "[data] KaggleHub 403 for: "
            + ", ".join(forbidden)
            + " — open each URL on kaggle.com, accept dataset rules, then retry. "
            "Fallback: save the CSV as backend/data/kaggle_diabetes.csv",
            file=sys.stderr,
        )

    for line in other_errors:
        print(f"[data] KaggleHub: {line}", file=sys.stderr)

    return frames


def merge_training_frames(frames: list[pd.DataFrame]) -> tuple[pd.DataFrame, dict[str, Any]]:
    if not frames:
        raise RuntimeError("No training frames loaded. Check network or place CSVs in backend/data/.")

    full = pd.concat(frames, ignore_index=True)
    before = len(full)
    full = full.drop_duplicates(subset=FEATURES + [TARGET], keep="first")
    after = len(full)

    sources_counts: dict[str, int] = {}
    for f in frames:
        src = str(f.attrs.get("source", "unknown"))
        sources_counts[src] = sources_counts.get(src, 0) + len(f)

    meta = {
        "n_sources_loaded": len(frames),
        "rows_before_dedup": int(before),
        "rows_after_dedup": int(after),
        "rows_dropped_duplicate": int(before - after),
        "per_source_rows": sources_counts,
    }
    return full, meta

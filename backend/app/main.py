from __future__ import annotations

import re
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from typing import Literal

from pydantic import BaseModel, Field, ValidationError

from backend.app.ml.predict import DiabetesPredictor, get_predictor
from backend.app.services.ai_advisor import enrich_with_ai
from backend.app.services.upload_features import parse_upload_bytes

ROOT = Path(__file__).resolve().parents[2]
STATIC_DIR = ROOT / "static"
MODEL_DIR = ROOT / "backend" / "models"


class HealthFeatures(BaseModel):
    Pregnancies: float = Field(ge=0, le=20)
    Glucose: float = Field(ge=0, le=300)
    BloodPressure: float = Field(ge=0, le=200)
    SkinThickness: float = Field(ge=0, le=100)
    Insulin: float = Field(ge=0, le=900)
    BMI: float = Field(ge=10, le=70)
    DiabetesPedigreeFunction: float = Field(ge=0.0, le=3.0)
    Age: float = Field(ge=1, le=120)


class PatientProfile(BaseModel):
    """Context for recommendations only — not used by the ML model."""

    mode: Literal["first_time", "living_with_diabetes"] = "first_time"
    # First-time / screening (no prior diabetes diagnosis)
    family_diabetes: bool | None = None
    symptoms_thirst_urination: bool | None = None
    symptoms_weight_loss: bool | None = None
    symptoms_tingling_or_blur: bool | None = None
    weekly_activity: Literal["unknown", "sedentary", "light", "moderate", "active"] | None = None
    told_prediabetes_before: bool | None = None
    has_home_glucose_meter: bool | None = None
    # Already diagnosed — current situation
    years_since_diagnosis: float | None = Field(None, ge=0, le=60)
    diabetes_type: Literal["type1", "type2", "gestational_other", "unsure"] | None = None
    takes_insulin: bool | None = None
    takes_oral_medication: bool | None = None
    last_hba1c_percent: float | None = Field(None, ge=4.0, le=15.0)
    frequent_low_glucose_lately: bool | None = None
    regular_care_last_year: bool | None = None


class PredictBody(HealthFeatures):
    profile: PatientProfile | None = None


def risk_band(probability: float) -> str:
    if probability < 0.28:
        return "low"
    if probability < 0.45:
        return "moderate"
    if probability < 0.55:
        return "elevated"
    return "high"


def recommendations(probability: float, feats: dict, profile: PatientProfile | None = None) -> list[str]:
    out: list[str] = []
    if feats.get("Glucose", 0) >= 126:
        out.append("Glucose is in a range often associated with diabetes on standard criteria; seek confirmatory testing with a clinician.")
    elif feats.get("Glucose", 0) >= 100:
        out.append("Glucose suggests possible prediabetes range; discuss A1C or oral glucose tolerance testing.")

    if feats.get("BMI", 0) >= 30:
        out.append("Consider structured weight management and activity goals with professional support.")
    elif feats.get("BMI", 0) >= 25:
        out.append("Modest weight reduction (if appropriate) and regular exercise can improve insulin sensitivity.")

    if feats.get("BloodPressure", 0) >= 130:
        out.append("Blood pressure is elevated in many guidelines; cardiovascular risk review is important alongside glucose.")

    if profile is not None:
        if profile.mode == "first_time":
            out.append(
                "You indicated you are checking risk without a prior diabetes diagnosis — "
                "home readings, pharmacy screenings, or past labs can supply the numbers above; confirm anything unusual with a clinician."
            )
            if profile.family_diabetes is True:
                out.append("Family history of diabetes increases lifetime risk; periodic screening (e.g., A1C) is often appropriate.")
            if profile.symptoms_thirst_urination is True or profile.symptoms_weight_loss is True:
                out.append("You reported symptoms that can accompany high glucose; consider prompt medical evaluation rather than waiting.")
            if profile.symptoms_tingling_or_blur is True:
                out.append("Tingling or vision changes can be serious; discuss with a healthcare provider, especially if new or worsening.")
            if profile.weekly_activity in ("sedentary", "light"):
                out.append("Increasing regular physical activity is one of the most effective ways to lower Type 2 diabetes risk.")
            if profile.told_prediabetes_before is True:
                out.append("A history of prediabetes warrants ongoing monitoring and lifestyle follow-up per your care team.")
            if profile.has_home_glucose_meter is True:
                out.append("If you use a home meter, log readings to share with your clinician and follow device instructions for accuracy.")
        else:
            out.append(
                "You indicated you already have a diabetes diagnosis — this tool still uses the same eight data fields; "
                "it does not replace your treatment plan, A1c goals, or medication adjustments from your doctor."
            )
            if profile.diabetes_type == "type1":
                out.append("Type 1 diabetes requires insulin and specialist follow-up; never change insulin doses based on this app alone.")
            elif profile.diabetes_type == "type2":
                out.append("Type 2 care usually combines nutrition, activity, medications, and periodic labs; keep regular visits with your team.")
            if profile.years_since_diagnosis is not None and profile.years_since_diagnosis > 10:
                out.append("Long-standing diabetes increases the importance of kidney, eye, and foot checks as advised by your clinician.")
            if profile.takes_insulin is True and profile.frequent_low_glucose_lately is True:
                out.append("Frequent low glucose while on insulin needs urgent review with your prescriber to adjust dosing or timing.")
            if profile.last_hba1c_percent is not None:
                if profile.last_hba1c_percent >= 7.0:
                    out.append(
                        "Your entered A1c is in a range many guidelines treat as above typical targets for some adults; "
                        "only your clinician can set your personal goal."
                    )
                elif profile.last_hba1c_percent < 5.7:
                    out.append("Your entered A1c is relatively low; if you have diabetes, discuss targets and hypoglycemia risk with your team.")
            if profile.takes_insulin is False and profile.takes_oral_medication is False:
                out.append(
                    "You indicated you are not on insulin or oral diabetes medications; "
                    "some people manage with lifestyle only — stay aligned with your prescriber's plan."
                )
            if profile.regular_care_last_year is False:
                out.append("If you have not seen a clinician recently, scheduling routine diabetes follow-up is recommended.")

    if probability >= 0.5:
        out.append("Model output suggests higher risk: schedule medical evaluation and avoid self-diagnosis.")
    else:
        out.append("Lower model-estimated risk still warrants periodic screening, especially with family history or symptoms.")

    out.append("This application is educational only, not a substitute for professional medical advice.")
    return out


_predictor: DiabetesPredictor | None = None


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _predictor
    try:
        _predictor = get_predictor()
    except FileNotFoundError:
        _predictor = None
    yield


app = FastAPI(
    title="Diabetes Health Screening API",
    description="ML-assisted diabetes risk screening (PIMA-style features). Educational use only.",
    lifespan=lifespan,
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

if STATIC_DIR.is_dir():
    app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


def ensure_model():
    if _predictor is None or not _predictor.ready:
        raise HTTPException(
            status_code=503,
            detail="Model not trained. Run: python backend/app/ml/train_model.py from project root",
        )


@app.get("/api/health")
def api_health():
    return {
        "status": "ok",
        "model_loaded": _predictor is not None and _predictor.ready,
    }


@app.get("/api/model-info")
def model_info():
    ensure_model()
    meta = _predictor.meta  # type: ignore
    return {
        "selected_model": meta.get("selected_model"),
        "metrics": meta.get("metrics"),
        "feature_names": _predictor.feature_names,  # type: ignore
        "n_samples": meta.get("n_samples"),
    }


@app.post("/api/predict")
async def predict(body: PredictBody):
    ensure_model()
    data = body.model_dump()
    profile = body.profile
    feats = {k: data[k] for k in HealthFeatures.model_fields}
    return _run_prediction_from_features(feats, profile=profile)


def _run_prediction_from_features(
    feats: dict,
    profile: PatientProfile | None = None,
) -> dict:
    proba, X = _predictor.predict_proba_row(feats)  # type: ignore
    pred = proba >= 0.5
    band = risk_band(proba)
    contribs = _predictor.feature_contributions(X)  # type: ignore
    out = {
        "diabetes_probability": round(proba, 4),
        "predicted_diabetic": bool(pred),
        "risk_level": band,
        "features": feats,
        "feature_insights": contribs[:8],
        "recommendations": recommendations(proba, feats, profile),
    }
    if profile is not None:
        out["profile"] = profile.model_dump()
    return out


@app.post("/api/predict-upload")
async def predict_upload(file: UploadFile = File(...)):
    """Accept CSV or JSON with PIMA-style columns; uses first row for CSV."""
    ensure_model()
    raw = await file.read()
    if len(raw) > 2_000_000:
        raise HTTPException(status_code=413, detail="File too large (max 2 MB)")

    try:
        feats, meta = parse_upload_bytes(raw, file.filename or "")
        validated = HealthFeatures.model_validate(feats)
        feats_out = validated.model_dump()
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    except ValidationError as e:
        raise HTTPException(
            status_code=400,
            detail="Values out of allowed ranges: " + e.errors().__repr__(),
        ) from e

    result = _run_prediction_from_features(feats_out)
    result["upload_meta"] = meta
    return result


@app.post("/api/ai-insights")
async def ai_insights(body: PredictBody):
    ensure_model()
    data = body.model_dump()
    profile = body.profile
    feats = {k: data[k] for k in HealthFeatures.model_fields}
    payload = _run_prediction_from_features(feats, profile=profile)
    enriched = await enrich_with_ai(
        {
            "diabetes_probability": payload["diabetes_probability"],
            "predicted_diabetic": payload["predicted_diabetic"],
            "risk_level": payload["risk_level"],
            "features": payload["features"],
        }
    )
    return {**payload, **enriched}


@app.get("/")
def index():
    index_path = STATIC_DIR / "index.html"
    if not index_path.is_file():
        return {"message": "Build static UI or open static/index.html", "static": str(STATIC_DIR)}
    return FileResponse(index_path)


@app.get("/{page}.html")
def html_pages(page: str):
    if not re.fullmatch(r"[a-zA-Z0-9_-]+", page):
        raise HTTPException(404)
    path = STATIC_DIR / f"{page}.html"
    if path.is_file() and path.resolve().parent == STATIC_DIR.resolve():
        return FileResponse(path)
    raise HTTPException(404)

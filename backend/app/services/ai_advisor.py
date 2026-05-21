"""
Optional free AI backends (no paid keys required for local Ollama).
Falls back to structured clinical-style guidance when APIs are unavailable.
"""
from __future__ import annotations

import os
from typing import Any

import httpx

OLLAMA_URL = os.environ.get("OLLAMA_HOST", "http://127.0.0.1:11434")
OLLAMA_MODEL = os.environ.get("OLLAMA_MODEL", "phi3:mini")
HF_API_TOKEN = os.environ.get("HF_API_TOKEN", "")
# Small instruct model on HF Inference (token optional for some; helps with rate limits)
HF_MODEL = os.environ.get(
    "HF_MODEL",
    "HuggingFaceH4/zephyr-7b-beta",
)
GROQ_API_KEY = os.environ.get("GROQ_API_KEY", "")
GROQ_MODEL = os.environ.get("GROQ_MODEL", "llama-3.1-8b-instant")


def _local_guidance(payload: dict[str, Any]) -> str:
    """Evidence-style narrative without external LLM (always available)."""
    p = payload.get("diabetes_probability", 0) * 100
    risk = payload.get("risk_level", "unknown")
    diabetic = payload.get("predicted_diabetic", False)
    feats = payload.get("features", {})
    tips: list[str] = []

    g = feats.get("Glucose", 0)
    if g >= 126:
        tips.append(
            "Fasting or random glucose at or above 126 mg/dL is in the diabetes range on many clinical guidelines; confirm with a healthcare provider and repeat testing."
        )
    elif g >= 100:
        tips.append(
            "Glucose between 100–125 mg/dL can indicate prediabetes; lifestyle review and follow-up labs are sensible."
        )

    bmi = feats.get("BMI", 0)
    if bmi >= 30:
        tips.append("BMI in the obesity range increases insulin resistance risk; gradual weight management and activity can help.")
    elif bmi >= 25:
        tips.append("BMI in the overweight range is a modifiable risk factor; balanced nutrition and regular movement support metabolic health.")

    age = feats.get("Age", 0)
    if age >= 45:
        tips.append("Age 45+ is associated with higher Type 2 diabetes prevalence; periodic screening is commonly recommended.")

    preg = feats.get("Pregnancies", 0)
    if preg > 0:
        tips.append("History of pregnancy can relate to gestational diabetes risk; mention this to your clinician if planning care.")

    ins = feats.get("Insulin", 0)
    if ins > 200:
        tips.append("Very high insulin values can reflect resistance or lab context; interpretation should be clinician-led.")

    outcome = (
        "The model suggests a higher likelihood of diabetes-like patterns in the data."
        if diabetic
        else "The model suggests a lower likelihood relative to its training distribution, but this is not a diagnosis."
    )

    tips_block = "\n".join(f"• {t}" for t in tips) if tips else "• Maintain regular checkups and discuss any concerns with a qualified professional."

    return (
        f"{outcome} Estimated probability from the screening model: about {p:.1f}% (risk band: {risk}).\n\n"
        "Personalized factors to discuss with a clinician:\n"
        f"{tips_block}\n\n"
        "Disclaimer: This tool is for education and decision support only. It does not replace medical advice, diagnosis, or treatment."
    )


async def _try_ollama(prompt: str) -> str | None:
    try:
        async with httpx.AsyncClient(timeout=60.0) as client:
            r = await client.post(
                f"{OLLAMA_URL.rstrip('/')}/api/generate",
                json={
                    "model": OLLAMA_MODEL,
                    "prompt": prompt,
                    "stream": False,
                    "options": {"temperature": 0.3},
                },
            )
            if r.status_code != 200:
                return None
            data = r.json()
            return (data.get("response") or "").strip() or None
    except Exception:
        return None


async def _try_groq(prompt: str) -> str | None:
    if not GROQ_API_KEY:
        return None
    try:
        async with httpx.AsyncClient(timeout=45.0) as client:
            r = await client.post(
                "https://api.groq.com/openai/v1/chat/completions",
                headers={
                    "Authorization": f"Bearer {GROQ_API_KEY}",
                    "Content-Type": "application/json",
                },
                json={
                    "model": GROQ_MODEL,
                    "messages": [
                        {
                            "role": "system",
                            "content": "You are a careful health education assistant. Never diagnose; encourage professional care. Be concise.",
                        },
                        {"role": "user", "content": prompt},
                    ],
                    "temperature": 0.35,
                    "max_tokens": 512,
                },
            )
            if r.status_code != 200:
                return None
            data = r.json()
            choices = data.get("choices") or []
            if not choices:
                return None
            return (choices[0].get("message") or {}).get("content", "").strip() or None
    except Exception:
        return None


async def _try_hf(prompt: str) -> str | None:
    if not HF_API_TOKEN:
        return None
    try:
        async with httpx.AsyncClient(timeout=90.0) as client:
            r = await client.post(
                f"https://api-inference.huggingface.co/models/{HF_MODEL}",
                headers={"Authorization": f"Bearer {HF_API_TOKEN}"},
                json={
                    "inputs": prompt,
                    "parameters": {"max_new_tokens": 400, "return_full_text": False},
                },
            )
            if r.status_code != 200:
                return None
            data = r.json()
            if isinstance(data, list) and data:
                t = data[0].get("generated_text", "")
                return t.strip() or None
            if isinstance(data, dict) and "generated_text" in data:
                return str(data["generated_text"]).strip() or None
    except Exception:
        return None
    return None


def _build_prompt(payload: dict[str, Any]) -> str:
    feats = payload.get("features", {})
    return (
        "Given this diabetes screening context (not a diagnosis), write 3 short paragraphs: "
        "(1) what the probability means in plain language, "
        "(2) 3 practical lifestyle questions to ask a doctor, "
        "(3) safety disclaimer. "
        f"Probability of positive class: {payload.get('diabetes_probability', 0):.3f}. "
        f"Risk band: {payload.get('risk_level')}. "
        f"Key features JSON: {feats}. "
        "Do not claim certainty; use cautious language."
    )


async def enrich_with_ai(payload: dict[str, Any]) -> dict[str, Any]:
    base = _local_guidance(payload)
    prompt = _build_prompt(payload)

    source = "local_rules"
    llm_text: str | None = await _try_groq(prompt)
    if llm_text:
        source = "groq"
    else:
        llm_text = await _try_ollama(prompt)
        if llm_text:
            source = "ollama"
        else:
            llm_text = await _try_hf(prompt)
            if llm_text:
                source = "huggingface"

    return {
        "local_guidance": base,
        "ai_enhanced": llm_text,
        "ai_source": source,
        "combined_summary": (llm_text + "\n\n---\n\n" + base) if llm_text else base,
    }

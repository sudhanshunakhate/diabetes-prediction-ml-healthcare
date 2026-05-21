/**
 * Predict page — avoid top-level access to DiabetesApp so a failed app.js load
 * does not abort the whole script; fill fields via the form API for reliability.
 */
const defaults = {
  Pregnancies: 1,
  Glucose: 120,
  BloodPressure: 72,
  SkinThickness: 20,
  Insulin: 79,
  BMI: 28,
  DiabetesPedigreeFunction: 0.5,
  Age: 35,
};

const NUMERIC_PRESETS = {
  typical: { ...defaults },
  high_risk: {
    Pregnancies: 3,
    Glucose: 168,
    BloodPressure: 88,
    SkinThickness: 35,
    Insulin: 180,
    BMI: 33,
    DiabetesPedigreeFunction: 0.85,
    Age: 52,
  },
  low_risk: {
    Pregnancies: 0,
    Glucose: 85,
    BloodPressure: 62,
    SkinThickness: 18,
    Insulin: 50,
    BMI: 22,
    DiabetesPedigreeFunction: 0.25,
    Age: 28,
  },
};

/** When true, screening `change` handlers skip syncing (bulk programmatic updates). */
let screeningNumericSyncSuspended = false;

const NORMAL_RANGES = [
  { key: "Pregnancies", label: "Pregnancies", range: "—", check: () => false },
  {
    key: "Glucose",
    label: "Glucose Level (mg/dL)",
    range: "70 - 140 (common reference)",
    check: (v) => v < 70 || v > 140,
  },
  {
    key: "BloodPressure",
    label: "Blood Pressure (mm Hg)",
    range: "< 120 (systolic, general guide)",
    check: (v) => v >= 130,
  },
  {
    key: "SkinThickness",
    label: "Skin Thickness (mm)",
    range: "10 - 40",
    check: (v) => v < 10 || v > 40,
  },
  {
    key: "Insulin",
    label: "Insulin (μU/ml)",
    range: "16 - 166 (lab context varies)",
    check: (v) => v < 16 || v > 166,
  },
  {
    key: "BMI",
    label: "BMI",
    range: "18.5 - 24.9",
    check: (v) => v < 18.5 || v > 24.9,
  },
  {
    key: "DiabetesPedigreeFunction",
    label: "Diabetes Pedigree Function",
    range: "lower is typical",
    check: (v) => v > 1.2,
  },
  { key: "Age", label: "Age (years)", range: "—", check: () => false },
];

let chartInstance = null;
/** Last `feature_insights` from the API; used when switching chart type in results. */
let lastImportanceInsights = null;

function importanceSegmentColors(n) {
  return Array.from({ length: n }, (_, i) => {
    const t = n <= 1 ? 0.5 : i / Math.max(n - 1, 1);
    const a = 0.45 + t * 0.45;
    return `rgba(0, 123, 255, ${a.toFixed(2)})`;
  });
}

function tooltipImportanceLabel(chartType, context, rawData, normalized) {
  const i = context.dataIndex;
  const raw = rawData[i];
  if (chartType === "doughnut") {
    const pct = (normalized[i] * 100).toFixed(1);
    return ` ${pct}% of total importance (raw ${raw.toFixed(4)})`;
  }
  return ` ${context.dataset.label || "Importance"}: ${typeof context.raw === "number" ? context.raw.toFixed(4) : context.raw}`;
}

function getForm() {
  return document.getElementById("assessForm");
}

function setField(name, value) {
  const el = document.getElementById(name) || getForm()?.elements.namedItem(name);
  if (!el || el.value === undefined) return;
  const s = value === undefined || value === null ? "" : String(value);
  el.value = s;
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function readForm() {
  const form = getForm();
  const o = {};
  for (const k of Object.keys(defaults)) {
    const el = document.getElementById(k) || form?.elements.namedItem(k);
    if (el && el.value !== "") {
      const n = parseFloat(el.value);
      o[k] = Number.isFinite(n) ? n : defaults[k];
    } else {
      o[k] = defaults[k];
    }
  }
  return o;
}

function readProfile() {
  const modeEl = document.querySelector('input[name="profile_mode"]:checked');
  const mode = modeEl?.value === "living_with_diabetes" ? "living_with_diabetes" : "first_time";
  const p = { mode };

  if (mode === "first_time") {
    if (document.getElementById("pf_family")?.checked) p.family_diabetes = true;
    if (document.getElementById("pf_thirst")?.checked) p.symptoms_thirst_urination = true;
    if (document.getElementById("pf_weight")?.checked) p.symptoms_weight_loss = true;
    if (document.getElementById("pf_tingle")?.checked) p.symptoms_tingling_or_blur = true;
    if (document.getElementById("pf_predm")?.checked) p.told_prediabetes_before = true;
    if (document.getElementById("pf_meter")?.checked) p.has_home_glucose_meter = true;
    const act = document.getElementById("pf_activity")?.value;
    if (act) p.weekly_activity = act;
  } else {
    const dt = document.getElementById("pd_type")?.value;
    if (dt) p.diabetes_type = dt;
    const yrs = parseFloat(document.getElementById("pd_years")?.value);
    if (Number.isFinite(yrs)) p.years_since_diagnosis = yrs;
    const ins = document.getElementById("pd_insulin_sel")?.value;
    if (ins === "yes") p.takes_insulin = true;
    if (ins === "no") p.takes_insulin = false;
    const oral = document.getElementById("pd_oral_sel")?.value;
    if (oral === "yes") p.takes_oral_medication = true;
    if (oral === "no") p.takes_oral_medication = false;
    const a1c = parseFloat(document.getElementById("pd_a1c")?.value);
    if (Number.isFinite(a1c)) p.last_hba1c_percent = a1c;
    const care = document.getElementById("pd_care")?.value;
    if (care === "yes") p.regular_care_last_year = true;
    if (care === "no") p.regular_care_last_year = false;
    if (document.getElementById("pd_lows")?.checked) p.frequent_low_glucose_lately = true;
  }

  return p;
}

function syncProfilePanels() {
  const mode = document.querySelector('input[name="profile_mode"]:checked')?.value;
  document.getElementById("profileFirstTime")?.classList.toggle("hidden", mode === "living_with_diabetes");
  document.getElementById("profileDiagnosed")?.classList.toggle("hidden", mode !== "living_with_diabetes");
}

const SCREENING_CHECKBOX_IDS = ["pf_family", "pf_thirst", "pf_weight", "pf_tingle", "pf_predm", "pf_meter"];

/** Screening + activity presets aligned with quick-fill scenarios (first-time path). */
const SCREENING_PRESETS = {
  typical: {
    checkboxes: {
      pf_family: true,
      pf_thirst: true,
      pf_weight: false,
      pf_tingle: false,
      pf_predm: true,
      pf_meter: true,
    },
    activity: "light",
  },
  high_risk: {
    checkboxes: {
      pf_family: true,
      pf_thirst: true,
      pf_weight: true,
      pf_tingle: true,
      pf_predm: true,
      pf_meter: true,
    },
    activity: "sedentary",
  },
  low_risk: {
    checkboxes: {
      pf_family: false,
      pf_thirst: false,
      pf_weight: false,
      pf_tingle: false,
      pf_predm: false,
      pf_meter: false,
    },
    activity: "active",
  },
};

function applyScreeningPreset(presetKey) {
  const p = SCREENING_PRESETS[presetKey] || SCREENING_PRESETS.typical;
  Object.entries(p.checkboxes).forEach(([id, checked]) => {
    const el = document.getElementById(id);
    if (el?.type === "checkbox") el.checked = !!checked;
  });
  const act = document.getElementById("pf_activity");
  if (act) act.value = p.activity ?? "";
}

function applyNumericPreset(presetKey) {
  const d = NUMERIC_PRESETS[presetKey] || NUMERIC_PRESETS.typical;
  Object.keys(defaults).forEach((k) => setField(k, d[k]));
}

/** Same weights as before; `4` matches the default “typical” tick pattern (family+thirst+predm, light). */
function screeningNumericScore() {
  let s = 0;
  if (document.getElementById("pf_family")?.checked) s += 1;
  if (document.getElementById("pf_thirst")?.checked) s += 2;
  if (document.getElementById("pf_weight")?.checked) s += 2;
  if (document.getElementById("pf_tingle")?.checked) s += 2;
  if (document.getElementById("pf_predm")?.checked) s += 1;
  const act = document.getElementById("pf_activity")?.value || "";
  if (act === "sedentary") s += 2;
  if (act === "unknown") s += 1;
  if (act === "active") s -= 2;
  if (act === "moderate") s -= 1;
  return s;
}

const SCORE_ANCHOR_LOW = -2;
const SCORE_ANCHOR_TYPICAL = 4;
const SCORE_ANCHOR_HIGH = 10;

function formatInterpolatedField(key, v) {
  if (key === "BMI") return Math.round(v * 10) / 10;
  if (key === "DiabetesPedigreeFunction") return Math.round(v * 100) / 100;
  return Math.round(v);
}

/** Smoothly blend low → typical → high so each extra tick moves the eight PIMA fields. */
function applyInterpolatedNumericFromScreening() {
  const s = screeningNumericScore();
  const L = NUMERIC_PRESETS.low_risk;
  const T = NUMERIC_PRESETS.typical;
  const H = NUMERIC_PRESETS.high_risk;

  if (s <= SCORE_ANCHOR_TYPICAL) {
    const denom = SCORE_ANCHOR_TYPICAL - SCORE_ANCHOR_LOW;
    const t = denom <= 0 ? 1 : Math.max(0, Math.min(1, (s - SCORE_ANCHOR_LOW) / denom));
    Object.keys(defaults).forEach((k) => {
      const v = L[k] + t * (T[k] - L[k]);
      setField(k, formatInterpolatedField(k, v));
    });
  } else {
    const denom = SCORE_ANCHOR_HIGH - SCORE_ANCHOR_TYPICAL;
    const t = denom <= 0 ? 1 : Math.max(0, Math.min(1, (s - SCORE_ANCHOR_TYPICAL) / denom));
    Object.keys(defaults).forEach((k) => {
      const v = T[k] + t * (H[k] - T[k]);
      setField(k, formatInterpolatedField(k, v));
    });
  }
}

function syncNumericFieldsFromScreeningIfFirstTime() {
  if (screeningNumericSyncSuspended) return;
  if (document.querySelector('input[name="profile_mode"]:checked')?.value !== "first_time") return;
  applyInterpolatedNumericFromScreening();
}

function initScreeningNumericSync() {
  const box = document.getElementById("profileFirstTime");
  if (!box) return;
  box.addEventListener("change", () => syncNumericFieldsFromScreeningIfFirstTime());
}

/** Uncheck all profile checkboxes, clear activity; does not change the eight PIMA numbers. */
function uncheckAllProfileInputs() {
  screeningNumericSyncSuspended = true;
  try {
    SCREENING_CHECKBOX_IDS.forEach((id) => {
      const el = document.getElementById(id);
      if (el?.type === "checkbox") el.checked = false;
    });
    const act = document.getElementById("pf_activity");
    if (act) act.value = "";
    const lows = document.getElementById("pd_lows");
    if (lows) lows.checked = false;
  } finally {
    screeningNumericSyncSuspended = false;
  }
}

/** Uncheck every profile checkbox (first-time + diagnosed) and reset activity; first-time numbers → typical preset. */
function clearAllProfileCheckboxes() {
  uncheckAllProfileInputs();
  if (document.querySelector('input[name="profile_mode"]:checked')?.value === "first_time") {
    applyNumericPreset("typical");
  }
}

function bindClearAllChecks() {
  document.querySelectorAll(".clear-all-checks-btn").forEach((btn) => {
    btn.addEventListener("click", () => clearAllProfileCheckboxes());
  });
}

function resetDiagnosedProfileFields() {
  ["pd_type", "pd_years", "pd_insulin_sel", "pd_oral_sel", "pd_a1c", "pd_care"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });
  const lows = document.getElementById("pd_lows");
  if (lows) lows.checked = false;
}

function initProfileModeUI() {
  document.querySelectorAll('input[name="profile_mode"]').forEach((el) => {
    el.addEventListener("change", () => {
      const mode = document.querySelector('input[name="profile_mode"]:checked')?.value;
      syncProfilePanels();
      if (mode === "first_time") {
        applyScreeningPreset("typical");
        applyInterpolatedNumericFromScreening();
      }
      if (mode === "living_with_diabetes") {
        resetDiagnosedProfileFields();
      }
    });
  });
  syncProfilePanels();
}

function fillDemo(which, opts) {
  const skipScreening = !!(opts && opts.skipScreening);
  const key =
    which === "high_risk" || which === "low_risk" || which === "typical" ? which : "typical";
  applyNumericPreset(key);
  if (skipScreening) return;
  if (document.querySelector('input[name="profile_mode"]:checked')?.value === "first_time") {
    screeningNumericSyncSuspended = true;
    try {
      applyScreeningPreset(key);
    } finally {
      screeningNumericSyncSuspended = false;
    }
  }
}

function showStep(step) {
  document.getElementById("step-form")?.classList.toggle("hidden", step !== "form");
  document.getElementById("step-loading")?.classList.toggle("hidden", step !== "loading");
  document.getElementById("step-results")?.classList.toggle("hidden", step !== "results");
}

function riskDisplay(level) {
  const map = { low: "Low", moderate: "Moderate", elevated: "Elevated", high: "High" };
  return map[level] || level;
}

function metricValueClass(diabetic, level) {
  if (diabetic) return "diabetic";
  if (level === "low") return "non-diabetic";
  return "moderate";
}

function renderAnalysisTable(feats) {
  const tbody = document.querySelector("#analysisTable tbody");
  if (!tbody) return;
  tbody.innerHTML = "";
  NORMAL_RANGES.forEach((row) => {
    const v = feats[row.key];
    const valStr = String(v);
    const warn = row.check(v);
    const tr = document.createElement("tr");
    if (warn) tr.classList.add("warn");
    tr.innerHTML = `<td>${row.label}</td><td>${valStr}</td><td>${row.range}</td>`;
    tbody.appendChild(tr);
  });
}

function renderRecCards(recommendations) {
  const wrap = document.getElementById("recCards");
  if (!wrap) return;
  const templates = [
    {
      icon: "fa-apple-whole",
      title: "Healthy Diet",
      body: "Emphasize vegetables, fruits, whole grains, and lean proteins. Limit added sugars and ultra-processed foods.",
    },
    {
      icon: "fa-person-running",
      title: "Regular Exercise",
      body: "Aim for at least 150 minutes per week of moderate activity, as appropriate for your clinician's advice.",
    },
    {
      icon: "fa-stethoscope",
      title: "Regular Checkups",
      body: "Monitor blood pressure and glucose as directed, and keep scheduled visits for screening and prevention.",
    },
  ];
  wrap.innerHTML = "";
  templates.forEach((t, i) => {
    const extra = recommendations[i]
      ? `<p style="margin-top:0.5rem;font-size:0.85rem;color:var(--muted)">${recommendations[i]}</p>`
      : "";
    const div = document.createElement("div");
    div.className = "rec-card";
    div.innerHTML = `<h4><i class="fas ${t.icon}"></i> ${t.title}</h4><p>${t.body}</p>${extra}`;
    wrap.appendChild(div);
  });
}

function renderImportanceChart(insights) {
  lastImportanceInsights = insights || [];
  const ctx = document.getElementById("importanceChart");
  const chartType = document.getElementById("importanceChartType")?.value || "bar_v";
  if (!ctx || typeof Chart === "undefined") return;

  const top = lastImportanceInsights.slice(0, 7);
  if (!top.length) {
    if (chartInstance) {
      chartInstance.destroy();
      chartInstance = null;
    }
    return;
  }

  const labels = top.map((x) => x.feature);
  const rawData = top.map((x) => Number(x.importance) || 0);
  const sumImp = rawData.reduce((a, b) => a + b, 0);
  const normalized = sumImp > 0 ? rawData.map((d) => d / sumImp) : rawData.map(() => 0);
  const maxVal = Math.max(...rawData, 1e-6);

  if (chartInstance) chartInstance.destroy();

  const baseTooltip = {
    callbacks: {
      label: (c) => tooltipImportanceLabel(chartType, c, rawData, normalized),
    },
  };

  let config;

  if (chartType === "bar_h") {
    config = {
      type: "bar",
      data: {
        labels,
        datasets: [
          {
            label: "Importance",
            data: rawData,
            backgroundColor: "rgba(0, 123, 255, 0.55)",
            borderColor: "rgba(0, 123, 255, 0.9)",
            borderWidth: 1,
            borderRadius: 6,
          },
        ],
      },
      options: {
        indexAxis: "y",
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: baseTooltip },
        scales: {
          x: {
            beginAtZero: true,
            title: { display: true, text: "Importance (model weight)" },
          },
          y: { grid: { display: false } },
        },
      },
    };
  } else if (chartType === "doughnut") {
    config = {
      type: "doughnut",
      data: {
        labels,
        datasets: [
          {
            label: "Share of total",
            data: normalized,
            backgroundColor: importanceSegmentColors(labels.length),
            borderColor: "#fff",
            borderWidth: 2,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { position: "right", labels: { boxWidth: 12, font: { size: 11 } } },
          tooltip: baseTooltip,
        },
      },
    };
  } else if (chartType === "polarArea") {
    config = {
      type: "polarArea",
      data: {
        labels,
        datasets: [
          {
            label: "Importance",
            data: rawData,
            backgroundColor: importanceSegmentColors(labels.length),
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { position: "right", labels: { boxWidth: 12, font: { size: 11 } } },
          tooltip: {
            callbacks: {
              label: (c) => tooltipImportanceLabel("bar_v", c, rawData, normalized),
            },
          },
        },
        scales: {
          r: {
            beginAtZero: true,
            suggestedMax: maxVal * 1.1,
          },
        },
      },
    };
  } else if (chartType === "radar") {
    config = {
      type: "radar",
      data: {
        labels,
        datasets: [
          {
            label: "Importance",
            data: rawData,
            backgroundColor: "rgba(0, 123, 255, 0.22)",
            borderColor: "rgba(0, 123, 255, 0.9)",
            borderWidth: 2,
            pointBackgroundColor: "rgba(0, 123, 255, 0.85)",
            pointBorderColor: "#fff",
            pointHoverBackgroundColor: "rgba(0, 123, 255, 1)",
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: baseTooltip },
        scales: {
          r: {
            beginAtZero: true,
            suggestedMax: maxVal * 1.15,
            ticks: { backdropColor: "transparent" },
          },
        },
      },
    };
  } else if (chartType === "line") {
    config = {
      type: "line",
      data: {
        labels,
        datasets: [
          {
            label: "Importance",
            data: rawData,
            borderColor: "rgba(0, 123, 255, 0.95)",
            backgroundColor: "rgba(0, 123, 255, 0.12)",
            fill: true,
            tension: 0.25,
            pointRadius: 4,
            pointHoverRadius: 6,
            borderWidth: 2,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: baseTooltip },
        scales: {
          x: { grid: { display: false } },
          y: {
            beginAtZero: true,
            title: { display: true, text: "Importance (model weight)" },
          },
        },
      },
    };
  } else {
    config = {
      type: "bar",
      data: {
        labels,
        datasets: [
          {
            label: "Importance",
            data: rawData,
            backgroundColor: "rgba(0, 123, 255, 0.55)",
            borderColor: "rgba(0, 123, 255, 0.9)",
            borderWidth: 1,
            borderRadius: 6,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: baseTooltip },
        scales: {
          x: { grid: { display: false } },
          y: { beginAtZero: true, title: { display: true, text: "Importance (model weight)" } },
        },
      },
    };
  }

  chartInstance = new Chart(ctx, config);
}

function displayPredictionResults(res, options) {
  const syncForm = options?.syncForm === true;
  const app = window.DiabetesApp;

  const pct = (res.diabetes_probability * 100).toFixed(2);
  const diabetic = res.predicted_diabetic;
  const level = res.risk_level;
  const rd = riskDisplay(level);
  const mClass = metricValueClass(diabetic, level);

  const noteEl = document.getElementById("uploadMetaNote");
  if (noteEl) {
    if (res.upload_meta) {
      const m = res.upload_meta;
      let t = `Prediction from uploaded ${m.format || "file"}: ${m.filename || "file"}.`;
      if (m.note) t += " " + m.note;
      if (m.rows_in_file) t += ` (${m.rows_in_file} row(s) in file.)`;
      noteEl.textContent = t;
      noteEl.classList.remove("hidden");
    } else {
      noteEl.textContent = "";
      noteEl.classList.add("hidden");
    }
  }

  const ps = document.getElementById("profileSummary");
  if (ps) {
    if (res.profile && res.profile.mode) {
      const isDx = res.profile.mode === "living_with_diabetes";
      ps.innerHTML = isDx
        ? "<strong>Your context:</strong> Already diagnosed — recommendations below include follow-up for ongoing care. The numeric risk score still uses the same research model; it does not replace A1c goals or prescriptions."
        : "<strong>Your context:</strong> First-time / screening (no prior diabetes diagnosis) — suggestions focus on when to seek testing and lifestyle factors.";
      ps.classList.remove("hidden");
    } else {
      ps.innerHTML = "";
      ps.classList.add("hidden");
    }
  }

  if (syncForm && res.features) {
    Object.keys(defaults).forEach((k) => {
      if (res.features[k] !== undefined) setField(k, res.features[k]);
    });
  }

  const alertEl = document.getElementById("resultAlert");
  alertEl.className = "result-alert " + (diabetic ? "diabetic" : "non-diabetic");
  const alreadyDx = res.profile?.mode === "living_with_diabetes";
  let hintHigh =
    "This pattern is classified as higher-risk by the research model. Please consult a doctor for confirmation if you are screening.";
  let hintLow =
    "This pattern is classified as lower-risk by the model. Still discuss any symptoms or concerns with a healthcare provider.";
  if (alreadyDx) {
    hintHigh =
      "Your numbers resemble higher-risk patterns in the training data. Keep following your treatment plan; do not change medications without your clinician.";
    hintLow =
      "Your numbers resemble lower-risk patterns in the model. Good control can still require ongoing care — continue your prescribed plan unless your team advises otherwise.";
  }
  alertEl.innerHTML = diabetic
    ? `<i class="fas fa-triangle-exclamation" aria-hidden="true"></i>
       <p class="status-word">${alreadyDx ? "Higher-risk pattern" : "Diabetic"}</p>
       <p class="hint">${hintHigh}</p>`
    : `<i class="fas fa-circle-check" aria-hidden="true"></i>
       <p class="status-word">${alreadyDx ? "Lower-risk pattern" : "Non-Diabetic"}</p>
       <p class="hint">${hintLow}</p>`;

  document.getElementById("riskProbValue").textContent = pct + "%";
  document.getElementById("riskLevelValue").textContent = rd;
  document.getElementById("metricProb").className = "metric-mini " + mClass;
  document.getElementById("metricLevel").className = "metric-mini " + mClass;

  const riskColor = document.getElementById("riskLevelValue");
  riskColor.className = "";
  if (level === "high" || level === "elevated") {
    riskColor.style.color = "var(--red)";
  } else if (level === "low") {
    riskColor.style.color = "var(--green)";
  } else {
    riskColor.style.color = "#fd7e14";
  }

  document.getElementById("resultFooterBar").textContent =
    "Take necessary precautions and maintain a healthy lifestyle.";

  renderAnalysisTable(res.features);
  renderRecCards(res.recommendations || []);
  renderImportanceChart(res.feature_insights);

  if (app && typeof app.saveHistoryEntry === "function") {
    const ts = new Date().toISOString();
    const dx = res.profile?.mode === "living_with_diabetes";
    const resultLabel = diabetic
      ? dx
        ? "Higher-risk pattern"
        : "Diabetic"
      : dx
        ? "Lower-risk pattern"
        : "Non-Diabetic";
    app.saveHistoryEntry({
      ts,
      glucose: res.features.Glucose,
      bmi: res.features.BMI,
      age: res.features.Age,
      result: resultLabel,
      risk: rd,
      riskKey: level,
      payload: res.features,
      profile: res.profile || null,
      response: res,
    });
    app.setLastPrediction({ ts, features: res.features, response: res });
  }

  showStep("results");
}

async function runPredict() {
  const app = window.DiabetesApp;
  if (!app || typeof app.apiPost !== "function") {
    const err = document.getElementById("errorBox");
    if (err) {
      err.textContent = "Could not load app.js (DiabetesApp missing). Check that scripts load from /static/js/.";
      err.classList.remove("hidden");
    }
    return;
  }

  const err = document.getElementById("errorBox");
  const btn = document.getElementById("btnPredict");
  err.classList.add("hidden");
  err.textContent = "";

  const payload = { ...readForm(), profile: readProfile() };
  showStep("loading");
  btn.disabled = true;

  const minDelay = new Promise((r) => setTimeout(r, 1200));

  try {
    const [res] = await Promise.all([app.apiPost("/api/predict", payload), minDelay]);
    displayPredictionResults(res, { syncForm: false });
  } catch (e) {
    showStep("form");
    err.textContent = e.message || String(e);
    err.classList.remove("hidden");
  } finally {
    btn.disabled = false;
  }
}

async function runPredictFromFile() {
  const app = window.DiabetesApp;
  const uploadErr = document.getElementById("uploadErrorBox");
  const btn = document.getElementById("btnPredictUpload");
  const fileInput = document.getElementById("fileInput");

  uploadErr.classList.add("hidden");
  uploadErr.textContent = "";

  if (!app || typeof app.apiPostFile !== "function") {
    uploadErr.textContent = "App script not loaded correctly.";
    uploadErr.classList.remove("hidden");
    return;
  }

  const file = fileInput?.files?.[0];
  if (!file) {
    uploadErr.textContent = "Please choose a CSV or JSON file first.";
    uploadErr.classList.remove("hidden");
    return;
  }

  showStep("loading");
  btn.disabled = true;
  document.getElementById("btnPredict").disabled = true;

  const minDelay = new Promise((r) => setTimeout(r, 1200));

  try {
    const [res] = await Promise.all([app.apiPostFile("/api/predict-upload", file), minDelay]);
    displayPredictionResults(res, { syncForm: true });
    fileInput.value = "";
    document.getElementById("uploadFileName").textContent = "";
  } catch (e) {
    showStep("form");
    uploadErr.textContent = e.message || String(e);
    uploadErr.classList.remove("hidden");
  } finally {
    btn.disabled = false;
    document.getElementById("btnPredict").disabled = false;
  }
}

function bindUploadUI() {
  const zone = document.getElementById("uploadZone");
  const fileInput = document.getElementById("fileInput");
  const nameEl = document.getElementById("uploadFileName");
  const uploadErr = document.getElementById("uploadErrorBox");

  fileInput?.addEventListener("change", () => {
    const f = fileInput.files?.[0];
    nameEl.textContent = f ? `Selected: ${f.name}` : "";
  });

  zone?.addEventListener("click", (e) => {
    if (e.target.closest("label[for='fileInput']") || e.target.closest("#fileInputLabel")) return;
    fileInput?.click();
  });

  zone?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      fileInput?.click();
    }
  });

  ["dragenter", "dragover"].forEach((ev) => {
    zone?.addEventListener(ev, (e) => {
      e.preventDefault();
      e.stopPropagation();
      zone.classList.add("dragover");
    });
  });
  ["dragleave", "drop"].forEach((ev) => {
    zone?.addEventListener(ev, (e) => {
      e.preventDefault();
      e.stopPropagation();
      zone.classList.remove("dragover");
    });
  });
  zone?.addEventListener("drop", (e) => {
    const f = e.dataTransfer?.files?.[0];
    if (!f || !fileInput) return;
    try {
      const dt = new DataTransfer();
      dt.items.add(f);
      fileInput.files = dt.files;
    } catch {
      if (uploadErr) {
        uploadErr.textContent = "Drag-and-drop is not supported in this browser; use Choose file.";
        uploadErr.classList.remove("hidden");
      }
      return;
    }
    nameEl.textContent = `Selected: ${f.name}`;
  });

  document.getElementById("btnPredictUpload")?.addEventListener("click", () => runPredictFromFile());
}

function resetForm() {
  const ft = document.querySelector('input[name="profile_mode"][value="first_time"]');
  if (ft) ft.checked = true;
  syncProfilePanels();
  resetDiagnosedProfileFields();
  fillDemo("typical");

  document.getElementById("errorBox")?.classList.add("hidden");
  document.getElementById("uploadErrorBox")?.classList.add("hidden");
  const fileInput = document.getElementById("fileInput");
  if (fileInput) fileInput.value = "";
  const uploadName = document.getElementById("uploadFileName");
  if (uploadName) uploadName.textContent = "";
}

function bindQuickFill() {
  document.getElementById("quickFillRow")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-quick-fill]");
    if (!btn) return;
    e.preventDefault();
    const key = btn.getAttribute("data-quick-fill");
    if (key) fillDemo(key);
  });
}

function init() {
  if (!window.DiabetesApp) {
    console.error("[predict] DiabetesApp not found — is /static/js/app.js loading?");
  } else {
    window.DiabetesApp.setActiveNav();
  }

  bindQuickFill();
  bindUploadUI();
  initProfileModeUI();
  initScreeningNumericSync();
  uncheckAllProfileInputs();
  fillDemo("typical", { skipScreening: true });
  if (document.querySelector('input[name="profile_mode"]:checked')?.value === "first_time") {
    applyInterpolatedNumericFromScreening();
  }
  showStep("form");

  window.addEventListener("load", () => {
    if (!document.getElementById("assessForm")) return;
    uncheckAllProfileInputs();
    if (document.querySelector('input[name="profile_mode"]:checked')?.value === "first_time") {
      applyInterpolatedNumericFromScreening();
    }
  });

  document.getElementById("btnPredict")?.addEventListener("click", () => runPredict());
  document.getElementById("btnReset")?.addEventListener("click", () => resetForm());
  bindClearAllChecks();

  document.getElementById("importanceChartType")?.addEventListener("change", () => {
    if (lastImportanceInsights && lastImportanceInsights.length) {
      renderImportanceChart(lastImportanceInsights);
    }
  });

  window.addEventListener("pageshow", (e) => {
    if (e.persisted) {
      resetForm();
      showStep("form");
    }
  });
  document.getElementById("btnPredictAgain")?.addEventListener("click", () => {
    showStep("form");
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}

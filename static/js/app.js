const API = "";

const HISTORY_KEY = "dds_prediction_history";
const LAST_PRED_KEY = "dds_last_prediction";

async function apiGet(path) {
  const r = await fetch(API + path);
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || r.statusText);
  return r.json();
}

function formatApiError(data, fallback) {
  const d = data?.detail;
  if (typeof d === "string") return d;
  if (Array.isArray(d))
    return d.map((x) => (x && typeof x === "object" ? x.msg || JSON.stringify(x) : String(x))).join("; ");
  if (d != null && typeof d === "object") return JSON.stringify(d);
  return fallback;
}

async function apiPost(path, body) {
  const r = await fetch(API + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(formatApiError(data, r.statusText));
  return data;
}

async function apiPostFile(path, file) {
  const fd = new FormData();
  fd.append("file", file, file.name);
  const r = await fetch(API + path, { method: "POST", body: fd });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(formatApiError(data, r.statusText));
  return data;
}

function setActiveNav() {
  let path = window.location.pathname.split("/").pop();
  if (!path || path === "") path = "index.html";
  document.querySelectorAll(".nav-links a[data-nav]").forEach((a) => {
    const href = a.getAttribute("href") || "";
    const file = href.split("/").pop() || "";
    a.classList.toggle("active", file === path);
  });
}

function riskClass(level) {
  const m = { low: "risk-low", moderate: "risk-moderate", elevated: "risk-elevated", high: "risk-high" };
  return m[level] || "risk-moderate";
}

function getHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function saveHistoryEntry(entry) {
  try {
    const list = getHistory();
    const row = {
      ts: entry.ts,
      glucose: entry.glucose,
      bmi: entry.bmi,
      age: entry.age,
      result: entry.result,
      risk: entry.risk,
      riskKey: entry.riskKey ?? null,
    };
    list.unshift(row);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, 100)));
  } catch (e) {
    console.warn("saveHistoryEntry failed (storage full or not serializable):", e);
  }
}

function clearHistory() {
  localStorage.removeItem(HISTORY_KEY);
}

function setLastPrediction(data) {
  try {
    localStorage.setItem(LAST_PRED_KEY, JSON.stringify(data));
  } catch (e) {
    console.warn("setLastPrediction failed:", e);
  }
}

function getLastPrediction() {
  try {
    const raw = localStorage.getItem(LAST_PRED_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

window.DiabetesApp = {
  API,
  apiGet,
  apiPost,
  apiPostFile,
  setActiveNav,
  riskClass,
  getHistory,
  saveHistoryEntry,
  clearHistory,
  setLastPrediction,
  getLastPrediction,
  HISTORY_KEY,
};

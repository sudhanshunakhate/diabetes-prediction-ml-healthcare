let glucoseChart = null;

function appHistory() {
  return window.DiabetesApp;
}

function formatDate(iso) {
  try {
    const d = new Date(iso);
    return d.toLocaleString();
  } catch {
    return iso;
  }
}

function riskCellClass(key) {
  if (key === "high" || key === "elevated") return "risk-text-high";
  if (key === "low") return "risk-text-low";
  return "risk-text-mod";
}

function renderTable() {
  const tbody = document.querySelector("#historyTable tbody");
  const empty = document.getElementById("historyEmpty");
  const app = appHistory();
  const rows = typeof app?.getHistory === "function" ? app.getHistory() : [];
  tbody.innerHTML = "";

  if (!rows.length) {
    empty.classList.remove("hidden");
    return;
  }
  empty.classList.add("hidden");

  rows.forEach((r) => {
    const tr = document.createElement("tr");
    const rk = r.riskKey || "moderate";
    const highPattern =
      r.result === "Diabetic" ||
      r.result === "Higher-risk pattern" ||
      rk === "high" ||
      rk === "elevated";
    const badgeClass = highPattern ? "badge-danger" : "badge-success";
    tr.innerHTML = `
      <td>${formatDate(r.ts)}</td>
      <td>${r.glucose}</td>
      <td>${r.bmi}</td>
      <td>${r.age}</td>
      <td><span class="badge ${badgeClass}">${r.result}</span></td>
      <td class="${riskCellClass(rk)}">${r.risk}</td>
    `;
    tbody.appendChild(tr);
  });
}

function renderGlucoseChart() {
  const app = appHistory();
  const last = typeof app?.getLastPrediction === "function" ? app.getLastPrediction() : null;
  const canvas = document.getElementById("glucoseCompareChart");
  if (!canvas || typeof Chart === "undefined") return;

  const yourG = last?.features?.Glucose ?? 120;
  const normalRef = 95;
  const highRiskRef = 160;

  if (glucoseChart) glucoseChart.destroy();
  glucoseChart = new Chart(canvas, {
    type: "bar",
    data: {
      labels: ["You", "Normal", "High Risk"],
      datasets: [
        {
          label: "Glucose (mg/dL)",
          data: [yourG, normalRef, highRiskRef],
          backgroundColor: ["rgba(0, 123, 255, 0.75)", "rgba(25, 135, 84, 0.75)", "rgba(224, 49, 49, 0.75)"],
          borderRadius: 8,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        y: { beginAtZero: true, max: 200, ticks: { stepSize: 50 } },
      },
    },
  });

  const ageEl = document.getElementById("ageFactorText");
  if (ageEl && last?.features) {
    const age = last.features.Age;
    let msg = "Risk generally increases with age. ";
    if (age < 35) msg += `Your age (${age}) is often associated with lower baseline population risk; screening intervals should follow your clinician's advice.`;
    else if (age < 50) msg += `Your age group (${age} years) may have moderate screening relevance; discuss A1C or fasting glucose with your provider.`;
    else msg += `Your age group (${age} years) is often emphasized for Type 2 diabetes screening in many guidelines.`;
    ageEl.textContent = msg;
  } else if (ageEl) {
    ageEl.textContent = "Run a prediction to see age-context messaging based on your last assessment.";
  }
}

document.addEventListener("DOMContentLoaded", () => {
  const app = appHistory();
  if (app?.setActiveNav) app.setActiveNav();
  renderTable();
  renderGlucoseChart();

  document.getElementById("btnClearHistory")?.addEventListener("click", () => {
    if (confirm("Clear all saved prediction history on this device?")) {
      if (typeof app?.clearHistory === "function") app.clearHistory();
      renderTable();
      renderGlucoseChart();
    }
  });
});

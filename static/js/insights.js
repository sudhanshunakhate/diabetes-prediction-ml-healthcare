let barChart = null;
let doughnutChart = null;
let lineChart = null;

document.addEventListener("DOMContentLoaded", () => {
  const app = window.DiabetesApp;
  if (app?.setActiveNav) app.setActiveNav();
  const last = typeof app?.getLastPrediction === "function" ? app.getLastPrediction() : null;
  const f = last?.features;
  const res = last?.response;

  if (!f || typeof Chart === "undefined") {
    document.getElementById("insightsEmpty")?.classList.remove("hidden");
    return;
  }

  document.getElementById("insightsEmpty")?.classList.add("hidden");
  document.getElementById("insightsContent")?.classList.remove("hidden");


  const bmiBig = document.getElementById("bmiBig");
  if (bmiBig) bmiBig.textContent = String(f.BMI);

  const yourG = f.Glucose;
  const gCanvas = document.getElementById("chartGlucose");
  if (gCanvas) {
    if (barChart) barChart.destroy();
    barChart = new Chart(gCanvas, {
      type: "bar",
      data: {
        labels: ["You", "Normal", "High Risk"],
        datasets: [
          {
            data: [yourG, 95, 160],
            backgroundColor: ["rgba(0, 123, 255, 0.75)", "rgba(25, 135, 84, 0.75)", "rgba(224, 49, 49, 0.75)"],
            borderRadius: 8,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: { y: { beginAtZero: true, max: 200, ticks: { stepSize: 50 } } },
      },
    });
  }

  const bmi = f.BMI;
  let normal = 0,
    over = 0,
    obese = 0;
  if (bmi < 25) normal = 100;
  else if (bmi < 30) {
    normal = 30;
    over = 70;
  } else {
    normal = 15;
    over = 35;
    obese = 50;
  }
  const bmiCanvas = document.getElementById("chartBmi");
  if (bmiCanvas) {
    if (doughnutChart) doughnutChart.destroy();
    doughnutChart = new Chart(bmiCanvas, {
      type: "doughnut",
      data: {
        labels: ["Normal (<25)", "Overweight (25-30)", "Obese (>30)"],
        datasets: [
          {
            data: [normal, over, obese],
            backgroundColor: ["#198754", "#ffc107", "#e03131"],
            borderWidth: 0,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: "62%",
        plugins: {
          legend: { position: "right" },
        },
      },
    });
  }

  const ages = [20, 30, 40, 50, 60, 70];
  const riskLine = ages.map((a) => Math.min(95, 15 + a * 1.1));
  const ageCanvas = document.getElementById("chartAge");
  if (ageCanvas) {
    if (lineChart) lineChart.destroy();
    lineChart = new Chart(ageCanvas, {
      type: "line",
      data: {
        labels: ages.map((a) => a + "y"),
        datasets: [
          {
            label: "Illustrative risk index",
            data: riskLine,
            borderColor: "#007bff",
            backgroundColor: "rgba(0, 123, 255, 0.1)",
            fill: true,
            tension: 0.35,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: true } },
        scales: { y: { beginAtZero: true, max: 100 } },
      },
    });
  }

  const ageNote = document.getElementById("ageInsightNote");
  if (ageNote) {
    const age = f.Age;
    ageNote.textContent =
      age < 40
        ? `Risk increases with age. Your age (${age}) is on the lower part of the curve above (illustrative only).`
        : `Risk increases with age. Your age (${age}) may warrant regular screening per clinical guidance.`;
  }

  const probEl = document.getElementById("insightsProbSummary");
  if (probEl && res) {
    probEl.textContent = `Last model probability: ${(res.diabetes_probability * 100).toFixed(2)}% (${res.risk_level} risk).`;
  }
});

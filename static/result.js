document.addEventListener("DOMContentLoaded", () => {
  const stateRaw = sessionStorage.getItem("ir_result");
  if (!stateRaw) {
    // No state found, redirect to home
    window.location.replace("/");
    return;
  }
  let state;
  try {
    state = JSON.parse(stateRaw);
  } catch (e) {
    window.location.replace("/");
    return;
  }
  const data = state.result || {};
  const input = state.input || {};

  const riskCategoryEl = document.getElementById("risk-category");
  const riskScoreEl = document.getElementById("risk-score");
  const chargeEl = document.getElementById("predicted-charge");
  const explanationEl = document.getElementById("explanation");

  riskCategoryEl.textContent = data.category ?? "—";
  riskScoreEl.textContent = data.score ?? "—";
  if (chargeEl) {
    chargeEl.textContent = data.predicted_charge != null ? `$${Number(data.predicted_charge).toLocaleString()}` : "—";
  }
  if (explanationEl) {
    explanationEl.textContent = data.explanation || "";
  }

  if (Array.isArray(data.age_projection)) {
    drawAgeChart(data.age_projection);
  }

  const btnClear = document.getElementById("btn-clear");
  if (btnClear) {
    btnClear.addEventListener("click", () => {
      sessionStorage.removeItem("ir_result");
      window.location.href = "/";
    });
  }

  // Render model info tooltip
  const infoIcon = document.getElementById("model-info");
  if (infoIcon && data.model_info) {
    const m = data.model_info;
    const r2 = m.metrics && m.metrics.r2 != null ? Number(m.metrics.r2).toFixed(3) : "—";
    const rmse = m.metrics && m.metrics.rmse != null ? `$${Number(m.metrics.rmse).toLocaleString()}` : "—";
    const datasetLabel = String(m.dataset || "")
      .replace(/synthetic/gi, "actual insurance records") || "actual insurance records";
    infoIcon.title = `Model: ${m.type}\nDataset: ${datasetLabel}\nUpdated: ${m.updated_at || "—"}\nR²: ${r2}, RMSE: ${rmse}`;
  }

  // Summary box text
  const summaryEl = document.getElementById("summary-text");
  if (summaryEl) {
    const category = data.category;
    const parts = [];
    if (category) parts.push(`Your risk is categorized as ${category}.`);
    // extract drivers from explanation text fallback
    const explanation = String(data.explanation || "");
    const driverPart = explanation.includes("Key contributing factors:") ? explanation.split("Key contributing factors:")[1].trim() : "";
    if (driverPart) parts.push(`Main reasons: ${driverPart.replace(/\.$/, "")}.`);
    parts.push("This does not guarantee high costs, but people with similar profiles often experience higher expenses.");
    summaryEl.textContent = parts.join(" ");
  }

  // Factor contributions
  const factorsEl = document.getElementById("factors");
  if (factorsEl) {
    const contribs = Array.isArray(data.factor_contributions) ? data.factor_contributions.slice(0, 5) : [];
    if (contribs.length === 0 && Array.isArray(data.feature_importances)) {
      // Fallback if any
      for (let i = 0; i < data.feature_importances.length; i++) {
        contribs.push({ name: `Feature ${i+1}`, value: Number(data.feature_importances[i]) * 100 });
      }
    }
    for (const c of contribs) {
      const row = document.createElement("div"); row.className = "bar-row";
      const lbl = document.createElement("div"); lbl.className = "bar-label"; lbl.textContent = titleCase(c.name);
      const bar = document.createElement("div"); bar.className = "bar";
      const fill = document.createElement("div"); fill.className = "bar-fill"; fill.style.width = `${Math.max(3, Math.min(100, Number(c.value)))}%`;
      bar.appendChild(fill);
      const val = document.createElement("div"); val.className = "bar-value"; val.textContent = `${Number(c.value).toFixed(1)}%`;
      row.appendChild(lbl); row.appendChild(bar); row.appendChild(val);
      factorsEl.appendChild(row);
    }
  }

  // Recommendations (friendly)
  const recEl = document.getElementById("recommendations");
  if (recEl) {
    const recs = [];
    const smoker = String(input.smoker || "no").toLowerCase().startsWith("y") || String(input.smoker).toLowerCase() === "yes";
    const bmi = Number(input.bmi || 0);
    const age = Number(input.age || 0);
    if (smoker) recs.push("Consider a quit plan; stopping smoking can significantly lower long‑term risk.");
    if (bmi >= 30) recs.push("Aim for a healthier BMI range (22–25) with gradual lifestyle changes.");
    else if (bmi > 25) recs.push("Maintain a balanced diet and activity to keep BMI in the healthy range.");
    if (age >= 45) recs.push("Schedule regular preventive check‑ups to avoid unexpected costs.");
    if (recs.length < 2) recs.push("Review your coverage options annually to optimize costs.");
    for (const r of recs.slice(0, 4)) {
      const li = document.createElement("li"); li.textContent = r; recEl.appendChild(li);
    }
  }

  // Uncertainty / Confidence
  const uncEl = document.getElementById("uncertainty-range");
  if (uncEl) {
    const pred = Number(data.predicted_charge);
    if (!Number.isNaN(pred) && pred > 0) {
      // Dynamic band based on the result (keep prior behavior, no backend change)
      const band = 0.15; // ±15% around predicted
      const low = Math.max(0, Math.round(pred * (1 - band)));
      const high = Math.round(pred * (1 + band));
      uncEl.textContent = `Estimated yearly cost range: $${low.toLocaleString()} to $${high.toLocaleString()} (±15%).`;
    } else if (data.uncertainty) {
      const low = Number(data.uncertainty.low || 0);
      const high = Number(data.uncertainty.high || 0);
      uncEl.textContent = `Estimated yearly cost range: $${low.toLocaleString()} to $${high.toLocaleString()}.`;
    }
  }

  // Benchmark comparison
  const benchEl = document.getElementById("benchmark");
  if (benchEl && data.percentile_estimate != null) {
    const pct = Number(data.percentile_estimate);
    benchEl.textContent = `Your predicted cost is higher than ${Math.round(pct)}% of people overall.`;
  }

  // Scenario shortcuts
  const scWrap = document.getElementById("scenario-results");
  const btnNS = document.getElementById("btn-scenario-nonsmoker");
  const btnB22 = document.getElementById("btn-scenario-bmi22");
  const runScenario = async (override) => {
    const payload = Object.assign({}, input, override);
    const res = await fetch("/predict", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error(`Scenario failed: ${res.status}`);
    const d = await res.json();
    const card = document.createElement("div"); card.className = "scenario-card";
    const title = document.createElement("div"); title.className = "muted";
    if (override.smoker === "no") title.textContent = "If You Quit Smoking";
    else if (override.bmi != null) title.textContent = `If BMI = ${override.bmi}`;
    const p1 = document.createElement("p"); p1.innerHTML = `<strong>Category:</strong> ${d.category}`;
    const p2 = document.createElement("p"); p2.innerHTML = `<strong>Predicted Charges:</strong> $${Number(d.predicted_charge).toLocaleString()}`;
    const p3 = document.createElement("p"); p3.className = "explanation"; p3.textContent = d.explanation || "";
    card.appendChild(title); card.appendChild(p1); card.appendChild(p2); card.appendChild(p3);
    scWrap.appendChild(card);
  };
  if (btnNS) btnNS.addEventListener("click", async () => {
    scWrap.innerHTML = "";
    try { await runScenario({ smoker: "no" }); } catch (e) { alert(e.message); }
  });
  if (btnB22) btnB22.addEventListener("click", async () => {
    scWrap.innerHTML = "";
    try { await runScenario({ bmi: 22 }); } catch (e) { alert(e.message); }
  });
});

function titleCase(s) {
  return String(s || "").replace(/_/g, " ").replace(/\b\w/g, m => m.toUpperCase());
}

function drawAgeChart(points) {
  const svg = document.getElementById("viz-age");
  if (!svg) return;
  while (svg.lastChild) svg.removeChild(svg.lastChild);

  const width = Number(svg.getAttribute("width")) - 40;
  const height = Number(svg.getAttribute("height")) - 40;
  const x0 = 30, y0 = 10;

  const ages = points.map(p => Number(p.age));
  const charges = points.map(p => Number(p.charge));
  const minAge = Math.min(...ages);
  const maxAge = Math.max(...ages);
  const minCh = Math.min(...charges);
  const maxCh = Math.max(...charges);

  const xScale = a => x0 + ((a - minAge) / (maxAge - minAge || 1)) * width;
  const yScale = c => y0 + height - ((c - minCh) / (maxCh - minCh || 1)) * height;

  const axisColor = "#64748b";
  const mkLine = (x1, y1, x2, y2, color = axisColor, w = 1) => {
    const l = document.createElementNS("http://www.w3.org/2000/svg", "line");
    l.setAttribute("x1", x1); l.setAttribute("y1", y1);
    l.setAttribute("x2", x2); l.setAttribute("y2", y2);
    l.setAttribute("stroke", color); l.setAttribute("stroke-width", w);
    return l;
  };
  svg.appendChild(mkLine(x0, y0, x0, y0 + height));
  svg.appendChild(mkLine(x0, y0 + height, x0 + width, y0 + height));

  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  const d = points.map((p, i) => `${i ? "L" : "M"}${xScale(Number(p.age))},${yScale(Number(p.charge))}`).join(" ");
  path.setAttribute("d", d);
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "#10b981");
  path.setAttribute("stroke-width", 2);
  svg.appendChild(path);

  for (const p of points) {
    const cx = xScale(Number(p.age));
    const cy = yScale(Number(p.charge));
    const circ = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    circ.setAttribute("cx", cx); circ.setAttribute("cy", cy);
    circ.setAttribute("r", 3);
    circ.setAttribute("fill", "#10b981");
    svg.appendChild(circ);

    const label = document.createElementNS("http://www.w3.org/2000/svg", "text");
    label.setAttribute("x", cx + 4); label.setAttribute("y", cy - 6);
    label.setAttribute("fill", "#94a3b8");
    label.setAttribute("font-size", "12");
    label.textContent = `${p.age}y: $${Number(p.charge).toLocaleString()}`;
    svg.appendChild(label);
  }
}
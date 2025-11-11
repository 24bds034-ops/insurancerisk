document.addEventListener("DOMContentLoaded", () => {
  const form = document.getElementById("risk-form");
  const resultSection = document.getElementById("result");
  const riskCategoryEl = document.getElementById("risk-category");
  const riskScoreEl = document.getElementById("risk-score");
  const btnPredict = document.getElementById("btn-predict");
  const btnReset = document.getElementById("btn-reset");
  const loadingEl = document.getElementById("loading");

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    // UX: prepare loading state
    if (btnPredict) btnPredict.disabled = true;
    if (loadingEl) loadingEl.classList.remove("hidden");
    if (resultSection) resultSection.classList.add("hidden");

    const formData = new FormData(form);
    const payload = {
      age: formData.get("age"),
      sex: formData.get("sex"),
      bmi: formData.get("bmi"),
      children: formData.get("children"),
      smoker: formData.get("smoker"),
      region: formData.get("region"),
    };

    try {
      const res = await fetch("/predict", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        throw new Error(`Request failed: ${res.status}`);
      }

      const data = await res.json();
      // Store result and inputs, then go to results page
      const state = { result: data, input: payload };
      try {
        sessionStorage.setItem("ir_result", JSON.stringify(state));
      } catch (_) {}
      window.location.href = "/result";
    } catch (err) {
      alert(`Prediction failed: ${err.message}`);
  }
    // UX: clear loading state
    if (btnPredict) btnPredict.disabled = false;
    if (loadingEl) loadingEl.classList.add("hidden");
  });
  
  // Reset button clears form
  if (btnReset) {
    btnReset.addEventListener("click", () => {
      form.reset();
    });
  }
  
  // Chart moved to the results page
});
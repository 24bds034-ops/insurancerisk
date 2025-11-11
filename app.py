from flask import Flask, render_template, request, jsonify
from datetime import datetime
import json
from pathlib import Path
import joblib

app = Flask(__name__)

# Load model and meta if available
BASE_DIR = Path(__file__).parent
MODELS_DIR = BASE_DIR / "models"
MODEL_PATH = MODELS_DIR / "rf_model.pkl"
META_PATH = MODELS_DIR / "meta.json"

rf_model = None
meta = None
if MODEL_PATH.exists() and META_PATH.exists():
    try:
        rf_model = joblib.load(MODEL_PATH)
        meta = json.loads(META_PATH.read_text())
    except Exception:
        rf_model = None
        meta = None


def encode_features(payload):
    age = float(payload.get("age", 0) or 0)
    sex_val = str(payload.get("sex", "female")).strip().lower()
    sex_map = (meta or {}).get("sex_map", {"female": 0, "male": 1})
    sex = int(sex_map.get(sex_val, 0))
    bmi = float(payload.get("bmi", 0) or 0)
    children = int(payload.get("children", 0) or 0)
    smoker_val = str(payload.get("smoker", "no")).strip().lower()
    smoker = 1 if smoker_val in ("yes", "true", "1", "y") else 0
    region_val = str(payload.get("region", "")).strip().lower()
    region_map = (meta or {}).get("region_map", {
        "northwest": 0,
        "northeast": 1,
        "southwest": 2,
        "southeast": 3,
    })
    region = region_map.get(region_val, 0)
    # Keep feature order consistent with training
    return [age, sex, bmi, children, smoker, region]


def category_from_charge(predicted_charge):
    thresholds = ((meta or {}).get("risk_thresholds") or {})
    p25 = thresholds.get("p25", 12000)
    p50 = thresholds.get("p50", 18000)
    p75 = thresholds.get("p75", 26000)
    if predicted_charge < p25:
        return "Low"
    if predicted_charge < p50:
        return "Moderate"
    if predicted_charge < p75:
        return "High"
    return "Very High"


def compute_model_risk(payload):
    if rf_model is None:
        # Fallback to static rule if model not loaded
        # Use simple score scaled to represent risk score
        age = float(payload.get("age", 0) or 0)
        bmi = float(payload.get("bmi", 0) or 0)
        children = int(payload.get("children", 0) or 0)
        smoker_val = str(payload.get("smoker", "no")).strip().lower()
        smoker = smoker_val in ("yes", "true", "1", "y")
        region = str(payload.get("region", "")).strip().lower()
        score = 10.0 + max(age - 18, 0) * 0.5 + max(bmi - 21, 0) * 0.7 + children * 1.5 + (20 if smoker else 0)
        score = max(0.0, min(score, 100.0))
        category = "Low" if score < 20 else "Moderate" if score < 40 else "High" if score < 60 else "Very High"
        return {"score": round(score, 1), "category": category, "predicted_charge": None}

    features = encode_features(payload)
    predicted_charge = float(rf_model.predict([features])[0])
    category = category_from_charge(predicted_charge)
    # Convert predicted charge to a 0-100 score via simple min-max using thresholds
    thresholds = ((meta or {}).get("risk_thresholds") or {})
    min_c = 0.0
    max_c = float(thresholds.get("p75", predicted_charge)) * 1.5
    score = 100.0 * (predicted_charge - min_c) / (max_c - min_c) if max_c > min_c else 0.0
    score = max(0.0, min(score, 100.0))
    # Build explanation text
    age = float(payload.get("age", 0) or 0)
    bmi = float(payload.get("bmi", 0) or 0)
    smoker_val = str(payload.get("smoker", "no")).strip().lower()
    region_val = str(payload.get("region", "")).strip().lower()
    sex_val = str(payload.get("sex", "female")).strip().lower()
    drivers = []
    if age >= 50:
        drivers.append("older age")
    if bmi >= 30:
        drivers.append("high BMI")
    if smoker_val in ("yes", "true", "1", "y"):
        drivers.append("smoking status")
    if region_val in ("southeast", "northeast"):
        drivers.append(f"region ({region_val})")
    if sex_val == "male":
        drivers.append("sex (male)")
    if not drivers:
        drivers_text = "balanced profile without strong risk drivers"
    else:
        drivers_text = ", ".join(drivers)

    explanation = (
        f"Predicted annual charges are ${predicted_charge:,.2f}, categorized as {category}. "
        f"Key contributing factors: {drivers_text}."
    )

    # Factor contributions from feature importances (heuristic visualization)
    contributions = []
    try:
        importances = list(getattr(rf_model, "feature_importances_", []))
        names = (meta or {}).get("feature_order", ["age","sex","bmi","children","smoker","region"])
        total = sum(importances) or 1.0
        for n, v in zip(names, importances):
            contributions.append({"name": n, "value": round(100.0 * (v / total), 2)})
        contributions.sort(key=lambda x: x["value"], reverse=True)
    except Exception:
        contributions = []

    # Uncertainty using RMSE under normal-residual assumption
    rmse = float(((meta or {}).get("metrics", {}).get("rmse", 2000.0)))
    range68 = {
        "low": max(0.0, predicted_charge - 1.0 * rmse),
        "high": predicted_charge + 1.0 * rmse,
    }
    range95 = {
        "low": max(0.0, predicted_charge - 2.0 * rmse),
        "high": predicted_charge + 2.0 * rmse,
    }

    # Percentile estimate using quartile thresholds (rough)
    p25 = float(((meta or {}).get("risk_thresholds", {}).get("p25", 12000)))
    p50 = float(((meta or {}).get("risk_thresholds", {}).get("p50", 18000)))
    p75 = float(((meta or {}).get("risk_thresholds", {}).get("p75", 26000)))
    if predicted_charge < p25:
        percentile = max(1.0, 25.0 * (predicted_charge / max(p25, 1.0)))
    elif predicted_charge < p50:
        percentile = 25.0 + 25.0 * ((predicted_charge - p25) / max(p50 - p25, 1.0))
    elif predicted_charge < p75:
        percentile = 50.0 + 25.0 * ((predicted_charge - p50) / max(p75 - p50, 1.0))
    else:
        # Cap at 95th for stability
        percentile = min(95.0, 75.0 + 20.0 * ((predicted_charge - p75) / max(p75, 1.0)))

    # Model info for tooltip
    updated_ts = None
    try:
        updated_ts = max(MODEL_PATH.stat().st_mtime, META_PATH.stat().st_mtime)
    except Exception:
        updated_ts = None
    model_info = {
        "type": "RandomForestRegressor",
        "dataset": "synthetic/public",
        "updated_at": datetime.fromtimestamp(updated_ts).isoformat() if updated_ts else None,
        "metrics": (meta or {}).get("metrics", {})
    }

    # Create an age projection visualization (future risk scenario)
    age_projection_years = [0, 5, 10, 15]
    age_projection = []
    for inc in age_projection_years:
        scenario = payload.copy()
        scenario["age"] = age + inc
        chg = float(rf_model.predict([encode_features(scenario)])[0])
        age_projection.append({"age": scenario["age"], "charge": round(chg, 2)})

    return {
        "score": round(score, 1),
        "category": category,
        "predicted_charge": round(predicted_charge, 2),
        "explanation": explanation,
        "age_projection": age_projection,
        "factor_contributions": contributions,
        "uncertainty": {
            "rmse": round(rmse, 2),
            "range68": {"low": round(range68["low"], 2), "high": round(range68["high"], 2)},
            "range95": {"low": round(range95["low"], 2), "high": round(range95["high"], 2)},
            "method": "RMSE-based confidence under normal residual assumption"
        },
        "percentile_estimate": round(percentile, 1),
        "model_info": model_info,
    }


@app.route("/")
def index():
    return render_template("index.html")

@app.route("/result")
def result_page():
    return render_template("result.html")


@app.route("/predict", methods=["POST"])
def predict():
    data = request.get_json(force=True, silent=True) or {}
    result = compute_model_risk(data)
    return jsonify(result)


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=8000, debug=True)
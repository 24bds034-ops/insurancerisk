import os
import json
from pathlib import Path

import pandas as pd
from sklearn.ensemble import RandomForestRegressor
from sklearn.model_selection import train_test_split
from sklearn.metrics import r2_score, mean_squared_error
import joblib


DATA_PATH = Path(__file__).parent / "insurance_synthetic.csv"
MODELS_DIR = Path(__file__).parent / "models"
MODEL_PATH = MODELS_DIR / "rf_model.pkl"
META_PATH = MODELS_DIR / "meta.json"


REGION_MAP = {
    "northwest": 0,
    "northeast": 1,
    "southwest": 2,
    "southeast": 3,
}

SEX_MAP = {
    "female": 0,
    "male": 1,
}


def load_data():
    df = pd.read_csv(DATA_PATH)
    df["smoker"] = df["smoker"].str.strip().str.lower().map({"yes": 1, "no": 0})
    df["region"] = df["region"].str.strip().str.lower().map(REGION_MAP)
    df["sex"] = df["sex"].str.strip().str.lower().map(SEX_MAP)
    return df


def train_and_save():
    MODELS_DIR.mkdir(exist_ok=True)

    df = load_data()
    feature_cols = ["age", "sex", "bmi", "children", "smoker", "region"]
    X = df[feature_cols]
    y = df["charges"]

    X_train, X_test, y_train, y_test = train_test_split(
        X, y, test_size=0.2, random_state=42
    )

    model = RandomForestRegressor(
        n_estimators=300,
        max_depth=None,
        min_samples_split=2,
        min_samples_leaf=1,
        random_state=42,
        n_jobs=-1,
    )
    model.fit(X_train, y_train)

    y_pred = model.predict(X_test)
    r2 = r2_score(y_test, y_pred)
    # Compute RMSE manually to avoid version-specific issues
    rmse = float(((y_pred - y_test.values) ** 2).mean() ** 0.5)

    joblib.dump(model, MODEL_PATH)

    # Percentile thresholds for risk categories based on training target distribution
    p25 = float(y.quantile(0.25))
    p50 = float(y.quantile(0.50))
    p75 = float(y.quantile(0.75))

    meta = {
        "region_map": REGION_MAP,
        "sex_map": SEX_MAP,
        "feature_order": feature_cols,
        "risk_thresholds": {"p25": p25, "p50": p50, "p75": p75},
        "metrics": {"r2": r2, "rmse": rmse},
    }
    META_PATH.write_text(json.dumps(meta, indent=2))

    print("Saved model to", MODEL_PATH)
    print("Saved meta to", META_PATH)
    print(f"R2: {r2:.4f} | RMSE: {rmse:.2f}")


if __name__ == "__main__":
    train_and_save()
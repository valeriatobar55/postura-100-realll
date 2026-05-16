import json
import sys
from pathlib import Path

import joblib
import pandas as pd
import xgboost  # noqa: F401


if getattr(sys, "frozen", False):
    BASE_DIR = Path(sys.executable).resolve().parent
else:
    BASE_DIR = Path(__file__).resolve().parent
MODEL_PATH = BASE_DIR / "modelo_postura_xgboost.pkl"
FEATURE_COLUMNS = [
    "angulo_cuello",
    "angulo_hombros",
    "inclinacion_cabeza",
    "distancia_oreja_hombro",
]
LABELS = {
    0: "buena",
    1: "mala",
    "0": "buena",
    "1": "mala",
    "buena": "buena",
    "mala": "mala",
}


def read_payload():
    raw_payload = sys.stdin.read().strip()
    if not raw_payload and len(sys.argv) > 1:
        raw_payload = sys.argv[1]

    if not raw_payload:
        raise ValueError("No se recibieron features para predecir.")

    return json.loads(raw_payload)


def normalize_features(payload):
    if isinstance(payload, dict) and "features" in payload:
        payload = payload["features"]

    if isinstance(payload, list):
        values = payload
    elif isinstance(payload, dict):
        values = [payload.get(column) for column in FEATURE_COLUMNS]
    else:
        raise ValueError("Las features deben llegar como objeto o arreglo JSON.")

    if len(values) != len(FEATURE_COLUMNS):
        raise ValueError(f"Se esperaban {len(FEATURE_COLUMNS)} features.")

    try:
        return [float(value) for value in values]
    except (TypeError, ValueError) as error:
        raise ValueError("Todas las features deben ser numericas.") from error


def posture_from_prediction(prediction):
    postura = LABELS.get(prediction, LABELS.get(str(prediction), str(prediction).lower()))
    if postura not in {"buena", "mala"}:
        raise ValueError(f"Prediccion no reconocida: {prediction}")
    return postura


def predict_payload(model, payload):
    features = normalize_features(payload)
    row = pd.DataFrame([features], columns=FEATURE_COLUMNS)
    prediction = model.predict(row)[0]
    postura = posture_from_prediction(prediction)
    confianza = 1.0

    if hasattr(model, "predict_proba"):
        probabilities = model.predict_proba(row)[0]
        classes = list(getattr(model, "classes_", []))
        if prediction in classes:
            confianza = float(probabilities[classes.index(prediction)])
        else:
            confianza = float(max(probabilities))

    return {
        "postura": postura,
        "confianza": round(confianza, 4),
    }


def load_model():
    if not MODEL_PATH.exists():
        raise FileNotFoundError(f"No existe el modelo: {MODEL_PATH}")

    return joblib.load(MODEL_PATH)


def run_once():
    model = load_model()
    payload = read_payload()
    print(json.dumps(predict_payload(model, payload), ensure_ascii=False))


def run_server():
    model = load_model()
    print("modelo cargado, esperando features", file=sys.stderr, flush=True)

    for line in sys.stdin:
        raw_payload = line.strip()
        if not raw_payload:
            continue

        request_id = None
        try:
            payload = json.loads(raw_payload)
            if isinstance(payload, dict):
                request_id = payload.get("id")
            result = predict_payload(model, payload)
            if request_id is not None:
                result["id"] = request_id
            print(json.dumps(result, ensure_ascii=False), flush=True)
        except Exception as error:
            response = {"error": str(error)}
            if request_id is not None:
                response["id"] = request_id
            print(json.dumps(response, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    try:
        if "--serve" in sys.argv:
            run_server()
        else:
            run_once()
    except Exception as error:
        print(json.dumps({"error": str(error)}, ensure_ascii=False), file=sys.stderr)
        sys.exit(1)

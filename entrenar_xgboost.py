from pathlib import Path

import joblib
import pandas as pd
from sklearn.metrics import accuracy_score, classification_report, confusion_matrix
from sklearn.model_selection import train_test_split
from xgboost import XGBClassifier


CSV_PATH = Path("datos_postura.csv")
MODEL_PATH = Path("modelo_postura_xgboost.pkl")
REPORT_PATH = Path("reporte_validacion_xgboost.txt")

COLUMNS = [
    "angulo_cuello",
    "angulo_hombros",
    "inclinacion_cabeza",
    "distancia_oreja_hombro",
    "postura",
]

FEATURE_COLUMNS = [
    "angulo_cuello",
    "angulo_hombros",
    "inclinacion_cabeza",
    "distancia_oreja_hombro",
]

LABELS = {
    "buena": 0,
    "mala": 1,
}


def load_dataset() -> pd.DataFrame:
    if not CSV_PATH.exists():
      raise FileNotFoundError(f"No existe {CSV_PATH}. Primero recolecta datos desde la app.")

    if CSV_PATH.stat().st_size == 0:
      raise ValueError(f"{CSV_PATH} esta vacio. Primero guarda muestras con las teclas b y m.")

    df = pd.read_csv(CSV_PATH)
    missing_columns = [column for column in COLUMNS if column not in df.columns]
    if missing_columns:
      raise ValueError(f"Faltan columnas en el CSV: {', '.join(missing_columns)}")

    df = df[COLUMNS].copy()
    df["postura"] = df["postura"].astype(str).str.strip().str.lower()
    df = df[df["postura"].isin(LABELS)]

    for column in FEATURE_COLUMNS:
      df[column] = pd.to_numeric(df[column], errors="coerce")

    df = df.dropna(subset=FEATURE_COLUMNS + ["postura"])

    if df.empty:
      raise ValueError("No hay filas validas para entrenar despues de limpiar el CSV.")

    class_counts = df["postura"].value_counts()
    for label in LABELS:
      if class_counts.get(label, 0) < 2:
        raise ValueError(
            f"Necesitas al menos 2 muestras de postura '{label}' para entrenar y validar. "
            f"Conteo actual: {class_counts.to_dict()}"
        )

    if len(df) < 20:
      print("Aviso: tienes menos de 20 muestras. El resultado sirve solo como prueba tecnica.")

    return df


def train_and_validate(df: pd.DataFrame) -> str:
    x = df[FEATURE_COLUMNS]
    y = df["postura"].map(LABELS)

    test_size = 0.2 if len(df) >= 20 else 0.5

    x_train, x_test, y_train, y_test = train_test_split(
        x,
        y,
        test_size=test_size,
        random_state=42,
        stratify=y,
    )

    model = XGBClassifier(
        n_estimators=100,
        max_depth=3,
        learning_rate=0.1,
        subsample=0.9,
        colsample_bytree=0.9,
        eval_metric="logloss",
        random_state=42,
    )

    model.fit(x_train, y_train)
    predictions = model.predict(x_test)

    accuracy = accuracy_score(y_test, predictions)
    report = classification_report(
        y_test,
        predictions,
        target_names=["buena", "mala"],
        zero_division=0,
    )
    matrix = confusion_matrix(y_test, predictions)

    output = [
        "Validacion XGBoost - Postura",
        "",
        f"Filas totales: {len(df)}",
        f"Entrenamiento: {len(x_train)}",
        f"Validacion: {len(x_test)}",
        f"Accuracy: {accuracy:.4f}",
        "",
        "Distribucion de clases:",
        str(df["postura"].value_counts().to_dict()),
        "",
        "Classification report:",
        report,
        "Matriz de confusion:",
        str(matrix),
        "",
        f"Modelo guardado en: {MODEL_PATH}",
    ]

    joblib.dump(model, MODEL_PATH)
    REPORT_PATH.write_text("\n".join(output), encoding="utf-8")
    return "\n".join(output)


def main() -> None:
    df = load_dataset()
    result = train_and_validate(df)
    print(result)


if __name__ == "__main__":
    main()

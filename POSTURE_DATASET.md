# Dataset de postura para XGBoost

La app no debe enviar imagen cruda al modelo. El modelo debe recibir features numericas derivadas de MediaPipe Pose por frame o por ventana temporal.

## Fuente

- `poseLandmarks`: landmarks 2D normalizados y `z` normalizado.
- `poseWorldLandmarks`: landmarks 3D en coordenadas mundo cuando MediaPipe los entrega.
- `posture-engine.js`: define el contrato de features en `POSTURE_FEATURE_NAMES`.

## Labels recomendados

Cada muestra puede tener clasificacion binaria y multilabel:

- `label_posture`: `good` o `bad`
- `label_forward_head`: 0/1
- `label_rounded_back`: 0/1
- `label_shoulder_misalignment`: 0/1
- `label_trunk_lean`: 0/1

## Features actuales

- `visibility_score`
- `shoulder_width_2d`
- `torso_length_2d`
- `ear_y_diff_norm`
- `shoulder_y_diff_norm`
- `nose_shoulder_x_offset_norm`
- `shoulder_hip_x_offset_norm`
- `head_forward_z_norm`
- `shoulder_forward_z_norm`
- `slouch_z_norm`
- `neck_lateral_angle_deg`
- `trunk_lateral_angle_deg`
- `neck_forward_angle_deg`
- `trunk_forward_angle_deg`
- `head_drop_norm`
- `shoulder_elevation_norm`

## Flujo de captura

1. Grabar sesiones cortas de 30 a 90 segundos por persona.
2. Capturar postura neutral, cabeza adelantada, espalda redondeada, hombros elevados/desalineados y tronco inclinado.
3. Etiquetar por ventana de 1 a 2 segundos, no por frame aislado.
4. Balancear clases: buena postura, cada tipo de problema y combinaciones reales.
5. Separar train/test por persona, no por frame, para medir generalizacion real.

En modo administrativo, el renderer expone `window.postureDatasetRecorder`. Desde DevTools se puede inspeccionar `window.postureDatasetRecorder.toRows()` o exportar `window.postureDatasetRecorder.toCsv()`.

## Integracion XGBoost futura

Entrenar dos tipos de modelo:

- Modelo binario: `good` vs `bad`.
- Modelos multilabel o one-vs-rest: `forward_head`, `rounded_back`, `shoulder_misalignment`, `trunk_lean`.

En runtime, reemplazar o complementar `classifyPostureFrame()` con una funcion `predictPosture(features)` que reciba el vector en el orden de `POSTURE_FEATURE_NAMES`.

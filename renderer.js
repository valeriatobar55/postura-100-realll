const video = document.getElementById('camera');
const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');
const postureDebugPanel = document.getElementById('postureDebugPanel');

const status = document.getElementById('status');
const statusPanel = document.getElementById('statusPanel');
const statusPill = document.getElementById('statusPill');

const btnIniciar = document.getElementById('btnIniciar');
const btnDetener = document.getElementById('btnDetener');
const monitorInfo = document.getElementById('monitorInfo');
const timerInfo = document.getElementById('timerInfo');

const inputNombre = document.getElementById('nombreUsuario');
const btnGuardarUsuario = document.getElementById('btnGuardarUsuario');
const usuarioActualText = document.getElementById('usuarioActual');
const usuarioActualTop = document.getElementById('usuarioActualTop');

const tablaHistorial = document.getElementById('tablaHistorial');
const historialBody = document.getElementById('historialBody');
const sinHistorial = document.getElementById('sinHistorial');

const totalEventos = document.getElementById('totalEventos');
const totalTiempo = document.getElementById('totalTiempo');
const ultimoEvento = document.getElementById('ultimoEvento');

const chartCanvas = document.getElementById('chartCanvas');
const chartCtx = chartCanvas.getContext('2d');

const scoreValue = document.getElementById('scoreValue');
const quickScoreValue = document.getElementById('quickScoreValue');
const scoreRing = document.getElementById('scoreRing');
const duracionSesion = document.getElementById('duracionSesion');

const issueHead = document.getElementById('issueHead');
const issueHeadValue = document.getElementById('issueHeadValue');
const issueShoulder = document.getElementById('issueShoulder');
const issueShoulderValue = document.getElementById('issueShoulderValue');
const issueClose = document.getElementById('issueClose');
const issueCloseValue = document.getElementById('issueCloseValue');

const btnGuia = document.getElementById('btnGuia');
const guideModal = document.getElementById('guideModal');
const btnCerrarGuia = document.getElementById('btnCerrarGuia');
const btnRegistros = document.getElementById('btnRegistros');
const recordsModal = document.getElementById('recordsModal');
const btnCerrarRegistros = document.getElementById('btnCerrarRegistros');
const btnExportarPdf = document.getElementById('btnExportarPdf');
const registroMes = document.getElementById('registroMes');
const registroAnio = document.getElementById('registroAnio');
const registroPosturaChartCanvas = document.getElementById('registroPosturaChart');
const registroTipoRiesgo = document.getElementById('registroTipoRiesgo');
const registroFactorRiesgo = document.getElementById('registroFactorRiesgo');
const registroDescripcion = document.getElementById('registroDescripcion');
const registroHoras = document.getElementById('registroHoras');
const registroEventos = document.getElementById('registroEventos');
const registroAlertas = document.getElementById('registroAlertas');
const registroBuena = document.getElementById('registroBuena');
const registroMala = document.getElementById('registroMala');
const registroTiempoMala = document.getElementById('registroTiempoMala');
const registroObservaciones = document.getElementById('registroObservaciones');
const registroFrecuencia = document.getElementById('registroFrecuencia');
const btnPanel = document.getElementById('btnPanel');
const infoPanel = document.getElementById('infoPanel');
const btnCerrarPanel = document.getElementById('btnCerrarPanel');

const { ipcRenderer } = require('electron');
const Chart = require('chart.js/auto');
const PostureEngine = window.PostureEngine;

let stream = null;
let poseDetector = null;
let monitoreoActivo = false;
let frameLoopActivo = false;
let frameLoopRafId = null;
let frameLoopTimerId = null;
let frameLoopCallback = null;
let malaPosturaSegundos = 0;
let intervaloTiempo = null;
let intervaloAlertaVisual = null;
let procesandoPostura = false;
let usuarioIdActual = null;

let segundosSesion = 0;
let segundosBuenaPostura = 0;
let segundosMalaPosturaSesion = 0;
let ultimosDatosPosturaCsv = null;
window.ultimaMuestraPosturaCsv = null;
let prediccionPosturaPendiente = false;
let ultimaPrediccionPostura = null;
let ultimaPrediccionPosturaValida = null;
let ultimoRegistroMensual = null;
let registroPosturaChart = null;
let ultimoEnvioPrediccionPosturaMs = 0;
let ultimoFrameMediaPipeMs = 0;
let ultimoResultadoMediaPipeMs = 0;
let ultimoLogSegundoPlanoMs = 0;
const INTERVALO_PREDICCION_POSTURA_MS = 500;

let contadorForwardHead = 0;
let contadorShoulderMisalignment = 0;
let contadorRoundedBackOrTrunkLean = 0;

let ultimoProblemaDetectado = {
  forwardHead: false,
  roundedBack: false,
  shoulderMisalignment: false,
  trunkLean: false
};

// =========================
// CONFIGURACIÓN
// =========================

// true = 10 minutos
// false = 20 minutos reales
const MODO_PRUEBA = true;
const TIEMPO_LIMITE = MODO_PRUEBA ? 600 : 1200;

// Motor de postura: features numericas + reglas biomecanicas + suavizado temporal.
const posturaSmoother = PostureEngine.createTemporalSmoother({
  windowMs: 1600,
  minSamples: 8,
  badScoreThreshold: 0.62,
  problemThreshold: 0.55
});

const datasetRecorder = PostureEngine.createDatasetRecorder();
window.postureDatasetRecorder = datasetRecorder;

// =========================
// UTILIDADES
// =========================

function actualizarEstado(texto, tipo) {
  const textoCapitalizado = texto.charAt(0).toUpperCase() + texto.slice(1);
  status.textContent = textoCapitalizado;
  if (statusPanel) statusPanel.textContent = textoCapitalizado;
  statusPill.textContent = `Estado: ${texto}`;
  statusPill.className = `status-pill ${tipo}`;
}

function camaraActiva() {
  return Boolean(stream && stream.getVideoTracks().some((track) => track.readyState === 'live' && track.enabled));
}

function xgboostActivo() {
  return Boolean(monitoreoActivo && (ultimosDatosPosturaCsv || prediccionPosturaPendiente || ultimaPrediccionPosturaValida));
}

function logEstadoSegundoPlano(origen) {
  const ahora = Date.now();
  if (ahora - ultimoLogSegundoPlanoMs < 1000) return;
  ultimoLogSegundoPlanoMs = ahora;

  console.log('[background]', origen);
  console.log('[background] ventana oculta pero monitoreo activo:', document.hidden, monitoreoActivo);
  console.log('[background] camara activa:', camaraActiva());
  console.log('[background] MediaPipe activo:', Boolean(poseDetector && frameLoopActivo), 'ultimo frame:', ultimoFrameMediaPipeMs || 'sin frames', 'ultimo resultado:', ultimoResultadoMediaPipeMs || 'sin resultados');
  console.log('[background] XGBoost activo:', xgboostActivo(), 'pendiente:', prediccionPosturaPendiente);
  console.log('[background] ultima prediccion valida:', ultimaPrediccionPosturaValida || 'sin prediccion valida');
}

function obtenerFrameAlerta() {
  try {
    return canvas.toDataURL('image/jpeg', 0.78);
  } catch (error) {
    console.error('No se pudo capturar el frame de alerta:', error);
    return null;
  }
}

function mostrarAlertaVisualPostura() {
  const frameInicial = obtenerFrameAlerta();
  ipcRenderer.send('mostrar-alerta', frameInicial);

  if (intervaloAlertaVisual) {
    clearInterval(intervaloAlertaVisual);
  }

  const inicio = Date.now();
  intervaloAlertaVisual = setInterval(() => {
    if (Date.now() - inicio > 8500) {
      clearInterval(intervaloAlertaVisual);
      intervaloAlertaVisual = null;
      return;
    }

    ipcRenderer.send('actualizar-alerta-postura', obtenerFrameAlerta());
  }, 180);
}

function formatearFecha(fechaTexto) {
  const fecha = new Date(fechaTexto);
  if (isNaN(fecha)) return fechaTexto;

  return fecha.toLocaleString('es-CO', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

// =========================
// CÁMARA Y MEDIAPIPE
// =========================

async function iniciarCamara() {
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: true,
      audio: false
    });

    video.srcObject = stream;

    video.onloadedmetadata = async () => {
      try {
        await video.play();
        ajustarCanvasAlVideo();
        await iniciarPose();
        actualizarEstado('cámara activa', 'buena');
      } catch (error) {
        console.error('Error al iniciar el video:', error);
        actualizarEstado('error al iniciar video', 'mala');
      }
    };
  } catch (error) {
    console.error('Error al acceder a la cámara:', error);
    actualizarEstado('no se pudo abrir la cámara', 'mala');
  }
}

function ajustarCanvasAlVideo() {
  if (video.videoWidth && video.videoHeight) {
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
  }
}

async function iniciarPose() {
  if (poseDetector) {
    console.log('[monitor] MediaPipe ya estaba inicializado.');
    return;
  }

  poseDetector = new Pose({
    locateFile: (file) => `node_modules/@mediapipe/pose/${file}`
  });

  poseDetector.setOptions({
    modelComplexity: 1,
    smoothLandmarks: true,
    enableSegmentation: false,
    minDetectionConfidence: 0.6,
    minTrackingConfidence: 0.6
  });

  poseDetector.onResults(onPoseResults);
  procesarFrames();
  console.log('[monitor] MediaPipe activo.');
}

function procesarFrames() {
  if (frameLoopActivo) return;
  frameLoopActivo = true;

  async function frameLoop() {
    frameLoopRafId = null;
    frameLoopTimerId = null;

    if (!frameLoopActivo) return;

    try {
      if (video.readyState >= 2 && poseDetector && camaraActiva()) {
        ultimoFrameMediaPipeMs = Date.now();
        await poseDetector.send({ image: video });
      }
    } catch (error) {
      console.error('[monitor] Error en frame MediaPipe:', error);
    }

    if (document.hidden) {
      frameLoopTimerId = setTimeout(frameLoop, 100);
    } else {
      frameLoopRafId = requestAnimationFrame(frameLoop);
    }
  }

  frameLoopCallback = frameLoop;
  frameLoop();
}

function asegurarFrameLoopSegundoPlano() {
  if (!frameLoopActivo || !frameLoopCallback) return;

  if (frameLoopRafId !== null) {
    cancelAnimationFrame(frameLoopRafId);
    frameLoopRafId = null;
  }

  if (frameLoopTimerId === null) {
    frameLoopTimerId = setTimeout(frameLoopCallback, 0);
  }
}

function detenerProcesamientoPosturaParaSalir() {
  frameLoopActivo = false;

  if (frameLoopRafId !== null) {
    cancelAnimationFrame(frameLoopRafId);
    frameLoopRafId = null;
  }

  if (frameLoopTimerId !== null) {
    clearTimeout(frameLoopTimerId);
    frameLoopTimerId = null;
  }

  if (poseDetector && typeof poseDetector.close === 'function') {
    poseDetector.close();
  }
  poseDetector = null;
  frameLoopCallback = null;

  if (stream) {
    stream.getTracks().forEach((track) => track.stop());
    stream = null;
  }

  prediccionPosturaPendiente = false;
  detenerMonitoreo();
  console.log('[background] Salir: camara, MediaPipe, timers y prediccion detenidos.');
}

// =========================
// MOTOR DE POSTURA
// =========================

function dibujarLineasGuia(centerShoulderX, centerShoulderY, nose, centerHipX, centerHipY) {
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.65)';
  ctx.lineWidth = 2;

  if (nose) {
    ctx.beginPath();
    ctx.moveTo(nose.x * canvas.width, nose.y * canvas.height);
    ctx.lineTo(centerShoulderX * canvas.width, centerShoulderY * canvas.height);
    ctx.stroke();
  }

  if (centerHipX !== null && centerHipY !== null) {
    ctx.beginPath();
    ctx.moveTo(centerShoulderX * canvas.width, centerShoulderY * canvas.height);
    ctx.lineTo(centerHipX * canvas.width, centerHipY * canvas.height);
    ctx.stroke();
  }

  ctx.restore();
}

function dibujarDebugPostura(featureResult, classification, temporalState) {
  if (!postureDebugPanel) return;

  const features = featureResult.features || {};
  const problems = temporalState.problems || classification.problems || {};

  postureDebugPanel.innerHTML = `
    <div class="debug-title">metricas</div>
    <div class="debug-row">
      <span class="debug-label">3D</span>
      <span class="debug-value">${featureResult.hasWorldLandmarks ? 'world' : 'normal'}</span>
    </div>
    <div class="debug-row">
      <span class="debug-label">Head Z</span>
      <span class="debug-value">${(features.head_forward_z_norm || 0).toFixed(3)}</span>
    </div>
    <div class="debug-row">
      <span class="debug-label">Back Z</span>
      <span class="debug-value">${(features.slouch_z_norm || 0).toFixed(3)}</span>
    </div>
    <div class="debug-row">
      <span class="debug-label">Score</span>
      <span class="debug-value">${Math.round((temporalState.avgBadScore || classification.badScore || 0) * 100)}%</span>
    </div>
    <div class="debug-row">
      <span class="debug-label">Flags</span>
      <span class="debug-value">FH:${problems.forwardHead ? 'si' : 'no'} RB:${problems.roundedBack ? 'si' : 'no'} SH:${problems.shoulderMisalignment ? 'si' : 'no'} TR:${problems.trunkLean ? 'si' : 'no'}</span>
    </div>
  `;
}

function construirDatosPosturaCsv(featureResult) {
  const features = featureResult.features || {};
  const points = featureResult.points || {};

  return {
    angulo_cuello: Number(features.neck_forward_angle_deg || 0).toFixed(6),
    angulo_hombros: Number(features.shoulder_y_diff_norm || 0).toFixed(6),
    inclinacion_cabeza: Number(features.neck_lateral_angle_deg || 0).toFixed(6),
    distancia_oreja_hombro: points.headCenter && points.shoulderCenter
      ? Math.hypot(points.headCenter.x - points.shoulderCenter.x, points.headCenter.y - points.shoulderCenter.y).toFixed(6)
      : '0.000000'
  };
}

function aplicarPrediccionPostura(postura, confianza = 1) {
  ultimaPrediccionPostura = postura;
  ultimaPrediccionPosturaValida = postura;
  procesandoPostura = postura === 'mala';
  console.log('[monitor] ultima prediccion valida:', postura, 'confianza:', confianza);

  if (!monitoreoActivo) return;

  if (procesandoPostura) {
    actualizarEstado('mala postura detectada', 'mala');
  } else {
    actualizarEstado('buena postura', 'buena');
  }
}

async function solicitarPrediccionPostura(datosPostura) {
  const ahora = Date.now();
  if (prediccionPosturaPendiente || ahora - ultimoEnvioPrediccionPosturaMs < INTERVALO_PREDICCION_POSTURA_MS) {
    return;
  }

  prediccionPosturaPendiente = true;
  ultimoEnvioPrediccionPosturaMs = ahora;
  console.log('[monitor] XGBoost features enviadas:', datosPostura);

  try {
    const resultado = await ipcRenderer.invoke('predecir-postura', datosPostura);
    if (resultado && (resultado.postura === 'buena' || resultado.postura === 'mala')) {
      console.log('[monitor] XGBoost prediccion recibida:', resultado);
      aplicarPrediccionPostura(resultado.postura, Number(resultado.confianza || 0));
    }
  } catch (error) {
    console.error('Error al predecir postura con el modelo:', error);
  } finally {
    prediccionPosturaPendiente = false;
  }
}

async function guardarDatosPosturaCsv(postura) {
  if (!ultimosDatosPosturaCsv) {
    console.log('Aun no hay datos de postura validos para guardar.');
    return;
  }

  try {
    await ipcRenderer.invoke('guardar-datos-postura-csv', {
      ...ultimosDatosPosturaCsv,
      postura
    });
    console.log(`Muestra guardada: ${postura}`);
  } catch (error) {
    console.error('Error al guardar datos de postura en CSV:', error);
  }
}

function onPoseResults(results) {
  ultimoResultadoMediaPipeMs = Date.now();

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  if (results.image) {
    ctx.drawImage(results.image, 0, 0, canvas.width, canvas.height);
  }

  if (!results.poseLandmarks) {
    if (monitoreoActivo) {
      actualizarEstado('no se detecta el cuerpo', 'neutral');
      procesandoPostura = false;
    }
    return;
  }

  drawConnectors(ctx, results.poseLandmarks, POSE_CONNECTIONS, {
    color: '#22c55e',
    lineWidth: 2
  });

  drawLandmarks(ctx, results.poseLandmarks, {
    color: '#ef4444',
    lineWidth: 1,
    radius: 4
  });

  const featureResult = PostureEngine.extractPostureFeatures(results);

  if (!featureResult.valid) {
    if (monitoreoActivo) {
      actualizarEstado('puntos insuficientes', 'neutral');
      procesandoPostura = false;
    }
    return;
  }

  ultimosDatosPosturaCsv = construirDatosPosturaCsv(featureResult);
  window.ultimaMuestraPosturaCsv = ultimosDatosPosturaCsv;

  if (!monitoreoActivo) return;

  const classification = PostureEngine.classifyPostureFrame(featureResult);
  const temporalState = posturaSmoother.update(classification);
  window.lastPostureAnalysis = {
    features: featureResult.features,
    classification,
    temporalState,
    hasWorldLandmarks: featureResult.hasWorldLandmarks
  };

  ultimoProblemaDetectado = temporalState.problems;

  const points = featureResult.points;
  dibujarLineasGuia(
    points.shoulderCenter.x,
    points.shoulderCenter.y,
    points.nose,
    points.hipCenter ? points.hipCenter.x : null,
    points.hipCenter ? points.hipCenter.y : null
  );
  dibujarDebugPostura(featureResult, classification, temporalState);
  datasetRecorder.addSample(featureResult, classification);
  solicitarPrediccionPostura(ultimosDatosPosturaCsv);

  if (!temporalState.ready) {
    actualizarEstado('calibrando postura', 'buena');
    procesandoPostura = false;
  } else if (ultimaPrediccionPosturaValida === 'mala') {
    actualizarEstado('mala postura detectada', 'mala');
    procesandoPostura = true;
  } else if (ultimaPrediccionPosturaValida === 'buena') {
    actualizarEstado('buena postura', 'buena');
    procesandoPostura = false;
  } else if (temporalState.badPosture) {
    actualizarEstado('mala postura detectada', 'mala');
    procesandoPostura = true;
  } else if (ultimaPrediccionPostura === null && prediccionPosturaPendiente) {
    actualizarEstado('revisar postura', 'neutral');
    procesandoPostura = false;
  } else {
    actualizarEstado('buena postura', 'buena');
    procesandoPostura = false;
  }
}

// =========================
// USUARIO
// =========================

async function guardarUsuario() {
  const nombre = inputNombre.value.trim();

  if (!nombre) {
    alert('Escribe un nombre');
    return;
  }

  try {
    const id = await ipcRenderer.invoke('guardar-usuario', nombre);
    usuarioIdActual = id;

    usuarioActualText.textContent = `Usuario actual: ${nombre}`;
    usuarioActualTop.textContent = `Usuario: ${nombre}`;

    await cargarHistorial();
    alert('Usuario guardado correctamente');
  } catch (error) {
    console.error('Error al guardar usuario:', error);
    alert('No se pudo guardar el usuario');
  }
}

// =========================
// MONITOREO
// =========================

function iniciarMonitoreo() {
  if (monitoreoActivo) return;

  if (!usuarioIdActual) {
    alert('Debes guardar un usuario primero');
    return;
  }

  monitoreoActivo = true;
  procesandoPostura = false;
  ultimaPrediccionPostura = null;
  prediccionPosturaPendiente = false;
  ultimoEnvioPrediccionPosturaMs = 0;
  malaPosturaSegundos = 0;

  segundosSesion = 0;
  segundosBuenaPostura = 0;
  segundosMalaPosturaSesion = 0;

  contadorForwardHead = 0;
  contadorShoulderMisalignment = 0;
  contadorRoundedBackOrTrunkLean = 0;

  posturaSmoother.reset();
  datasetRecorder.clear();

  monitorInfo.textContent = 'Activo';
  timerInfo.textContent = '0 seg';
  duracionSesion.textContent = '0 min';

  actualizarEstado('monitoreando postura', 'neutral');
  actualizarScore();
  actualizarProblemasComunes();

  intervaloTiempo = setInterval(() => {
    segundosSesion++;

    if (procesandoPostura) {
      malaPosturaSegundos++;
      segundosMalaPosturaSesion++;

      if (ultimoProblemaDetectado.forwardHead) contadorForwardHead++;
      if (ultimoProblemaDetectado.shoulderMisalignment) contadorShoulderMisalignment++;
      if (ultimoProblemaDetectado.roundedBack || ultimoProblemaDetectado.trunkLean) {
        contadorRoundedBackOrTrunkLean++;
      }

      timerInfo.textContent = `${malaPosturaSegundos} seg`;

      if (malaPosturaSegundos >= TIEMPO_LIMITE) {
        actualizarEstado('alerta por mala postura', 'mala');

        mostrarAlertaVisualPostura();
        ipcRenderer.send('guardar-evento', {
          usuario_id: usuarioIdActual,
          tiempo: malaPosturaSegundos
        });

        malaPosturaSegundos = 0;
        timerInfo.textContent = '0 seg';

        setTimeout(() => {
          cargarHistorial();
        }, 500);
      }
    } else {
      segundosBuenaPostura++;
    }

    duracionSesion.textContent = `${Math.floor(segundosSesion / 60)} min`;
    actualizarScore();
    actualizarProblemasComunes();
  }, 1000);
}

function detenerMonitoreo() {
  monitoreoActivo = false;
  procesandoPostura = false;
  ultimaPrediccionPostura = null;
  prediccionPosturaPendiente = false;

  if (intervaloTiempo) {
    clearInterval(intervaloTiempo);
    intervaloTiempo = null;
  }

  monitorInfo.textContent = 'Detenido';
  timerInfo.textContent = '0 seg';
  actualizarEstado('monitoreo detenido', 'neutral');
}

function actualizarScore() {
  if (segundosSesion === 0) {
    scoreValue.textContent = '100%';
    if (quickScoreValue) quickScoreValue.textContent = '100%';
    scoreRing.style.background =
      'conic-gradient(#22c55e 0deg 360deg, #fca5a5 360deg 360deg)';
    return;
  }

  const porcentajeBueno = Math.round((segundosBuenaPostura / segundosSesion) * 100);
  const gradosBuenos = (porcentajeBueno / 100) * 360;

  scoreValue.textContent = `${porcentajeBueno}%`;
  if (quickScoreValue) quickScoreValue.textContent = `${porcentajeBueno}%`;
  scoreRing.style.background =
    `conic-gradient(#22c55e 0deg ${gradosBuenos}deg, #fca5a5 ${gradosBuenos}deg 360deg)`;
}

function actualizarProblemasComunes() {
  const total = segundosSesion || 1;

  const headPct = Math.round((contadorForwardHead / total) * 100);
  const shoulderPct = Math.round((contadorShoulderMisalignment / total) * 100);
  const closePct = Math.round((contadorRoundedBackOrTrunkLean / total) * 100);

  issueHead.style.width = `${headPct}%`;
  issueHeadValue.textContent = `${headPct}%`;

  issueShoulder.style.width = `${shoulderPct}%`;
  issueShoulderValue.textContent = `${shoulderPct}%`;

  issueClose.style.width = `${closePct}%`;
  issueCloseValue.textContent = `${closePct}%`;
}

// =========================
// HISTORIAL Y GRÁFICA
// =========================

function actualizarResumen(eventos) {
  totalEventos.textContent = eventos.length;

  const sumaTiempo = eventos.reduce((acc, evento) => {
    return acc + Number(evento.tiempo_mala_postura || 0);
  }, 0);

  totalTiempo.textContent = `${sumaTiempo} seg`;

  if (eventos.length > 0) {
    ultimoEvento.textContent = formatearFecha(eventos[0].fecha);
  } else {
    ultimoEvento.textContent = 'Sin datos';
  }
}

function dibujarGrafica(eventos) {
  chartCtx.clearRect(0, 0, chartCanvas.width, chartCanvas.height);

  const datos = eventos.slice(0, 7).reverse();

  if (datos.length === 0) {
    chartCtx.fillStyle = '#6b7280';
    chartCtx.font = '18px Arial';
    chartCtx.textAlign = 'center';
    chartCtx.fillText('No hay datos para graficar', chartCanvas.width / 2, chartCanvas.height / 2);
    return;
  }

  const padding = 50;
  const chartWidth = chartCanvas.width - padding * 2;
  const chartHeight = chartCanvas.height - padding * 2;

  const maxValor = Math.max(...datos.map(d => Number(d.tiempo_mala_postura)), 10);
  const bloque = chartWidth / datos.length;
  const barWidth = bloque * 0.6;
  const gap = bloque * 0.4;

  chartCtx.strokeStyle = '#d1d5db';
  chartCtx.lineWidth = 1;

  chartCtx.beginPath();
  chartCtx.moveTo(padding, padding);
  chartCtx.lineTo(padding, padding + chartHeight);
  chartCtx.lineTo(padding + chartWidth, padding + chartHeight);
  chartCtx.stroke();

  chartCtx.fillStyle = '#111827';
  chartCtx.font = '12px Arial';
  chartCtx.textAlign = 'right';

  for (let i = 0; i <= 5; i++) {
    const valor = Math.round((maxValor / 5) * i);
    const y = padding + chartHeight - (chartHeight / 5) * i;

    chartCtx.fillText(valor, padding - 8, y + 4);

    chartCtx.strokeStyle = '#f3f4f6';
    chartCtx.beginPath();
    chartCtx.moveTo(padding, y);
    chartCtx.lineTo(padding + chartWidth, y);
    chartCtx.stroke();
  }

  datos.forEach((evento, index) => {
    const valor = Number(evento.tiempo_mala_postura);
    const alturaBarra = (valor / maxValor) * chartHeight;

    const x = padding + index * bloque + gap / 2;
    const y = padding + chartHeight - alturaBarra;

    chartCtx.fillStyle = '#22c55e';
    chartCtx.fillRect(x, y, barWidth, alturaBarra);

    chartCtx.fillStyle = '#111827';
    chartCtx.textAlign = 'center';
    chartCtx.font = '12px Arial';
    chartCtx.fillText(`${valor}`, x + barWidth / 2, y - 8);

    chartCtx.fillStyle = '#6b7280';
    chartCtx.fillText(`#${evento.id}`, x + barWidth / 2, padding + chartHeight + 18);
  });
}

async function cargarHistorial() {
  try {
    const eventos = await ipcRenderer.invoke('obtener-eventos');

    historialBody.innerHTML = '';

    if (!eventos || eventos.length === 0) {
      tablaHistorial.style.display = 'none';
      sinHistorial.style.display = 'block';
      actualizarResumen([]);
      dibujarGrafica([]);
      return;
    }

    tablaHistorial.style.display = 'table';
    sinHistorial.style.display = 'none';

    eventos.forEach((evento) => {
      const fila = document.createElement('tr');

      fila.innerHTML = `
        <td>${evento.id}</td>
        <td>${evento.usuario_nombre || 'Sin nombre'}</td>
        <td>${evento.tiempo_mala_postura}</td>
        <td>${formatearFecha(evento.fecha)}</td>
      `;

      historialBody.appendChild(fila);
    });

    actualizarResumen(eventos);
    dibujarGrafica(eventos);
  } catch (error) {
    console.error('Error al cargar historial:', error);
  }
}

// =========================
// GUÍA
// =========================

function abrirGuia() {
  guideModal.style.display = 'flex';
}

function cerrarGuia() {
  guideModal.style.display = 'none';
}

function actualizarVistaRegistroMensual(registro) {
  ultimoRegistroMensual = registro;
  registroTipoRiesgo.textContent = registro.tipoRiesgo;
  registroFactorRiesgo.textContent = registro.factorRiesgo;
  registroDescripcion.textContent = registro.descripcion;
  registroHoras.textContent = `${registro.totalHorasMonitoreadas} h`;
  registroEventos.textContent = String(registro.cantidadEventos);
  registroAlertas.textContent = String(registro.numeroAlertas);
  registroBuena.textContent = `${registro.porcentajeBuenaPostura}%`;
  registroMala.textContent = `${registro.porcentajeMalaPostura}%`;
  registroTiempoMala.textContent = `${registro.tiempoMalaMinutos} min`;
  registroObservaciones.textContent = registro.observaciones.join('; ');
  registroFrecuencia.textContent = registro.frecuenciaCorreccion;
  actualizarGraficaRegistro(registro);
}

function actualizarGraficaRegistro(registro) {
  const data = [
    Number(registro.porcentajeBuenaPostura || 0),
    Number(registro.porcentajeMalaPostura || 0)
  ];

  if (registroPosturaChart) {
    registroPosturaChart.data.datasets[0].data = data;
    registroPosturaChart.update();
    return;
  }

  registroPosturaChart = new Chart(registroPosturaChartCanvas, {
    type: 'pie',
    data: {
      labels: ['Buena postura', 'Mala postura'],
      datasets: [{
        data,
        backgroundColor: ['#22c55e', '#ef4444'],
        borderColor: ['#ffffff', '#ffffff'],
        borderWidth: 2
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      plugins: {
        legend: {
          position: 'bottom'
        },
        tooltip: {
          callbacks: {
            label: (context) => `${context.label}: ${context.parsed}%`
          }
        }
      }
    }
  });
}

function obtenerPeriodoRegistroSeleccionado() {
  return {
    month: Number(registroMes.value),
    year: Number(registroAnio.value)
  };
}

async function cargarPeriodosRegistro() {
  const periodos = await ipcRenderer.invoke('obtener-periodos-registros');
  const anios = periodos.years || [new Date().getFullYear()];
  const anioActual = new Date().getFullYear();
  const mesActual = new Date().getMonth() + 1;

  registroAnio.innerHTML = '';
  anios.forEach((anio) => {
    const option = document.createElement('option');
    option.value = String(anio);
    option.textContent = String(anio);
    registroAnio.appendChild(option);
  });

  registroAnio.value = String(anios.includes(anioActual) ? anioActual : anios[0]);
  registroMes.value = String(mesActual);
}

async function cargarRegistroMensual() {
  try {
    const registro = await ipcRenderer.invoke('obtener-registro-mensual', obtenerPeriodoRegistroSeleccionado());
    actualizarVistaRegistroMensual(registro);
  } catch (error) {
    console.error('Error al cargar registro mensual:', error);
  }
}

async function abrirRegistros() {
  recordsModal.style.display = 'flex';
  if (!registroAnio.options.length) {
    await cargarPeriodosRegistro();
  }
  await cargarRegistroMensual();
}

function cerrarRegistros() {
  recordsModal.style.display = 'none';
}

async function exportarRegistroPdf() {
  try {
    if (!ultimoRegistroMensual) {
      await cargarRegistroMensual();
    }

    const chartImage = registroPosturaChartCanvas.toDataURL('image/png');
    const workerName = usuarioActualTop.textContent.replace(/^Usuario:\s*/i, '').trim();
    const resultado = await ipcRenderer.invoke('exportar-registro-pdf', {
      report: ultimoRegistroMensual,
      chartImage,
      workerName
    });
    if (resultado && !resultado.canceled) {
      console.log('Registro mensual exportado:', resultado.filePath);
    }
  } catch (error) {
    console.error('Error al exportar registro mensual:', error);
    alert('No se pudo exportar el PDF');
  }
}

// =========================
// PANEL LATERAL
// =========================

function abrirPanel() {
  infoPanel.classList.add('open');
  btnPanel.textContent = '-';
  btnPanel.setAttribute('aria-label', 'Cerrar panel de datos');
  btnPanel.setAttribute('title', 'Cerrar panel de datos');
}

function cerrarPanel() {
  infoPanel.classList.remove('open');
  btnPanel.textContent = '+';
  btnPanel.setAttribute('aria-label', 'Abrir panel de datos');
  btnPanel.setAttribute('title', 'Abrir panel de datos');
}

function alternarPanel() {
  if (infoPanel.classList.contains('open')) {
    cerrarPanel();
  } else {
    abrirPanel();
  }
}

// =========================
// EVENTOS
// =========================

btnGuardarUsuario.addEventListener('click', guardarUsuario);
btnIniciar.addEventListener('click', iniciarMonitoreo);
btnDetener.addEventListener('click', detenerMonitoreo);

btnGuia.addEventListener('click', abrirGuia);
btnCerrarGuia.addEventListener('click', cerrarGuia);
btnRegistros.addEventListener('click', abrirRegistros);
btnCerrarRegistros.addEventListener('click', cerrarRegistros);
btnExportarPdf.addEventListener('click', exportarRegistroPdf);
registroMes.addEventListener('change', cargarRegistroMensual);
registroAnio.addEventListener('change', cargarRegistroMensual);
btnPanel.addEventListener('click', alternarPanel);
btnCerrarPanel.addEventListener('click', cerrarPanel);

guideModal.addEventListener('click', (e) => {
  if (e.target === guideModal) {
    cerrarGuia();
  }
});

recordsModal.addEventListener('click', (e) => {
  if (e.target === recordsModal) {
    cerrarRegistros();
  }
});

let ultimoAtajoDatasetMs = 0;

function manejarTeclaDataset(tecla) {
  const teclaNormalizada = String(tecla || '').toLowerCase();
  if (teclaNormalizada !== 'b' && teclaNormalizada !== 'm') return;

  const ahora = Date.now();
  if (ahora - ultimoAtajoDatasetMs < 150) return;
  ultimoAtajoDatasetMs = ahora;

  if (teclaNormalizada === 'b') {
    guardarDatosPosturaCsv('buena');
  }

  if (teclaNormalizada === 'm') {
    guardarDatosPosturaCsv('mala');
  }
}

window.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  const tecla = e.key.toLowerCase();
  if (tecla === 'b') {
    e.preventDefault();
    manejarTeclaDataset(tecla);
  }

  if (tecla === 'm') {
    e.preventDefault();
    manejarTeclaDataset(tecla);
  }
}, true);

document.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  manejarTeclaDataset(e.key);
}, true);

ipcRenderer.on('guardar-muestra-dataset', (event, postura) => {
  guardarDatosPosturaCsv(postura);
});

ipcRenderer.on('ventana-oculta-segundo-plano', () => {
  asegurarFrameLoopSegundoPlano();
  logEstadoSegundoPlano('ventana oculta recibida desde main');
});

ipcRenderer.on('app-saliendo-detener-recursos', () => {
  detenerProcesamientoPosturaParaSalir();
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    asegurarFrameLoopSegundoPlano();
    logEstadoSegundoPlano('document.hidden=true');
  } else {
    console.log('[background] ventana visible de nuevo. monitoreo activo:', monitoreoActivo);
  }
});

// =========================
// INICIO
// =========================

iniciarCamara();
cargarHistorial();

const { app, BrowserWindow, ipcMain, Tray, Menu, globalShortcut, screen, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { jsPDF } = require('jspdf');


const db = require('./database');

let mainWindow = null;
let alertWindow = null;
let alertCloseTimer = null;
let tray = null;
let isQuiting = false;
const activePredictionChildren = new Set();
let predictorProcess = null;
let predictorBuffer = '';
let predictorRequestId = 0;
const pendingPredictionRequests = new Map();
const postureCsvPath = path.resolve(__dirname, 'datos_postura.csv');
const postureCsvHeader = 'angulo_cuello,angulo_hombros,inclinacion_cabeza,distancia_oreja_hombro,postura\n';
const predictPosturePath = path.resolve(__dirname, 'predict_postura.py');
const postureFeatureNames = [
  'angulo_cuello',
  'angulo_hombros',
  'inclinacion_cabeza',
  'distancia_oreja_hombro'
];
const DATASET_CAPTURE_ENABLED = false;

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function getMonthRange(yearInput, monthInput) {
  const now = new Date();
  const year = Number(yearInput) || now.getFullYear();
  const month = Number(monthInput) || now.getMonth() + 1;
  const start = new Date(year, month - 1, 1, 0, 0, 0);
  const end = new Date(year, month, 1, 0, 0, 0);
  const monthLabel = start.toLocaleDateString('es-CO', { year: 'numeric', month: 'long' });

  const toSqlDate = (date) => {
    const pad = (value) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  };

  return {
    start: toSqlDate(start),
    end: toSqlDate(end),
    monthLabel,
    year,
    month
  };
}

function buildMonthlyReport(rows, period = {}) {
  const range = getMonthRange(period.year, period.month);
  const eventos = rows || [];
  const cantidadEventos = eventos.length;
  const numeroAlertas = cantidadEventos;
  const tiempoMalaSegundos = eventos.reduce((sum, row) => sum + Number(row.tiempo_mala_postura || 0), 0);
  const fechas = eventos
    .map((row) => new Date(row.fecha))
    .filter((date) => !Number.isNaN(date.getTime()))
    .sort((a, b) => a - b);

  let totalMonitoreadoSegundos = tiempoMalaSegundos;
  if (fechas.length > 1) {
    totalMonitoreadoSegundos = Math.max(
      tiempoMalaSegundos,
      Math.round((fechas[fechas.length - 1].getTime() - fechas[0].getTime()) / 1000) + tiempoMalaSegundos
    );
  }

  const porcentajeMala = totalMonitoreadoSegundos > 0
    ? Math.min(100, (tiempoMalaSegundos / totalMonitoreadoSegundos) * 100)
    : 0;
  const porcentajeBuena = Math.max(0, 100 - porcentajeMala);
  const frecuenciaCorreccion = numeroAlertas <= 2 ? 'Alta' : numeroAlertas <= 6 ? 'Media' : 'Baja';

  return {
    mes: range.monthLabel,
    anio: range.year,
    numeroMes: range.month,
    tipoRiesgo: 'Ergonomico',
    factorRiesgo: 'Postura inadecuada frente a pantalla',
    descripcion: 'Se identifico exposicion prolongada a posturas que pueden generar fatiga muscular, dolor cervical, lumbar y trastornos osteomusculares.',
    totalHorasMonitoreadas: Number((totalMonitoreadoSegundos / 3600).toFixed(2)),
    cantidadEventos,
    numeroAlertas,
    porcentajeBuenaPostura: Number(porcentajeBuena.toFixed(1)),
    porcentajeMalaPostura: Number(porcentajeMala.toFixed(1)),
    tiempoMalaMinutos: Number((tiempoMalaSegundos / 60).toFixed(1)),
    observaciones: [
      'inclinacion hacia adelante',
      'encorvamiento de espalda',
      'mala alineacion de cuello',
      'hombros caidos'
    ],
    frecuenciaCorreccion,
    calculoBase: 'Resumen calculado desde eventos registrados en SQLite.',
    chartData: [
      Number(porcentajeBuena.toFixed(1)),
      Number(porcentajeMala.toFixed(1))
    ]
  };
}

function addPdfField(doc, label, value, y, options = {}) {
  const left = options.left || 25;
  const labelWidth = options.labelWidth || 92;
  const valueLeft = left + labelWidth + 5;
  const maxValueWidth = options.maxValueWidth || 38;

  doc.setFont('helvetica', 'bold');
  doc.text(label, left, y);
  doc.setDrawColor(190, 190, 190);
  doc.setLineWidth(0.15);
  doc.line(left + labelWidth - 6, y - 1, valueLeft - 2, y - 1);
  doc.setFont('helvetica', 'normal');
  const lines = doc.splitTextToSize(String(value), maxValueWidth);
  doc.text(lines, valueLeft, y, options.textOptions || {});
  return y + Math.max(8, lines.length * 5.5);
}

function drawPostureBarChart(doc, report, y) {
  const pageWidth = doc.internal.pageSize.getWidth();
  const chartWidth = 112;
  const chartHeight = 46;
  const chartLeft = (pageWidth - chartWidth) / 2;
  const chartTop = y;
  const baseline = chartTop + chartHeight - 8;
  const maxBarHeight = chartHeight - 18;
  const barWidth = 26;
  const gap = 28;
  const values = [
    { label: 'Buena postura', value: Number(report.porcentajeBuenaPostura || 0), color: [34, 197, 94] },
    { label: 'Mala postura', value: Number(report.porcentajeMalaPostura || 0), color: [239, 68, 68] }
  ];

  doc.setDrawColor(210, 210, 210);
  doc.setLineWidth(0.25);
  doc.line(chartLeft + 8, baseline, chartLeft + chartWidth - 8, baseline);

  values.forEach((item, index) => {
    const x = chartLeft + 23 + index * (barWidth + gap);
    const height = Math.max(1, (Math.min(100, item.value) / 100) * maxBarHeight);
    const barTop = baseline - height;

    doc.setFillColor(item.color[0], item.color[1], item.color[2]);
    doc.roundedRect(x, barTop, barWidth, height, 1.5, 1.5, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(17, 24, 39);
    doc.setFontSize(10);
    doc.text(`${item.value}%`, x + barWidth / 2, barTop - 3, { align: 'center' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text(item.label, x + barWidth / 2, baseline + 6, { align: 'center' });
  });

  doc.setTextColor(17, 24, 39);
  return chartTop + chartHeight + 10;
}

function buildMonthlyReportPdf(report, chartImage, workerName) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const margin = 25;
  const pageWidth = doc.internal.pageSize.getWidth();
  const contentWidth = pageWidth - margin * 2;
  const descripcionPdf = String(report.descripcion || '')
    .replace('Se identifico exposicion prolongada', 'Se identificó exposición prolongada');
  const tipoRiesgoPdf = String(report.tipoRiesgo || '')
    .replace('Ergonomico', 'Ergonómico');
  const observacionesPdf = (report.observaciones || []).map((item) => {
    const texto = String(item || '')
      .replace('inclinacion hacia adelante', 'inclinación hacia adelante')
      .replace('mala alineacion de cuello', 'mala alineación del cuello')
      .replace('hombros caidos', 'hombros caídos');

    return texto.charAt(0).toUpperCase() + texto.slice(1);
  });
  const calculoBasePdf = String(report.calculoBase || '')
    .replace('Resumen calculado desde eventos registrados en SQLite.', 'Resumen calculado a partir de los eventos registrados en SQLite.');
  let y = margin;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text('Informe mensual de registros', pageWidth / 2, y, { align: 'center' });
  y += 8;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(12);
  doc.text(String(report.mes || ''), pageWidth / 2, y, { align: 'center' });
  y += 9;
  doc.text(`Nombre del trabajador: ${workerName || 'Sin registrar'}`, pageWidth / 2, y, { align: 'center' });
  y += 14;

  doc.setDrawColor(210, 210, 210);
  doc.line(margin, y, pageWidth - margin, y);
  y += 9;

  doc.setFontSize(11);
  y = addPdfField(doc, 'Tipo de riesgo:', tipoRiesgoPdf, y, { left: margin });
  y = addPdfField(doc, 'Factor de riesgo:', report.factorRiesgo, y, { left: margin });

  y += 4;
  doc.setFont('helvetica', 'bold');
  doc.text('Descripción:', margin, y);
  y += 6;
  doc.setFont('helvetica', 'normal');
  const descriptionLines = doc.splitTextToSize(descripcionPdf, contentWidth);
  doc.text(descriptionLines, margin, y, {
    align: 'justify',
    maxWidth: contentWidth,
    lineHeightFactor: 1.35
  });
  y += descriptionLines.length * 5.8 + 7;

  y = addPdfField(doc, 'Total de horas monitoreadas:', `${report.totalHorasMonitoreadas} h`, y, { left: margin });
  y = addPdfField(doc, 'Cantidad de eventos registrados:', report.cantidadEventos, y, { left: margin });
  y = addPdfField(doc, 'Número de alertas generadas:', report.numeroAlertas, y, { left: margin });
  y = addPdfField(doc, 'Porcentaje de buena postura:', `${report.porcentajeBuenaPostura}%`, y, { left: margin });
  y = addPdfField(doc, 'Porcentaje de mala postura:', `${report.porcentajeMalaPostura}%`, y, { left: margin });
  y = addPdfField(doc, 'Tiempo acumulado en mala postura:', `${report.tiempoMalaMinutos} min`, y, { left: margin });

  y += 8;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('Gráfica de postura', pageWidth / 2, y, { align: 'center' });
  y += 8;
  y = drawPostureBarChart(doc, report, y);

  doc.addPage();
  y = margin;

  doc.setTextColor(17, 24, 39);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('Recomendaciones y observaciones', pageWidth / 2, y, { align: 'center' });
  y += 16;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('Recomendaciones:', margin, y);
  y += 9;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  const recomendaciones = 'Se recomienda mantener la espalda apoyada en la silla, evitar inclinar el cuello hacia adelante y realizar pausas activas durante la jornada para reducir la fatiga muscular y favorecer una postura adecuada.';
  const recomendacionesLines = doc.splitTextToSize(recomendaciones, contentWidth);
  doc.text(recomendacionesLines, margin, y, {
    align: 'justify',
    maxWidth: contentWidth,
    lineHeightFactor: 1.3
  });
  y += recomendacionesLines.length * 5.8 + 16;

  doc.setFontSize(12);
  doc.setFont('helvetica', 'bold');
  doc.text('Observaciones:', margin, y);
  y += 9;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.text('El trabajador presenta tendencia a:', margin, y);
  y += 8;
  observacionesPdf.forEach((item) => {
    doc.text(`- ${item}`, margin + 4, y);
    y += 6.5;
  });

  y += 12;
  y = addPdfField(doc, 'Frecuencia de corrección:', report.frecuenciaCorreccion, y, { left: margin });

  doc.setTextColor(107, 114, 128);
  doc.setFontSize(9);
  doc.text(calculoBasePdf, pageWidth / 2, 286, { align: 'center' });

  return Buffer.from(doc.output('arraybuffer'));
}

function escapeCsvValue(value) {
  if (value === null || value === undefined) return '';
  const text = String(value);
  if (!/[",\n]/.test(text)) return text;
  return `"${text.replace(/"/g, '""')}"`;
}

function appendPostureCsvRow(data) {
  if (!fs.existsSync(postureCsvPath) || fs.statSync(postureCsvPath).size === 0) {
    fs.appendFileSync(postureCsvPath, postureCsvHeader, 'utf8');
  }

  const row = [
    data.angulo_cuello,
    data.angulo_hombros,
    data.inclinacion_cabeza,
    data.distancia_oreja_hombro,
    data.postura
  ].map(escapeCsvValue).join(',');

  fs.appendFileSync(postureCsvPath, `${row}\n`, 'utf8');
}

function getPythonExecutable() {
  const candidates = [
    process.env.POSTURA_PYTHON,
    path.join(__dirname, '.venv', 'Scripts', 'python.exe'),
    path.join(__dirname, '.venv-ml', 'Scripts', 'python.exe'),
    'python'
  ].filter(Boolean);

  return candidates.find((candidate) => candidate === 'python' || fs.existsSync(candidate));
}

function normalizePostureFeatures(data) {
  const values = postureFeatureNames.map((name) => Number(data && data[name]));
  if (values.some((value) => !Number.isFinite(value))) {
    throw new Error('Features invalidas para predecir postura.');
  }

  return {
    angulo_cuello: values[0],
    angulo_hombros: values[1],
    inclinacion_cabeza: values[2],
    distancia_oreja_hombro: values[3]
  };
}

function rejectPendingPredictions(error) {
  pendingPredictionRequests.forEach((request) => {
    clearTimeout(request.timeoutId);
    request.reject(error);
  });
  pendingPredictionRequests.clear();
}

function handlePredictorLine(line) {
  if (!line.trim()) return;

  let message;
  try {
    message = JSON.parse(line);
  } catch (error) {
    console.error('[predictor] Respuesta no JSON:', line);
    return;
  }

  const request = pendingPredictionRequests.get(message.id);
  if (!request) return;

  clearTimeout(request.timeoutId);
  pendingPredictionRequests.delete(message.id);

  if (message.error) {
    request.reject(new Error(message.error));
    return;
  }

  if (message.postura !== 'buena' && message.postura !== 'mala') {
    request.reject(new Error('Respuesta de prediccion invalida.'));
    return;
  }

  console.log('[predictor] prediccion recibida:', message.postura, 'confianza:', message.confianza);
  request.resolve({
    postura: message.postura,
    confianza: Number(message.confianza || 0)
  });
}

function getPredictorProcess() {
  if (predictorProcess && !predictorProcess.killed) {
    return predictorProcess;
  }

  const pythonExecutable = getPythonExecutable();
  predictorBuffer = '';
  predictorProcess = spawn(pythonExecutable, [predictPosturePath, '--serve'], {
    cwd: __dirname,
    stdio: ['pipe', 'pipe', 'pipe']
  });

  activePredictionChildren.add(predictorProcess);

  predictorProcess.stdout.setEncoding('utf8');
  predictorProcess.stdout.on('data', (chunk) => {
    predictorBuffer += chunk;
    const lines = predictorBuffer.split(/\r?\n/);
    predictorBuffer = lines.pop() || '';
    lines.forEach(handlePredictorLine);
  });

  predictorProcess.stderr.setEncoding('utf8');
  predictorProcess.stderr.on('data', (chunk) => {
    chunk.split(/\r?\n/).filter(Boolean).forEach((line) => {
      console.log('[predictor]', line);
    });
  });

  predictorProcess.on('close', (code) => {
    activePredictionChildren.delete(predictorProcess);
    predictorProcess = null;
    rejectPendingPredictions(new Error(`Proceso predictor cerrado con codigo ${code}.`));
  });

  predictorProcess.on('error', (error) => {
    rejectPendingPredictions(error);
  });

  console.log('[predictor] Proceso Python persistente iniciado.');
  return predictorProcess;
}

function predictPosture(features) {
  return new Promise((resolve, reject) => {
    const child = getPredictorProcess();
    const id = ++predictorRequestId;
    const orderedFeatures = postureFeatureNames.map((name) => features[name]);
    const payload = { id, features: orderedFeatures };

    console.log('[predictor] features enviadas:', {
      angulo_cuello: orderedFeatures[0],
      angulo_hombros: orderedFeatures[1],
      inclinacion_cabeza: orderedFeatures[2],
      distancia_oreja_hombro: orderedFeatures[3]
    });

    const timeoutId = setTimeout(() => {
      pendingPredictionRequests.delete(id);
      reject(new Error('Timeout al predecir postura.'));
    }, 5000);

    pendingPredictionRequests.set(id, { resolve, reject, timeoutId });

    child.stdin.write(`${JSON.stringify(payload)}\n`, (error) => {
      if (error) {
        clearTimeout(timeoutId);
        pendingPredictionRequests.delete(id);
        reject(error);
      }
    });
  });
}

function detenerProcesosPrediccionActivos() {
  rejectPendingPredictions(new Error('Predictor detenido.'));
  activePredictionChildren.forEach((child) => {
    if (!child.killed) {
      child.kill();
    }
  });
  activePredictionChildren.clear();
  console.log('[background] Procesos XGBoost activos detenidos.');
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1000,
    height: 800,
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
      backgroundThrottling: false
    }
  });

  mainWindow.loadFile('index.html');

  if (DATASET_CAPTURE_ENABLED) {
    mainWindow.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || input.isAutoRepeat) return;

      const key = String(input.key || '').toLowerCase();
      if (key === 'b' || key === 'm') {
        event.preventDefault();
        mainWindow.webContents.send('guardar-muestra-dataset', key === 'b' ? 'buena' : 'mala');
      }
    });
  }

  mainWindow.on('close', (event) => {
    if (!isQuiting) {
      event.preventDefault();
      mainWindow.hide();
      console.log('[background] Ventana oculta: monitoreo debe seguir activo.');
      mainWindow.webContents.send('ventana-oculta-segundo-plano');
    }
  });

  mainWindow.on('hide', () => {
    console.log('[background] Ventana en segundo plano. Renderer conservado.');
    mainWindow.webContents.send('ventana-oculta-segundo-plano');
  });
}

function positionAlertWindow() {
  if (!alertWindow) return;

  const { workArea } = screen.getPrimaryDisplay();
  const bounds = alertWindow.getBounds();
  const margin = 18;

  alertWindow.setPosition(
    workArea.x + workArea.width - bounds.width - margin,
    workArea.y + workArea.height - bounds.height - margin
  );
}

function showPostureAlert(frameData) {
  if (!alertWindow || alertWindow.isDestroyed()) {
    alertWindow = new BrowserWindow({
      width: 300,
      height: 218,
      frame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      transparent: true,
      show: false,
      webPreferences: {
        nodeIntegration: true,
        contextIsolation: false
      }
    });

    alertWindow.loadFile('alert.html');
    alertWindow.on('closed', () => {
      alertWindow = null;
      if (alertCloseTimer) {
        clearTimeout(alertCloseTimer);
        alertCloseTimer = null;
      }
    });
  }

  positionAlertWindow();
  alertWindow.setAlwaysOnTop(true, 'floating');
  alertWindow.showInactive();

  const sendFrame = () => {
    if (alertWindow && !alertWindow.isDestroyed() && frameData) {
      alertWindow.webContents.send('posture-alert-frame', frameData);
    }
  };

  if (alertWindow.webContents.isLoading()) {
    alertWindow.webContents.once('did-finish-load', sendFrame);
  } else {
    sendFrame();
  }

  if (alertCloseTimer) clearTimeout(alertCloseTimer);
  alertCloseTimer = setTimeout(() => {
    if (alertWindow && !alertWindow.isDestroyed()) {
      alertWindow.close();
    }
  }, 9000);
}

app.whenReady().then(() => {
  createWindow();

  globalShortcut.register('Control+Q', () => {
    isQuiting = true;
    app.quit();
  });

  tray = new Tray(path.join(__dirname, 'icon.png'));

  const contextMenu = Menu.buildFromTemplate([
    {
      label: 'Abrir aplicación',
      click: () => {
        if (mainWindow) {
          mainWindow.show();
          mainWindow.focus();
        }
      }
    },
    {
      label: 'Salir',
      click: () => {
        isQuiting = true;
        app.quit();
      }
    }
  ]);

  tray.setToolTip('Monitor de Postura');
  tray.setContextMenu(contextMenu);

  tray.on('click', () => {
    if (mainWindow) {
      mainWindow.show();
      mainWindow.focus();
    }
  });
});

app.on('before-quit', () => {
  isQuiting = true;
  detenerProcesosPrediccionActivos();
  if (mainWindow && !mainWindow.isDestroyed()) {
    console.log('[background] Salir solicitado: deteniendo monitoreo y camara.');
    mainWindow.webContents.send('app-saliendo-detener-recursos');
  }
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});

ipcMain.on('mostrar-alerta', (event, frameData) => {
  showPostureAlert(frameData);
});

ipcMain.on('actualizar-alerta-postura', (event, frameData) => {
  if (alertWindow && !alertWindow.isDestroyed() && frameData) {
    alertWindow.webContents.send('posture-alert-frame', frameData);
  }
});

ipcMain.on('cerrar-alerta-postura', () => {
  if (alertWindow && !alertWindow.isDestroyed()) {
    alertWindow.close();
  }
});

ipcMain.handle('guardar-datos-postura-csv', async (event, data) => {
  appendPostureCsvRow(data);
  console.log(`Muestra guardada: ${data.postura}`);
  return postureCsvPath;
});

ipcMain.handle('predecir-postura', async (event, data) => {
  const features = normalizePostureFeatures(data);
  return predictPosture(features);
});

// Guardar evento en base de datos
ipcMain.on('guardar-evento', (event, data) => {
  const { usuario_id, tiempo } = data;

  db.run(
    'INSERT INTO eventos (usuario_id, tiempo_mala_postura) VALUES (?, ?)',
    [usuario_id, tiempo],
    (err) => {
      if (err) {
        console.error('Error al guardar evento:', err);
      } else {
        console.log('Evento guardado en la base de datos');
      }
    }
  );
});

// Crear o buscar usuario
ipcMain.handle('guardar-usuario', async (event, nombre) => {
  return new Promise((resolve, reject) => {
    db.get(
      'SELECT id FROM usuarios WHERE nombre = ?',
      [nombre],
      (err, row) => {
        if (err) {
          console.error('Error al buscar usuario:', err);
          reject(err);
          return;
        }

        if (row) {
          resolve(row.id);
        } else {
          db.run(
            'INSERT INTO usuarios (nombre) VALUES (?)',
            [nombre],
            function (err) {
              if (err) {
                console.error('Error al crear usuario:', err);
                reject(err);
              } else {
                resolve(this.lastID);
              }
            }
          );
        }
      }
    );
  });
});

// Obtener historial con nombre de usuario
ipcMain.handle('obtener-eventos', async () => {
  return new Promise((resolve, reject) => {
    db.all(
      `
      SELECT 
        eventos.id,
        eventos.usuario_id,
        usuarios.nombre AS usuario_nombre,
        eventos.tiempo_mala_postura,
        eventos.fecha
      FROM eventos
      LEFT JOIN usuarios ON eventos.usuario_id = usuarios.id
      ORDER BY eventos.id DESC
      `,
      [],
      (err, rows) => {
        if (err) {
          console.error('Error al obtener eventos:', err);
          reject(err);
        } else {
          resolve(rows);
        }
      }
    );
  });
});

ipcMain.handle('obtener-periodos-registros', async () => {
  return new Promise((resolve, reject) => {
    db.all(
      `
      SELECT DISTINCT strftime('%Y', fecha) AS anio
      FROM eventos
      WHERE fecha IS NOT NULL
      ORDER BY anio DESC
      `,
      [],
      (err, rows) => {
        if (err) {
          console.error('Error al obtener periodos de registros:', err);
          reject(err);
        } else {
          const currentYear = new Date().getFullYear();
          const years = rows.map((row) => Number(row.anio)).filter(Number.isFinite);
          resolve({ years: years.length ? years : [currentYear] });
        }
      }
    );
  });
});

ipcMain.handle('obtener-registro-mensual', async (event, period = {}) => {
  const range = getMonthRange(period.year, period.month);

  return new Promise((resolve, reject) => {
    db.all(
      `
      SELECT id, usuario_id, tiempo_mala_postura, fecha
      FROM eventos
      WHERE fecha >= ? AND fecha < ?
      ORDER BY fecha ASC
      `,
      [range.start, range.end],
      (err, rows) => {
        if (err) {
          console.error('Error al obtener registro mensual:', err);
          reject(err);
        } else {
          resolve(buildMonthlyReport(rows, range));
        }
      }
    );
  });
});

ipcMain.handle('exportar-registro-pdf', async (event, data) => {
  try {
    const report = data && data.report ? data.report : data;
    const chartImage = data && data.chartImage ? data.chartImage : null;
    const workerName = data && data.workerName ? data.workerName : 'sin registrar';
    const pdfData = buildMonthlyReportPdf(report, chartImage, workerName);

    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      title: 'Exportar registro mensual',
      defaultPath: `registro-mensual-${report.anio}-${String(report.numeroMes).padStart(2, '0')}.pdf`,
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    });

    if (canceled || !filePath) {
      return { canceled: true };
    }

    fs.writeFileSync(filePath, pdfData);
    return { canceled: false, filePath };
  } catch (error) {
    console.error('Error al exportar registro PDF:', error);
    throw error;
  }
});

'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const readline = require('readline');
const { Readable } = require('stream');
const express = require('express');
const cors = require('cors');
const multer = require('multer');
const { Server } = require('socket.io');

// ---------- Configuration ----------
const PORT = Number(process.env.PORT) || 3000;
const API_KEY = process.env.SENTIVO_API_KEY || ''; // Optional: set on Render/Railway to protect ESP32 ingest
const FAMILY_NUMBER = process.env.FAMILY_NUMBER || '+919677608213';
const DEFAULT_CANCEL_SECONDS = Number(process.env.CANCEL_SECONDS) || 30;
const HEARTBEAT_TIMEOUT_MS = Number(process.env.HEARTBEAT_TIMEOUT_MS) || 15000;
const MAX_HISTORY = 250;
const MAX_TELEMETRY_POINTS = 120;
const MAX_TRACK_POINTS = 200;

const DATA_DIR = path.join(__dirname, 'data');
const LOGS_FILE = path.join(DATA_DIR, 'logs.json');
const DATASET_META_FILE = path.join(DATA_DIR, 'dataset_summary.json');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

// ---------- App & Socket.IO ----------
const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  }
});

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.text({ type: 'text/csv', limit: '25mb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/docs/images', express.static(path.join(__dirname, 'docs', 'images')));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 30 * 1024 * 1024 } // 30 MB CSV max
});

// ---------- Default State ----------
const DEFAULT_MODEL_INFO = {
  name: 'SENTIVO TinyML MLP Classifier',
  architecture: '12 → 16 (ReLU) → 8 (ReLU) → 3 (Softmax)',
  windowSamples: 150,
  sampleRateHz: 50,
  windowDurationSec: 3.0,
  triggerAccelG: 2.0,
  triggerGyroDps: 250.0,
  crashThreshold: 0.50,
  accuracyPct: 94.69,
  approxRows: 17326,
  evaluationNote: 'Frozen ESP32 weights evaluated on 113 complete 150-row blocks from ml/sentivo_real.csv (likely includes training data; not a verified held-out test set).',
  schema: ['event_id', 't', 'AccX', 'AccY', 'AccZ', 'GyrX', 'GyrY', 'GyrZ', 'Angle', 'Label'],
  labels: {
    n: 'Normal / Safe',
    f: 'Fall / Abnormal Tilt',
    i: 'Impact / Crash'
  },
  features: [
    'Peak Accel (g)', 'Mean Accel (g)', 'Std Accel (g)', 'Max Jerk (g/s)',
    'Peak Gyro (deg/s)', 'Mean Gyro (deg/s)', 'Std Gyro (deg/s)',
    'Max Tilt (deg)', 'Mean Tilt (deg)', 'Free-fall Ratio (<0.4g)',
    'Tilt Delta (deg)', 'Final Az Mean (g)'
  ]
};

function createInitialState() {
  return {
    deviceId: 'SENTIVO-ESP32-01',
    device_started: false,
    online: false,
    mode: 'STANDBY', // SAFE | WARNING | CRASH | STANDBY | CANCELLED
    status: 'Waiting for SENTIVO ESP32 heartbeat...',
    label: 'n',
    confidence: 0,
    probs: { n: 1.0, f: 0.0, i: 0.0 },
    compute_us: null,
    firmware_version: 'v1.0-auto',
    alert_enabled: true,
    family_number: FAMILY_NUMBER,
    simulated: false,
    started_at: null,
    last_heartbeat: null,
    timestamp: null,
    network: {
      type: 'Wi-Fi + GSM',
      wifi_rssi: null,
      gsm_signal: 0,
      gsm_registered: false,
      gsm_ok: false
    },
    gps: {
      fix: false,
      lat: null,
      lng: null,
      speed_kmh: 0,
      sats: 0,
      age_sec: null,
      last_known_lat: null,
      last_known_lng: null,
      last_known_at: null
    },
    sensors: {
      acc: { x: 0, y: 0, z: 1.0, mag: 1.0 },
      gyr: { x: 0, y: 0, z: 0, mag: 0 },
      angle: 0
    },
    health: {
      adxl345: null,
      mpu6050: null,
      gps: null,
      sim800l: null,
      button: null,
      oled: null
    },
    sms_sent: false,
    call_triggered: false,
    call_status: 'IDLE', // IDLE | PENDING | CALLING | COMPLETED | CANCELLED | FAILED
    active_alert: null,
    counters: {
      telemetry: 0,
      alerts: 0,
      falls: 0,
      crashes: 0,
      cancelled: 0,
      sms: 0,
      calls: 0
    }
  };
}

let state = createInitialState();
let telemetryBuffer = [];
let trackPoints = [];
let alertLogs = [];
let smsLogs = [];
let callLogs = [];
let pendingCommands = [];
let datasetSummary = null;
let persistTimer = null;

// ---------- Persistence ----------
function loadPersistedData() {
  try {
    if (fs.existsSync(LOGS_FILE)) {
      const saved = JSON.parse(fs.readFileSync(LOGS_FILE, 'utf8'));
      if (Array.isArray(saved.alertLogs)) alertLogs = saved.alertLogs.slice(0, MAX_HISTORY);
      if (Array.isArray(saved.smsLogs)) smsLogs = saved.smsLogs.slice(0, MAX_HISTORY);
      if (Array.isArray(saved.callLogs)) callLogs = saved.callLogs.slice(0, MAX_HISTORY);
      if (Array.isArray(saved.trackPoints)) trackPoints = saved.trackPoints.slice(-MAX_TRACK_POINTS);
      if (saved.counters && typeof saved.counters === 'object') {
        state.counters = { ...state.counters, ...saved.counters };
      }
      if (saved.lastKnownGps && saved.lastKnownGps.lat != null && saved.lastKnownGps.lng != null) {
        state.gps.last_known_lat = saved.lastKnownGps.lat;
        state.gps.last_known_lng = saved.lastKnownGps.lng;
        state.gps.last_known_at = saved.lastKnownGps.at || null;
      }
    }
  } catch (err) {
    console.warn('Could not load saved logs:', err.message);
  }

  try {
    if (fs.existsSync(DATASET_META_FILE)) {
      datasetSummary = JSON.parse(fs.readFileSync(DATASET_META_FILE, 'utf8'));
    }
  } catch (err) {
    console.warn('Could not load dataset summary:', err.message);
  }
}

function schedulePersist() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    try {
      const payload = {
        alertLogs: alertLogs.slice(0, MAX_HISTORY),
        smsLogs: smsLogs.slice(0, MAX_HISTORY),
        callLogs: callLogs.slice(0, MAX_HISTORY),
        trackPoints: trackPoints.slice(-MAX_TRACK_POINTS),
        counters: state.counters,
        lastKnownGps: state.gps.last_known_lat != null ? {
          lat: state.gps.last_known_lat,
          lng: state.gps.last_known_lng,
          at: state.gps.last_known_at
        } : null
      };
      fs.writeFileSync(LOGS_FILE, JSON.stringify(payload, null, 2));
    } catch (err) {
      console.warn('Could not persist logs:', err.message);
    }
  }, 500);
}

loadPersistedData();

// ---------- Helpers ----------
function makeId(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function normalizeLabel(raw) {
  const s = String(raw || 'n').trim().toLowerCase();
  if (s === 'i' || s === 'impact' || s === 'crash') return 'i';
  if (s === 'f' || s === 'fall' || s === 'tilt' || s === 'warning') return 'f';
  return 'n';
}

function parseVector(val, fallback) {
  if (Array.isArray(val) && val.length >= 3) {
    const x = Number(val[0]) || 0;
    const y = Number(val[1]) || 0;
    const z = Number(val[2]) || 0;
    return { x, y, z, mag: Number(Math.hypot(x, y, z).toFixed(3)) };
  }
  if (val && typeof val === 'object') {
    const x = Number(val.x ?? val.X ?? 0) || 0;
    const y = Number(val.y ?? val.Y ?? 0) || 0;
    const z = Number(val.z ?? val.Z ?? 0) || 0;
    const mag = val.mag != null ? Number(val.mag) : Math.hypot(x, y, z);
    return { x, y, z, mag: Number((Number.isFinite(mag) ? mag : 0).toFixed(3)) };
  }
  if (val != null && Number.isFinite(Number(val))) {
    const mag = Number(val);
    return { x: fallback.x, y: fallback.y, z: fallback.z, mag: Number(mag.toFixed(3)) };
  }
  return { ...fallback };
}

function mapsUrl(lat, lng) {
  if (lat == null || lng == null || !Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng))) {
    return null;
  }
  return `https://maps.google.com/?q=${Number(lat).toFixed(6)},${Number(lng).toFixed(6)}`;
}

function toIsoTimestamp(raw) {
  if (!raw) return new Date().toISOString();
  const num = Number(raw);
  if (Number.isFinite(num) && num > 1000000000 && num < 10000000000) {
    return new Date(num * 1000).toISOString();
  }
  if (Number.isFinite(num) && num > 1000000000000) {
    return new Date(num).toISOString();
  }
  const parsed = Date.parse(String(raw));
  if (!Number.isNaN(parsed)) return new Date(parsed).toISOString();
  return new Date().toISOString();
}

function requireIngestAuth(req, res, next) {
  if (!API_KEY) return next();
  const supplied = req.headers['x-api-key'] || req.query.api_key || '';
  if (supplied !== API_KEY) {
    return res.status(401).json({ ok: false, error: 'Invalid or missing x-api-key header' });
  }
  return next();
}

function computeOnlineFlag() {
  if (!state.last_heartbeat) return false;
  return Date.now() - Date.parse(state.last_heartbeat) <= HEARTBEAT_TIMEOUT_MS;
}

function publicStatus() {
  const online = computeOnlineFlag();
  state.online = online;
  return {
    ...state,
    online,
    heartbeat_age_sec: state.last_heartbeat
      ? Math.max(0, Math.round((Date.now() - Date.parse(state.last_heartbeat)) / 1000))
      : null,
    heartbeat_timeout_sec: Math.round(HEARTBEAT_TIMEOUT_MS / 1000),
    pending_commands: pendingCommands.length,
    maps_url: mapsUrl(
      state.gps.lat != null ? state.gps.lat : state.gps.last_known_lat,
      state.gps.lng != null ? state.gps.lng : state.gps.last_known_lng
    ),
    model: DEFAULT_MODEL_INFO,
    dataset_loaded: Boolean(datasetSummary)
  };
}

function addSmsLog({ recipient, status, message, lat, lng, kind, simulated, timestamp }) {
  const entry = {
    id: makeId('sms'),
    timestamp: timestamp || new Date().toISOString(),
    recipient: recipient || FAMILY_NUMBER,
    status: status || 'SENT',
    kind: kind || 'alert',
    message,
    lat: lat != null ? Number(lat) : null,
    lng: lng != null ? Number(lng) : null,
    maps_url: mapsUrl(lat, lng),
    simulated: Boolean(simulated)
  };
  smsLogs.unshift(entry);
  if (smsLogs.length > MAX_HISTORY) smsLogs.length = MAX_HISTORY;
  state.counters.sms += 1;
  io.emit('sms', entry);
  schedulePersist();
  return entry;
}

function addCallLog({ recipient, status, trigger, note, simulated, timestamp }) {
  const entry = {
    id: makeId('call'),
    timestamp: timestamp || new Date().toISOString(),
    recipient: recipient || FAMILY_NUMBER,
    status: status || 'TRIGGERED',
    trigger: trigger || 'auto',
    note: note || '',
    simulated: Boolean(simulated)
  };
  callLogs.unshift(entry);
  if (callLogs.length > MAX_HISTORY) callLogs.length = MAX_HISTORY;
  if (status === 'TRIGGERED' || status === 'CALLING' || status === 'QUEUED') {
    state.counters.calls += 1;
  }
  io.emit('call', entry);
  schedulePersist();
  return entry;
}

function addAlertLog(entryData) {
  const entry = {
    id: makeId('evt'),
    timestamp: entryData.timestamp || new Date().toISOString(),
    label: entryData.label || 'n',
    severity: entryData.severity || 'INFO',
    title: entryData.title || 'System Event',
    message: entryData.message || '',
    confidence: entryData.confidence != null ? Number(entryData.confidence) : null,
    angle: entryData.angle != null ? Number(entryData.angle) : null,
    acc_mag: entryData.acc_mag != null ? Number(entryData.acc_mag) : null,
    gyr_mag: entryData.gyr_mag != null ? Number(entryData.gyr_mag) : null,
    lat: entryData.lat != null ? Number(entryData.lat) : null,
    lng: entryData.lng != null ? Number(entryData.lng) : null,
    maps_url: mapsUrl(entryData.lat, entryData.lng),
    sms_sent: Boolean(entryData.sms_sent),
    call_triggered: Boolean(entryData.call_triggered),
    simulated: Boolean(entryData.simulated)
  };
  alertLogs.unshift(entry);
  if (alertLogs.length > MAX_HISTORY) alertLogs.length = MAX_HISTORY;
  state.counters.alerts += 1;
  io.emit('alert', entry);
  schedulePersist();
  return entry;
}

function applyGpsUpdate(body) {
  const rawLat = body.lat ?? body.gps?.lat;
  const rawLng = body.lng ?? body.gps?.lng;
  const lat = rawLat != null && rawLat !== '' ? Number(rawLat) : null;
  const lng = rawLng != null && rawLng !== '' ? Number(rawLng) : null;
  const hasCoords = lat != null && lng != null && Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0);

  if (body.sats != null || body.gps?.sats != null) {
    state.gps.sats = Number(body.sats ?? body.gps?.sats) || 0;
  }
  if (body.speed != null || body.gps?.speed_kmh != null || body.speed_kmh != null) {
    state.gps.speed_kmh = Number(body.speed ?? body.speed_kmh ?? body.gps?.speed_kmh) || 0;
  }
  if (body.gps_age_sec != null || body.gps?.age_sec != null) {
    state.gps.age_sec = Number(body.gps_age_sec ?? body.gps?.age_sec);
  }

  if (hasCoords) {
    state.gps.lat = lat;
    state.gps.lng = lng;
    state.gps.last_known_lat = lat;
    state.gps.last_known_lng = lng;
    state.gps.last_known_at = toIsoTimestamp(body.timestamp);
    state.gps.fix = body.gps_fix != null ? Boolean(body.gps_fix) : (body.gps?.fix != null ? Boolean(body.gps.fix) : true);

    const last = trackPoints[trackPoints.length - 1];
    const movedEnough = !last ||
      Math.abs(last.lat - lat) > 0.00003 ||
      Math.abs(last.lng - lng) > 0.00003;
    if (movedEnough) {
      trackPoints.push({ lat, lng, t: state.gps.last_known_at, label: normalizeLabel(body.label || state.label) });
      if (trackPoints.length > MAX_TRACK_POINTS) trackPoints.shift();
    }
  } else if (body.gps_fix === false || body.gps?.fix === false) {
    state.gps.fix = false;
  }
}

function updateModeFromLabel(label, statusText) {
  if (label === 'i') {
    state.mode = 'CRASH';
    state.status = statusText || 'CRASH / IMPACT DETECTED';
  } else if (label === 'f') {
    state.mode = 'WARNING';
    state.status = statusText || 'TILT / FALL WARNING';
  } else {
    state.mode = 'SAFE';
    state.status = statusText || 'Monitoring — All Normal';
  }
}

function drainPendingCommands() {
  if (!pendingCommands.length) return [];
  const batch = pendingCommands.slice();
  pendingCommands = [];
  return batch;
}

// ---------- REST API ----------
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, uptime_sec: Math.round(process.uptime()), online: computeOnlineFlag() });
});

app.get('/api/status', (_req, res) => {
  res.json({
    ok: true,
    status: publicStatus(),
    track: trackPoints.slice(-100),
    telemetry_recent: telemetryBuffer.slice(-60)
  });
});

app.get('/api/logs', (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), MAX_HISTORY);
  const type = String(req.query.type || 'all').toLowerCase();

  if (type === 'sms') return res.json({ ok: true, sms: smsLogs.slice(0, limit) });
  if (type === 'call') return res.json({ ok: true, calls: callLogs.slice(0, limit) });
  if (type === 'alert') return res.json({ ok: true, alerts: alertLogs.slice(0, limit) });
  if (type === 'telemetry') return res.json({ ok: true, telemetry: telemetryBuffer.slice(-limit) });

  return res.json({
    ok: true,
    alerts: alertLogs.slice(0, limit),
    sms: smsLogs.slice(0, limit),
    calls: callLogs.slice(0, limit),
    telemetry: telemetryBuffer.slice(-Math.min(limit, MAX_TELEMETRY_POINTS)),
    track: trackPoints.slice(-MAX_TRACK_POINTS)
  });
});

// Friendly response if opened in a phone browser with GET
app.get('/api/telemetry', (_req, res) => {
  res.status(405).json({ ok: false, message: 'SENTIVO API is reachable! Use POST /api/telemetry with a JSON body from the ESP32.' });
});

// ESP32 periodic telemetry & heartbeat
app.post('/api/telemetry', requireIngestAuth, (req, res) => {
  console.log(`[ESP32] POST /api/telemetry from ${req.ip} -> label=${req.body?.label ?? 'n'}`);
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const nowIso = new Date().toISOString();
  const pktTs = toIsoTimestamp(body.timestamp);
  const simulated = Boolean(body.simulated);

  if (body.device_id) state.deviceId = String(body.device_id);
  if (body.firmware_version) state.firmware_version = String(body.firmware_version);
  if (body.family_number) state.family_number = String(body.family_number);
  if (typeof body.alert_enabled === 'boolean') state.alert_enabled = body.alert_enabled;

  const wasStarted = state.device_started;
  if (body.device_started !== undefined) {
    state.device_started = Boolean(body.device_started);
  } else {
    state.device_started = true;
  }
  if (!wasStarted && state.device_started) {
    state.started_at = nowIso;
  }

  state.simulated = simulated;
  state.last_heartbeat = nowIso;
  state.online = true;
  state.timestamp = pktTs;

  // Network & signal
  if (body.wifi_rssi != null) state.network.wifi_rssi = Number(body.wifi_rssi);
  if (body.gsm_signal != null) state.network.gsm_signal = Number(body.gsm_signal);
  if (typeof body.gsm_registered === 'boolean') state.network.gsm_registered = body.gsm_registered;
  if (body.network_type) state.network.type = String(body.network_type);

  // Health flags (optional from selfTest)
  if (body.health && typeof body.health === 'object') {
    state.health = { ...state.health, ...body.health };
    if (typeof body.health.sim800l === 'boolean') state.network.gsm_ok = body.health.sim800l;
  }

  // GPS
  applyGpsUpdate(body);

  // Sensors
  state.sensors.acc = parseVector(body.acc, state.sensors.acc);
  state.sensors.gyr = parseVector(body.gyr, state.sensors.gyr);
  if (body.angle != null && Number.isFinite(Number(body.angle))) {
    state.sensors.angle = Number(Number(body.angle).toFixed(2));
  }

  // ML prediction
  const label = normalizeLabel(body.label);
  state.label = label;
  if (body.probs && typeof body.probs === 'object') {
    state.probs = {
      n: Math.max(0, Math.min(1, Number(body.probs.n ?? state.probs.n) || 0)),
      f: Math.max(0, Math.min(1, Number(body.probs.f ?? state.probs.f) || 0)),
      i: Math.max(0, Math.min(1, Number(body.probs.i ?? state.probs.i) || 0))
    };
  }
  if (body.confidence != null && Number.isFinite(Number(body.confidence))) {
    const c = Number(body.confidence);
    state.confidence = c > 1 ? Number((c / 100).toFixed(4)) : Number(c.toFixed(4));
  } else if (body.probs) {
    state.confidence = Math.max(state.probs.n, state.probs.f, state.probs.i);
  }
  if (body.compute_us != null) state.compute_us = Number(body.compute_us);

  // Avoid silently clearing an active crash countdown unless explicitly safe/cancelled
  if (!state.active_alert || label !== 'n' || body.clear_alert === true) {
    if (body.clear_alert === true) state.active_alert = null;
    updateModeFromLabel(label, body.status);
  }

  // SMS / Call flags reported inline
  if (body.sms_sent === true) {
    state.sms_sent = true;
    addSmsLog({
      recipient: body.recipient || state.family_number,
      status: body.sms_status || 'SENT',
      kind: label === 'n' ? 'status' : 'alert',
      message: body.sms_message || `SENTIVO telemetry alert (${label.toUpperCase()})`,
      lat: state.gps.lat ?? state.gps.last_known_lat,
      lng: state.gps.lng ?? state.gps.last_known_lng,
      simulated,
      timestamp: pktTs
    });
  } else if (body.sms_sent === false) {
    state.sms_sent = false;
  }

  if (body.call_triggered === true) {
    state.call_triggered = true;
    state.call_status = 'CALLING';
    addCallLog({
      recipient: body.recipient || state.family_number,
      status: 'CALLING',
      trigger: 'auto',
      note: 'Automatic emergency voice call triggered by device.',
      simulated,
      timestamp: pktTs
    });
  } else if (body.call_triggered === false && state.call_status !== 'PENDING') {
    state.call_triggered = false;
  }

  // Rolling chart buffer
  const point = {
    t: pktTs,
    acc: state.sensors.acc,
    gyr: state.sensors.gyr,
    angle: state.sensors.angle,
    label,
    confidence: state.confidence,
    lat: state.gps.lat,
    lng: state.gps.lng
  };
  telemetryBuffer.push(point);
  if (telemetryBuffer.length > MAX_TELEMETRY_POINTS) telemetryBuffer.shift();
  state.counters.telemetry += 1;

  // Broadcast live snapshot
  const snapshot = publicStatus();
  io.emit('telemetry', { status: snapshot, point });

  const commands = drainPendingCommands();
  return res.json({
    ok: true,
    received_at: nowIso,
    commands,
    command: commands[0] || null
  });
});

// Friendly response if opened in a phone browser with GET
app.get('/api/alert', (_req, res) => {
  res.status(405).json({ ok: false, message: 'SENTIVO API is reachable! Use POST /api/alert with a JSON body from the ESP32.' });
});

// Urgent crash / fall / cancel / startup alert endpoint
app.post('/api/alert', requireIngestAuth, (req, res) => {
  console.log(`[ESP32] POST /api/alert from ${req.ip} -> event=${req.body?.event ?? req.body?.type ?? 'unknown'} label=${req.body?.label ?? 'n'}`);
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const nowIso = new Date().toISOString();
  const pktTs = toIsoTimestamp(body.timestamp);
  const simulated = Boolean(body.simulated);
  const eventType = String(body.event || body.type || '').trim().toLowerCase();
  const label = normalizeLabel(body.label || (eventType === 'crash' ? 'i' : eventType === 'fall' ? 'f' : 'n'));

  state.device_started = true;
  state.last_heartbeat = nowIso;
  state.online = true;
  state.timestamp = pktTs;
  state.simulated = simulated;

  applyGpsUpdate(body);
  if (body.acc) state.sensors.acc = parseVector(body.acc, state.sensors.acc);
  if (body.gyr) state.sensors.gyr = parseVector(body.gyr, state.sensors.gyr);
  if (body.angle != null) state.sensors.angle = Number(Number(body.angle).toFixed(2));
  if (body.health && typeof body.health === 'object') {
    state.health = { ...state.health, ...body.health };
    if (typeof body.health.sim800l === 'boolean') state.network.gsm_ok = body.health.sim800l;
  }
  if (body.gsm_signal != null) state.network.gsm_signal = Number(body.gsm_signal);
  if (typeof body.gsm_registered === 'boolean') state.network.gsm_registered = body.gsm_registered;
  if (body.wifi_rssi != null) state.network.wifi_rssi = Number(body.wifi_rssi);
  if (body.probs && typeof body.probs === 'object') {
    state.probs = {
      n: Number(body.probs.n ?? 0),
      f: Number(body.probs.f ?? 0),
      i: Number(body.probs.i ?? 0)
    };
  }
  if (body.confidence != null) {
    const c = Number(body.confidence);
    state.confidence = c > 1 ? c / 100 : c;
  }
  if (body.compute_us != null) state.compute_us = Number(body.compute_us);

  const coordLat = state.gps.lat ?? state.gps.last_known_lat;
  const coordLng = state.gps.lng ?? state.gps.last_known_lng;
  const gLink = mapsUrl(coordLat, coordLng);

  // Cancellation event from ESP32 button or app
  if (eventType === 'cancelled' || eventType === 'cancel') {
    state.active_alert = null;
    state.mode = 'SAFE';
    state.label = 'n';
    state.status = 'Alert cancelled — Rider confirmed safe';
    state.call_triggered = false;
    state.call_status = 'CANCELLED';
    state.counters.cancelled += 1;

    const msg = body.sms_message || 'SENTIVO: false alarm, rider is safe. All clear.';
    const alertEntry = addAlertLog({
      timestamp: pktTs,
      label: 'n',
      severity: 'SAFE',
      title: 'Alert Cancelled by Rider',
      message: body.status || 'Cancel button pressed on device. Emergency dispatch aborted.',
      confidence: state.confidence,
      angle: state.sensors.angle,
      acc_mag: state.sensors.acc.mag,
      gyr_mag: state.sensors.gyr.mag,
      lat: coordLat,
      lng: coordLng,
      sms_sent: Boolean(body.sms_sent),
      call_triggered: false,
      simulated
    });

    if (body.sms_sent !== false) {
      addSmsLog({
        recipient: body.recipient || state.family_number,
        status: 'SENT',
        kind: 'cancel',
        message: msg,
        lat: coordLat,
        lng: coordLng,
        simulated,
        timestamp: pktTs
      });
    }

    io.emit('status', publicStatus());
    return res.json({ ok: true, alert: alertEntry, status: publicStatus() });
  }

  // Startup / self-test status event
  if (eventType === 'startup' || eventType === 'selftest' || eventType === 'status') {
    const fails = Array.isArray(body.fails) ? body.fails : [];
    const hasCrit = fails.includes('ACCEL') || fails.includes('GYRO');
    const severity = hasCrit ? 'CRITICAL' : fails.length ? 'WARNING' : 'INFO';
    if (!state.started_at) state.started_at = nowIso;
    if (!state.active_alert) {
      state.mode = hasCrit ? 'WARNING' : 'SAFE';
      state.status = body.status || (fails.length ? `Reduced mode: ${fails.join(', ')}` : 'Self-test OK — System Armed');
    }

    const alertEntry = addAlertLog({
      timestamp: pktTs,
      label: 'n',
      severity,
      title: fails.length ? 'Boot Self-Test Warning' : 'System Started & Armed',
      message: body.message || state.status,
      angle: state.sensors.angle,
      acc_mag: state.sensors.acc.mag,
      gyr_mag: state.sensors.gyr.mag,
      lat: coordLat,
      lng: coordLng,
      sms_sent: Boolean(body.sms_sent),
      call_triggered: false,
      simulated
    });

    if (body.sms_sent) {
      addSmsLog({
        recipient: body.recipient || state.family_number,
        status: 'SENT',
        kind: 'selftest',
        message: body.sms_message || body.message || state.status,
        lat: coordLat,
        lng: coordLng,
        simulated,
        timestamp: pktTs
      });
    }

    io.emit('status', publicStatus());
    return res.json({ ok: true, alert: alertEntry, status: publicStatus() });
  }

  // Urgent Fall or Crash event
  state.label = label;
  const isCrash = label === 'i';
  const cancelSec = Number(body.cancel_seconds) > 0 ? Number(body.cancel_seconds) : DEFAULT_CANCEL_SECONDS;

  if (isCrash) {
    state.mode = 'CRASH';
    state.counters.crashes += 1;
    state.status = body.status || 'CRASH / IMPACT DETECTED — Emergency countdown active';
  } else {
    state.mode = 'WARNING';
    state.counters.falls += 1;
    state.status = body.status || 'TILT / FALL DETECTED — Monitoring rider response';
  }

  if (body.countdown !== false && eventType !== 'dispatched') {
    state.active_alert = {
      id: makeId('cd'),
      label,
      kind: isCrash ? 'impact' : 'fall',
      started_at: nowIso,
      expires_at: new Date(Date.now() + cancelSec * 1000).toISOString(),
      cancel_seconds: cancelSec,
      cancelled: false,
      dispatched: Boolean(body.sms_sent || body.call_triggered)
    };
  } else if (body.sms_sent || body.call_triggered) {
    if (state.active_alert) {
      state.active_alert.dispatched = true;
    }
  }

  const smsMessage = body.sms_message || (
    isCrash
      ? `SENTIVO CRASH (impact)! Rider may need help.${gLink ? ` Location: ${gLink}` : ' GPS location not available.'}`
      : `SENTIVO WARNING (fall)! Abnormal tilt or fall detected.${gLink ? ` Location: ${gLink}` : ' GPS location not available.'}`
  );

  if (body.sms_sent === true) {
    state.sms_sent = true;
    addSmsLog({
      recipient: body.recipient || state.family_number,
      status: body.sms_status || 'SENT',
      kind: isCrash ? 'crash' : 'fall',
      message: smsMessage,
      lat: coordLat,
      lng: coordLng,
      simulated,
      timestamp: pktTs
    });
  } else if (body.sms_queued === true) {
    addSmsLog({
      recipient: body.recipient || state.family_number,
      status: 'PENDING',
      kind: isCrash ? 'crash' : 'fall',
      message: smsMessage,
      lat: coordLat,
      lng: coordLng,
      simulated,
      timestamp: pktTs
    });
  }

  if (body.call_triggered === true) {
    state.call_triggered = true;
    state.call_status = 'CALLING';
    addCallLog({
      recipient: body.recipient || state.family_number,
      status: 'CALLING',
      trigger: 'auto',
      note: isCrash ? 'Automatic emergency call after crash countdown.' : 'Emergency call triggered on fall alert.',
      simulated,
      timestamp: pktTs
    });
  }

  const alertEntry = addAlertLog({
    timestamp: pktTs,
    label,
    severity: isCrash ? 'CRASH' : 'WARNING',
    title: isCrash
      ? (eventType === 'dispatched' ? 'Crash Alert Dispatched' : 'Crash / Impact Detected')
      : 'Tilt / Fall Warning',
    message: body.message || smsMessage,
    confidence: state.confidence,
    angle: state.sensors.angle,
    acc_mag: state.sensors.acc.mag,
    gyr_mag: state.sensors.gyr.mag,
    lat: coordLat,
    lng: coordLng,
    sms_sent: Boolean(body.sms_sent),
    call_triggered: Boolean(body.call_triggered),
    simulated
  });

  io.emit('status', publicStatus());
  const commands = drainPendingCommands();
  return res.json({ ok: true, alert: alertEntry, status: publicStatus(), commands });
});

// Dashboard cancel button hook
app.post('/api/cancel', (req, res) => {
  const sendFalseAlarmSms = Boolean(req.body?.queue_sms);
  state.active_alert = null;
  state.mode = 'SAFE';
  state.label = 'n';
  state.status = 'Alert cleared from web dashboard — SAFE';
  state.call_triggered = false;
  state.call_status = 'CANCELLED';
  state.counters.cancelled += 1;

  if (sendFalseAlarmSms) {
    pendingCommands.push({ id: makeId('cmd'), action: 'cancel_alert', created_at: new Date().toISOString() });
    addSmsLog({
      recipient: state.family_number,
      status: 'QUEUED',
      kind: 'cancel',
      message: 'SENTIVO: false alarm, rider is safe. All clear. (Dashboard cancel)',
      lat: state.gps.lat ?? state.gps.last_known_lat,
      lng: state.gps.lng ?? state.gps.last_known_lng,
      simulated: false
    });
  }

  addAlertLog({
    label: 'n',
    severity: 'SAFE',
    title: 'Alert Cancelled (Dashboard)',
    message: 'Operator marked rider safe and cleared the active alert banner.',
    lat: state.gps.lat ?? state.gps.last_known_lat,
    lng: state.gps.lng ?? state.gps.last_known_lng,
    sms_sent: false,
    call_triggered: false
  });

  io.emit('status', publicStatus());
  res.json({ ok: true, status: publicStatus() });
});

// Manual GSM command hook (call / sms / status / hang)
app.post('/api/command', (req, res) => {
  const action = String(req.body?.action || '').trim().toLowerCase();
  const allowed = ['call', 'sms', 'status', 'hang', 'cancel_alert'];
  if (!allowed.includes(action)) {
    return res.status(400).json({ ok: false, error: `Unsupported action. Allowed: ${allowed.join(', ')}` });
  }

  const cmd = {
    id: makeId('cmd'),
    action,
    message: req.body?.message || '',
    recipient: req.body?.recipient || state.family_number,
    created_at: new Date().toISOString()
  };
  pendingCommands.push(cmd);
  if (pendingCommands.length > 20) pendingCommands.shift();

  if (action === 'call') {
    state.call_status = 'PENDING';
    state.call_triggered = true;
    addCallLog({
      recipient: cmd.recipient,
      status: 'QUEUED',
      trigger: 'manual-gsm',
      note: 'Manual GSM call command queued for ESP32 SIM800L.',
      simulated: false
    });
  } else if (action === 'hang') {
    state.call_status = 'COMPLETED';
    state.call_triggered = false;
    addCallLog({
      recipient: cmd.recipient,
      status: 'ENDED',
      trigger: 'manual-gsm',
      note: 'Hang-up (ATH) command queued for SIM800L.',
      simulated: false
    });
  } else if (action === 'sms') {
    const coordLat = state.gps.lat ?? state.gps.last_known_lat;
    const coordLng = state.gps.lng ?? state.gps.last_known_lng;
    const gLink = mapsUrl(coordLat, coordLng);
    addSmsLog({
      recipient: cmd.recipient,
      status: 'QUEUED',
      kind: 'manual',
      message: cmd.message || `SENTIVO manual alert check.${gLink ? ` Location: ${gLink}` : ''}`,
      lat: coordLat,
      lng: coordLng,
      simulated: false
    });
  }

  io.emit('status', publicStatus());
  return res.json({ ok: true, command: cmd, queued: pendingCommands.length });
});

app.get('/api/command/next', requireIngestAuth, (_req, res) => {
  const commands = drainPendingCommands();
  res.json({ ok: true, commands, command: commands[0] || null });
});

// Clear logs (useful after testing)
app.post('/api/logs/clear', (_req, res) => {
  alertLogs = [];
  smsLogs = [];
  callLogs = [];
  telemetryBuffer = [];
  trackPoints = [];
  state.counters = { telemetry: 0, alerts: 0, falls: 0, crashes: 0, cancelled: 0, sms: 0, calls: 0 };
  schedulePersist();
  io.emit('logs_cleared');
  io.emit('status', publicStatus());
  res.json({ ok: true });
});

// ---------- CSV Dataset Parser (sentivo_real.csv) ----------
async function parseSentivoCsv(bufferOrText, filename) {
  const text = Buffer.isBuffer(bufferOrText) ? bufferOrText.toString('utf8') : String(bufferOrText);
  const stream = Readable.from(text);
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });

  let headers = null;
  let totalRows = 0;
  const counts = { n: 0, f: 0, i: 0, other: 0 };
  const eventIds = new Set();
  const sampleRows = [];
  const cols = ['AccX', 'AccY', 'AccZ', 'GyrX', 'GyrY', 'GyrZ', 'Angle'];
  const stats = {};
  for (const c of cols) stats[c] = { min: Infinity, max: -Infinity, sum: 0, count: 0 };

  let idx = {};
  for await (const rawLine of rl) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = line.split(',').map((s) => s.trim().replace(/^"|"$/g, ''));
    if (!headers) {
      headers = parts;
      headers.forEach((h, i) => { idx[h.toLowerCase()] = i; });
      continue;
    }

    totalRows += 1;
    const eventId = parts[idx.event_id ?? 0];
    if (eventId !== undefined && eventId !== '') eventIds.add(eventId);

    const lblRaw = parts[idx.label ?? 9] ?? '';
    const lbl = lblRaw.toLowerCase();
    if (lbl === 'n' || lbl === 'normal' || lbl === '0') counts.n += 1;
    else if (lbl === 'f' || lbl === 'fall' || lbl === '1') counts.f += 1;
    else if (lbl === 'i' || lbl === 'impact' || lbl === 'crash' || lbl === '2') counts.i += 1;
    else counts.other += 1;

    for (const c of cols) {
      const colIdx = idx[c.toLowerCase()];
      if (colIdx !== undefined && parts[colIdx] !== undefined && parts[colIdx] !== '') {
        const val = Number(parts[colIdx]);
        if (Number.isFinite(val)) {
          const st = stats[c];
          if (val < st.min) st.min = val;
          if (val > st.max) st.max = val;
          st.sum += val;
          st.count += 1;
        }
      }
    }

    if (sampleRows.length < 120) {
      const row = {};
      headers.forEach((h, i) => { row[h] = parts[i] ?? ''; });
      sampleRows.push(row);
    }
  }

  const featureStats = {};
  for (const c of cols) {
    const st = stats[c];
    featureStats[c] = st.count > 0
      ? {
          min: Number(st.min.toFixed(3)),
          max: Number(st.max.toFixed(3)),
          mean: Number((st.sum / st.count).toFixed(3))
        }
      : { min: 0, max: 0, mean: 0 };
  }

  return {
    filename: filename || 'sentivo_real.csv',
    uploaded_at: new Date().toISOString(),
    headers: headers || DEFAULT_MODEL_INFO.schema,
    total_rows: totalRows,
    unique_events: eventIds.size,
    label_counts: counts,
    feature_stats: featureStats,
    sample_rows: sampleRows
  };
}

app.get('/api/dataset', (_req, res) => {
  res.json({
    ok: true,
    model: DEFAULT_MODEL_INFO,
    dataset: datasetSummary
  });
});

app.post('/api/dataset/upload', upload.single('file'), async (req, res) => {
  try {
    let rawData = null;
    let filename = 'sentivo_real.csv';

    if (req.file && req.file.buffer) {
      rawData = req.file.buffer;
      filename = req.file.originalname || filename;
    } else if (typeof req.body === 'string' && req.body.trim().length > 0) {
      rawData = req.body;
    } else if (req.body && typeof req.body.csv === 'string') {
      rawData = req.body.csv;
      filename = req.body.filename || filename;
    }

    if (!rawData) {
      return res.status(400).json({ ok: false, error: 'No CSV file received. Upload using field "file" or text/csv body.' });
    }

    datasetSummary = await parseSentivoCsv(rawData, filename);
    fs.writeFileSync(DATASET_META_FILE, JSON.stringify(datasetSummary, null, 2));
    io.emit('dataset_updated', datasetSummary);
    return res.json({ ok: true, dataset: datasetSummary });
  } catch (err) {
    console.error('CSV parse error:', err);
    return res.status(500).json({ ok: false, error: 'Failed to parse CSV file: ' + err.message });
  }
});

// Fallback to SPA index
app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ---------- Socket.IO ----------
io.on('connection', (socket) => {
  socket.emit('bootstrap', {
    status: publicStatus(),
    alerts: alertLogs.slice(0, 100),
    sms: smsLogs.slice(0, 100),
    calls: callLogs.slice(0, 100),
    telemetry: telemetryBuffer.slice(-60),
    track: trackPoints.slice(-MAX_TRACK_POINTS),
    dataset: datasetSummary,
    model: DEFAULT_MODEL_INFO
  });
});

// Periodic online/offline heartbeat watchdog
setInterval(() => {
  const wasOnline = state.online;
  const nowOnline = computeOnlineFlag();
  if (wasOnline !== nowOnline) {
    state.online = nowOnline;
    io.emit('status', publicStatus());
  }
}, 3000);

// ---------- Start Server ----------
function getLanUrls(port) {
  const urls = [];
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const iface of nets[name] || []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        urls.push({ name, url: `http://${iface.address}:${port}` });
      }
    }
  }
  return urls;
}

server.listen(PORT, '0.0.0.0', () => {
  const lanUrls = getLanUrls(PORT);
  console.log('====================================================');
  console.log('  SENTIVO Real-Time Dashboard & API running');
  console.log(`  Bind      : 0.0.0.0:${PORT}`);
  console.log(`  Local URL : http://localhost:${PORT}`);
  if (lanUrls.length) {
    for (const item of lanUrls) {
      console.log(`  ESP32 URL : ${item.url}  (${item.name})`);
    }
  }
  console.log(`  API Key   : ${API_KEY ? 'ENABLED (x-api-key required)' : 'disabled (open for local dev)'}`);
  console.log(`  Emergency : ${FAMILY_NUMBER}`);
  console.log('====================================================');
});

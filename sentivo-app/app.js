(() => {
  'use strict';

  const DEFAULT_SERVER_URL = 'https://sentivo-dashboard-production.up.railway.app';
  const RING_CIRCUMFERENCE = 2 * Math.PI * 30;
  const STORAGE_KEYS = {
    lang: 'sentivo_app_lang',
    server: 'sentivo_app_server',
    alarm: 'sentivo_app_alarm',
    voice: 'sentivo_app_voice'
  };

  // ---------- App Preferences ----------
  let lang = localStorage.getItem(STORAGE_KEYS.lang) || 'en';
  if (!window.SENTIVO_I18N[lang]) lang = 'en';

  let serverUrl = (localStorage.getItem(STORAGE_KEYS.server) || DEFAULT_SERVER_URL).replace(/\/+$/, '');
  let alarmEnabled = localStorage.getItem(STORAGE_KEYS.alarm) !== 'false';
  let voiceEnabled = localStorage.getItem(STORAGE_KEYS.voice) !== 'false';

  // ---------- Runtime State ----------
  let socket = null;
  let socketConnected = false;
  let currentStatus = null;
  let lastAlertMode = 'STANDBY';
  let smsLogs = [];
  let callLogs = [];
  let alertLogs = [];
  let telemetryPoints = [];
  let trackCoords = [];
  let datasetData = null;
  let dsLabelFilter = 'all';
  let countdownInterval = null;
  let simStreamTimer = null;
  let toastTimer = null;
  let deferredInstallPrompt = null;
  let map = null;
  let mapMarker = null;
  let mapTrack = null;
  let accelChart = null;
  let gyroChart = null;
  let datasetChart = null;
  let simLat = 13.0827;
  let simLng = 80.2707;

  const $ = (id) => document.getElementById(id);
  const t = (key) => window.SENTIVO_I18N[lang]?.[key] ?? window.SENTIVO_I18N.en[key] ?? key;

  function esc(str) {
    return String(str ?? '').replace(/[&<>"']/g, (m) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[m]));
  }

  function fmtTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '—' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  function fmtDateTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString([], {
      month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit'
    });
  }

  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
  }

  // ---------- Alarm Sound, Vibration & Spoken Voice Alerts ----------
  function playAlarmTone(isCrash) {
    if (!alarmEnabled) return;
    if (navigator.vibrate) {
      navigator.vibrate(isCrash ? [350, 120, 350, 120, 500] : [250, 100, 250]);
    }
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const beeps = isCrash ? 3 : 2;
      for (let i = 0; i < beeps; i++) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = isCrash ? 'sawtooth' : 'triangle';
        osc.frequency.value = isCrash ? 880 : 580;
        gain.gain.value = 0.08;
        osc.connect(gain);
        gain.connect(ctx.destination);
        const start = ctx.currentTime + i * 0.28;
        osc.start(start);
        osc.stop(start + 0.18);
      }
    } catch (_) {
      // Browser autoplay policy may require one user tap first
    }
  }

  function speakAlert(text) {
    if (!voiceEnabled || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = window.SENTIVO_I18N[lang].speechLang || 'en-IN';
      utter.rate = 0.96;
      window.speechSynthesis.speak(utter);
    } catch (_) {}
  }

  // ---------- i18n Engine ----------
  function applyLanguage(newLang) {
    if (!window.SENTIVO_I18N[newLang]) return;
    lang = newLang;
    localStorage.setItem(STORAGE_KEYS.lang, lang);
    document.documentElement.lang = lang;

    $('langQuickCode').textContent = window.SENTIVO_I18N[lang].shortCode;
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.dataset.i18n;
      el.textContent = t(key);
    });
    document.querySelectorAll('.lang-card').forEach((card) => {
      card.classList.toggle('active', card.dataset.lang === lang);
    });

    const streamBtn = $('simStreamBtn');
    streamBtn.textContent = simStreamTimer ? t('simStreamStop') : t('simStreamStart');

    renderSocketPill();
    if (currentStatus) renderStatus(currentStatus);
    renderSmsFeeds();
    renderCallFeed();
    renderAlertFeeds();
    if (datasetData) {
      $('datasetBadge').textContent = datasetData.filename;
      $('dsFileMeta').textContent = `${datasetData.filename} · ${datasetData.total_rows.toLocaleString()}`;
    } else {
      $('datasetBadge').textContent = t('noCsv');
    }
  }

  document.querySelectorAll('.lang-card').forEach((btn) => {
    btn.addEventListener('click', () => {
      applyLanguage(btn.dataset.lang);
      $('langModal').classList.add('hidden');
      showToast(`${window.SENTIVO_I18N[lang].nativeName}`);
    });
  });

  $('langQuickBtn').addEventListener('click', () => $('langModal').classList.remove('hidden'));
  $('closeLangModal').addEventListener('click', () => $('langModal').classList.add('hidden'));
  $('langModal').addEventListener('click', (e) => {
    if (e.target === $('langModal')) $('langModal').classList.add('hidden');
  });

  // ---------- Bottom Navigation ----------
  function activateView(name) {
    document.querySelectorAll('.bnav-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === name);
    });
    document.querySelectorAll('.view').forEach((panel) => {
      panel.classList.toggle('active', panel.id === `view-${name}`);
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (name === 'home' && map) setTimeout(() => map.invalidateSize(), 150);
    if (name === 'sensors') {
      if (accelChart) accelChart.resize();
      if (gyroChart) gyroChart.resize();
    }
    if (name === 'dataset' && datasetChart) datasetChart.resize();
  }

  document.querySelectorAll('.bnav-btn').forEach((btn) => {
    btn.addEventListener('click', () => activateView(btn.dataset.view));
  });
  document.querySelectorAll('.jump-view').forEach((btn) => {
    btn.addEventListener('click', () => activateView(btn.dataset.view));
  });

  // ---------- Map (Leaflet + OpenStreetMap) ----------
  function initMap() {
    if (typeof L === 'undefined') return;
    map = L.map('map', { zoomControl: true }).setView([13.0827, 80.2707], 13);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap'
    }).addTo(map);
    mapTrack = L.polyline([], { color: '#38bdf8', weight: 3.5, opacity: 0.85 }).addTo(map);
  }

  function updateMap(gps, track) {
    const lat = gps?.lat ?? gps?.last_known_lat;
    const lng = gps?.lng ?? gps?.last_known_lng;
    const hasCoords = lat != null && lng != null && Number.isFinite(Number(lat)) && Number.isFinite(Number(lng));

    $('gpsLat').textContent = hasCoords ? Number(lat).toFixed(6) : '—';
    $('gpsLng').textContent = hasCoords ? Number(lng).toFixed(6) : '—';
    $('gpsSpeed').textContent = `${Number(gps?.speed_kmh || 0).toFixed(1)} km/h`;
    $('gpsLastKnown').textContent = gps?.last_known_at ? fmtTime(gps.last_known_at) : '—';

    const gmapsBtn = $('openGmapsBtn');
    if (hasCoords) {
      gmapsBtn.href = `https://maps.google.com/?q=${Number(lat).toFixed(6)},${Number(lng).toFixed(6)}`;
      gmapsBtn.classList.remove('disabled');
      $('mapEmptyOverlay').classList.add('hidden');
    } else {
      gmapsBtn.href = '#';
      gmapsBtn.classList.add('disabled');
      $('mapEmptyOverlay').classList.remove('hidden');
    }

    if (!map || !hasCoords) return;
    const ll = [Number(lat), Number(lng)];
    if (!mapMarker) {
      const icon = L.divIcon({ className: '', html: '<div class="rider-marker"></div>', iconSize: [20, 20], iconAnchor: [10, 10] });
      mapMarker = L.marker(ll, { icon }).addTo(map);
      map.setView(ll, 16);
    } else {
      mapMarker.setLatLng(ll);
    }
    if (Array.isArray(track) && track.length > 0 && mapTrack) {
      mapTrack.setLatLngs(track.map((p) => [Number(p.lat), Number(p.lng)]));
    }
  }

  $('recenterMapBtn').addEventListener('click', () => {
    if (map && mapMarker) map.setView(mapMarker.getLatLng(), 16, { animate: true });
  });

  // ---------- Charts ----------
  function initCharts() {
    if (typeof Chart === 'undefined') return;
    Chart.defaults.color = '#94a3b8';
    Chart.defaults.borderColor = 'rgba(148,163,184,0.12)';
    Chart.defaults.font.family = "'JetBrains Mono', monospace";
    Chart.defaults.font.size = 10;

    accelChart = new Chart($('accelChart'), {
      type: 'line',
      data: {
        labels: [],
        datasets: [
          { label: '|A| (g)', data: [], borderColor: '#10b981', backgroundColor: 'rgba(16,185,129,0.12)', fill: true, tension: 0.25, pointRadius: 0, yAxisID: 'y' },
          { label: 'Tilt (°)', data: [], borderColor: '#f59e0b', tension: 0.25, pointRadius: 0, yAxisID: 'y1' }
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false, animation: false,
        scales: {
          x: { ticks: { maxTicksLimit: 5 } },
          y: { position: 'left', min: 0, suggestedMax: 4 },
          y1: { position: 'right', min: 0, max: 120, grid: { drawOnChartArea: false } }
        }
      }
    });

    gyroChart = new Chart($('gyroChart'), {
      type: 'line',
      data: {
        labels: [],
        datasets: [
          { label: 'X', data: [], borderColor: '#38bdf8', pointRadius: 0, tension: 0.25 },
          { label: 'Y', data: [], borderColor: '#a855f7', pointRadius: 0, tension: 0.25 },
          { label: 'Z', data: [], borderColor: '#ef4444', pointRadius: 0, tension: 0.25 }
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false, animation: false,
        scales: { x: { ticks: { maxTicksLimit: 5 } }, y: { suggestedMin: -120, suggestedMax: 120 } }
      }
    });

    datasetChart = new Chart($('datasetChart'), {
      type: 'doughnut',
      data: {
        labels: ['n', 'f', 'i'],
        datasets: [{ data: [12500, 2600, 1900], backgroundColor: ['#10b981', '#f59e0b', '#ef4444'], borderColor: '#121c2e', borderWidth: 2 }]
      },
      options: { responsive: true, maintainAspectRatio: false, cutout: '65%', plugins: { legend: { display: false } } }
    });
  }

  function renderTelemetryCharts() {
    if (!accelChart || !gyroChart) return;
    const recent = telemetryPoints.slice(-40);
    const labels = recent.map((p) => fmtTime(p.t));
    accelChart.data.labels = labels;
    accelChart.data.datasets[0].data = recent.map((p) => Number(p.acc?.mag ?? 0));
    accelChart.data.datasets[1].data = recent.map((p) => Number(p.angle ?? 0));
    accelChart.update();

    gyroChart.data.labels = labels;
    gyroChart.data.datasets[0].data = recent.map((p) => Number(p.gyr?.x ?? 0));
    gyroChart.data.datasets[1].data = recent.map((p) => Number(p.gyr?.y ?? 0));
    gyroChart.data.datasets[2].data = recent.map((p) => Number(p.gyr?.z ?? 0));
    gyroChart.update();
  }

  // ---------- Countdown Ring ----------
  function syncCountdown(activeAlert) {
    clearInterval(countdownInterval);
    const box = $('countdownBox');
    const ringProgress = $('ringProgress');
    if (!activeAlert || !activeAlert.expires_at) {
      box.classList.add('hidden');
      ringProgress.style.strokeDashoffset = '0';
      return;
    }

    box.classList.remove('hidden');
    const totalSec = Number(activeAlert.cancel_seconds) || 30;
    const expiresMs = Date.parse(activeAlert.expires_at);

    const tick = () => {
      const remMs = Math.max(0, expiresMs - Date.now());
      const remSec = Math.ceil(remMs / 1000);
      const frac = Math.min(1, remMs / (totalSec * 1000));
      $('countdownText').textContent = remSec > 0 ? `${remSec}s` : (activeAlert.dispatched ? t('dispatched') : t('dispatching'));
      $('countdownBar').style.width = `${(frac * 100).toFixed(1)}%`;
      ringProgress.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - frac));
      $('heroRingLabel').textContent = remSec > 0 ? `${remSec}s` : t('ringSos');
      if (remMs <= 0) clearInterval(countdownInterval);
    };
    tick();
    countdownInterval = setInterval(tick, 200);
  }

  function renderSocketPill() {
    $('socketBadge').className = `pill ${socketConnected ? 'pill-online' : 'pill-offline'}`;
    $('socketText').textContent = socketConnected ? t('liveSocket') : t('reconnecting');
  }

  function setHealthChip(hw, val) {
    const el = document.querySelector(`.health-chip[data-hw="${hw}"]`);
    if (el) {
      el.classList.remove('ok', 'fail');
      const strong = el.querySelector('strong');
      if (val === true) { el.classList.add('ok'); strong.textContent = t('hwOk'); }
      else if (val === false) { el.classList.add('fail'); strong.textContent = t('hwFail'); }
      else strong.textContent = '—';
    }
    const pinMap = {
      adxl345: 'pinStatusAdxl', mpu6050: 'pinStatusMpu', oled: 'pinStatusOled',
      gps: 'pinStatusGps', sim800l: 'pinStatusSim', button: 'pinStatusBtn'
    };
    const cell = $(pinMap[hw]);
    if (cell) {
      if (val === true) cell.innerHTML = `<span class="pill pill-safe">${esc(t('hwOk'))}</span>`;
      else if (val === false) cell.innerHTML = `<span class="pill pill-danger">${esc(t('hwFail'))}</span>`;
      else cell.innerHTML = `<span class="pill pill-muted">${esc(t('hwPending'))}</span>`;
    }
  }

  function translateCallStatus(raw) {
    const st = String(raw || 'IDLE').toUpperCase();
    if (st === 'CALLING') return t('callCalling');
    if (st === 'PENDING') return t('callPending');
    if (st === 'CANCELLED') return t('callCancelled');
    if (st === 'COMPLETED' || st === 'ENDED') return t('callCompleted');
    if (st === 'QUEUED') return t('callQueued');
    return t('callIdle');
  }

  // ---------- Render Status ----------
  function renderStatus(s) {
    if (!s) return;
    currentStatus = s;

    const mode = String(s.mode || 'STANDBY').toUpperCase();
    if (mode !== lastAlertMode) {
      if (mode === 'CRASH') { playAlarmTone(true); speakAlert(t('voiceCrash')); }
      else if (mode === 'WARNING') { playAlarmTone(false); speakAlert(t('voiceFall')); }
      lastAlertMode = mode;
    }

    document.body.classList.remove('mode-safe', 'mode-warning', 'mode-crash', 'mode-standby');
    if (mode === 'CRASH') document.body.classList.add('mode-crash');
    else if (mode === 'WARNING') document.body.classList.add('mode-warning');
    else if (mode === 'SAFE') document.body.classList.add('mode-safe');
    else document.body.classList.add('mode-standby');

    $('deviceBadge').className = `pill ${s.online ? 'pill-online' : 'pill-offline'}`;
    $('deviceText').textContent = s.online ? (s.device_started ? t('espArmed') : t('espOnline')) : t('espOffline');
    $('simBadge').classList.toggle('hidden', !s.simulated);

    $('heroVariantPill').textContent = mode === 'CRASH' ? t('pillCrash')
      : mode === 'WARNING' ? t('pillWarning')
      : mode === 'SAFE' ? t('pillSafe') : t('pillStandby');
    $('heroLabelCode').textContent = `${t('labelWord')}: ${s.label || 'n'}`;
    $('heroConfidence').textContent = s.confidence > 0 ? `${t('confidenceWord')}: ${(s.confidence * 100).toFixed(1)}%` : '—';

    if (mode === 'CRASH') {
      $('heroTitle').textContent = t('titleCrash');
      $('heroDesc').textContent = t('descCrash');
      if (!s.active_alert) $('heroRingLabel').textContent = t('ringSos');
    } else if (mode === 'WARNING') {
      $('heroTitle').textContent = t('titleWarning');
      $('heroDesc').textContent = t('descWarning');
      if (!s.active_alert) $('heroRingLabel').textContent = t('ringWarn');
    } else if (mode === 'SAFE') {
      $('heroTitle').textContent = t('titleSafe');
      $('heroDesc').textContent = t('descSafe');
      $('heroRingLabel').textContent = t('ringSafe');
    } else {
      $('heroTitle').textContent = t('titleStandby');
      $('heroDesc').textContent = t('descStandby');
      $('heroRingLabel').textContent = t('ringIdle');
    }

    syncCountdown(s.active_alert);

    $('statStartup').textContent = s.device_started ? t('statStarted') : t('statNotStarted');
    $('statHeartbeat').textContent = s.last_heartbeat
      ? `${fmtTime(s.last_heartbeat)}${s.heartbeat_age_sec != null ? ` (${s.heartbeat_age_sec}s)` : ''}`
      : '—';
    $('statFirmware').textContent = `${s.firmware_version || 'v1.0'} · ${s.network?.type || 'Wi-Fi+GSM'}`;

    const acc = s.sensors?.acc || { x: 0, y: 0, z: 1, mag: 1 };
    const gyr = s.sensors?.gyr || { x: 0, y: 0, z: 0, mag: 0 };
    const ang = Number(s.sensors?.angle || 0);

    $('kpiAccMag').textContent = Number(acc.mag).toFixed(2);
    $('kpiGyrMag').textContent = Math.round(Number(gyr.mag));
    $('kpiAngle').textContent = ang.toFixed(1);
    $('kpiTiltState').textContent = ang >= 55 ? t('tiltFallen') : ang >= 35 ? t('tiltHigh') : t('tiltUpright');

    $('accX').textContent = Number(acc.x).toFixed(3);
    $('accY').textContent = Number(acc.y).toFixed(3);
    $('accZ').textContent = Number(acc.z).toFixed(3);
    $('gyrX').textContent = Number(gyr.x).toFixed(1);
    $('gyrY').textContent = Number(gyr.y).toFixed(1);
    $('gyrZ').textContent = Number(gyr.z).toFixed(1);
    $('sensorAngle').textContent = ang.toFixed(1);
    $('sensorAccMag').textContent = Number(acc.mag).toFixed(3);

    $('kpiGpsFix').textContent = s.gps?.fix ? t('gps3dFix') : (s.gps?.last_known_lat != null ? t('gpsLastKnown') : t('gpsNoFix'));
    $('kpiGpsSats').textContent = `${s.gps?.sats || 0} ${t('satsWord')}`;
    $('kpiSpeed').textContent = `${Number(s.gps?.speed_kmh || 0).toFixed(0)} km/h`;
    $('kpiGsmCsq').textContent = String(s.network?.gsm_signal ?? 0);
    $('kpiGsmReg').textContent = s.network?.gsm_registered ? t('gsmReg') : t('gsmNotReg');
    $('wifiRssiText').textContent = s.network?.wifi_rssi != null ? `Wi-Fi: ${s.network.wifi_rssi} dBm` : 'Wi-Fi: —';

    const pN = Number(s.probs?.n ?? 1) * 100;
    const pF = Number(s.probs?.f ?? 0) * 100;
    const pI = Number(s.probs?.i ?? 0) * 100;
    const pCrash = Math.min(100, pF + pI);
    $('kpiCrashProb').textContent = pCrash.toFixed(0);
    $('crashProbText').textContent = `${pCrash.toFixed(1)}%`;
    $('probNText').textContent = `${pN.toFixed(1)}%`;
    $('probFText').textContent = `${pF.toFixed(1)}%`;
    $('probIText').textContent = `${pI.toFixed(1)}%`;
    $('probNBar').style.width = `${pN}%`;
    $('probFBar').style.width = `${pF}%`;
    $('probIBar').style.width = `${pI}%`;
    $('computeUs').textContent = s.compute_us != null ? `${s.compute_us} µs` : '— µs';

    const predPill = $('predLabelPill');
    if (s.label === 'i') { predPill.className = 'pill pill-danger'; predPill.textContent = t('predImpact'); }
    else if (s.label === 'f') { predPill.className = 'pill pill-warn'; predPill.textContent = t('predFall'); }
    else { predPill.className = 'pill pill-safe'; predPill.textContent = t('predNormal'); }

    const phone = s.family_number || '+919677608213';
    $('familyNumberText').textContent = phone;
    $('manualCallTel').href = `tel:${phone}`;
    $('manualCallTelFull').href = `tel:${phone}`;
    $('heroCallLink').href = `tel:${phone}`;

    const callStRaw = String(s.call_status || 'IDLE').toUpperCase();
    const callCls = callStRaw === 'CALLING' ? 'pill-danger' : callStRaw === 'PENDING' ? 'pill-warn' : callStRaw === 'CANCELLED' ? 'pill-safe' : 'pill-muted';
    $('callStatusPill').className = `pill ${callCls}`;
    $('callStatusPill').textContent = translateCallStatus(callStRaw);
    $('callStatusPillFull').className = `pill ${callCls}`;
    $('callStatusPillFull').textContent = translateCallStatus(callStRaw);

    ['adxl345', 'mpu6050', 'gps', 'sim800l', 'button', 'oled'].forEach((k) => setHealthChip(k, s.health?.[k]));

    const c = s.counters || {};
    $('eventCounters').textContent = `${c.crashes || 0} ${t('crashesWord')} · ${c.falls || 0} ${t('fallsWord')}`;
    $('telemetryCount').textContent = `${c.telemetry || telemetryPoints.length} ${t('packetsWord')}`;
    updateMap(s.gps, trackCoords);
  }

  // ---------- Feeds ----------
  function renderSmsFeeds() {
    const empty = `<div class="empty-state">${esc(t('noSms'))}</div>`;
    $('smsFeedFull').innerHTML = smsLogs.length === 0 ? empty : smsLogs.map((sms) => `
      <div class="feed-item sev-${esc(sms.status)}">
        <div class="feed-top">
          <span class="pill ${sms.status === 'SENT' ? 'pill-safe' : 'pill-warn'}">${esc(sms.status)}${sms.simulated ? ' · SIM' : ''}</span>
          <span class="mono muted">${esc(sms.recipient)}</span>
          <span class="mono muted">${fmtDateTime(sms.timestamp)}</span>
        </div>
        <div class="feed-msg">${esc(sms.message)}</div>
        <div class="feed-foot">
          <span>${esc(t('typeWord'))}: <strong>${esc(sms.kind || 'alert')}</strong></span>
          ${sms.maps_url ? `<a href="${esc(sms.maps_url)}" target="_blank" rel="noopener">${esc(t('openGmaps'))} ↗</a>` : `<span>${esc(t('noGpsLink'))}</span>`}
        </div>
      </div>`).join('');

    $('smsFeedPreview').innerHTML = smsLogs.length === 0 ? empty : smsLogs.slice(0, 3).map((sms) => `
      <div class="feed-item sev-${esc(sms.status)}">
        <div class="feed-top">
          <span class="pill ${sms.status === 'SENT' ? 'pill-safe' : 'pill-warn'}">${esc(sms.status)}</span>
          <span class="mono muted">${fmtTime(sms.timestamp)}</span>
        </div>
        <div class="feed-msg">${esc(sms.message)}</div>
        <div class="feed-foot">
          <span class="mono">${esc(sms.recipient)}</span>
          ${sms.maps_url ? `<a href="${esc(sms.maps_url)}" target="_blank" rel="noopener">${esc(t('openMapShort'))}</a>` : ''}
        </div>
      </div>`).join('');
    $('smsCountBadge').textContent = `${smsLogs.length} SMS`;
  }

  function renderCallFeed() {
    $('callFeedFull').innerHTML = callLogs.length === 0
      ? `<div class="empty-state">${esc(t('noCalls'))}</div>`
      : callLogs.map((c) => `
        <div class="feed-item sev-${esc(c.status)}">
          <div class="feed-top">
            <span class="pill ${c.status === 'CALLING' ? 'pill-danger' : c.status === 'QUEUED' ? 'pill-warn' : 'pill-muted'}">${esc(translateCallStatus(c.status))}</span>
            <span class="mono muted">${esc(c.recipient)}</span>
            <span class="mono muted">${fmtDateTime(c.timestamp)}</span>
          </div>
          <div class="feed-msg">${esc(c.note || '')}</div>
          <div class="feed-foot"><span>${esc(t('triggerWord'))}: ${esc(c.trigger)}</span></div>
        </div>`).join('');
  }

  function renderAlertFeeds() {
    const empty = `<div class="empty-state">${esc(t('noEvents'))}</div>`;
    const itemHtml = (a) => {
      const cls = a.severity === 'CRASH' || a.severity === 'CRITICAL' ? 'pill-danger'
        : a.severity === 'WARNING' ? 'pill-warn' : a.severity === 'SAFE' ? 'pill-safe' : 'pill-info';
      return `
        <div class="feed-item sev-${esc(a.severity)}">
          <div class="feed-top">
            <span class="pill ${cls}">${esc(a.severity)}${a.simulated ? ' · SIM' : ''}</span>
            <strong>${esc(a.title)}</strong>
            <span class="mono muted">${fmtTime(a.timestamp)}</span>
          </div>
          <div class="feed-msg">${esc(a.message)}</div>
          <div class="feed-foot">
            <span class="mono">${esc(t('labelWord'))}: ${esc(a.label)}${a.acc_mag != null ? ` · ${Number(a.acc_mag).toFixed(2)}g` : ''}${a.angle != null ? ` · ${Number(a.angle).toFixed(0)}°` : ''}</span>
            ${a.maps_url ? `<a href="${esc(a.maps_url)}" target="_blank" rel="noopener">${esc(t('openMapShort'))}</a>` : ''}
          </div>
        </div>`;
    };
    $('alertFeedFull').innerHTML = alertLogs.length === 0 ? empty : alertLogs.map(itemHtml).join('');
    $('alertFeedPreview').innerHTML = alertLogs.length === 0 ? empty : alertLogs.slice(0, 3).map(itemHtml).join('');
    $('alertCountBadge').textContent = String(alertLogs.length);
  }

  // ---------- Dataset (Server Upload + Local Offline Fallback) ----------
  function parseCsvLocally(text, filename) {
    const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (!lines.length) throw new Error('Empty CSV');
    const headers = lines[0].split(',').map((s) => s.trim().replace(/^"|"$/g, ''));
    const idx = {};
    headers.forEach((h, i) => { idx[h.toLowerCase()] = i; });
    const cols = ['AccX', 'AccY', 'AccZ', 'GyrX', 'GyrY', 'GyrZ', 'Angle'];
    const stats = {};
    cols.forEach((c) => { stats[c] = { min: Infinity, max: -Infinity, sum: 0, count: 0 }; });
    const counts = { n: 0, f: 0, i: 0, other: 0 };
    const events = new Set();
    const sampleRows = [];

    for (let r = 1; r < lines.length; r++) {
      const p = lines[r].split(',').map((s) => s.trim().replace(/^"|"$/g, ''));
      const ev = p[idx.event_id ?? 0];
      if (ev) events.add(ev);
      const lbl = String(p[idx.label ?? 9] || '').toLowerCase();
      if (lbl === 'n' || lbl === 'normal') counts.n++;
      else if (lbl === 'f' || lbl === 'fall') counts.f++;
      else if (lbl === 'i' || lbl === 'impact' || lbl === 'crash') counts.i++;
      else counts.other++;

      cols.forEach((c) => {
        const ci = idx[c.toLowerCase()];
        if (ci != null && p[ci] !== '') {
          const v = Number(p[ci]);
          if (Number.isFinite(v)) {
            stats[c].min = Math.min(stats[c].min, v);
            stats[c].max = Math.max(stats[c].max, v);
            stats[c].sum += v;
            stats[c].count++;
          }
        }
      });

      if (sampleRows.length < 120) {
        const row = {};
        headers.forEach((h, i) => { row[h] = p[i] ?? ''; });
        sampleRows.push(row);
      }
    }

    const feature_stats = {};
    cols.forEach((c) => {
      const st = stats[c];
      feature_stats[c] = st.count ? { min: Number(st.min.toFixed(3)), mean: Number((st.sum / st.count).toFixed(3)), max: Number(st.max.toFixed(3)) } : { min: 0, mean: 0, max: 0 };
    });

    return {
      filename: filename || 'sentivo_real.csv',
      uploaded_at: new Date().toISOString(),
      headers,
      total_rows: lines.length - 1,
      unique_events: events.size,
      label_counts: counts,
      feature_stats,
      sample_rows: sampleRows
    };
  }

  function renderDataset(ds) {
    datasetData = ds;
    if (!ds) return;
    $('datasetBadge').className = 'pill pill-safe';
    $('datasetBadge').textContent = ds.filename;
    $('dsCountN').textContent = ds.label_counts.n.toLocaleString();
    $('dsCountF').textContent = ds.label_counts.f.toLocaleString();
    $('dsCountI').textContent = ds.label_counts.i.toLocaleString();
    $('dsTotalRows').textContent = ds.total_rows.toLocaleString();
    $('dsUniqueEvents').textContent = ds.unique_events.toLocaleString();
    $('dsFileMeta').textContent = `${ds.filename} · ${ds.total_rows.toLocaleString()}`;

    if (datasetChart) {
      datasetChart.data.datasets[0].data = [ds.label_counts.n, ds.label_counts.f, ds.label_counts.i];
      datasetChart.update();
    }

    $('dsStatsBody').innerHTML = Object.entries(ds.feature_stats || {}).map(([name, st]) => `
      <tr><td><strong>${esc(name)}</strong></td><td class="mono">${st.min}</td><td class="mono">${st.mean}</td><td class="mono">${st.max}</td></tr>
    `).join('');

    const headers = ds.headers || [];
    $('dsPreviewHead').innerHTML = `<tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>`;
    renderDatasetPreviewRows();
    $('datasetDetailsWrap').classList.remove('hidden');
  }

  function renderDatasetPreviewRows() {
    if (!datasetData) return;
    const headers = datasetData.headers || [];
    const labelKey = headers.find((h) => h.toLowerCase() === 'label') || 'Label';
    const filtered = (datasetData.sample_rows || []).filter((r) => dsLabelFilter === 'all' || String(r[labelKey] || '').toLowerCase() === dsLabelFilter);
    $('dsPreviewBody').innerHTML = filtered.length === 0
      ? `<tr><td colspan="${headers.length}" class="muted">—</td></tr>`
      : filtered.map((r) => `<tr>${headers.map((h) => `<td>${esc(r[h])}</td>`).join('')}</tr>`).join('');
  }

  document.querySelectorAll('.filter-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.filter-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      dsLabelFilter = btn.dataset.filter;
      renderDatasetPreviewRows();
    });
  });

  $('csvFileInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const statusEl = $('uploadStatus');
    statusEl.classList.remove('hidden');
    statusEl.textContent = `${file.name}...`;
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch(`${serverUrl}/api/dataset/upload`, { method: 'POST', body: fd });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || 'Upload error');
      renderDataset(data.dataset);
      statusEl.textContent = `${t('toastCsvOk')}: ${data.dataset.total_rows.toLocaleString()}`;
      showToast(`${t('toastCsvOk')}: ${file.name}`);
    } catch (_) {
      try {
        const text = await file.text();
        const parsed = parseCsvLocally(text, file.name);
        renderDataset(parsed);
        statusEl.textContent = `${t('toastCsvOk')}: ${parsed.total_rows.toLocaleString()}`;
        showToast(`${t('toastCsvOk')}: ${file.name}`);
      } catch (err2) {
        statusEl.textContent = `${t('toastCsvErr')}: ${err2.message}`;
        showToast(t('toastCsvErr'));
      }
    }
  });

  // ---------- REST Helper ----------
  async function apiPost(path, payload) {
    const res = await fetch(`${serverUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload || {})
    });
    return res.json();
  }

  $('dashCancelBtn').addEventListener('click', async () => {
    await apiPost('/api/cancel', { queue_sms: true });
    showToast(t('toastCancelled'));
  });

  async function queueCall() { await apiPost('/api/command', { action: 'call' }); showToast(t('toastCallQueued')); }
  async function queueHang() { await apiPost('/api/command', { action: 'hang' }); showToast(t('toastHangQueued')); }
  async function queueSms()  { await apiPost('/api/command', { action: 'sms' });  showToast(t('toastSmsQueued')); }

  $('queueGsmCallBtn').addEventListener('click', queueCall);
  $('queueGsmCallBtnFull').addEventListener('click', queueCall);
  $('queueHangBtn').addEventListener('click', queueHang);
  $('queueHangBtnFull').addEventListener('click', queueHang);
  $('queueSmsBtn').addEventListener('click', queueSms);
  $('queueSmsBtnFull').addEventListener('click', queueSms);

  // ---------- Settings ----------
  $('alarmToggle').checked = alarmEnabled;
  $('voiceToggle').checked = voiceEnabled;
  $('alarmToggle').addEventListener('change', (e) => {
    alarmEnabled = e.target.checked;
    localStorage.setItem(STORAGE_KEYS.alarm, String(alarmEnabled));
  });
  $('voiceToggle').addEventListener('change', (e) => {
    voiceEnabled = e.target.checked;
    localStorage.setItem(STORAGE_KEYS.voice, String(voiceEnabled));
  });
  $('testVoiceBtn').addEventListener('click', () => {
    playAlarmTone(false);
    speakAlert(t('voiceTest'));
  });

  $('serverUrlInput').value = serverUrl;
  $('saveServerBtn').addEventListener('click', () => {
    const val = $('serverUrlInput').value.trim().replace(/\/+$/, '');
    if (!val.startsWith('http://') && !val.startsWith('https://')) {
      showToast('Use https:// or http://');
      return;
    }
    serverUrl = val;
    localStorage.setItem(STORAGE_KEYS.server, serverUrl);
    showToast(t('toastServerSaved'));
    connectSocket();
  });
  $('resetServerBtn').addEventListener('click', () => {
    serverUrl = DEFAULT_SERVER_URL;
    $('serverUrlInput').value = serverUrl;
    localStorage.setItem(STORAGE_KEYS.server, serverUrl);
    showToast(t('toastServerSaved'));
    connectSocket();
  });

  // ---------- Built-in Simulator ----------
  $('simStartupBtn').addEventListener('click', async () => {
    await apiPost('/api/alert', {
      event: 'startup', label: 'n',
      status: 'Self-test OK - System Armed (App Sim)',
      lat: simLat, lng: simLng, gsm_signal: 21, gsm_registered: true, wifi_rssi: -52,
      health: { adxl345: true, mpu6050: true, gps: true, sim800l: true, button: true, oled: true },
      sms_sent: true, sms_message: 'SENTIVO self-test: all systems OK.', simulated: true
    });
    showToast(t('toastBootSent'));
  });

  async function sendSimNormal() {
    simLat += (Math.random() - 0.5) * 0.0004;
    simLng += (Math.random() - 0.5) * 0.0004;
    await apiPost('/api/telemetry', {
      device_started: true, status: 'Monitoring - All Normal',
      lat: simLat, lng: simLng, speed: Number((34 + Math.random() * 12).toFixed(1)),
      sats: 9, gps_fix: true, gsm_signal: 20, gsm_registered: true, wifi_rssi: -55,
      acc: [Number(((Math.random() - 0.5) * 0.14).toFixed(3)), Number(((Math.random() - 0.5) * 0.14).toFixed(3)), Number((0.97 + (Math.random() - 0.5) * 0.06).toFixed(3))],
      gyr: [Number(((Math.random() - 0.5) * 16).toFixed(1)), Number(((Math.random() - 0.5) * 14).toFixed(1)), Number(((Math.random() - 0.5) * 10).toFixed(1))],
      angle: Number((6 + Math.random() * 12).toFixed(1)),
      label: 'n', confidence: 0.96, probs: { n: 0.96, f: 0.03, i: 0.01 }, compute_us: 142,
      health: { adxl345: true, mpu6050: true, gps: true, sim800l: true, button: true, oled: true },
      sms_sent: false, call_triggered: false, simulated: true
    });
  }

  $('simNormalBtn').addEventListener('click', async () => { await sendSimNormal(); showToast(t('toastNormalSent')); });
  $('simFallBtn').addEventListener('click', async () => {
    await apiPost('/api/alert', {
      event: 'fall', label: 'f', status: 'Abnormal Tilt / Fall Detected (f)',
      lat: simLat, lng: simLng, speed: 5.4, sats: 8, gps_fix: true,
      gsm_signal: 19, gsm_registered: true, wifi_rssi: -58,
      acc: [1.45, -1.82, 0.42], gyr: [195, -242, 88], angle: 68.4,
      confidence: 0.89, probs: { n: 0.06, f: 0.89, i: 0.05 }, compute_us: 151,
      cancel_seconds: 30, sms_sent: true, call_triggered: false, simulated: true
    });
    showToast(t('toastFallSent'));
  });
  $('simCrashBtn').addEventListener('click', async () => {
    await apiPost('/api/alert', {
      event: 'crash', label: 'i', status: 'HIGH-G IMPACT DETECTED (i)',
      lat: simLat, lng: simLng, speed: 0, sats: 8, gps_fix: true,
      gsm_signal: 19, gsm_registered: true, wifi_rssi: -58,
      acc: [4.25, -3.10, 2.15], gyr: [420, -360, 210], angle: 83.2,
      confidence: 0.94, probs: { n: 0.02, f: 0.04, i: 0.94 }, compute_us: 148,
      cancel_seconds: 30, sms_sent: true, call_triggered: true, simulated: true
    });
    showToast(t('toastCrashSent'));
  });
  $('simCancelBtn').addEventListener('click', async () => {
    await apiPost('/api/alert', {
      event: 'cancelled', label: 'n', lat: simLat, lng: simLng,
      sms_sent: true, sms_message: 'SENTIVO: false alarm, rider is safe.', simulated: true
    });
    showToast(t('toastCancelSent'));
  });
  $('simStreamBtn').addEventListener('click', () => {
    if (simStreamTimer) {
      clearInterval(simStreamTimer);
      simStreamTimer = null;
      $('simStreamBtn').textContent = t('simStreamStart');
      showToast(t('toastStreamOff'));
    } else {
      sendSimNormal();
      simStreamTimer = setInterval(sendSimNormal, 2000);
      $('simStreamBtn').textContent = t('simStreamStop');
      showToast(t('toastStreamOn'));
    }
  });
  $('clearLogsBtn').addEventListener('click', async () => {
    await apiPost('/api/logs/clear', {});
    showToast(t('toastLogsCleared'));
  });

  // ---------- PWA Install & Service Worker ----------
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    $('installPwaBtn').classList.remove('hidden');
  });
  $('installPwaBtn').addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    $('installPwaBtn').classList.add('hidden');
  });

  // ---------- Socket.IO Connection to Live Railway Backend ----------
  function connectSocket() {
    if (socket) {
      socket.disconnect();
      socket = null;
    }
    if (typeof io === 'undefined') {
      socketConnected = false;
      renderSocketPill();
      return;
    }

    socket = io(serverUrl, { transports: ['websocket', 'polling'] });
    socket.on('connect', () => { socketConnected = true; renderSocketPill(); });
    socket.on('disconnect', () => { socketConnected = false; renderSocketPill(); });
    socket.on('connect_error', () => { socketConnected = false; renderSocketPill(); });

    socket.on('bootstrap', (payload) => {
      smsLogs = Array.isArray(payload.sms) ? payload.sms : [];
      callLogs = Array.isArray(payload.calls) ? payload.calls : [];
      alertLogs = Array.isArray(payload.alerts) ? payload.alerts : [];
      telemetryPoints = Array.isArray(payload.telemetry) ? payload.telemetry : [];
      trackCoords = Array.isArray(payload.track) ? payload.track : [];
      renderStatus(payload.status);
      renderSmsFeeds();
      renderCallFeed();
      renderAlertFeeds();
      renderTelemetryCharts();
      if (payload.dataset) renderDataset(payload.dataset);
    });

    socket.on('telemetry', ({ status, point }) => {
      if (point) {
        telemetryPoints.push(point);
        if (telemetryPoints.length > 120) telemetryPoints.shift();
        if (point.lat != null && point.lng != null) {
          trackCoords.push({ lat: point.lat, lng: point.lng });
          if (trackCoords.length > 200) trackCoords.shift();
        }
        renderTelemetryCharts();
      }
      renderStatus(status);
    });

    socket.on('status', (s) => renderStatus(s));
    socket.on('sms', (entry) => { smsLogs.unshift(entry); if (smsLogs.length > 250) smsLogs.length = 250; renderSmsFeeds(); });
    socket.on('call', (entry) => { callLogs.unshift(entry); if (callLogs.length > 250) callLogs.length = 250; renderCallFeed(); });
    socket.on('alert', (entry) => { alertLogs.unshift(entry); if (alertLogs.length > 250) alertLogs.length = 250; renderAlertFeeds(); });
    socket.on('dataset_updated', (ds) => renderDataset(ds));
    socket.on('logs_cleared', () => {
      smsLogs = []; callLogs = []; alertLogs = []; telemetryPoints = []; trackCoords = [];
      if (mapTrack) mapTrack.setLatLngs([]);
      renderSmsFeeds(); renderCallFeed(); renderAlertFeeds(); renderTelemetryCharts();
    });
  }

  // ---------- Boot ----------
  initMap();
  initCharts();
  applyLanguage(lang);
  connectSocket();
})();

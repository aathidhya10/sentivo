(() => {
  'use strict';

  const RING_CIRCUMFERENCE = 2 * Math.PI * 30; // ~188.5

  // ---------- App State ----------
  let currentStatus = null;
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
  let map = null;
  let mapMarker = null;
  let mapTrack = null;
  let accelChart = null;
  let gyroChart = null;
  let datasetChart = null;

  // ---------- DOM Helpers ----------
  const $ = (id) => document.getElementById(id);

  function esc(str) {
    return String(str ?? '').replace(/[&<>"']/g, (m) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[m]));
  }

  function fmtTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  function fmtDateTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString([], {
      month: 'short', day: 'numeric',
      hour: '2-digit', minute: '2-digit', second: '2-digit'
    });
  }

  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
  }

  // ---------- Navigation Tabs ----------
  function activateTab(name) {
    document.querySelectorAll('.nav-tab').forEach((btn) => {
      const active = btn.dataset.tab === name;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    document.querySelectorAll('.tab-panel').forEach((panel) => {
      panel.classList.toggle('active', panel.id === `tab-${name}`);
    });
    if (name === 'overview' && map) {
      setTimeout(() => map.invalidateSize(), 120);
    }
    if (name === 'sensors') {
      if (accelChart) accelChart.resize();
      if (gyroChart) gyroChart.resize();
    }
    if (name === 'dataset' && datasetChart) {
      datasetChart.resize();
    }
  }

  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => activateTab(btn.dataset.tab));
  });
  document.querySelectorAll('.jump-tab').forEach((btn) => {
    btn.addEventListener('click', () => activateTab(btn.dataset.target));
  });

  // ---------- Map Initialization (Leaflet + OpenStreetMap) ----------
  function initMap() {
    if (typeof L === 'undefined') {
      $('mapEmptyOverlay').querySelector('p').textContent =
        'Map library unavailable (offline). Live coordinates will still appear below.';
      return;
    }

    map = L.map('map', { zoomControl: true }).setView([13.0827, 80.2707], 13);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors'
    }).addTo(map);

    mapTrack = L.polyline([], {
      color: '#38bdf8',
      weight: 3.5,
      opacity: 0.85
    }).addTo(map);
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
    mapMarker.bindPopup(
      `<strong>SENTIVO Rider</strong><br/>${Number(lat).toFixed(6)}, ${Number(lng).toFixed(6)}<br/>` +
      `Speed: ${Number(gps?.speed_kmh || 0).toFixed(1)} km/h`
    );

    if (Array.isArray(track) && track.length > 0 && mapTrack) {
      mapTrack.setLatLngs(track.map((p) => [Number(p.lat), Number(p.lng)]));
    }
  }

  $('recenterMapBtn').addEventListener('click', () => {
    if (!map || !mapMarker) return;
    map.setView(mapMarker.getLatLng(), 16, { animate: true });
  });

  // ---------- Charts (Chart.js) ----------
  function initCharts() {
    if (typeof Chart === 'undefined') return;

    Chart.defaults.color = '#94a3b8';
    Chart.defaults.borderColor = 'rgba(148, 163, 184, 0.12)';
    Chart.defaults.font.family = "'JetBrains Mono', monospace";
    Chart.defaults.font.size = 11;

    accelChart = new Chart($('accelChart'), {
      type: 'line',
      data: {
        labels: [],
        datasets: [
          {
            label: 'Accel |A| (g)',
            data: [],
            borderColor: '#10b981',
            backgroundColor: 'rgba(16, 185, 129, 0.12)',
            tension: 0.28,
            borderWidth: 2,
            pointRadius: 0,
            fill: true,
            yAxisID: 'y'
          },
          {
            label: 'Tilt Angle (°)',
            data: [],
            borderColor: '#f59e0b',
            tension: 0.28,
            borderWidth: 2,
            pointRadius: 0,
            yAxisID: 'y1'
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: { mode: 'index', intersect: false },
        scales: {
          x: { ticks: { maxTicksLimit: 7 } },
          y: { position: 'left', min: 0, suggestedMax: 4, title: { display: true, text: 'g' } },
          y1: { position: 'right', min: 0, max: 120, grid: { drawOnChartArea: false }, title: { display: true, text: 'deg' } }
        }
      }
    });

    gyroChart = new Chart($('gyroChart'), {
      type: 'line',
      data: {
        labels: [],
        datasets: [
          { label: 'GyrX', data: [], borderColor: '#38bdf8', borderWidth: 1.8, pointRadius: 0, tension: 0.25 },
          { label: 'GyrY', data: [], borderColor: '#a855f7', borderWidth: 1.8, pointRadius: 0, tension: 0.25 },
          { label: 'GyrZ', data: [], borderColor: '#ef4444', borderWidth: 1.8, pointRadius: 0, tension: 0.25 }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: { mode: 'index', intersect: false },
        scales: {
          x: { ticks: { maxTicksLimit: 7 } },
          y: { suggestedMin: -120, suggestedMax: 120, title: { display: true, text: 'deg/s' } }
        }
      }
    });

    datasetChart = new Chart($('datasetChart'), {
      type: 'doughnut',
      data: {
        labels: ['Normal (n)', 'Fall (f)', 'Impact (i)'],
        datasets: [{
          data: [12500, 2600, 1900],
          backgroundColor: ['#10b981', '#f59e0b', '#ef4444'],
          borderColor: '#111b2c',
          borderWidth: 2
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '66%',
        plugins: {
          legend: { display: false }
        }
      }
    });
  }

  function renderTelemetryCharts() {
    if (!accelChart || !gyroChart) return;
    const recent = telemetryPoints.slice(-45);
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

  // ---------- Countdown Timer ----------
  function syncCountdown(activeAlert) {
    clearInterval(countdownInterval);
    const box = $('countdownBox');
    const ringProgress = $('ringProgress');
    const ringLabel = $('heroRingLabel');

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

      $('countdownText').textContent = remSec > 0 ? `${remSec}s` : (activeAlert.dispatched ? 'DISPATCHED' : 'SENDING SMS/CALL');
      $('countdownBar').style.width = `${(frac * 100).toFixed(1)}%`;
      ringProgress.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - frac));
      ringLabel.textContent = remSec > 0 ? `${remSec}s` : 'SOS';

      if (remMs <= 0) clearInterval(countdownInterval);
    };

    tick();
    countdownInterval = setInterval(tick, 200);
  }

  // ---------- Render Status ----------
  function setHealthChip(hw, val) {
    const el = document.querySelector(`.health-chip[data-hw="${hw}"]`);
    if (el) {
      el.classList.remove('ok', 'fail');
      const strong = el.querySelector('strong');
      if (val === true) { el.classList.add('ok'); strong.textContent = 'OK'; }
      else if (val === false) { el.classList.add('fail'); strong.textContent = 'FAIL'; }
      else { strong.textContent = '—'; }
    }

    const pinMap = {
      adxl345: 'pinStatusAdxl', mpu6050: 'pinStatusMpu', oled: 'pinStatusOled',
      gps: 'pinStatusGps', sim800l: 'pinStatusSim', button: 'pinStatusBtn'
    };
    const cell = $(pinMap[hw]);
    if (cell) {
      if (val === true) cell.innerHTML = '<span class="pill pill-safe">OK</span>';
      else if (val === false) cell.innerHTML = '<span class="pill pill-danger">FAIL</span>';
      else cell.innerHTML = '<span class="pill pill-muted">Pending</span>';
    }
  }

  function renderStatus(s) {
    if (!s) return;
    currentStatus = s;

    // Color variant class on <body>
    const mode = String(s.mode || 'STANDBY').toUpperCase();
    document.body.classList.remove('mode-safe', 'mode-warning', 'mode-crash', 'mode-standby');
    if (mode === 'CRASH') document.body.classList.add('mode-crash');
    else if (mode === 'WARNING') document.body.classList.add('mode-warning');
    else if (mode === 'SAFE') document.body.classList.add('mode-safe');
    else document.body.classList.add('mode-standby');

    // Top bar pills
    const deviceBadge = $('deviceBadge');
    deviceBadge.className = `pill ${s.online ? 'pill-online' : 'pill-offline'}`;
    $('deviceText').textContent = s.online
      ? (s.device_started ? 'SENTIVO Started · Online' : 'ESP32 Connected')
      : 'ESP32 Offline';
    $('simBadge').classList.toggle('hidden', !s.simulated);

    // Hero banner text
    const pillText = mode === 'CRASH' ? 'CRASH ALERT' : mode === 'WARNING' ? 'FALL WARNING' : mode === 'SAFE' ? 'SAFE' : 'STANDBY';
    $('heroVariantPill').textContent = pillText;
    $('heroLabelCode').textContent = `Label: ${s.label || 'n'}`;
    $('heroConfidence').textContent = s.confidence > 0 ? `Confidence: ${(s.confidence * 100).toFixed(1)}%` : 'Confidence: —';

    if (mode === 'CRASH') {
      $('heroTitle').textContent = 'Crash / Impact Detected!';
      $('heroDesc').textContent = s.status || 'Press the cancel button on the device or below if the rider is safe.';
      if (!s.active_alert) $('heroRingLabel').textContent = 'SOS';
    } else if (mode === 'WARNING') {
      $('heroTitle').textContent = 'Abnormal Tilt / Fall Warning';
      $('heroDesc').textContent = s.status || 'Device detected a fall signature (label f). Monitoring rider response.';
      if (!s.active_alert) $('heroRingLabel').textContent = 'WARN';
    } else if (mode === 'SAFE') {
      $('heroTitle').textContent = 'System Armed — Rider Safe';
      $('heroDesc').textContent = s.status || 'All readings normal. Continuous TinyML detection active.';
      $('heroRingLabel').textContent = 'SAFE';
    } else {
      $('heroTitle').textContent = 'Waiting for SENTIVO Device';
      $('heroDesc').textContent = 'Power on the ESP32 unit or open the Test Console to simulate Normal, Fall, and Crash events.';
      $('heroRingLabel').textContent = 'IDLE';
    }

    syncCountdown(s.active_alert);

    // Hero meta stats
    $('statStartup').textContent = s.device_started ? 'Started / Armed' : 'Not Started';
    $('statHeartbeat').textContent = s.last_heartbeat
      ? `${fmtTime(s.last_heartbeat)}${s.heartbeat_age_sec != null ? ` (${s.heartbeat_age_sec}s)` : ''}`
      : '—';
    $('statFirmware').textContent = `${s.firmware_version || 'v1.0-auto'} · ${s.network?.type || 'Wi-Fi + GSM'}`;

    // Sensors
    const acc = s.sensors?.acc || { x: 0, y: 0, z: 1, mag: 1 };
    const gyr = s.sensors?.gyr || { x: 0, y: 0, z: 0, mag: 0 };
    const ang = Number(s.sensors?.angle || 0);

    $('kpiAccMag').textContent = Number(acc.mag).toFixed(2);
    $('kpiGyrMag').textContent = Math.round(Number(gyr.mag));
    $('kpiAngle').textContent = ang.toFixed(1);
    $('kpiTiltState').textContent = ang >= 55 ? 'Severe tilt / fallen' : ang >= 35 ? 'High lean warning' : 'Upright posture';

    $('accX').textContent = Number(acc.x).toFixed(3);
    $('accY').textContent = Number(acc.y).toFixed(3);
    $('accZ').textContent = Number(acc.z).toFixed(3);
    $('gyrX').textContent = Number(gyr.x).toFixed(1);
    $('gyrY').textContent = Number(gyr.y).toFixed(1);
    $('gyrZ').textContent = Number(gyr.z).toFixed(1);
    $('sensorAngle').textContent = ang.toFixed(1);
    $('sensorAccMag').textContent = Number(acc.mag).toFixed(3);

    // GPS & GSM
    $('kpiGpsFix').textContent = s.gps?.fix ? '3D Fix' : (s.gps?.last_known_lat != null ? 'Last Known' : 'No Fix');
    $('kpiGpsSats').textContent = `${s.gps?.sats || 0} sats`;
    $('kpiSpeed').textContent = `${Number(s.gps?.speed_kmh || 0).toFixed(0)} km/h`;
    $('kpiGsmCsq').textContent = String(s.network?.gsm_signal ?? 0);
    $('kpiGsmReg').textContent = s.network?.gsm_registered ? 'Registered on network' : 'Not registered';
    $('wifiRssiText').textContent = s.network?.wifi_rssi != null ? `Wi-Fi: ${s.network.wifi_rssi} dBm` : 'Wi-Fi: —';

    // ML probabilities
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
    if (s.label === 'i') { predPill.className = 'pill pill-danger'; predPill.textContent = 'IMPACT (i)'; }
    else if (s.label === 'f') { predPill.className = 'pill pill-warn'; predPill.textContent = 'FALL (f)'; }
    else { predPill.className = 'pill pill-safe'; predPill.textContent = 'NORMAL (n)'; }

    // Family phone links
    const phone = s.family_number || '+919677608213';
    $('familyNumberText').textContent = phone;
    $('manualCallTel').href = `tel:${phone}`;
    $('manualCallTelFull').href = `tel:${phone}`;
    $('heroCallLink').href = `tel:${phone}`;

    // Call status pills
    const callSt = String(s.call_status || 'IDLE').toUpperCase();
    const callCls = callSt === 'CALLING' ? 'pill-danger'
      : callSt === 'PENDING' ? 'pill-warn'
      : callSt === 'CANCELLED' ? 'pill-safe'
      : 'pill-muted';
    $('callStatusPill').className = `pill ${callCls}`;
    $('callStatusPill').textContent = callSt;
    $('callStatusPillFull').className = `pill ${callCls}`;
    $('callStatusPillFull').textContent = callSt;

    // Hardware health chips
    const h = s.health || {};
    ['adxl345', 'mpu6050', 'gps', 'sim800l', 'button', 'oled'].forEach((k) => setHealthChip(k, h[k]));

    // Counters
    const c = s.counters || {};
    $('eventCounters').textContent = `${c.crashes || 0} crashes · ${c.falls || 0} falls`;
    $('telemetryCount').textContent = `${c.telemetry || telemetryPoints.length} packets`;

    updateMap(s.gps, trackCoords);
  }

  // ---------- Render Feeds ----------
  function renderSmsFeeds() {
    const html = smsLogs.length === 0
      ? '<div class="empty-state">No SMS alerts logged yet.</div>'
      : smsLogs.map((sms) => {
          const badgeCls = sms.status === 'SENT' ? 'pill-safe'
            : sms.status === 'PENDING' || sms.status === 'QUEUED' ? 'pill-warn'
            : 'pill-muted';
          return `
            <div class="feed-item sev-${esc(sms.status)}">
              <div class="feed-top">
                <span class="pill ${badgeCls}">${esc(sms.status)}${sms.simulated ? ' · SIM' : ''}</span>
                <span class="mono muted">${esc(sms.recipient)}</span>
                <span class="mono muted">${fmtDateTime(sms.timestamp)}</span>
              </div>
              <div class="feed-msg">${esc(sms.message)}</div>
              <div class="feed-foot">
                <span>Type: <strong>${esc(sms.kind || 'alert')}</strong></span>
                ${sms.maps_url ? `<a href="${esc(sms.maps_url)}" target="_blank" rel="noopener">Open GPS in Google Maps ↗</a>` : '<span>No GPS link</span>'}
              </div>
            </div>`;
        }).join('');

    $('smsFeedFull').innerHTML = html;
    $('smsFeedPreview').innerHTML = smsLogs.length === 0
      ? '<div class="empty-state">No SMS alerts logged yet.</div>'
      : smsLogs.slice(0, 4).map((sms) => `
          <div class="feed-item sev-${esc(sms.status)}">
            <div class="feed-top">
              <span class="pill ${sms.status === 'SENT' ? 'pill-safe' : 'pill-warn'}">${esc(sms.status)}</span>
              <span class="mono muted">${fmtTime(sms.timestamp)}</span>
            </div>
            <div class="feed-msg">${esc(sms.message)}</div>
            <div class="feed-foot">
              <span class="mono">${esc(sms.recipient)}</span>
              ${sms.maps_url ? `<a href="${esc(sms.maps_url)}" target="_blank" rel="noopener">Google Maps ↗</a>` : ''}
            </div>
          </div>`).join('');

    $('smsCountBadge').textContent = `${smsLogs.length} SMS`;
  }

  function renderCallFeed() {
    $('callFeedFull').innerHTML = callLogs.length === 0
      ? '<div class="empty-state">No emergency calls logged yet.</div>'
      : callLogs.map((c) => `
          <div class="feed-item sev-${esc(c.status)}">
            <div class="feed-top">
              <span class="pill ${c.status === 'CALLING' ? 'pill-danger' : c.status === 'QUEUED' ? 'pill-warn' : 'pill-muted'}">${esc(c.status)}${c.simulated ? ' · SIM' : ''}</span>
              <span class="mono muted">${esc(c.recipient)}</span>
              <span class="mono muted">${fmtDateTime(c.timestamp)}</span>
            </div>
            <div class="feed-msg">${esc(c.note || 'Emergency call event')}</div>
            <div class="feed-foot"><span>Trigger: ${esc(c.trigger)}</span></div>
          </div>`).join('');
  }

  function renderAlertFeeds() {
    const buildItem = (a) => {
      const pillCls = a.severity === 'CRASH' || a.severity === 'CRITICAL' ? 'pill-danger'
        : a.severity === 'WARNING' ? 'pill-warn'
        : a.severity === 'SAFE' ? 'pill-safe' : 'pill-info';
      return `
        <div class="feed-item sev-${esc(a.severity)}">
          <div class="feed-top">
            <span class="pill ${pillCls}">${esc(a.severity)}${a.simulated ? ' · SIM' : ''}</span>
            <strong>${esc(a.title)}</strong>
            <span class="mono muted">${fmtTime(a.timestamp)}</span>
          </div>
          <div class="feed-msg">${esc(a.message)}</div>
          <div class="feed-foot">
            <span class="mono">Label: ${esc(a.label)}${a.acc_mag != null ? ` · ${Number(a.acc_mag).toFixed(2)}g` : ''}${a.angle != null ? ` · ${Number(a.angle).toFixed(0)}°` : ''}</span>
            ${a.maps_url ? `<a href="${esc(a.maps_url)}" target="_blank" rel="noopener">Map ↗</a>` : ''}
          </div>
        </div>`;
    };

    $('alertFeedFull').innerHTML = alertLogs.length === 0
      ? '<div class="empty-state">No detection events logged yet.</div>'
      : alertLogs.map(buildItem).join('');
    $('alertFeedPreview').innerHTML = alertLogs.length === 0
      ? '<div class="empty-state">No events recorded yet.</div>'
      : alertLogs.slice(0, 4).map(buildItem).join('');
    $('alertCountBadge').textContent = `${alertLogs.length} events`;
  }

  // ---------- Dataset Rendering & Upload ----------
  function renderDataset(ds) {
    datasetData = ds;
    if (!ds) return;

    $('datasetBadge').className = 'pill pill-safe';
    $('datasetBadge').textContent = `Loaded: ${ds.filename}`;
    $('dsCountN').textContent = ds.label_counts.n.toLocaleString();
    $('dsCountF').textContent = ds.label_counts.f.toLocaleString();
    $('dsCountI').textContent = ds.label_counts.i.toLocaleString();
    $('dsTotalRows').textContent = ds.total_rows.toLocaleString();
    $('dsUniqueEvents').textContent = ds.unique_events.toLocaleString();
    $('dsFileMeta').textContent = `${ds.filename} · uploaded ${fmtDateTime(ds.uploaded_at)} · ${ds.total_rows.toLocaleString()} rows`;

    if (datasetChart) {
      datasetChart.data.datasets[0].data = [ds.label_counts.n, ds.label_counts.f, ds.label_counts.i];
      datasetChart.update();
    }

    const statsRows = Object.entries(ds.feature_stats || {}).map(([name, st]) => `
      <tr>
        <td><strong>${esc(name)}</strong></td>
        <td class="mono">${st.min}</td>
        <td class="mono">${st.mean}</td>
        <td class="mono">${st.max}</td>
      </tr>`).join('');
    $('dsStatsBody').innerHTML = statsRows;

    const headers = ds.headers || [];
    $('dsPreviewHead').innerHTML = `<tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>`;
    renderDatasetPreviewRows();
    $('datasetDetailsWrap').classList.remove('hidden');
  }

  function renderDatasetPreviewRows() {
    if (!datasetData) return;
    const headers = datasetData.headers || [];
    const labelKey = headers.find((h) => h.toLowerCase() === 'label') || 'Label';
    const filtered = (datasetData.sample_rows || []).filter((row) => {
      if (dsLabelFilter === 'all') return true;
      return String(row[labelKey] || '').toLowerCase() === dsLabelFilter;
    });

    $('dsPreviewBody').innerHTML = filtered.length === 0
      ? `<tr><td colspan="${headers.length}" class="muted">No preview rows match filter "${esc(dsLabelFilter)}".</td></tr>`
      : filtered.map((row) => `<tr>${headers.map((h) => `<td>${esc(row[h])}</td>`).join('')}</tr>`).join('');
  }

  document.querySelectorAll('.filter-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.filter-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      dsLabelFilter = btn.dataset.filter;
      renderDatasetPreviewRows();
    });
  });

  async function uploadCsvFile(file) {
    if (!file) return;
    const statusEl = $('uploadStatus');
    statusEl.classList.remove('hidden');
    statusEl.textContent = `Uploading and parsing ${file.name}...`;

    const fd = new FormData();
    fd.append('file', file);

    try {
      const res = await fetch('/api/dataset/upload', { method: 'POST', body: fd });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || 'Upload failed');
      statusEl.textContent = `Parsed ${data.dataset.total_rows.toLocaleString()} rows across ${data.dataset.unique_events.toLocaleString()} events.`;
      renderDataset(data.dataset);
      showToast(`Dataset loaded: ${file.name}`);
    } catch (err) {
      statusEl.textContent = `Error: ${err.message}`;
      showToast(`CSV upload failed: ${err.message}`);
    }
  }

  const dropZone = $('dropZone');
  $('csvFileInput').addEventListener('change', (e) => uploadCsvFile(e.target.files[0]));
  ['dragenter', 'dragover'].forEach((evt) => {
    dropZone.addEventListener(evt, (e) => { e.preventDefault(); dropZone.classList.add('dragover'); });
  });
  ['dragleave', 'drop'].forEach((evt) => {
    dropZone.addEventListener(evt, (e) => { e.preventDefault(); dropZone.classList.remove('dragover'); });
  });
  dropZone.addEventListener('drop', (e) => {
    const file = e.dataTransfer?.files?.[0];
    if (file) uploadCsvFile(file);
  });

  // ---------- Action Buttons ----------
  async function postJson(url, payload) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload || {})
    });
    return res.json();
  }

  $('dashCancelBtn').addEventListener('click', async () => {
    await postJson('/api/cancel', { queue_sms: true });
    showToast('Alert cancelled. Rider marked safe.');
  });

  async function queueGsmCall() {
    await postJson('/api/command', { action: 'call' });
    showToast('GSM call command queued for ESP32 SIM800L.');
  }
  async function queueHangUp() {
    await postJson('/api/command', { action: 'hang' });
    showToast('Hang-up (ATH) command queued.');
  }
  $('queueGsmCallBtn').addEventListener('click', queueGsmCall);
  $('queueGsmCallBtnFull').addEventListener('click', queueGsmCall);
  $('queueHangBtn').addEventListener('click', queueHangUp);
  $('queueHangBtnFull').addEventListener('click', queueHangUp);
  $('queueSmsBtn').addEventListener('click', async () => {
    await postJson('/api/command', { action: 'sms' });
    showToast('Status SMS command queued for SIM800L.');
  });

  // ---------- Built-in Test Simulator ----------
  $('toggleSimBtn').addEventListener('click', () => $('simDrawer').classList.toggle('hidden'));
  $('closeSimBtn').addEventListener('click', () => $('simDrawer').classList.add('hidden'));

  let simLat = 13.0827;
  let simLng = 80.2707;

  async function sendSimStartup() {
    await postJson('/api/alert', {
      event: 'startup',
      label: 'n',
      status: 'Self-test OK — System Armed (Simulated)',
      message: 'ADXL345 OK, MPU6050 OK, GPS OK, SIM800L OK, Cancel Button OK.',
      lat: simLat, lng: simLng,
      gsm_signal: 21, gsm_registered: true, wifi_rssi: -54,
      health: { adxl345: true, mpu6050: true, gps: true, sim800l: true, button: true, oled: true },
      sms_sent: true,
      sms_message: 'SENTIVO self-test: all systems OK. Device armed.',
      simulated: true
    });
    showToast('Simulated boot self-test sent.');
  }

  async function sendSimNormal() {
    simLat += (Math.random() - 0.5) * 0.0005;
    simLng += (Math.random() - 0.5) * 0.0005;
    const ax = Number(((Math.random() - 0.5) * 0.14).toFixed(3));
    const ay = Number(((Math.random() - 0.5) * 0.14).toFixed(3));
    const az = Number((0.97 + (Math.random() - 0.5) * 0.08).toFixed(3));
    const gx = Number(((Math.random() - 0.5) * 16).toFixed(1));
    const gy = Number(((Math.random() - 0.5) * 14).toFixed(1));
    const gz = Number(((Math.random() - 0.5) * 10).toFixed(1));
    const angle = Number((6 + Math.random() * 14).toFixed(1));

    await postJson('/api/telemetry', {
      device_started: true,
      status: 'Monitoring — All Normal',
      lat: simLat, lng: simLng,
      speed: Number((34 + Math.random() * 14).toFixed(1)),
      sats: 9, gps_fix: true, gsm_signal: 20, gsm_registered: true, wifi_rssi: -56,
      acc: [ax, ay, az], gyr: [gx, gy, gz], angle,
      label: 'n', confidence: 0.96,
      probs: { n: 0.96, f: 0.03, i: 0.01 },
      compute_us: 142,
      health: { adxl345: true, mpu6050: true, gps: true, sim800l: true, button: true, oled: true },
      sms_sent: false, call_triggered: false,
      simulated: true
    });
  }

  async function sendSimFall() {
    await postJson('/api/alert', {
      event: 'fall',
      label: 'f',
      status: 'Abnormal Tilt / Fall Detected (f) — Checking rider status',
      lat: simLat, lng: simLng, speed: 6.2, sats: 8, gps_fix: true,
      gsm_signal: 19, gsm_registered: true, wifi_rssi: -58,
      acc: [1.45, -1.82, 0.42], gyr: [195, -242, 88], angle: 68.4,
      confidence: 0.89, probs: { n: 0.06, f: 0.89, i: 0.05 },
      compute_us: 151, cancel_seconds: 30,
      sms_sent: true, call_triggered: false,
      simulated: true
    });
    showToast('Simulated TILT / FALL warning triggered.');
  }

  async function sendSimCrash() {
    await postJson('/api/alert', {
      event: 'crash',
      label: 'i',
      status: 'HIGH-G IMPACT DETECTED (i) — 30s cancel countdown active',
      lat: simLat, lng: simLng, speed: 0, sats: 8, gps_fix: true,
      gsm_signal: 19, gsm_registered: true, wifi_rssi: -58,
      acc: [4.25, -3.10, 2.15], gyr: [420, -360, 210], angle: 83.2,
      confidence: 0.94, probs: { n: 0.02, f: 0.04, i: 0.94 },
      compute_us: 148, cancel_seconds: 30,
      sms_sent: true, call_triggered: true,
      simulated: true
    });
    showToast('Simulated CRASH / IMPACT alert triggered!');
  }

  async function sendSimCancel() {
    await postJson('/api/alert', {
      event: 'cancelled',
      label: 'n',
      lat: simLat, lng: simLng,
      sms_sent: true,
      sms_message: 'SENTIVO: false alarm, rider is safe. All clear.',
      simulated: true
    });
    showToast('Simulated cancel button press sent.');
  }

  $('simStartupBtn').addEventListener('click', sendSimStartup);
  $('simNormalBtn').addEventListener('click', async () => { await sendSimNormal(); showToast('Normal telemetry packet sent.'); });
  $('simFallBtn').addEventListener('click', sendSimFall);
  $('simCrashBtn').addEventListener('click', sendSimCrash);
  $('simCancelBtn').addEventListener('click', sendSimCancel);

  $('simStreamBtn').addEventListener('click', () => {
    if (simStreamTimer) {
      clearInterval(simStreamTimer);
      simStreamTimer = null;
      $('simStreamBtn').textContent = 'Start Auto-Stream';
      showToast('Auto-stream stopped.');
    } else {
      sendSimNormal();
      simStreamTimer = setInterval(sendSimNormal, 1800);
      $('simStreamBtn').textContent = 'Stop Auto-Stream';
      showToast('Streaming live simulated telemetry every 1.8s.');
    }
  });

  $('clearLogsBtn').addEventListener('click', async () => {
    await postJson('/api/logs/clear', {});
    showToast('All logs cleared.');
  });

  // ---------- Socket.IO Live Updates ----------
  function initSocket() {
    const socket = io();

    socket.on('connect', () => {
      $('socketBadge').className = 'pill pill-online';
      $('socketText').textContent = 'Live Socket';
    });

    socket.on('disconnect', () => {
      $('socketBadge').className = 'pill pill-offline';
      $('socketText').textContent = 'Reconnecting...';
    });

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

    socket.on('status', (status) => {
      renderStatus(status);
    });

    socket.on('sms', (entry) => {
      smsLogs.unshift(entry);
      if (smsLogs.length > 250) smsLogs.length = 250;
      renderSmsFeeds();
    });

    socket.on('call', (entry) => {
      callLogs.unshift(entry);
      if (callLogs.length > 250) callLogs.length = 250;
      renderCallFeed();
    });

    socket.on('alert', (entry) => {
      alertLogs.unshift(entry);
      if (alertLogs.length > 250) alertLogs.length = 250;
      renderAlertFeeds();
    });

    socket.on('dataset_updated', (ds) => {
      renderDataset(ds);
    });

    socket.on('logs_cleared', () => {
      smsLogs = [];
      callLogs = [];
      alertLogs = [];
      telemetryPoints = [];
      trackCoords = [];
      if (mapTrack) mapTrack.setLatLngs([]);
      renderSmsFeeds();
      renderCallFeed();
      renderAlertFeeds();
      renderTelemetryCharts();
    });
  }

  // ---------- Boot ----------
  initMap();
  initCharts();
  initSocket();
})();

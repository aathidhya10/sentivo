# SENTIVO — TinyML Motorcycle Crash & Fall Detection System

Affordable TinyML-based automatic crash detection, GPS tracking, offline-safe GSM emergency calling, real-time web dashboard, and multilingual mobile app for motorcycle safety.

**Challenge Theme:** Protecting Two-Wheeler Riders  
**Judge Overview:** See [SUBMISSION.md](./SUBMISSION.md)

## Live Deployments
| App | Live URL |
| --- | --- |
| **Web Dashboard & Backend API** | https://sentivo-dashboard-production.up.railway.app |
| **Standalone Multilingual Mobile App (PWA)** | https://sentivo-mobile-app-production.up.railway.app |

## Repository Branches (Classified)
| Branch | Contents |
| --- | --- |
| **[`main`](https://github.com/aathidhya10/sentivo/tree/main)** *(default)* | Complete monorepo — Hardware + Software + Docs |
| **[`hardware`](https://github.com/aathidhya10/sentivo/tree/hardware)** | ESP32 DevKit firmware, TinyML model, PlatformIO config, HTTP/HTTPS telemetry patch |
| **[`software`](https://github.com/aathidhya10/sentivo/tree/software)** | Node.js + Express + Socket.IO backend, Web Dashboard (`public/`), Multilingual Mobile App (`sentivo-app/`), deploy configs |

## Architecture & Classification

### 1. Hardware (`firmware/`)
- **TinyML Model (on-device ESP32):** MLP `12 → 16 (ReLU) → 8 (ReLU) → 3 (Softmax)` trained on ~17,000 rows (~94% accuracy), 150-sample rolling window @ 50 Hz (3 s), wake trigger `> 2.0 g` or `> 250 deg/s`, crash threshold `P(f) + P(i) >= 0.50`.
- **Dataset Schema:** `event_id,t,AccX,AccY,AccZ,GyrX,GyrY,GyrZ,Angle,Label` (`n` Normal, `f` Fall, `i` Impact).
- **Offline-Safe Emergency Path:** Power-on self-test, buzzer + cancel countdown, OLED UI, GPS coordinates, and automatic SIM800L SMS + voice call work even without Wi-Fi.
- **Unchanged GPIO Pin Mapping:**

| Component | Interface | GPIO Pins | Address / Baud |
| --- | --- | --- | --- |
| ADXL345 Accelerometer | I2C | SDA `21`, SCL `22` | `0x53` |
| MPU6050 Gyroscope | I2C | SDA `21`, SCL `22` | `0x68` |
| SSD1306 OLED Display | I2C | SDA `21`, SCL `22` | `0x3C` |
| GPS Module (TinyGPSPlus) | UART1 | RX `32`, TX `4` | `9600 bps` |
| SIM800L GSM Module | UART2 | RX `27`, TX `26` | `9600 bps` |
| Buzzer | Digital Out | `GPIO 25` | Active HIGH |
| Cancel Button | Digital In | `GPIO 33` | `INPUT_PULLUP` |

### 2. Software — Backend & Web Dashboard (`server.js`, `public/`)
- **Real-Time Stack:** Node.js, Express, Socket.IO, CORS, Multer.
- **Safety Variants:** **SAFE (green)**, **TILT / FALL WARNING (`f`, amber)**, **CRASH / IMPACT ALERT (`i`, pulsing red + countdown ring)**.
- **Panels:** Startup/online heartbeat watchdog, Leaflet + OpenStreetMap GPS map with breadcrumb trail & Google Maps button, 6-axis sensor cards & Chart.js live graphs, TinyML probability bars, hardware self-test health chips, SMS feed, Emergency Call panel (`tel:` + SIM800L command queue), and `sentivo_real.csv` dataset uploader/inspector.
- **Built-in Test Console:** Simulate Boot Self-Test, Normal (`n`), Fall (`f`), Crash (`i`), Device Cancel, and Auto-Stream without hardware.

### 3. Software — Standalone Multilingual Mobile App (`sentivo-app/`)
- Installable **Progressive Web App (PWA)** with real `192×192` & `512×512` PNG icons (`any` + `maskable`), manifest, and offline service worker.
- Instant language switcher persisted in `localStorage`: **English (`en`)**, **हिन्दी / Hindi (`hi`)**, **తెలుగు / Telugu (`te`)**, and **தமிழ் / Tamil (`ta`)**.
- Alarm siren, vibration, and **spoken voice alerts** (`speechSynthesis`) in the selected language.
- Full feature parity with the web dashboard, plus offline client-side CSV parsing fallback.
- Connects directly to the live Railway backend with zero modifications to the website.

## Folder Structure
```text
sentivo/
├── firmware/                  # [HARDWARE] ESP32 TinyML + SIM800L + GPS firmware
│   ├── platformio.ini         # PlatformIO config (ESP32 DevKit)
│   ├── telemetry_patch.h      # Drop-in Wi-Fi HTTP/HTTPS telemetry helper
│   └── src/
│       └── main.cpp           # Full firmware (all GPIO pins preserved)
├── server.js                  # [SOFTWARE] Express + Socket.IO API & CSV parser
├── package.json               # Backend dependencies
├── package-lock.json          # Locked dependency tree
├── railway.json               # Railway deployment config (RAILPACK)
├── render.yaml                # Render free Blueprint config
├── public/                    # [SOFTWARE] Live Web Dashboard frontend
│   ├── index.html
│   ├── styles.css
│   └── app.js
├── sentivo-app/               # [SOFTWARE] Standalone Multilingual Mobile App (PWA)
│   ├── index.html
│   ├── styles.css
│   ├── i18n.js                # EN / HI / TE / TA translations (125 keys)
│   ├── app.js
│   ├── manifest.json
│   ├── sw.js
│   ├── serve.js
│   ├── package.json
│   ├── railway.json
│   ├── README.md
│   └── icons/                 # SVG + 192px & 512px PNG (any & maskable)
├── SUBMISSION.md              # Hackathon judge overview
├── README.md                  # This file
└── LICENSE                    # MIT License
```

## Quick Start (Local)

### Backend + Web Dashboard
```powershell
npm install
npm start
```
Open **http://localhost:3000**

### Standalone Multilingual Mobile App
```powershell
cd sentivo-app
node serve.js
```
Open **http://localhost:4173**

## REST API Endpoints
| Method | Endpoint | Purpose |
| --- | --- | --- |
| `POST` | `/api/telemetry` | Receives periodic ESP32 telemetry JSON & returns queued GSM commands |
| `POST` | `/api/alert` | Receives urgent `crash`, `fall`, `cancelled`, `dispatched`, or `startup` events |
| `GET` | `/api/status` | Latest device state, online/offline flag, GPS track & recent points |
| `GET` | `/api/logs` | Alert history, SMS feed, call logs (`?type=sms|call|alert|telemetry&limit=100`) |
| `POST` | `/api/cancel` | Cancels an active alert countdown from dashboard/app |
| `POST` | `/api/command` | Queues `call`, `sms`, `status`, `hang`, or `cancel_alert` for SIM800L |
| `GET` | `/api/command/next` | Drains pending commands for ESP32 |
| `POST` | `/api/dataset/upload` | Uploads & parses `sentivo_real.csv` |
| `GET` | `/api/dataset` | Model info & latest uploaded dataset summary |
| `GET` | `/api/health` | Cloud health check |

## Connect the ESP32
1. Open `firmware/telemetry_patch.h` and configure:
   - `WIFI_SSID` and `WIFI_PASSWORD` *(use a **2.4 GHz** network / hotspot)*
   - `SERVER_BASE` (`https://sentivo-dashboard-production.up.railway.app` or local `http://<PC_IP>:3000`)
   - `API_KEY` (leave `""` unless `SENTIVO_API_KEY` is configured on the server)
2. Build & flash with PlatformIO or Arduino IDE (`115200` baud Serial Monitor):
   ```powershell
   pio run -t upload
   pio device monitor -b 115200
   ```
3. Note: `firmware/src/main.cpp` uses `#define CANCEL_SECONDS 15`. The web dashboard and app dynamically honor whatever `cancel_seconds` value the device sends (change to `30` if desired).

## Quick API Tests (`curl`)
```bash
# Normal (n)
curl -X POST https://sentivo-dashboard-production.up.railway.app/api/telemetry \
  -H "Content-Type: application/json" \
  -d '{"device_started":true,"status":"Monitoring - All Normal","lat":13.0827,"lng":80.2707,"speed":42,"sats":9,"gps_fix":true,"gsm_signal":20,"gsm_registered":true,"acc":[0.04,-0.02,0.98],"gyr":[2.1,-1.4,0.8],"angle":8.4,"label":"n","confidence":0.96,"probs":{"n":0.96,"f":0.03,"i":0.01},"simulated":true}'

# Fall Warning (f)
curl -X POST https://sentivo-dashboard-production.up.railway.app/api/alert \
  -H "Content-Type: application/json" \
  -d '{"event":"fall","label":"f","status":"Abnormal Tilt / Fall Detected","lat":13.0827,"lng":80.2707,"acc":[1.45,-1.82,0.42],"gyr":[195,-242,88],"angle":68.4,"confidence":0.89,"probs":{"n":0.06,"f":0.89,"i":0.05},"cancel_seconds":30,"sms_sent":true,"simulated":true}'

# Crash Alert (i)
curl -X POST https://sentivo-dashboard-production.up.railway.app/api/alert \
  -H "Content-Type: application/json" \
  -d '{"event":"crash","label":"i","status":"HIGH-G IMPACT DETECTED","lat":13.0827,"lng":80.2707,"acc":[4.25,-3.10,2.15],"gyr":[420,-360,210],"angle":83.2,"confidence":0.94,"probs":{"n":0.02,"f":0.04,"i":0.94},"cancel_seconds":30,"sms_sent":true,"call_triggered":true,"simulated":true}'
```

## License
Released under the [MIT License](./LICENSE).

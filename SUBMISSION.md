# SENTIVO — TinyML Motorcycle Crash & Fall Detection System

**Challenge Theme:** Protecting Two-Wheeler Riders

## Live Demo Links
- **Web Dashboard & Real-Time Backend API:** https://sentivo-dashboard-production.up.railway.app
- **Standalone Multilingual Mobile App (Installable PWA):** https://sentivo-mobile-app-production.up.railway.app
  *(Supports instant switching between **English**, **हिन्दी (Hindi)**, **తెలుగు (Telugu)**, and **தமிழ் (Tamil)** with siren, vibration, and spoken voice alerts.)*

## Problem & Solution
Motorcycle riders often suffer delayed emergency response after crashes or falls. **SENTIVO** is an end-to-end edge-AI safety system that:
1. **Detects crashes & falls directly on the ESP32** using an embedded TinyML neural network (frozen weights evaluated at **94.69%** on 113 complete 150-row windows from the 17,326-row `ml/sentivo_real.csv`; split unverified).
2. **Protects riders even without internet:** On impact/fall, a local buzzer and cancel countdown run on-device (preventing false alarms); if not cancelled, **SIM800L automatically sends an emergency SMS with a Google Maps GPS link and places a voice call**.
3. **Streams real-time telemetry to family & responders** via a live **Node.js + Express + Socket.IO** dashboard and an installable multilingual mobile app.

## TinyML Model & Dataset
- **Architecture:** MLP `12 → 16 (ReLU) → 8 (ReLU) → 3 (Softmax)` running directly on ESP32 (`sentivo_features` + `sentivo_predict` in `firmware/src/main.cpp`)
- **Dataset:** `ml/sentivo_real.csv` (**17,326 rows**, **117 contiguous event blocks** / 116 unique `event_id`s), schema: `event_id,t,AccX,AccY,AccZ,GyrX,GyrY,GyrZ,Angle,Label`
- **Classes:** `n` / `0` (Normal/Safe: 4,050 rows), `f` / `1` (Fall/Abnormal Tilt: 7,193 rows), `i` / `2` (Impact/Crash: 6,083 rows)
- **Window:** 150 samples @ 50 Hz (3 s rolling window), triggered at `> 2.0 g` or `> 250 deg/s`, crash threshold `P(f) + P(i) >= 0.50`
- **Frozen-Model Eval:** **94.69%** (`107 / 113` complete 150-row blocks; binary crash recall `96.51%`, Normal FPR `0.00%`; `93.16%` if 4 short blocks are edge-padded). *Caveat: CSV likely includes training events; not a verified held-out test set.*

## Hardware Wiring (ESP32 DevKit)
| Component | Interface | Pins | Address / Baud |
| --- | --- | --- | --- |
| ADXL345 Accelerometer | I2C | SDA `21`, SCL `22` | `0x53` |
| MPU6050 Gyroscope | I2C | SDA `21`, SCL `22` | `0x68` |
| SSD1306 OLED Display | I2C | SDA `21`, SCL `22` | `0x3C` |
| GPS Module (TinyGPSPlus) | UART1 | RX `32`, TX `4` | `9600 bps` |
| SIM800L GSM Module | UART2 | RX `27`, TX `26` | `9600 bps` |
| Buzzer | Digital Out | `GPIO 25` | Active HIGH |
| Cancel Button | Digital In | `GPIO 33` | `INPUT_PULLUP` |

## Repository Layout
```text
├── server.js               # Express + Socket.IO backend API & CSV parser
├── package.json            # Backend dependencies
├── public/                 # Live web dashboard (HTML/CSS/JS, Leaflet, Chart.js)
├── firmware/               # ESP32 PlatformIO firmware + HTTP/HTTPS telemetry patch
├── sentivo-app/            # Standalone installable multilingual PWA (EN, HI, TE, TA)
├── railway.json            # Railway deployment config
├── render.yaml             # Render free Blueprint config
├── README.md               # Local setup, API docs, curl test commands & deploy guide
└── SUBMISSION.md           # This judge overview sheet
```

## Quick Evaluation (No Hardware Required)
1. Open the live web dashboard or mobile app links above.
2. Open **Test Console** (website) or **Settings → Built-in Test Console** (app).
3. Click **Boot Self-Test**, **Test Normal (`n`)**, **Test Fall (`f`)**, **Test Crash (`i`)**, or **Device Cancel** to watch the SAFE / WARNING / CRASH color variants, countdown ring, GPS map, SMS feed, call panel, charts, and multilingual voice alerts update in real time.
4. Open the **ML Analytics** tab to view the evaluated confusion matrix (`docs/images/confusion-matrix.png`) or upload `ml/sentivo_real.csv`.
5. To run locally:
   - Website/Backend: `npm install && npm start` → `http://localhost:3000`
   - Standalone App: `cd sentivo-app && node serve.js` → `http://localhost:4173`

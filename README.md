# SENTIVO — TinyML Motorcycle Crash & Fall Detection Dashboard

Real-time web dashboard, Node.js + Express + Socket.IO backend, and non-invasive ESP32 firmware integration for **SENTIVO**.

## Folder Structure

```text
sentivo website/
├── package.json              # Express, Socket.IO, CORS, Multer
├── server.js                 # Real-time REST + Socket.IO backend & CSV parser
├── public/
│   ├── index.html            # Responsive dashboard UI
│   ├── styles.css            # SAFE / WARNING / CRASH color-coded variants
│   └── app.js                # Socket.IO, Leaflet map, Chart.js, CSV uploader, simulator
├── firmware/
│   ├── platformio.ini        # ESP32 PlatformIO config (pins unchanged)
│   ├── telemetry_patch.h     # Minimal drop-in Wi-Fi HTTP POST helper
│   └── src/
│       └── main.cpp          # Full reference firmware with ALL original GPIO pins preserved
├── data/                     # Auto-created runtime log store (logs.json, dataset_summary.json)
├── render.yaml               # One-click free Render Blueprint
├── railway.json              # Railway deploy config
└── README.md
```

## Preserved Hardware Pin Assignments (Unchanged)

| Component | Interface | GPIO Pins | Address / Baud |
| --- | --- | --- | --- |
| ADXL345 Accelerometer | I2C | SDA `21`, SCL `22` | `0x53` |
| MPU6050 Gyroscope | I2C | SDA `21`, SCL `22` | `0x68` |
| SSD1306 OLED Display | I2C | SDA `21`, SCL `22` | `0x3C` |
| GPS Module (TinyGPSPlus) | UART1 | RX `32`, TX `4` | `9600` |
| SIM800L GSM Module | UART2 | RX `27`, TX `26` | `9600` |
| Buzzer | Digital Out | `GPIO 25` | Active HIGH |
| Cancel Button | Digital In | `GPIO 33` | `INPUT_PULLUP` (to GND) |

## Quick Start (Local)

```bash
npm install
npm start
```

Open **http://localhost:3000** in your browser.

For live auto-reload while developing:

```bash
npm run dev
```

## REST API Endpoints

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `POST` | `/api/telemetry` | Receives periodic ESP32 telemetry JSON & returns queued GSM commands |
| `POST` | `/api/alert` | Receives urgent `crash`, `fall`, `cancelled`, `dispatched`, or `startup` events |
| `GET` | `/api/status` | Returns latest device state, online/offline flag, GPS track & recent points |
| `GET` | `/api/logs` | Returns alert history, SMS feed, call logs (`?type=sms|call|alert|telemetry&limit=100`) |
| `POST` | `/api/cancel` | Cancels an active alert countdown from the dashboard |
| `POST` | `/api/command` | Queues `call`, `sms`, `status`, `hang`, or `cancel_alert` for SIM800L |
| `GET` | `/api/command/next` | Drains pending commands for the ESP32 |
| `POST` | `/api/dataset/upload` | Uploads & parses `sentivo_real.csv` (`event_id,t,AccX,AccY,AccZ,GyrX,GyrY,GyrZ,Angle,Label`) |
| `GET` | `/api/dataset` | Returns model info and latest uploaded dataset summary |
| `GET` | `/api/health` | Health check for Render / Railway |

## Connect the ESP32

1. Open `firmware/telemetry_patch.h` and set:
   - `WIFI_SSID` and `WIFI_PASSWORD` (e.g., your phone hotspot when riding)
   - `SERVER_BASE` to `http://<YOUR_PC_LAN_IP>:3000` (local) or your Render/Railway HTTPS URL
   - `API_KEY` (leave `""` for local testing; match `SENTIVO_API_KEY` in production)
2. Copy `firmware/telemetry_patch.h` and `firmware/src/main.cpp` into your PlatformIO project (keeping your existing `platformio.ini` if you prefer—no extra libraries are required!).
3. Upload to your ESP32 DevKit:
   ```bash
   pio run -t upload
   pio device monitor -b 115200
   ```
4. **Countdown Note:** Your original `src/main.cpp` uses `#define CANCEL_SECONDS 15`. The dashboard dynamically displays whatever `cancel_seconds` the firmware sends. Change `#define CANCEL_SECONDS 30` if you want a 30-second countdown on both device and dashboard.
5. Even without Wi-Fi, the existing ADXL345/MPU6050 TinyML detection, buzzer, cancel button, OLED, GPS, SMS, and emergency voice call continue working 100% offline.

## Test Normal, Fall, and Crash Alerts (Without Hardware)

You can click **Test Console** in the top-right corner of the dashboard, or test with `curl`:

### Normal (`n`)
```bash
curl -X POST http://localhost:3000/api/telemetry \
  -H "Content-Type: application/json" \
  -d '{"device_started":true,"status":"Monitoring — All Normal","lat":13.0827,"lng":80.2707,"speed":42,"sats":9,"gps_fix":true,"gsm_signal":20,"gsm_registered":true,"acc":[0.04,-0.02,0.98],"gyr":[2.1,-1.4,0.8],"angle":8.4,"label":"n","confidence":0.96,"probs":{"n":0.96,"f":0.03,"i":0.01},"sms_sent":false,"call_triggered":false}'
```

### Tilt / Fall Warning (`f`)
```bash
curl -X POST http://localhost:3000/api/alert \
  -H "Content-Type: application/json" \
  -d '{"event":"fall","label":"f","status":"Abnormal Tilt / Fall Detected","lat":13.0827,"lng":80.2707,"acc":[1.45,-1.82,0.42],"gyr":[195,-242,88],"angle":68.4,"confidence":0.89,"probs":{"n":0.06,"f":0.89,"i":0.05},"cancel_seconds":30,"sms_sent":true,"call_triggered":false}'
```

### Crash / Impact Alert (`i`)
```bash
curl -X POST http://localhost:3000/api/alert \
  -H "Content-Type: application/json" \
  -d '{"event":"crash","label":"i","status":"HIGH-G IMPACT DETECTED","lat":13.0827,"lng":80.2707,"acc":[4.25,-3.10,2.15],"gyr":[420,-360,210],"angle":83.2,"confidence":0.94,"probs":{"n":0.02,"f":0.04,"i":0.94},"cancel_seconds":30,"sms_sent":true,"call_triggered":true}'
```

## Free Deployment

### Option A — Render (Free Web Service)
1. Push this folder to a GitHub repository.
2. Go to [render.com](https://render.com) → **New +** → **Blueprint** and select your repo (`render.yaml` is already included).
3. Render automatically creates `SENTIVO_API_KEY`, sets `healthCheckPath: /api/health`, runs `npm install`, and starts `npm start`.
4. Put the generated `https://your-service.onrender.com` URL and `SENTIVO_API_KEY` into `firmware/telemetry_patch.h`.

### Option B — Railway
1. Push this folder to GitHub.
2. Create a new project on [railway.app](https://railway.app) → **Deploy from GitHub repo** (`railway.json` is included).
3. Add environment variables: `FAMILY_NUMBER`, `CANCEL_SECONDS`, `SENTIVO_API_KEY`.
4. Copy the public domain into `SERVER_BASE` in `firmware/telemetry_patch.h`.

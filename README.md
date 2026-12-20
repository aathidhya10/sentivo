# SENTIVO

An affordable (~₹3,000), offline-first **ESP32 TinyML motorcycle crash and fall detection system** with GPS emergency alerts, SIM800L SMS/voice calling, a 4-tab live web dashboard, and a simplified multilingual mobile app (English, Hindi, Telugu, Tamil).

**Challenge Theme:** Protecting Two-Wheeler Riders  
**Live Web Dashboard:** https://sentivo-dashboard-production.up.railway.app  
**Live Mobile App (PWA):** https://sentivo-mobile-app-production.up.railway.app  
**Judge Overview:** [SUBMISSION.md](./SUBMISSION.md)

| Branch | Contents |
| --- | --- |
| **[`main`](https://github.com/aathidhya10/sentivo/tree/main)** *(default)* | Complete monorepo (Hardware + Software + Docs) |
| **[`hardware`](https://github.com/aathidhya10/sentivo/tree/hardware)** | ESP32 firmware (`firmware/`) |
| **[`software`](https://github.com/aathidhya10/sentivo/tree/software)** | Backend, Web Dashboard (`public/`), Mobile App (`sentivo-app/`) |

---

## Why SENTIVO Stands Out

Everyday commuters in India ride affordable motorcycles without built-in IMU/eCall safety suites, and phone-only crash apps fail when a phone is damaged, out of battery, inside a pocket, or disconnected from mobile data.

- **Low cost (~₹3,000 BOM):** Built around commodity ESP32 DevKit, ADXL345, MPU6050, NEO-6M-class GPS, SIM800L GSM, OLED, buzzer, and a physical cancel button.
- **Offline-first safety path:** On-device TinyML inference, local buzzer, cancel button, and SIM800L SMS/voice calls work directly over cellular without depending on Wi-Fi, a phone app, or cloud uptime.
- **Built for real Indian roads:** Sensor fusion separates brief potholes or hard braking from actual fall/impact signatures before triggering the cancel countdown.
- **Accessible family alerts:** Standalone installable mobile app supports **English**, **हिन्दी (Hindi)**, **తెలుగు (Telugu)**, and **தமிழ் (Tamil)** with spoken voice alerts and vibration.

---

## System Architecture

```mermaid
flowchart LR
    subgraph Bike["Motorcycle Unit (ESP32 DevKit)"]
        ADXL["ADXL345 (0x53)\nHigh-g Impact ±16g"] --> ESP["ESP32 TinyML\nMLP 12→16→8→3"]
        MPU["MPU6050 (0x68)\nGyroscope ±2000°/s"] --> ESP
        GPS["GPS UART1\nRX 32 / TX 4"] --> ESP
        BTN["Cancel Btn\nGPIO 33"] --> ESP
        ESP --> BUZ["Buzzer\nGPIO 25"]
        ESP --> OLED["SSD1306 OLED\n(0x3C)"]
        ESP --> SIM["SIM800L UART2\nRX 27 / TX 26"]
    end

    SIM -->|"Offline Emergency Path"| FAM["Emergency Contact\nSMS + Google Maps + Call"]
    ESP -->|"Wi-Fi HTTP/HTTPS\n(Optional Telemetry)"| API["Node.js + Express\n+ Socket.IO (Railway)"]
    API --> WEB["4-Tab Web Dashboard\n(public/)"]
    API --> APP["Multilingual PWA\n(sentivo-app/)"]
```

---

## Sensor Fusion Rationale — Why Both ADXL345 and MPU6050?

Single-sensor thresholds produce frequent false alarms on speed breakers, potholes, and emergency braking. SENTIVO fuses two complementary I2C sensors on `SDA 21 / SCL 22`:

| Sensor | I2C Address | Role | What It Contributes |
| --- | --- | --- | --- |
| **ADXL345** | `0x53` | High-g linear acceleration (up to **±16 g**) | Captures sharp crash impact peaks, free-fall drops (`< 0.4 g`), and max jerk without saturating like lower-range accelerometers. |
| **MPU6050** | `0x68` | High-rate angular velocity / spin (**±2000 deg/s**) | Measures rapid rotation and tipping during a slide or fall so straight-line potholes and hard braking are separated from genuine crashes. |

From a 150-sample rolling window (3 s @ 50 Hz), `sentivo_features()` computes 12 summary features (peak/mean/std acceleration, jerk, peak/mean/std spin, max/mean tilt, free-fall ratio, tilt delta, final Z-axis gravity) and feeds them into the embedded `12 → 16 (ReLU) → 8 (ReLU) → 3 (Softmax)` classifier (`n` Normal, `f` Fall, `i` Impact).

---

## Hardware Pin Mapping (Preserved Unchanged)

| Component | Interface | GPIO Pins | Address / Baud |
| --- | --- | --- | --- |
| ADXL345 Accelerometer | I2C | SDA `21`, SCL `22` | `0x53` |
| MPU6050 Gyroscope | I2C | SDA `21`, SCL `22` | `0x68` |
| SSD1306 OLED Display | I2C | SDA `21`, SCL `22` | `0x3C` |
| GPS Module (TinyGPSPlus) | UART1 | RX `32`, TX `4` | `9600 bps` |
| SIM800L GSM Module | UART2 | RX `27`, TX `26` | `9600 bps` |
| Buzzer | Digital Out | `GPIO 25` | Active HIGH |
| Cancel Button | Digital In | `GPIO 33` | `INPUT_PULLUP` |

---

## Project Development Timeline

| Phase | Milestone | Status |
| --- | --- | --- |
| 1 | Problem framing & rider safety requirements (false-alarm cancel window, offline GSM backup) | Completed |
| 2 | Hardware wiring, I2C scan (`0x3C`, `0x53`, `0x68`), UART GPS/SIM800L bring-up & power-on self-test | Completed |
| 3 | Sensor data logging (`sentivo_real.csv`, ~17,000 rows reference) & TinyML MLP training (`12→16→8→3`) | Completed — attach notebook & confusion matrix |
| 4 | On-device ESP32 deployment with buzzer countdown, OLED messages & SIM800L SMS/voice call | Verified on bench (SMS + `ATD`/`ATH` call) |
| 5 | Railway backend (`server.js`), 4-tab web dashboard & simplified multilingual mobile app (PWA) | Deployed & live |
| 6 | Controlled outdoor field testing (GPS lock, real bike vibrations, pothole rejection, false-alarm rate) | Pending documentation |

---

## Real Hardware Media & Evidence Slots

> Place verified images and video at the exact paths below (no placeholder photos or fabricated plots are included in this repo).

### Prototype Hardware Setup (ESP32 + ADXL345 + MPU6050 + GPS + SIM800L)
![SENTIVO Hardware Prototype](docs/images/prototype-hardware.jpg)
*Placeholder path: `docs/images/prototype-hardware.jpg`*

### Circuit / Wiring Diagram
![SENTIVO Circuit Diagram](docs/images/circuit-diagram.png)
*Placeholder path: `docs/images/circuit-diagram.png`*

### Model Confusion Matrix & Evaluation Results
![SENTIVO Confusion Matrix](docs/images/confusion-matrix.png)
*Placeholder path: `docs/images/confusion-matrix.png` — reference figure reported during training is ~94% on ~17,000 rows; attach exported evaluation script output and dataset split here.*

### End-to-End Demo Video
- File slot: `docs/demo.mp4` *(or replace this line with your YouTube / Google Drive demo video link)*

---

## Verification Transparency Table

We clearly separate **Live Hardware Data**, **Simulated Demo Data**, and **Stored ML Results** across both the documentation and the UI:

| Feature | Status | Notes |
| --- | --- | --- |
| ESP32 I2C sensor reads (`ADXL345`, `MPU6050`), OLED, buzzer, cancel button | **Hardware-Verified** | Verified via Serial `selfTest()` & bench tests on preserved GPIO pins. |
| SIM800L emergency SMS & voice call (`ATD` / `ATH`) | **Hardware-Verified** | Bench-verified (`SMS done.`, `ATD` `OK`, `ATH` `OK`). **Limitation:** SIM800L relies on 2G/GSM coverage; when 2G signal is unavailable or unregistered, the module falls back to local buzzer/OLED SOS only (4G module upgrade planned). |
| Embedded TinyML MLP inference (`sentivo_features` + `sentivo_predict`) | **Hardware-Verified** | Compiled and executed on ESP32 (`WIN=150`, `12→16→8→3`). |
| Training accuracy (~94%) & dataset size (~17,000 rows) | **Stored ML Reference** | Weights are embedded in `firmware/src/main.cpp`; raw `sentivo_real.csv`, training script, and confusion matrix must be added separately for independent verification. |
| Web Dashboard (4 tabs) & Standalone Multilingual App (EN / HI / TE / TA) | **Software-Implemented** | Live on Railway; endpoints `/api/telemetry`, `/api/alert`, `/api/health`, `/api/dataset/upload` verified via HTTP/Socket.IO. |
| Browser Demo Controls (`NORMAL` / `FALL` / `IMPACT` / auto-stream) | **Simulated for Demo** | Strictly tagged `simulated: true` and highlighted with a purple **SIMULATED DEMO DATA** banner so judges never mistake demo packets for live ESP32 readings. |
| GPS outdoor lock & full motorcycle crash field trials | **Pending Field Media** | Requires open-sky GPS lock and real-road test video in `docs/demo.mp4`. |

---

## Dashboard & App Organization

### Web Dashboard (`public/`) — 4 Clean Tabs
- **Overview:** ESP32 Online/Offline badge, current safety state (`NORMAL` / `FALL` / `IMPACT`), GPS fix, GSM signal, and an always-visible **Data Source Banner** (`LIVE HARDWARE DATA` / `SIMULATED DEMO DATA` / `STORED ML RESULTS`).
- **Live Monitoring:** Real-time ADXL345 G-force & tilt chart, MPU6050 gyroscope/spin chart, 6-axis cards, live Leaflet GPS map, hardware self-test health cards, and GPIO pin reference.
- **Emergency & Alerts:** Active countdown status, SMS log with Google Maps links, voice call log, manual remote triggers (`call`, `sms`, `status`, `hang`), and recent alert history.
- **ML Analytics:** TinyML probability bars (`n` / `f` / `i`), inference latency (`µs`), dataset inspector (`sentivo_real.csv`), and labeled placeholders for confusion matrix & test report.

### Mobile App (`sentivo-app/`) — Simplified Home + Multilingual Support
- **Home Screen (strictly 3 focused cards):**
  1. Rider safety status (color-coded `SAFE` / `FALL` / `CRASH` + data-source pill)
  2. Current GPS location + map preview
  3. Emergency alert status (countdown / SMS / call state + Cancel / Call)
- **Secondary Tabs:** `Sensors` (TinyML bars + raw 6-axis values + charts + health), `Alerts` (calls + SMS + history), `Dataset` (model summary + CSV inspector), `Settings` (**English / हिन्दी / తెలుగు / தமிழ்**, siren/vibration, spoken voice alerts, server URL, Demo Controls, PWA install).

---

## Run Locally & Flash

```powershell
# 1. Backend + 4-Tab Web Dashboard
npm install
npm start
# Open http://localhost:3000

# 2. Standalone Multilingual Mobile App
cd sentivo-app
node serve.js
# Open http://localhost:4173

# 3. ESP32 Firmware (set 2.4 GHz WIFI_SSID / WIFI_PASSWORD in firmware/telemetry_patch.h)
cd firmware
pio run -t upload
pio device monitor -b 115200
```

## License
Released under the [MIT License](./LICENSE).

# SENTIVO — Hardware Branch (ESP32 TinyML Firmware)

This branch contains **only the hardware / embedded firmware code** for **SENTIVO** (motorcycle crash and fall detection).

- Looking for the backend, web dashboard & multilingual mobile app? Switch to the **[`software`](https://github.com/aathidhya10/sentivo/tree/software)** branch.
- Looking for everything together in one place? Switch to **[`main`](https://github.com/aathidhya10/sentivo/tree/main)**.

## Files in This Branch
- `firmware/platformio.ini` — PlatformIO config for ESP32 DevKit (`115200` baud)
- `firmware/telemetry_patch.h` — Drop-in Wi-Fi HTTP/HTTPS telemetry helper (connects to Railway or local server)
- `firmware/src/main.cpp` — Full embedded firmware with TinyML MLP (`12 -> 16 -> 8 -> 3`, ~94% accuracy on ~17k rows), self-test, buzzer, cancel countdown, OLED UI, GPS, and offline-safe SIM800L SMS + emergency call

## Hardware Pin Mapping (ESP32 DevKit — Unchanged)
| Component | Interface | GPIO Pins | Address / Baud |
| --- | --- | --- | --- |
| ADXL345 Accelerometer | I2C | SDA `21`, SCL `22` | `0x53` |
| MPU6050 Gyroscope | I2C | SDA `21`, SCL `22` | `0x68` |
| SSD1306 OLED Display | I2C | SDA `21`, SCL `22` | `0x3C` |
| GPS Module (TinyGPSPlus) | UART1 | RX `32`, TX `4` | `9600 bps` |
| SIM800L GSM Module | UART2 | RX `27`, TX `26` | `9600 bps` |
| Buzzer | Digital Out | `GPIO 25` | Active HIGH |
| Cancel Button | Digital In | `GPIO 33` | `INPUT_PULLUP` |

## Flash Instructions
1. Edit `WIFI_SSID` and `WIFI_PASSWORD` in `firmware/telemetry_patch.h` (**2.4 GHz Wi-Fi required for ESP32**).
2. `SERVER_BASE` points to `https://sentivo-dashboard-production.up.railway.app` (live cloud backend).
3. Build & upload with PlatformIO:
   ```powershell
   cd firmware
   pio run -t upload
   pio device monitor -b 115200
   ```
   *(Or copy `firmware/src/main.cpp` + `firmware/telemetry_patch.h` into Arduino IDE.)*

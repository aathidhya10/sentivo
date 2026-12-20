# SENTIVO — Hardware Media & Evaluation Assets

| File Path | Status | Description |
| --- | --- | --- |
| `docs/images/prototype-hardware.jpg` | **Added** | Real photo of the assembled prototype (breadboarded ESP32 + sensors, SSD1306 OLED, GPS patch antenna, buzzer, cancel button, power switch, buck converter, and dual 18650 cells). |
| `docs/images/circuit-diagram.png` | **Added** | Visual wiring diagram matching the preserved GPIO pins (`I2C 21/22`, `GPS 32/4`, `SIM800L 27/26`, `Buzzer 25`, `Button 33`). Note: minor rendered silkscreen artifacts appear on the board illustration; use `README.md` pin table / `firmware/src/main.cpp` as authoritative. |
| `docs/images/confusion-matrix.png` | **Added** | Frozen-model evaluation chart generated from `firmware/src/main.cpp` weights on `ml/sentivo_real.csv` (`node ml/evaluate_model.js` → `ml/evaluation_report.json`). Evaluated on 113 complete 150-row blocks (split caveat disclosed). |
| `docs/demo.mp4` | **Pending** | Short end-to-end hardware demonstration video (or replace the slot in `README.md` with your YouTube / Google Drive demo link). |

> No fabricated photos or synthetic confusion matrix numbers are committed in this folder.

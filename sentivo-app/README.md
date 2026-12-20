# SENTIVO Standalone Multilingual App (`sentivo-app/`)

A completely separate, installable mobile-first **Progressive Web App (PWA)** built alongside your website — **your existing website files and Railway deployment were NOT modified.**

## Languages Included
Switch instantly using the globe button (`EN / हि / తె / த`) in the top bar or inside **Settings → App Language**:
- **English** (`en`)
- **हिन्दी / Hindi** (`hi`)
- **తెలుగు / Telugu** (`te`)
- **தமிழ் / Tamil** (`ta`)

Spoken crash/fall voice alerts (`speechSynthesis`) automatically speak in the selected language, alongside alarm siren beeps and phone vibration.

## Features (Full Parity with Website)
- **Home:** Color-coded **SAFE (green)**, **FALL WARNING (amber)**, and **CRASH ALERT (pulsing red + countdown ring)**, startup/heartbeat status, live KPIs, emergency call & SIM800L GSM command hooks, live Leaflet + OpenStreetMap map with Google Maps button, TinyML probability bars, hardware self-test health chips, and SMS/event previews.
- **Sensors:** Live 8-card `AccX/Y/Z`, `GyrX/Y/Z`, tilt `Angle`, `|Accel|`, live Chart.js scrolling graphs, and unchanged ESP32 GPIO pin reference.
- **Alerts:** Emergency call controls (`tel:`, SIM800L `ATD` call, `ATH` hang-up, status SMS), full SMS alert feed with GPS links, call log, and full detection history.
- **Dataset:** `~94% accuracy` / `~17,000 rows` / MLP `12 → 16 → 8 → 3` summary, `sentivo_real.csv` upload (works online via backend OR offline client-side parsing!), class distribution donut chart, feature min/mean/max stats, and filterable row preview.
- **Settings:** Language cards, siren/vibration/voice toggles (with **Test Voice Alert**), editable backend URL (defaults to `https://sentivo-dashboard-production.up.railway.app`), built-in Test Console, and **Install as Phone App** button.

## Run Locally (Zero Extra Installs!)
```powershell
cd "c:\New folder\sentivo website\sentivo-app"
node serve.js
```
Open **`http://localhost:4173`** on your laptop (or the printed `Phone URL` on your phone browser connected to the same Wi-Fi/hotspot).

## Install on Your Phone
- **Android (Chrome):** Open the app URL → tap **⋮ Menu** → **Install app** / **Add to Home screen** (or tap **Install SENTIVO App** in Settings).
- **iPhone (Safari):** Open the app URL → tap **Share** → **Add to Home Screen**.

## Deploy as a Separate Permanent App URL (Optional)
Deploy **only** the `sentivo-app/` folder to any static host (Netlify Drop, Cloudflare Pages, GitHub Pages, or a second Railway service) — your main Railway website (`https://sentivo-dashboard-production.up.railway.app`) stays completely untouched!

## Optional: Wrap as Native Android APK (Later)
If you install Java + Android Studio later, you can wrap this exact folder with Capacitor:
```powershell
npm init -y
npm install @capacitor/core @capacitor/cli @capacitor/android
npx cap init SENTIVO com.sentivo.app --web-dir .
npx cap add android
npx cap open android
```

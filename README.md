# SENTIVO — Software Branch (Backend, Web Dashboard & Multilingual App)

This branch contains **only the software code** for **SENTIVO** (real-time backend server, live web dashboard, and standalone multilingual mobile app).

- Looking for the ESP32 TinyML firmware? Switch to the **[`hardware`](https://github.com/aathidhya10/sentivo/tree/hardware)** branch.
- Looking for everything together in one place? Switch to **[`main`](https://github.com/aathidhya10/sentivo/tree/main)**.

## Live Deployments
- **Web Dashboard & Backend API:** https://sentivo-dashboard-production.up.railway.app
- **Standalone Multilingual Mobile App (PWA):** https://sentivo-mobile-app-production.up.railway.app

## What Is in This Branch
1. **Backend & Deploy Configs (`server.js`, `package.json`, `railway.json`, `render.yaml`):**
   - Express + Socket.IO real-time telemetry server (`/api/telemetry`, `/api/alert`, `/api/status`, `/api/logs`, `/api/cancel`, `/api/command`, `/api/dataset/upload`, `/api/health`)
   - Heartbeat online/offline watchdog, SIM800L GSM command queue, persistent JSON log store, streaming `sentivo_real.csv` parser
2. **Web Dashboard Frontend (`public/`):**
   - Responsive dark telematics UI with **SAFE (green)**, **FALL WARNING (amber)**, and **CRASH ALERT (pulsing red + countdown ring)**
   - Leaflet + OpenStreetMap GPS map, 6-axis Chart.js graphs, TinyML probability bars, hardware health chips, SMS feed, emergency call panel, and built-in **Test Console**
3. **Standalone Multilingual Mobile App (`sentivo-app/`):**
   - Installable PWA with real `192x192` & `512x512` PNG icons, manifest, and offline service worker
   - Instant language switcher: **English (`en`)**, **Hindi (`hi`)**, **Telugu (`te`)**, **Tamil (`ta`)**
   - Alarm siren, vibration, and spoken voice alerts (`speechSynthesis`) in the selected language

## Run Locally
```powershell
# Backend + Web Dashboard
npm install
npm start
# Open http://localhost:3000

# Standalone Multilingual Mobile App
cd sentivo-app
node serve.js
# Open http://localhost:4173
```

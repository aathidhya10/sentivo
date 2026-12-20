#pragma once
// ============================================================
//  SENTIVO - Minimal Drop-In Wi-Fi Telemetry & Alert Patch
//  Add #include "telemetry_patch.h" to your existing src/main.cpp
//  DOES NOT modify any existing GPIO pin assignments.
//  Supports BOTH:
//    - Local/hotspot HTTP  : http://10.168.176.54:3000
//    - Permanent cloud HTTPS: https://your-app.onrender.com
// ============================================================
#include <WiFi.h>
#include <WiFiClient.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>

// -------- Configure your Wi-Fi + Server URL --------
static const char* WIFI_SSID     = "YOUR_WIFI_SSID";
static const char* WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";
// Permanent Railway HTTPS URL (works on any Wi-Fi / mobile hotspot, no firewall setup needed):
static const char* SERVER_BASE   = "https://sentivo-dashboard-production.up.railway.app";
// Local hotspot fallback (only if running npm start locally): "http://10.168.176.54:3000"
// Leave "" for local testing; match SENTIVO_API_KEY if enabled on Render/Railway.
static const char* API_KEY       = "";
// ---------------------------------------------------

static const unsigned long TELEMETRY_INTERVAL_MS  = 3000;
static const unsigned long WIFI_RETRY_INTERVAL_MS = 15000;
static unsigned long lastTelemetryMs = 0;
static unsigned long lastWifiRetryMs = 0;

inline bool sentivoBeginHttp(HTTPClient& http, WiFiClient& plainClient, WiFiClientSecure& secClient, const String& url) {
  http.setReuse(false);
  http.setFollowRedirects(HTTPC_STRICT_FOLLOW_REDIRECTS);
  if (url.startsWith("https://")) {
    secClient.setInsecure(); // allows Render/Railway TLS without hardcoding rotating CA certs
    http.setTimeout(8000);   // extra headroom for HTTPS handshake / free-tier wake-up
    return http.begin(secClient, url);
  }
  http.setTimeout(3500);
  return http.begin(plainClient, url);
}

inline void sentivoProbeServer() {
  if (WiFi.status() != WL_CONNECTED) return;
  WiFiClient plainClient;
  WiFiClientSecure secClient;
  HTTPClient http;
  String url = String(SERVER_BASE) + "/api/health";
  if (!sentivoBeginHttp(http, plainClient, secClient, url)) {
    Serial.printf("[NET] Could not initialize HTTP for %s\n", url.c_str());
    return;
  }
  int code = http.GET();
  if (code > 0) {
    Serial.printf("[NET] Server REACHABLE: GET %s -> HTTP %d\n", url.c_str(), code);
  } else {
    Serial.printf("[NET] Server UNREACHABLE: GET %s -> (%d) %s\n",
                  url.c_str(), code, http.errorToString(code).c_str());
    Serial.println("[NET] Check: 1) server running  2) IPv4 matches ipconfig  3) McAfee/Windows Firewall allows TCP 3000");
  }
  http.end();
}

inline void sentivoNetInit() {
  if (WiFi.status() == WL_CONNECTED) {
    sentivoProbeServer();
    return;
  }
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.printf("WiFi connecting to %s", WIFI_SSID);
  unsigned long t0 = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - t0 < 10000) {
    delay(250);
    Serial.print(".");
  }
  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf("\n[NET] WiFi OK | ESP32 IP: %s | Gateway: %s | RSSI: %d dBm\n",
                  WiFi.localIP().toString().c_str(),
                  WiFi.gatewayIP().toString().c_str(),
                  WiFi.RSSI());
    Serial.printf("[NET] Target SERVER_BASE: %s\n", SERVER_BASE);
    sentivoProbeServer();
  } else {
    Serial.println("\n[NET] WiFi not connected (SMS/call still work offline).");
  }
}

inline String sentivoPostJson(const char* path, const String& json) {
  if (WiFi.status() != WL_CONNECTED) {
    unsigned long now = millis();
    if (now - lastWifiRetryMs >= WIFI_RETRY_INTERVAL_MS) {
      lastWifiRetryMs = now;
      WiFi.reconnect();
    }
    return "";
  }
  WiFiClient plainClient;
  WiFiClientSecure secClient;
  HTTPClient http;
  String url = String(SERVER_BASE) + path;
  if (!sentivoBeginHttp(http, plainClient, secClient, url)) {
    Serial.printf("[NET] http.begin failed for %s\n", url.c_str());
    return "";
  }
  http.addHeader("Content-Type", "application/json");
  if (strlen(API_KEY) > 0) http.addHeader("x-api-key", API_KEY);
  int code = http.POST(json);
  String resp = (code > 0) ? http.getString() : "";
  if (code > 0) {
    Serial.printf("[NET] POST %s -> HTTP %d\n", path, code);
  } else {
    Serial.printf("[NET] POST %s -> FAILED (%d) %s [%s]\n",
                  path, code, http.errorToString(code).c_str(), url.c_str());
  }
  http.end();
  return resp;
}

inline void sentivoCheckRemoteCommand(const String& resp,
                                      void (*onCall)(),
                                      void (*onSms)(),
                                      void (*onStatus)(),
                                      void (*onHang)()) {
  if (resp.length() == 0) return;
  if (resp.indexOf("\"action\":\"call\"") >= 0 && onCall) onCall();
  else if (resp.indexOf("\"action\":\"sms\"") >= 0 && onSms) onSms();
  else if (resp.indexOf("\"action\":\"status\"") >= 0 && onStatus) onStatus();
  else if (resp.indexOf("\"action\":\"hang\"") >= 0 && onHang) onHang();
}

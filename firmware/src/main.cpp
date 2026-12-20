// ============================================================
//  SENTIVO - AUTOMATIC (product behaviour + Cloud/Dashboard API)
//  On power-up (bike start) it:
//    1. Self-tests every component (sensors, button, GPS, SIM).
//    2. If the SIM works, sends a status SMS listing anything that
//       failed, e.g. "GPS not working" - a backup SOS so the owner
//       knows the device is in reduced mode.
//    3. Connects to Wi-Fi (non-blocking fallback if unavailable) and
//       pushes live telemetry + alerts to the SENTIVO web dashboard.
//    4. Arms live crash detection automatically (no typing needed).
//
//  STRICT HARDWARE NOTE:
//    ALL GPIO pin assignments below are 100% UNCHANGED from your
//    original firmware:
//      I2C: SDA GPIO21, SCL GPIO22 (ADXL345 0x53, MPU6050 0x68, OLED 0x3C)
//      GPS : RX GPIO32 (from GPS TX), TX GPIO4 (to GPS RX), 9600
//      SIM800L: RX GPIO27 (from SIM TXD), TX GPIO26 (to SIM RXD), 9600
//      Buzzer GPIO25 (+), Button GPIO33 (to GND, internal pull-up)
// ============================================================
#include <Arduino.h>
#include <Wire.h>
#include <math.h>
#include <TinyGPSPlus.h>
#include <Adafruit_SSD1306.h>
#include "telemetry_patch.h"

// ---------- SETTINGS ----------
const char* FAMILY_NUMBER = "+919677608213";  // SMS + call target
#define CRASH_PROB     0.50f   // crash if P(fall)+P(impact) >= this
#define TRIG_G         2.0f    // wake classifier above this accel (g)
#define TRIG_DPS       250.0f  // ...or this rotation (deg/s)
#define CANCEL_SECONDS 15      // cancel window (set to 30 if you want a 30s countdown)
#define USE_OLED       true
#define SEND_OK_SMS    false   // true = also text when self-test is all-OK
bool ALERT_ENABLED = true;     // product mode: alerts live after boot
static const char* FW_VERSION = "v1.1-iot";
// ------------------------------

// ===== SENTIVO model core (generated, do not edit) =====
#define WIN 150
#define NF 12
#define NH1 16
#define NH2 8
#define NC 3
static const float MEAN[12] = {7.8560624f, 1.1010711f, 0.71387911f, 331.76813f, 1411.484f, 242.98082f, 335.22952f, 76.069809f, 19.948565f, 0.033904437f, 74.164154f, 0.63776225f};
static const float SCALE[12] = {4.8617659f, 0.10094868f, 0.45397687f, 242.1369f, 1154.4021f, 251.16061f, 315.5072f, 23.847784f, 13.561327f, 0.039649174f, 24.373169f, 0.72876167f};
static const float W1[12][16] = {
  {-0.32564801f, 0.14708711f, -0.48002177f, 0.79924202f, -0.23267435f, -0.0095955441f, -0.34383652f, 0.65623492f, 0.69498342f, -0.18963563f, 0.67129481f, -0.010643719f, 0.10448329f, 0.95365757f, -0.23733382f, -0.38822386f},
  {-1.0535079f, 0.17023185f, 0.55340737f, -0.17586049f, 0.70441765f, 0.055029586f, -0.1550722f, 0.40662399f, -0.69674444f, 0.29153544f, 0.36902279f, -0.29453012f, -0.16933271f, -0.50584364f, 0.36535349f, -0.49969774f},
  {0.46134901f, -0.28896385f, -0.65458375f, -0.24888209f, 0.23864876f, 0.46741867f, -0.0034475932f, 0.42782223f, -0.15238304f, 0.0083595822f, 0.89570421f, -0.64510995f, 0.47986576f, 0.15112942f, -0.60025162f, -0.81740487f},
  {-0.56529629f, -0.27798632f, -0.47861996f, -0.44146532f, 0.38717079f, 0.15108128f, -0.62219375f, -0.4425588f, 0.61866987f, -0.34099051f, 0.16347663f, -0.27172196f, -0.06883584f, -0.5303511f, -0.152959f, -0.50833768f},
  {-1.0107801f, -0.34497166f, 0.30409241f, -0.48146999f, -0.096520886f, -0.48315293f, 0.96393824f, 0.42687732f, 0.47154742f, 0.29197848f, -0.089665271f, -0.39397436f, -0.27817759f, -0.2062678f, -0.8400194f, -0.6714797f},
  {-0.055511609f, -0.62369138f, -0.261895f, 0.073735893f, -0.082314454f, -0.07539694f, 0.18312989f, -0.52003628f, 0.015366477f, 0.7029323f, -0.14488651f, 0.21575437f, -0.28578132f, 0.70119464f, -0.74683857f, 0.12131862f},
  {-0.090758964f, -0.87512845f, 0.37026089f, -1.0399358f, 0.10670766f, -0.063785292f, 0.89095914f, 0.41840467f, -0.25367105f, 0.22767815f, 0.23128869f, -0.34589526f, -0.093434595f, 0.24896571f, -0.5221892f, -0.087683208f},
  {0.028700417f, -0.36975655f, 0.55586952f, -0.42280999f, 0.48550761f, -0.057317309f, 0.96658486f, 0.44882444f, 0.34411067f, 0.092693262f, 0.73329335f, -0.16869862f, 0.080011293f, 0.00047904265f, -0.32957023f, -0.31522405f},
  {0.4664546f, -0.89754552f, -0.052954026f, -0.5171476f, -0.19994944f, -0.0042507062f, -0.393482f, 0.39951569f, 0.11655857f, 0.16590744f, 0.87326318f, -0.089481674f, 0.26148871f, 0.210388f, -0.51157755f, 0.77057528f},
  {0.87047446f, -0.18292153f, -0.94557834f, 0.033746682f, -0.1440925f, 0.55884022f, 0.011394762f, 0.77507609f, -0.19423358f, -0.2391537f, -1.1102066f, 0.030629613f, 0.83498865f, 0.45701265f, -0.60458821f, -0.95405072f},
  {0.030019326f, -0.2161608f, 0.48785067f, 0.72482896f, 0.49940237f, 0.16021283f, 0.25495005f, 0.14628543f, 0.35209695f, -0.20867065f, 0.30252683f, -0.71085191f, -0.13665847f, -0.3664256f, 0.437484f, -0.30007118f},
  {-0.66432363f, 0.79625249f, -0.055075422f, -0.72640741f, -0.32070202f, 0.14983852f, 0.054151822f, -0.27094823f, 0.69363236f, -0.2203593f, -0.10340517f, 0.40211228f, 0.51895738f, -0.58165777f, 0.20866017f, -0.56519991f}
};
static const float BIAS1[16] = {-0.14041547f, 0.91112947f, 0.47919118f, 0.5899955f, -0.41472769f, -0.65765423f, -0.3559092f, 0.35177773f, 0.066420294f, 0.31180677f, 0.14711049f, -0.44739079f, -0.81296539f, -0.51518011f, 0.28661132f, 0.24531038f};
static const float W2[16][8] = {
  {-0.016315339f, 0.94632852f, 1.0789603f, -0.82945865f, 0.48556945f, -0.99612671f, 0.056401741f, 0.47834367f},
  {-0.20696938f, -0.12321497f, 0.041166492f, 0.49799991f, -0.41755927f, 0.76447105f, -0.3552973f, 0.78424728f},
  {-0.33783084f, 0.66236675f, 0.66965669f, -0.87723935f, 0.94486743f, -0.15503395f, 0.074220687f, -0.39302114f},
  {-0.031558931f, -0.2486389f, -0.59591144f, 0.0020095396f, -0.60898924f, -0.19569081f, -0.6066646f, 0.6689173f},
  {0.32099849f, -0.1935847f, 0.34318233f, -1.0317709f, 0.58942378f, -0.36900854f, 0.43029681f, -0.58154052f},
  {-0.39058051f, 0.56744856f, 0.16474806f, -0.13154167f, 0.58499759f, -0.015533695f, 0.87799942f, -0.40577069f},
  {-0.0020135841f, 0.067046389f, 0.35693371f, 0.019888073f, -0.047381405f, -0.98228192f, -1.0560402f, 1.1672995f},
  {0.11937238f, 0.5443731f, -0.45054919f, -0.30502394f, -0.30242422f, -0.50229889f, 0.00050883356f, 1.0264087f},
  {-0.18897524f, 0.66346592f, -0.033191118f, 1.2476399f, 0.58835196f, 0.76808929f, 0.41193807f, 0.38109368f},
  {-0.25639603f, 0.64533806f, 0.089662932f, -0.38201132f, 0.37094444f, -0.20459996f, 0.6856634f, 0.045973245f},
  {-0.041986514f, 0.5801369f, 0.3034589f, -0.47583759f, 0.72644407f, -1.3774598f, 0.79594165f, 0.25074422f},
  {-0.0025765318f, 0.9008112f, 0.24455033f, 0.47809535f, 0.34255648f, 0.4702701f, -0.17481549f, -0.26308566f},
  {-0.092559755f, 0.35885474f, 0.22738634f, -0.77971452f, 0.8832702f, -1.070097f, 0.42617899f, -0.43865243f},
  {-0.47784477f, -0.99483222f, -0.53478831f, 0.51183081f, -1.1548332f, -0.16813026f, -0.43268716f, 1.0346048f},
  {-6.4043579e-06f, -0.76820165f, -0.90552706f, -0.087053344f, -0.9839378f, 0.20057659f, 0.027453303f, 0.76583415f},
  {-0.22476381f, 0.2904743f, -1.0928653f, 0.26138407f, -1.2461852f, 0.28476784f, 0.39667737f, 0.24985102f}
};
static const float BIAS2[8] = {-0.2851513f, 0.067973323f, 0.056813605f, -0.14958337f, -0.22894306f, -0.17857136f, -0.047244653f, -0.052999336f};
static const float W3[8][3] = {
  {0.41386721f, -0.5890131f, 0.026452236f},
  {-0.7621572f, 0.47301748f, 1.1903212f},
  {0.030040406f, -1.7688338f, 0.59778315f},
  {0.41016981f, -0.78159332f, 0.052258711f},
  {-0.52762234f, -1.4500993f, 0.45847347f},
  {1.0918273f, -1.3667735f, 0.34903821f},
  {-0.19551928f, -0.15878502f, 1.0446457f},
  {0.19863576f, 1.0949831f, -0.84008074f}
};
static const float BIAS3[3] = {0.37371713f, 0.5090062f, 0.070980951f};

static void sentivo_features(const float* a, const float* g, const float* ang, const float* az, float* f) {
  float amax=-1e9f, amean=0, gmax=-1e9f, gmean=0, angmax=-1e9f, angmin=1e9f, angmean=0, jerk=0;
  int ff=0;
  for (int i=0;i<WIN;i++){
    if (a[i] > amax) { amax = a[i]; }
    amean += a[i];
    if (g[i] > gmax) { gmax = g[i]; }
    gmean += g[i];
    if (ang[i] > angmax) { angmax = ang[i]; }
    if (ang[i] < angmin) { angmin = ang[i]; }
    angmean += ang[i];
    if (a[i] < 0.4f) { ff++; }
    if (i > 0) { float d = a[i] - a[i-1]; if (d < 0) { d = -d; } if (d > jerk) { jerk = d; } }
  }
  amean/=WIN; gmean/=WIN; angmean/=WIN;
  float av=0, gv=0;
  for (int i=0;i<WIN;i++){ float x=a[i]-amean; av+=x*x; float y=g[i]-gmean; gv+=y*y; }
  float azend=0; for(int i=WIN-30;i<WIN;i++) azend+=az[i]; azend/=30.0f;
  f[0]=amax; f[1]=amean; f[2]=sqrtf(av/WIN); f[3]=jerk*50.0f;
  f[4]=gmax; f[5]=gmean; f[6]=sqrtf(gv/WIN);
  f[7]=angmax; f[8]=angmean; f[9]=(float)ff/WIN; f[10]=angmax-angmin; f[11]=azend;
}

// returns probabilities p[0]=normal p[1]=fall p[2]=impact
static void sentivo_predict(const float* f, float* p) {
  float x[NF], h1[NH1], h2[NH2], o[NC];
  for(int i=0;i<NF;i++) x[i]=(f[i]-MEAN[i])/SCALE[i];
  for(int j=0;j<NH1;j++){ float s=BIAS1[j]; for(int i=0;i<NF;i++) s+=x[i]*W1[i][j]; h1[j]=s>0?s:0; }
  for(int j=0;j<NH2;j++){ float s=BIAS2[j]; for(int i=0;i<NH1;i++) s+=h1[i]*W2[i][j]; h2[j]=s>0?s:0; }
  float mx=-1e9f;
  for(int j=0;j<NC;j++){ float s=BIAS3[j]; for(int i=0;i<NH2;i++) s+=h2[i]*W3[i][j]; o[j]=s; if(s>mx)mx=s; }
  float sum=0; for(int j=0;j<NC;j++){ o[j]=expf(o[j]-mx); sum+=o[j]; }
  for(int j=0;j<NC;j++) p[j]=o[j]/sum;
}
// ===== end model core =====

// ---------- pins (UNCHANGED) ----------
#define SDA_PIN 21
#define SCL_PIN 22
#define GPS_RX  32
#define GPS_TX  4
#define SIM_RX  27
#define SIM_TX  26
#define BUZZER  25
#define BUTTON  33
#define ADXL 0x53
#define MPU  0x68

HardwareSerial gpsSerial(1);
HardwareSerial sim(2);
TinyGPSPlus gps;
Adafruit_SSD1306 display(128, 64, &Wire, -1);
bool haveOLED = false;

// Last raw sensor sample cache for dashboard telemetry
float lastAx=0, lastAy=0, lastAz=1.0f, lastGx=0, lastGy=0, lastGz=0, lastAng=0;
float lastProbs[3] = {1.0f, 0.0f, 0.0f};
unsigned long lastComputeUs = 0;

// Self-test status flags
bool okADXL=false, okMPU=false, okGPS=false, okSIM=false, okBtn=false, simReg=false;
int simCSQ=0; long gpsChars=0; uint8_t adxlId=0, mpuId=0;

// ---------- i2c ----------
void w8(uint8_t a, uint8_t r, uint8_t v) {
  Wire.beginTransmission(a); Wire.write(r); Wire.write(v); Wire.endTransmission();
}
bool rN(uint8_t a, uint8_t r, uint8_t* b, uint8_t n) {
  Wire.beginTransmission(a); Wire.write(r);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom((int)a, (int)n) != n) return false;
  for (uint8_t i = 0; i < n; i++) b[i] = Wire.read();
  return true;
}
bool readSample(float &a, float &g, float &ang, float &az) {
  uint8_t b[6];
  if (!rN(ADXL, 0x32, b, 6)) return false;
  float ax = (int16_t)((b[1] << 8) | b[0]) * 0.004f;
  float ay = (int16_t)((b[3] << 8) | b[2]) * 0.004f;
  az       = (int16_t)((b[5] << 8) | b[4]) * 0.004f;
  a = sqrtf(ax * ax + ay * ay + az * az);
  ang = atan2f(sqrtf(ax * ax + ay * ay), fabsf(az)) * 57.2958f;
  if (!rN(MPU, 0x43, b, 6)) return false;
  float gx = (int16_t)((b[0] << 8) | b[1]) / 16.4f;
  float gy = (int16_t)((b[2] << 8) | b[3]) / 16.4f;
  float gz = (int16_t)((b[4] << 8) | b[5]) / 16.4f;
  g = sqrtf(gx * gx + gy * gy + gz * gz);
  // Cache raw axes for JSON telemetry
  lastAx = ax; lastAy = ay; lastAz = az;
  lastGx = gx; lastGy = gy; lastGz = gz; lastAng = ang;
  return true;
}
void show(const char* l1, const char* l2 = "") {
  if (!haveOLED) return;
  display.clearDisplay(); display.setTextSize(2); display.setTextColor(SSD1306_WHITE);
  display.setCursor(0, 0);  display.println(l1);
  display.setCursor(0, 32); display.println(l2);
  display.display();
}

// ---------- SIM ----------
void simFlush(int ms) { unsigned long t = millis(); while (millis() - t < (unsigned long)ms) while (sim.available()) Serial.write(sim.read()); }
void simCmd(const char* c, int ms = 1500) { Serial.print(">> "); Serial.println(c); sim.println(c); simFlush(ms); Serial.println(); }
void sendSMS(const String& msg) {
  Serial.println("Sending SMS...");
  sim.println("AT+CMGF=1"); simFlush(600);
  sim.print("AT+CMGS=\""); sim.print(FAMILY_NUMBER); sim.println("\""); simFlush(800);
  sim.print(msg); delay(300); sim.write(26); simFlush(10000);
  Serial.println("\nSMS done.");
}
void makeCall() {
  Serial.println("Calling... (type 'hang' to end)");
  sim.print("ATD"); sim.print(FAMILY_NUMBER); sim.println(";"); simFlush(20000);
  sim.println("ATH"); simFlush(1000); Serial.println("Call ended.");
}

// ---------- Dashboard JSON Push Helpers ----------
void pushTelemetry(const char* label, const char* statusText, bool smsSent, bool callTriggered) {
  bool gpsFix = gps.location.isValid() && gps.location.age() < 10000;
  float lat = gps.location.isValid() ? gps.location.lat() : 0.0f;
  float lng = gps.location.isValid() ? gps.location.lng() : 0.0f;
  float spd = gps.speed.isValid() ? gps.speed.kmph() : 0.0f;
  int sats = gps.satellites.isValid() ? gps.satellites.value() : 0;
  float conf = max(lastProbs[0], max(lastProbs[1], lastProbs[2]));

  char buf[768];
  snprintf(buf, sizeof(buf),
    "{\"device_started\":true,\"firmware_version\":\"%s\",\"status\":\"%s\","
    "\"label\":\"%s\",\"confidence\":%.3f,"
    "\"probs\":{\"n\":%.3f,\"f\":%.3f,\"i\":%.3f},\"compute_us\":%lu,"
    "\"lat\":%.6f,\"lng\":%.6f,\"speed\":%.1f,\"sats\":%d,\"gps_fix\":%s,"
    "\"gsm_signal\":%d,\"gsm_registered\":%s,\"wifi_rssi\":%d,"
    "\"acc\":[%.3f,%.3f,%.3f],\"gyr\":[%.1f,%.1f,%.1f],\"angle\":%.1f,"
    "\"health\":{\"adxl345\":%s,\"mpu6050\":%s,\"gps\":%s,\"sim800l\":%s,\"button\":%s,\"oled\":%s},"
    "\"sms_sent\":%s,\"call_triggered\":%s}",
    FW_VERSION, statusText, label, conf,
    lastProbs[0], lastProbs[1], lastProbs[2], lastComputeUs,
    lat, lng, spd, sats, gpsFix ? "true" : "false",
    simCSQ, simReg ? "true" : "false", WiFi.status() == WL_CONNECTED ? WiFi.RSSI() : 0,
    lastAx, lastAy, lastAz, lastGx, lastGy, lastGz, lastAng,
    okADXL ? "true" : "false", okMPU ? "true" : "false", okGPS ? "true" : "false",
    okSIM ? "true" : "false", okBtn ? "true" : "false", haveOLED ? "true" : "false",
    smsSent ? "true" : "false", callTriggered ? "true" : "false"
  );

  String resp = sentivoPostJson("/api/telemetry", String(buf));
  // Remote web dashboard command hook (optional)
  sentivoCheckRemoteCommand(
    resp,
    []() { makeCall(); },
    []() { sendSMS("SENTIVO status check: device is online and armed."); },
    []() { sendStatus(); },
    []() { simCmd("ATH"); }
  );
}

void pushAlert(const char* eventName, const char* label, const char* statusText, bool smsSent, bool callTriggered) {
  bool gpsFix = gps.location.isValid() && gps.location.age() < 10000;
  float lat = gps.location.isValid() ? gps.location.lat() : 0.0f;
  float lng = gps.location.isValid() ? gps.location.lng() : 0.0f;
  float conf = max(lastProbs[0], max(lastProbs[1], lastProbs[2]));

  char buf[768];
  snprintf(buf, sizeof(buf),
    "{\"event\":\"%s\",\"label\":\"%s\",\"status\":\"%s\","
    "\"confidence\":%.3f,\"probs\":{\"n\":%.3f,\"f\":%.3f,\"i\":%.3f},"
    "\"compute_us\":%lu,\"cancel_seconds\":%d,"
    "\"lat\":%.6f,\"lng\":%.6f,\"gps_fix\":%s,"
    "\"gsm_signal\":%d,\"gsm_registered\":%s,"
    "\"acc\":[%.3f,%.3f,%.3f],\"gyr\":[%.1f,%.1f,%.1f],\"angle\":%.1f,"
    "\"health\":{\"adxl345\":%s,\"mpu6050\":%s,\"gps\":%s,\"sim800l\":%s,\"button\":%s,\"oled\":%s},"
    "\"sms_sent\":%s,\"call_triggered\":%s}",
    eventName, label, statusText,
    conf, lastProbs[0], lastProbs[1], lastProbs[2],
    lastComputeUs, CANCEL_SECONDS,
    lat, lng, gpsFix ? "true" : "false",
    simCSQ, simReg ? "true" : "false",
    lastAx, lastAy, lastAz, lastGx, lastGy, lastGz, lastAng,
    okADXL ? "true" : "false", okMPU ? "true" : "false", okGPS ? "true" : "false",
    okSIM ? "true" : "false", okBtn ? "true" : "false", haveOLED ? "true" : "false",
    smsSent ? "true" : "false", callTriggered ? "true" : "false"
  );
  sentivoPostJson("/api/alert", String(buf));
}

// ---------- GPS ----------
String getLocation(int timeoutSec, const char* kind) {
  Serial.println("Getting GPS fix...");
  show("GPS...", "wait");
  unsigned long t = millis();
  while (millis() - t < (unsigned long)timeoutSec * 1000) {
    while (gpsSerial.available()) gps.encode(gpsSerial.read());
    if (gps.location.isValid() && gps.location.age() < 5000) {
      char buf[140];
      snprintf(buf, sizeof(buf), "SENTIVO CRASH (%s)! Rider may need help. Location: https://maps.google.com/?q=%.6f,%.6f",
               kind, gps.location.lat(), gps.location.lng());
      Serial.println(buf); return String(buf);
    }
  }
  if (gps.location.isValid()) {
    char buf[160];
    snprintf(buf, sizeof(buf), "SENTIVO CRASH (%s)! Last known location (%lus old): https://maps.google.com/?q=%.6f,%.6f",
             kind, gps.location.age() / 1000UL, gps.location.lat(), gps.location.lng());
    return String(buf);
  }
  return String("SENTIVO CRASH! Rider may need help. GPS location not available.");
}

// ---------- alert ----------
void handleCrash(const char* kind) {
  const char* lbl = (strcmp(kind, "impact") == 0) ? "i" : "f";
  Serial.println("\n*** CRASH CONFIRMED ***");
  pushAlert(strcmp(kind, "impact") == 0 ? "crash" : "fall", lbl,
            "Countdown active on device", false, false);

  digitalWrite(BUZZER, HIGH);
  for (int s = CANCEL_SECONDS; s > 0; s--) {
    char num[8]; snprintf(num, sizeof(num), "%d", s);
    show("CRASH!", num);
    Serial.printf("Cancel window: %d  (press button to cancel)\n", s);
    unsigned long t = millis();
    while (millis() - t < 1000) {
      if (digitalRead(BUTTON) == LOW) {
        digitalWrite(BUZZER, LOW); Serial.println("Cancelled by rider.");
        show("Cancelled", "safe");
        sendSMS("SENTIVO: false alarm, rider is safe. All clear.");
        pushAlert("cancelled", "n", "Cancelled by rider button", true, false);
        delay(1500); return;
      }
      delay(10);
    }
    digitalWrite(BUZZER, !digitalRead(BUZZER));
  }
  digitalWrite(BUZZER, LOW);
  show("Sending", "alert");
  String msg = getLocation(15, kind);
  sendSMS(msg); makeCall();
  pushAlert("dispatched", lbl, "Emergency SMS and voice call dispatched", true, true);
  show("Alert", "sent"); Serial.println("Alert complete.\n");
  delay(2000);
}

// ---------- component tests ----------
void testScan() {
  Serial.println("I2C scan:");
  int n = 0;
  for (uint8_t a = 1; a < 127; a++) {
    Wire.beginTransmission(a);
    if (Wire.endTransmission() == 0) { Serial.printf("  found 0x%02X\n", a); n++; }
  }
  if (!n) Serial.println("  nothing found - check SDA/SCL/power");
  else Serial.println("  (expect 0x3C OLED, 0x53 ADXL, 0x68 MPU)");
}
void testMPU() {
  uint8_t id = 0; rN(MPU, 0x75, &id, 1);
  Serial.printf("MPU WHO_AM_I = 0x%02X (0x70 clone is fine). Streaming 5 s...\n", id);
  unsigned long t = millis();
  while (millis() - t < 5000) {
    float a, g, ang, az; readSample(a, g, ang, az);
    Serial.printf("  gyro %.0f dps | accel %.2f g | tilt %.0f\n", g, a, ang);
    delay(300);
  }
}
void testADXL() {
  uint8_t id = 0; rN(ADXL, 0x00, &id, 1);
  Serial.printf("ADXL DEVID = 0x%02X (expect 0xE5). Streaming 5 s...\n", id);
  unsigned long t = millis();
  while (millis() - t < 5000) {
    float a, g, ang, az; readSample(a, g, ang, az);
    Serial.printf("  accel total %.2f g | tilt %.0f\n", a, ang);
    delay(300);
  }
}
void testBuzzer() {
  Serial.println("Beeping 3 times...");
  for (int i = 0; i < 3; i++) { digitalWrite(BUZZER, HIGH); delay(300); digitalWrite(BUZZER, LOW); delay(300); }
  Serial.println("Done.");
}
void testButton() {
  Serial.println("Press the button. Reading 5 s...");
  unsigned long t = millis();
  while (millis() - t < 5000) {
    Serial.println(digitalRead(BUTTON) == LOW ? "  PRESSED" : "  released");
    delay(250);
  }
}
void testGPS() {
  Serial.println("GPS status (needs open sky). Checking 8 s...");
  unsigned long t = millis();
  while (millis() - t < 8000) {
    while (gpsSerial.available()) gps.encode(gpsSerial.read());
    delay(1000);
    Serial.printf("  sats %d | ", gps.satellites.isValid() ? gps.satellites.value() : 0);
    if (gps.location.isValid())
      Serial.printf("FIX %.6f, %.6f (age %lus)\n", gps.location.lat(), gps.location.lng(), gps.location.age()/1000UL);
    else Serial.println("no fix yet");
  }
}
void testSIM() {
  simCmd("AT"); simCmd("AT+CSQ"); simCmd("AT+CREG?"); simCmd("AT+COPS?");
  Serial.println("(signal 10+ good; CREG 0,1 or 0,5 = registered)");
}

// ---------- rolling window + classify ----------
float rA[WIN], rG[WIN], rAng[WIN], rAz[WIN];
int head = 0, filled = 0;
void pushSample(float a, float g, float ang, float az) {
  rA[head] = a; rG[head] = g; rAng[head] = ang; rAz[head] = az;
  head = (head + 1) % WIN; if (filled < WIN) filled++;
}
void classifyWindow() {
  static float a[WIN], g[WIN], ang[WIN], az[WIN];
  for (int i = 0; i < WIN; i++) { int k = (head + i) % WIN; a[i]=rA[k]; g[i]=rG[k]; ang[i]=rAng[k]; az[i]=rAz[k]; }
  float f[NF], p[NC];
  unsigned long t0 = micros();
  sentivo_features(a, g, ang, az, f); sentivo_predict(f, p);
  unsigned long us = micros() - t0;
  lastProbs[0] = p[0]; lastProbs[1] = p[1]; lastProbs[2] = p[2]; lastComputeUs = us;

  float pCrash = p[1] + p[2];
  int best = 0; for (int j = 1; j < NC; j++) if (p[j] > p[best]) best = j;
  const char* names[3] = {"NORMAL", "FALL", "IMPACT"};
  Serial.printf("\n[window] peak %.1f g | peak spin %.0f dps | tilt change %.0f deg\n", f[0], f[4], f[10]);
  Serial.printf("[model ] normal %.0f%%  fall %.0f%%  impact %.0f%%  | crash prob %.0f%%  (compute %lu us)\n",
                p[0]*100, p[1]*100, p[2]*100, pCrash*100, us);
  if (pCrash >= CRASH_PROB) {
    const char* kind = (p[2] > p[1]) ? "impact" : "fall";
    Serial.printf("[result] CRASH detected (%s)\n", kind);
    show("CRASH", kind);
    if (ALERT_ENABLED) handleCrash(kind);
    else {
      pushAlert(strcmp(kind, "impact") == 0 ? "crash" : "fall",
                strcmp(kind, "impact") == 0 ? "i" : "f",
                "Test mode detection (no SMS/call)", false, false);
      Serial.println("[result] test mode: no alert (type 'alert on' to go live)");
      for (int i=0;i<3;i++){digitalWrite(BUZZER,HIGH);delay(120);digitalWrite(BUZZER,LOW);delay(120);}
    }
  } else {
    Serial.printf("[result] %s - no alert\n", names[best]);
    show("NORMAL", "no alert");
    pushTelemetry("n", "Trigger evaluated normal", false, false);
  }
}

// ---------- detection mode ----------
bool detecting = false;
unsigned long nextTickUs = 0; bool tickInit = false;
enum DState { D_IDLE, D_COLLECT, D_HOLD };
DState dstate = D_IDLE;
unsigned long dUntil = 0;

void startDetect() {
  detecting = true; filled = 0; head = 0; tickInit = false; dstate = D_IDLE;
  Serial.printf("\n=== DETECTION ON. alert=%s. Warming 3 s window... (type 'stop' to exit) ===\n",
                ALERT_ENABLED ? "LIVE" : "test");
  show("DETECT", ALERT_ENABLED ? "live" : "test");
}
void runDetect() {
  while (gpsSerial.available()) gps.encode(gpsSerial.read());
  unsigned long nowUs = micros();
  if (!tickInit) { nextTickUs = nowUs; tickInit = true; }
  if ((long)(nowUs - nextTickUs) < 0) return;
  nextTickUs += 20000;
  if ((long)(nowUs - nextTickUs) > 100000) nextTickUs = nowUs + 20000;
  float a, g, ang, az;
  if (!readSample(a, g, ang, az)) return;
  pushSample(a, g, ang, az);
  if (filled < WIN) return;
  static bool ready = false;
  if (!ready) { ready = true; Serial.println("Monitoring."); show("DETECT", "ready"); }
  unsigned long nowMs = millis();
  switch (dstate) {
    case D_IDLE:
      if (a > TRIG_G || g > TRIG_DPS) {
        Serial.printf("\nTrigger: %.1f g, %.0f dps\n", a, g);
        dstate = D_COLLECT; dUntil = nowMs + 1500;
      } else if (nowMs - lastTelemetryMs >= TELEMETRY_INTERVAL_MS) {
        lastTelemetryMs = nowMs;
        pushTelemetry("n", "Monitoring - All Normal", false, false);
        tickInit = false; // re-anchor 50 Hz schedule after HTTP roundtrip
      }
      break;
    case D_COLLECT:
      if ((long)(nowMs - dUntil) >= 0) {
        classifyWindow(); filled = 0; head = 0; ready = false; tickInit = false;
        dstate = D_HOLD; dUntil = millis() + 1500;
      }
      break;
    case D_HOLD:
      if ((long)(nowMs - dUntil) >= 0) dstate = D_IDLE;
      break;
  }
}

// ---------- self test (power-on) ----------
String simQuery(const char* cmd, int ms) {
  while (sim.available()) sim.read();
  sim.println(cmd);
  String r; unsigned long t = millis();
  while (millis() - t < (unsigned long)ms) { while (sim.available()) r += (char)sim.read(); }
  Serial.print(">> "); Serial.print(cmd); Serial.print("  "); Serial.println(r);
  return r;
}

void selfTest() {
  Serial.println("\n=== SELF-TEST (power-on) ===");
  show("Self-test", "...");
  rN(ADXL, 0x00, &adxlId, 1); okADXL = (adxlId == 0xE5);
  rN(MPU, 0x75, &mpuId, 1);   okMPU  = (mpuId != 0x00 && mpuId != 0xFF);
  float a,g,ang,az; readSample(a,g,ang,az);
  okBtn = (digitalRead(BUTTON) == HIGH);
  unsigned long t = millis(); gpsChars = 0;
  while (millis() - t < 5000) { while (gpsSerial.available()) { gps.encode(gpsSerial.read()); gpsChars++; } }
  okGPS = (gpsChars > 50);
  okSIM = (simQuery("AT", 1500).indexOf("OK") >= 0);
  if (okSIM) {
    String creg = simQuery("AT+CREG?", 1500);
    simReg = (creg.indexOf(",1") >= 0 || creg.indexOf(",5") >= 0);
    String csq = simQuery("AT+CSQ", 1500);
    int p = csq.indexOf("+CSQ:"); if (p >= 0) simCSQ = atoi(csq.c_str() + p + 6);
  }
  Serial.printf("ADXL345 : %s (id 0x%02X)\n", okADXL?"OK":"FAIL", adxlId);
  Serial.printf("MPU6050 : %s (id 0x%02X)\n", okMPU?"OK":"FAIL", mpuId);
  Serial.printf("Button  : %s\n", okBtn?"OK":"check (reads LOW at rest)");
  Serial.printf("GPS     : %s (%ld chars, fix %s)\n", okGPS?"OK":"FAIL", gpsChars, gps.location.isValid()?"yes":"acquiring");
  Serial.printf("SIM800L : %s%s (signal %d)\n", okSIM?"OK":"FAIL", (okSIM&&!simReg)?", NOT registered":"", simCSQ);
  digitalWrite(BUZZER, HIGH); delay(150); digitalWrite(BUZZER, LOW);
}

void sendStatus() {
  String fails = "";
  if (!okADXL) fails += "ACCEL, ";
  if (!okMPU)  fails += "GYRO, ";
  if (!okGPS)  fails += "GPS, ";
  if (okSIM && !simReg) fails += "NETWORK, ";
  if (!okBtn)  fails += "CANCEL-BTN, ";
  bool sensorsOK = okADXL && okMPU;

  if (!okSIM || !simReg) {
    Serial.println("SIM unusable -> cannot send status SMS. Local SOS buzzer.");
    show("SIM FAIL", "check sim");
    pushAlert("startup", "n", "SIM unavailable - local buzzer SOS only", false, false);
    for (int i=0;i<5;i++){ digitalWrite(BUZZER,HIGH); delay(120); digitalWrite(BUZZER,LOW); delay(120); }
    return;
  }
  if (fails.length() == 0) {
    Serial.println("Self-test: all systems OK.");
    show("All OK", "armed");
    if (SEND_OK_SMS) sendSMS("SENTIVO self-test: all systems OK. Device armed.");
    pushAlert("startup", "n", "Self-test OK - System Armed", SEND_OK_SMS, false);
    return;
  }
  fails = fails.substring(0, fails.length() - 2);
  String msg;
  if (!sensorsOK) { msg = "SENTIVO ALERT: " + fails + " not working. Crash detection may be OFFLINE."; show("CRITICAL", "sms sent"); }
  else            { msg = "SENTIVO warning: " + fails + " not working. Running in reduced mode."; show("Reduced", "sms sent"); }
  Serial.println("Status SMS: " + msg);
  sendSMS(msg);
  pushAlert("startup", "n", msg.c_str(), true, false);
}

void menu() {
  Serial.println("\n--- SENTIVO menu ---");
  Serial.println("scan mpu adxl buzz btn gps sim sms call detect | alert on/off | help");
}

// ---------- setup ----------
void setup() {
  Serial.begin(115200); delay(800);
  pinMode(BUZZER, OUTPUT); digitalWrite(BUZZER, LOW);
  pinMode(BUTTON, INPUT_PULLUP);
  Wire.begin(SDA_PIN, SCL_PIN); Wire.setClock(100000);
  w8(ADXL, 0x2C, 0x0A); w8(ADXL, 0x31, 0x0B); w8(ADXL, 0x2D, 0x08);
  w8(MPU, 0x6B, 0x00);  w8(MPU, 0x1B, 0x18);
  if (USE_OLED) { haveOLED = display.begin(SSD1306_SWITCHCAPVCC, 0x3C);
    if (!haveOLED) Serial.println("OLED not found (continuing)."); }
  gpsSerial.begin(9600, SERIAL_8N1, GPS_RX, GPS_TX);
  sim.begin(9600, SERIAL_8N1, SIM_RX, SIM_TX);
  delay(1500);
  Serial.println("=== SENTIVO starting (automatic mode + IoT dashboard) ===");
  sentivoNetInit();    // connect Wi-Fi (optional fallback to offline SMS/call)
  selfTest();          // check every component
  sendStatus();        // SOS/status SMS + startup alert to dashboard
  menu();
  startDetect();       // arm crash detection automatically
}

// ---------- loop ----------
void loop() {
  if (detecting) {
    runDetect();
    if (Serial.available()) {
      String c = Serial.readStringUntil('\n'); c.trim();
      if (c.equalsIgnoreCase("stop")) { detecting = false; digitalWrite(BUZZER, LOW);
        Serial.println("=== DETECTION OFF ==="); menu(); }
    }
    return;
  }
  if (!Serial.available()) return;
  String c = Serial.readStringUntil('\n'); c.trim();
  if (c.length() == 0) return;
  if      (c.equalsIgnoreCase("scan")) testScan();
  else if (c.equalsIgnoreCase("mpu"))  testMPU();
  else if (c.equalsIgnoreCase("adxl")) testADXL();
  else if (c.equalsIgnoreCase("buzz")) testBuzzer();
  else if (c.equalsIgnoreCase("btn"))  testButton();
  else if (c.equalsIgnoreCase("gps"))  testGPS();
  else if (c.equalsIgnoreCase("sim"))  testSIM();
  else if (c.equalsIgnoreCase("sms"))  sendSMS("Sentivo test SMS");
  else if (c.equalsIgnoreCase("call")) makeCall();
  else if (c.equalsIgnoreCase("hang")) simCmd("ATH");
  else if (c.equalsIgnoreCase("detect")) startDetect();
  else if (c.equalsIgnoreCase("test"))   { selfTest(); }
  else if (c.equalsIgnoreCase("status")) { sendStatus(); }
  else if (c.equalsIgnoreCase("alert on"))  { ALERT_ENABLED = true;  Serial.println("ALERT = LIVE (SMS + call will be sent)"); }
  else if (c.equalsIgnoreCase("alert off")) { ALERT_ENABLED = false; Serial.println("ALERT = test (no SMS/call)"); }
  else if (c.equalsIgnoreCase("help")) menu();
  else simCmd(c.c_str());
}

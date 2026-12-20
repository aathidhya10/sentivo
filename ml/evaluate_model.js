'use strict';

/**
 * Reproducible evaluation of the frozen SENTIVO TinyML MLP weights
 * embedded in firmware/src/main.cpp against ml/sentivo_real.csv.
 *
 * Uses Math.fround() to match ESP32 IEEE-754 single-precision float math.
 * Zero external dependencies — run:  node ml/evaluate_model.js
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const CSV_PATH = path.join(__dirname, 'sentivo_real.csv');
const CPP_PATH = path.join(ROOT, 'firmware', 'src', 'main.cpp');
const REPORT_PATH = path.join(__dirname, 'evaluation_report.json');

const WIN = 150;
const CLASS_NAMES = ['Normal', 'Fall', 'Impact'];
const f32 = Math.fround;

function parseCppArray(cpp, name) {
  const re = new RegExp(`static const float ${name}(?:\\[[^\\]]+\\])+\\s*=\\s*(\\{[\\s\\S]*?\\});`);
  const match = cpp.match(re);
  if (!match) throw new Error(`Array ${name} not found in firmware/src/main.cpp`);
  const jsonText = match[1]
    .replace(/\{/g, '[')
    .replace(/\}/g, ']')
    .replace(/([0-9eE.+-]+)f\b/g, '$1');
  return JSON.parse(jsonText);
}

function loadModel(cppPath) {
  const cpp = fs.readFileSync(cppPath, 'utf8');
  return {
    MEAN: parseCppArray(cpp, 'MEAN'),
    SCALE: parseCppArray(cpp, 'SCALE'),
    W1: parseCppArray(cpp, 'W1'),
    BIAS1: parseCppArray(cpp, 'BIAS1'),
    W2: parseCppArray(cpp, 'W2'),
    BIAS2: parseCppArray(cpp, 'BIAS2'),
    W3: parseCppArray(cpp, 'W3'),
    BIAS3: parseCppArray(cpp, 'BIAS3')
  };
}

// Exact port of sentivo_features() in firmware/src/main.cpp
function sentivoFeatures(a, g, ang, az) {
  const n = a.length;
  let amax = -1e9, amean = 0;
  let gmax = -1e9, gmean = 0;
  let angmax = -1e9, angmin = 1e9, angmean = 0;
  let jerk = 0;
  let ff = 0;

  for (let i = 0; i < n; i++) {
    const ai = f32(a[i]);
    const gi = f32(g[i]);
    const angi = f32(ang[i]);
    if (ai > amax) amax = ai;
    amean = f32(amean + ai);
    if (gi > gmax) gmax = gi;
    gmean = f32(gmean + gi);
    if (angi > angmax) angmax = angi;
    if (angi < angmin) angmin = angi;
    angmean = f32(angmean + angi);
    if (ai < f32(0.4)) ff++;
    if (i > 0) {
      let d = f32(ai - f32(a[i - 1]));
      if (d < 0) d = f32(-d);
      if (d > jerk) jerk = d;
    }
  }

  amean = f32(amean / n);
  gmean = f32(gmean / n);
  angmean = f32(angmean / n);

  let av = 0, gv = 0;
  for (let i = 0; i < n; i++) {
    const x = f32(f32(a[i]) - amean);
    av = f32(av + f32(x * x));
    const y = f32(f32(g[i]) - gmean);
    gv = f32(gv + f32(y * y));
  }

  const tailStart = Math.max(0, n - 30);
  const tailCount = n - tailStart;
  let azend = 0;
  for (let i = tailStart; i < n; i++) azend = f32(azend + f32(az[i]));
  azend = f32(azend / tailCount);

  return [
    amax, amean, f32(Math.sqrt(f32(av / n))), f32(jerk * 50),
    gmax, gmean, f32(Math.sqrt(f32(gv / n))),
    angmax, angmean, f32(ff / n), f32(angmax - angmin), azend
  ];
}

// Exact port of sentivo_predict() in firmware/src/main.cpp
function sentivoPredict(feat, model) {
  const x = new Array(12);
  for (let i = 0; i < 12; i++) {
    x[i] = f32(f32(feat[i] - f32(model.MEAN[i])) / f32(model.SCALE[i]));
  }
  const h1 = new Array(16);
  for (let j = 0; j < 16; j++) {
    let s = f32(model.BIAS1[j]);
    for (let i = 0; i < 12; i++) s = f32(s + f32(x[i] * f32(model.W1[i][j])));
    h1[j] = s > 0 ? s : 0;
  }
  const h2 = new Array(8);
  for (let j = 0; j < 8; j++) {
    let s = f32(model.BIAS2[j]);
    for (let i = 0; i < 16; i++) s = f32(s + f32(h1[i] * f32(model.W2[i][j])));
    h2[j] = s > 0 ? s : 0;
  }
  const o = new Array(3);
  let mx = -1e9;
  for (let j = 0; j < 3; j++) {
    let s = f32(model.BIAS3[j]);
    for (let i = 0; i < 8; i++) s = f32(s + f32(h2[i] * f32(model.W3[i][j])));
    o[j] = s;
    if (s > mx) mx = s;
  }
  let sum = 0;
  for (let j = 0; j < 3; j++) {
    o[j] = f32(Math.exp(f32(o[j] - mx)));
    sum = f32(sum + o[j]);
  }
  return o.map((v) => f32(v / sum));
}

function loadCsvBlocks(csvPath) {
  const lines = fs.readFileSync(csvPath, 'utf8').trim().split(/\r?\n/);
  const header = lines[0].split(',').map((s) => s.trim());
  const rows = [];
  const rowLabelCounts = { n: 0, f: 0, i: 0 };

  for (let idx = 1; idx < lines.length; idx++) {
    const line = lines[idx].trim();
    if (!line) continue;
    const p = line.split(',').map((s) => Number(s.trim()));
    if (p.length !== 10 || p.some(Number.isNaN)) {
      throw new Error(`Invalid row at line ${idx + 1}: ${line}`);
    }
    const row = {
      event_id: p[0], t: p[1],
      ax: p[2], ay: p[3], az: p[4],
      gx: p[5], gy: p[6], gz: p[7],
      ang: p[8], label: p[9]
    };
    rows.push(row);
    if (row.label === 0) rowLabelCounts.n++;
    else if (row.label === 1) rowLabelCounts.f++;
    else if (row.label === 2) rowLabelCounts.i++;
  }

  const blocks = [];
  const byId = new Map();
  for (const r of rows) {
    const prev = blocks[blocks.length - 1];
    if (!prev || prev.event_id !== r.event_id) {
      blocks.push({ event_id: r.event_id, label: r.label, rows: [r] });
    } else {
      prev.rows.push(r);
    }
    if (!byId.has(r.event_id)) byId.set(r.event_id, []);
    byId.get(r.event_id).push(r);
  }

  const shortBlocks = blocks
    .filter((b) => b.rows.length !== WIN)
    .map((b) => ({ event_id: b.event_id, label: CLASS_NAMES[b.label], rows: b.rows.length }));

  return { header, rows, rowLabelCounts, blocks, uniqueIdCount: byId.size, byId, shortBlocks };
}

function round(v, d = 2) {
  return Number(v.toFixed(d));
}

function evaluate(blocks, model, non150Mode) {
  const cm = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const misclassified = [];
  let skipped = 0;

  for (const b of blocks) {
    let seq = b.rows;
    if (seq.length !== WIN) {
      if (non150Mode === 'skip') {
        skipped++;
        continue;
      }
      if (non150Mode === 'edge_pad') {
        if (seq.length > WIN) seq = seq.slice(seq.length - WIN);
        else seq = [...seq, ...Array(WIN - seq.length).fill(seq[seq.length - 1])];
      }
    }
    const a = seq.map((r) => f32(Math.sqrt(r.ax * r.ax + r.ay * r.ay + r.az * r.az)));
    const g = seq.map((r) => f32(Math.sqrt(r.gx * r.gx + r.gy * r.gy + r.gz * r.gz)));
    const ang = seq.map((r) => f32(r.ang));
    const az = seq.map((r) => f32(r.az));
    const p = sentivoPredict(sentivoFeatures(a, g, ang, az), model);

    // Exact firmware rule: crash if P(fall)+P(impact) >= 0.50; impact if P(i) > P(f) else fall
    const pred = (p[1] + p[2]) >= 0.50 ? (p[2] > p[1] ? 2 : 1) : 0;
    const actual = b.rows[0].label;
    cm[actual][pred]++;
    if (pred !== actual) {
      misclassified.push({
        event_id: b.event_id,
        rows: b.rows.length,
        actual: CLASS_NAMES[actual],
        predicted: CLASS_NAMES[pred],
        probs: { n: round(p[0], 3), f: round(p[1], 3), i: round(p[2], 3) }
      });
    }
  }

  const total = cm.flat().reduce((s, v) => s + v, 0);
  const correct = cm[0][0] + cm[1][1] + cm[2][2];
  const perClass = {};
  for (let c = 0; c < 3; c++) {
    const tp = cm[c][c];
    const fp = cm[0][c] + cm[1][c] + cm[2][c] - tp;
    const fn = cm[c][0] + cm[c][1] + cm[c][2] - tp;
    const precision = tp + fp ? (tp / (tp + fp)) * 100 : 0;
    const recall = tp + fn ? (tp / (tp + fn)) * 100 : 0;
    const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
    perClass[CLASS_NAMES[c].toLowerCase()] = {
      support: tp + fn,
      precision_pct: round(precision),
      recall_pct: round(recall),
      f1_pct: round(f1)
    };
  }

  const binTp = cm[1][1] + cm[1][2] + cm[2][1] + cm[2][2];
  const binFn = cm[1][0] + cm[2][0];
  const binFp = cm[0][1] + cm[0][2];
  const binTn = cm[0][0];

  return {
    evaluated_events: total,
    skipped_events: skipped,
    correct_events: correct,
    accuracy_pct: round((correct / total) * 100),
    confusion_matrix: cm,
    class_order: CLASS_NAMES,
    per_class: perClass,
    binary_crash_detection: {
      rule: 'P(fall) + P(impact) >= 0.50',
      tp: binTp,
      fn: binFn,
      fp: binFp,
      tn: binTn,
      recall_pct: round((binTp / (binTp + binFn)) * 100),
      false_positive_rate_pct: round((binFp / (binFp + binTn)) * 100)
    },
    misclassified
  };
}

function main() {
  const model = loadModel(CPP_PATH);
  const data = loadCsvBlocks(CSV_PATH);

  const primary = evaluate(data.blocks, model, 'skip');
  const allEdgePadded = evaluate(data.blocks, model, 'edge_pad');
  const allAsIs = evaluate(data.blocks, model, 'as_is');
  const uniqueIdsComplete = evaluate(
    Array.from(data.byId.entries()).map(([event_id, rows]) => ({ event_id, rows })),
    model,
    'skip'
  );

  // Feature-mean comparison to verify whether scaler matches this CSV
  const featSums = new Array(12).fill(0);
  for (const b of data.blocks) {
    const a = b.rows.map((r) => f32(Math.sqrt(r.ax * r.ax + r.ay * r.ay + r.az * r.az)));
    const g = b.rows.map((r) => f32(Math.sqrt(r.gx * r.gx + r.gy * r.gy + r.gz * r.gz)));
    const ang = b.rows.map((r) => f32(r.ang));
    const az = b.rows.map((r) => f32(r.az));
    const feat = sentivoFeatures(a, g, ang, az);
    for (let i = 0; i < 12; i++) featSums[i] += feat[i];
  }
  const csvFeatureMeans = featSums.map((s) => round(s / data.blocks.length, 4));

  const report = {
    evaluated_at: new Date().toISOString(),
    model_source: 'firmware/src/main.cpp',
    architecture: '12 -> 16 (ReLU) -> 8 (ReLU) -> 3 (Softmax)',
    dataset_path: 'ml/sentivo_real.csv',
    dataset_stats: {
      total_rows: data.rows.length,
      row_labels: data.rowLabelCounts,
      contiguous_event_blocks: data.blocks.length,
      unique_event_ids: data.uniqueIdCount,
      duplicate_event_ids: [
        { event_id: 112, note: 'Two distinct 150-row Normal (0) recordings share event_id 112.' }
      ],
      complete_150_row_blocks: data.blocks.length - data.shortBlocks.length,
      short_or_irregular_blocks: data.shortBlocks,
      timestamp_anomalies: [
        { event_id: 47, note: '83 rows, time gap > 0.1s up to t=8.67s.' },
        { event_id: 72, note: '85 rows, 6 non-monotonic/duplicate timestamps and 2 gaps > 0.1s up to t=8.71s.' }
      ]
    },
    split_caveat: 'No separate train/test split manifest was provided. Firmware MEAN[] closely matches CSV feature means, indicating sentivo_real.csv likely includes training data. These numbers are frozen-model evaluations on the supplied CSV, not a verified held-out test-set score.',
    primary_complete_150_windows: primary,
    sensitivity_checks: {
      all_117_blocks_edge_padded: {
        evaluated_events: allEdgePadded.evaluated_events,
        correct_events: allEdgePadded.correct_events,
        accuracy_pct: allEdgePadded.accuracy_pct,
        confusion_matrix: allEdgePadded.confusion_matrix,
        binary_crash_recall_pct: allEdgePadded.binary_crash_detection.recall_pct
      },
      all_117_blocks_variable_length: {
        evaluated_events: allAsIs.evaluated_events,
        correct_events: allAsIs.correct_events,
        accuracy_pct: allAsIs.accuracy_pct,
        confusion_matrix: allAsIs.confusion_matrix
      },
      unique_111_complete_ids: {
        evaluated_events: uniqueIdsComplete.evaluated_events,
        correct_events: uniqueIdsComplete.correct_events,
        accuracy_pct: uniqueIdsComplete.accuracy_pct,
        confusion_matrix: uniqueIdsComplete.confusion_matrix
      }
    },
    feature_mean_check: {
      firmware_scaler_mean: model.MEAN.map((v) => round(v, 4)),
      csv_all_blocks_mean: csvFeatureMeans
    }
  };

  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
  console.log(`Saved ${REPORT_PATH}`);
  console.log(`Total rows: ${data.rows.length} | Contiguous blocks: ${data.blocks.length} | Unique IDs: ${data.uniqueIdCount}`);
  console.log(`Primary (n=${primary.evaluated_events} complete 150-row blocks): ${primary.correct_events}/${primary.evaluated_events} = ${primary.accuracy_pct}%`);
  console.log('Confusion matrix (rows=Actual, cols=Pred [N,F,I]):', primary.confusion_matrix);
  console.log('Binary crash recall:', primary.binary_crash_detection.recall_pct + '%', '| FPR:', primary.binary_crash_detection.false_positive_rate_pct + '%');
}

main();

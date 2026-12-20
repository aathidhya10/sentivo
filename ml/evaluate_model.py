"""Reproducible Python evaluator for the frozen SENTIVO TinyML MLP.

Reads the exact weights (MEAN, SCALE, W1, BIAS1, W2, BIAS2, W3, BIAS3)
from firmware/src/main.cpp and evaluates them against ml/sentivo_real.csv.

Usage:
    python ml/evaluate_model.py
"""

from __future__ import annotations

import csv
import json
import math
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CSV_PATH = Path(__file__).resolve().parent / "sentivo_real.csv"
CPP_PATH = ROOT / "firmware" / "src" / "main.cpp"
OUT_JSON = Path(__file__).resolve().parent / "evaluation_report_py.json"

WIN = 150
CLASS_NAMES = ["Normal", "Fall", "Impact"]


def parse_cpp_array(cpp_text: str, name: str):
    pattern = rf"static const float {name}(?:\[[^\]]+\])+\s*=\s*(\{{[\s\S]*?\}});"
    match = re.search(pattern, cpp_text)
    if not match:
        raise ValueError(f"Could not find {name} in {CPP_PATH}")
    raw = match.group(1)
    raw = raw.replace("{", "[").replace("}", "]")
    raw = re.sub(r"([0-9eE.+-]+)f\b", r"\1", raw)
    return json.loads(raw)


def load_model():
    cpp = CPP_PATH.read_text(encoding="utf-8")
    return {k: parse_cpp_array(cpp, k) for k in ("MEAN", "SCALE", "W1", "BIAS1", "W2", "BIAS2", "W3", "BIAS3")}


def sentivo_features(a, g, ang, az):
    n = len(a)
    amax = max(a)
    amean = sum(a) / n
    gmax = max(g)
    gmean = sum(g) / n
    angmax = max(ang)
    angmin = min(ang)
    angmean = sum(ang) / n
    ff = sum(1 for v in a if v < 0.4)
    jerk = max((abs(a[i] - a[i - 1]) for i in range(1, n)), default=0.0)
    av = sum((v - amean) ** 2 for v in a) / n
    gv = sum((v - gmean) ** 2 for v in g) / n
    tail = az[max(0, n - 30) :]
    azend = sum(tail) / len(tail)
    return [
        amax, amean, math.sqrt(av), jerk * 50.0,
        gmax, gmean, math.sqrt(gv),
        angmax, angmean, ff / n, angmax - angmin, azend,
    ]


def sentivo_predict(feat, m):
    x = [(feat[i] - m["MEAN"][i]) / m["SCALE"][i] for i in range(12)]
    h1 = [max(0.0, m["BIAS1"][j] + sum(x[i] * m["W1"][i][j] for i in range(12))) for j in range(16)]
    h2 = [max(0.0, m["BIAS2"][j] + sum(h1[i] * m["W2"][i][j] for i in range(16))) for j in range(8)]
    o = [m["BIAS3"][j] + sum(h2[i] * m["W3"][i][j] for i in range(8)) for j in range(3)]
    mx = max(o)
    exps = [math.exp(v - mx) for v in o]
    total = sum(exps)
    return [v / total for v in exps]


def load_blocks():
    blocks = []
    total_rows = 0
    with CSV_PATH.open("r", encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        for row in reader:
            total_rows += 1
            r = {
                "event_id": int(row["event_id"]),
                "ax": float(row["AccX"]),
                "ay": float(row["AccY"]),
                "az": float(row["AccZ"]),
                "gx": float(row["GyrX"]),
                "gy": float(row["GyrY"]),
                "gz": float(row["GyrZ"]),
                "ang": float(row["Angle"]),
                "label": int(row["Label"]),
            }
            if not blocks or blocks[-1]["event_id"] != r["event_id"]:
                blocks.append({"event_id": r["event_id"], "rows": [r]})
            else:
                blocks[-1]["rows"].append(r)
    return total_rows, blocks


def main():
    model = load_model()
    total_rows, blocks = load_blocks()
    cm = [[0, 0, 0] for _ in range(3)]
    skipped = 0
    for b in blocks:
        seq = b["rows"]
        if len(seq) != WIN:
            skipped += 1
            continue
        a = [math.sqrt(r["ax"] ** 2 + r["ay"] ** 2 + r["az"] ** 2) for r in seq]
        g = [math.sqrt(r["gx"] ** 2 + r["gy"] ** 2 + r["gz"] ** 2) for r in seq]
        ang = [r["ang"] for r in seq]
        az = [r["az"] for r in seq]
        p = sentivo_predict(sentivo_features(a, g, ang, az), model)
        pred = (2 if p[2] > p[1] else 1) if (p[1] + p[2]) >= 0.50 else 0
        cm[seq[0]["label"]][pred] += 1

    evaluated = sum(sum(r) for r in cm)
    correct = cm[0][0] + cm[1][1] + cm[2][2]
    report = {
        "total_rows": total_rows,
        "contiguous_blocks": len(blocks),
        "skipped_short_blocks": skipped,
        "evaluated_complete_150": evaluated,
        "correct": correct,
        "accuracy_pct": round(100.0 * correct / evaluated, 2),
        "confusion_matrix": cm,
        "class_order": CLASS_NAMES,
        "caveat": "Evaluated on supplied ml/sentivo_real.csv; not verified as held-out test set.",
    }
    OUT_JSON.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()

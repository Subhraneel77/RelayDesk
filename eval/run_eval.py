#!/usr/bin/env python3
"""Evaluate RelayDesk's production local provider on a frozen single-label set."""
from __future__ import annotations

import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import subprocess
import sys

HERE = Path(__file__).resolve().parent
LABELS = ("task", "reminder", "decision", "noise")
RAW_LABELS = ("task", "decision", "noise")


def metrics(actual, predicted, labels):
    """Macro-F1 treats each class equally, including classes with zero recall."""
    extras = sorted(set(predicted) - set(labels))
    columns = [*labels, *extras]
    matrix = {g: {p: 0 for p in columns} for g in labels}
    for gold, pred in zip(actual, predicted, strict=True):
        matrix[gold][pred] += 1
    per_class = {}
    for label in labels:
        tp = matrix[label][label]
        fp = sum(matrix[g][label] for g in labels if g != label)
        fn = sum(matrix[label].values()) - tp
        precision = tp / (tp + fp) if tp + fp else 0.0
        recall = tp / (tp + fn) if tp + fn else 0.0
        f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
        per_class[label] = dict(precision=precision, recall=recall, f1=f1, support=tp+fn)
    return {
        "accuracy": sum(a == p for a, p in zip(actual, predicted, strict=True)) / len(actual),
        "macro_f1": sum(v["f1"] for v in per_class.values()) / len(labels),
        "per_class": per_class,
        "confusion_matrix": {"rows": list(labels), "columns": columns, "counts": matrix},
    }


def print_metrics(title, result):
    print(f"\n{title}\n{'Class':<10} {'Precision':>10} {'Recall':>10} {'F1':>10} {'Support':>8}")
    for label, m in result["per_class"].items():
        print(f"{label:<10} {m['precision']:10.3f} {m['recall']:10.3f} {m['f1']:10.3f} {m['support']:8d}")
    print(f"Accuracy: {result['accuracy']:.3f} | Macro-F1: {result['macro_f1']:.3f}")
    cm = result["confusion_matrix"]
    print("\nConfusion matrix (rows = gold, columns = predictions)")
    print(f"{'':<10}" + "".join(f"{p:>12}" for p in cm["columns"]))
    for label in cm["rows"]:
        print(f"{label:<10}" + "".join(f"{cm['counts'][label][p]:12d}" for p in cm["columns"]))


def threshold(value):
    v = float(value)
    if not 0 <= v <= 1:
        raise argparse.ArgumentTypeError("threshold must be between 0 and 1")
    return v


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dataset", type=Path, default=HERE / "golden.json")
    parser.add_argument("--output", type=Path, default=HERE / "results.json")
    parser.add_argument("--min-f1", type=threshold, help="Minimum production pipeline macro-F1")
    parser.add_argument("--min-class-f1", type=threshold, help="Minimum F1 for every production class")
    parser.add_argument("--benchmark-runs", type=int, default=10)
    parser.add_argument("--node", default="node")
    args = parser.parse_args()
    if args.benchmark_runs < 1:
        parser.error("--benchmark-runs must be positive")
    data = args.dataset.read_bytes()
    rows = json.loads(data)
    if not isinstance(rows, list) or not rows:
        raise SystemExit("Dataset must be a non-empty JSON list")
    if any(not isinstance(r, dict) or set(r) != {"id", "text", "label"}
           or not isinstance(r["id"], str) or not r["id"]
           or not isinstance(r["text"], str) or not r["text"].strip()
           or r["label"] not in LABELS for r in rows):
        raise SystemExit("Invalid dataset item; expected nonempty id/text and known label")
    if len({r["id"] for r in rows}) != len(rows) or len({r["text"] for r in rows}) != len(rows):
        raise SystemExit("Duplicate dataset IDs or texts")
    if set(r["label"] for r in rows) != set(LABELS):
        raise SystemExit("Dataset must include every label")
    process = subprocess.run(
        [args.node, str(HERE / "classify.mjs")],
        input=json.dumps({"rows": rows, "benchmarkRuns": args.benchmark_runs}),
        text=True, capture_output=True, check=True, timeout=120,
    )
    response = json.loads(process.stdout)
    predictions = response["predictions"]
    if [p["id"] for p in predictions] != [r["id"] for r in rows]:
        raise SystemExit("Classifier returned mismatched prediction IDs")
    actual = [r["label"] for r in rows]
    predicted = [p["predicted"] for p in predictions]
    raw_actual = ["task" if a == "reminder" else a for a in actual]
    raw = [p["raw"] for p in predictions]
    if not set(raw) <= set(RAW_LABELS):
        raise SystemExit("Unknown raw classifier label")
    if not set(predicted) <= {*LABELS, "multiple", "task_change"}:
        raise SystemExit("Unknown production pipeline label")
    pipeline = metrics(actual, predicted, LABELS)
    raw_model = metrics(raw_actual, raw, RAW_LABELS)
    result = {
        "dataset": {"name": args.dataset.name, "sha256": hashlib.sha256(data).hexdigest(),
                    "size": len(rows), "label_counts": dict(Counter(actual))},
        "mode": "local",
        "pipeline": pipeline,
        "raw_classifier": raw_model,
        "benchmark": response["benchmark"],
        "predictions": [{**r, **p, "correct": r["label"] == p["predicted"]}
                        for r, p in zip(rows, predictions, strict=True)],
        "gate": {"min_macro_f1": args.min_f1, "min_class_f1": args.min_class_f1},
    }
    failures = []
    if args.min_f1 is not None and pipeline["macro_f1"] < args.min_f1:
        failures.append(f"Macro-F1 {pipeline['macro_f1']:.4f} < {args.min_f1}")
    if args.min_class_f1 is not None:
        failures.extend(f"{label} F1 {m['f1']:.4f} < {args.min_class_f1}"
                        for label, m in pipeline["per_class"].items()
                        if m["f1"] < args.min_class_f1)
    result["gate"].update(passed=not failures, failures=failures)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    print(f"Evaluated {len(rows)} frozen messages; production local mode.")
    print_metrics("Production pipeline (four outcomes)", pipeline)
    print_metrics("Raw learned classifier (reminders collapsed to task)", raw_model)
    b = result["benchmark"]
    print(f"\nWarmed local provider: {b['samples']} calls; p50 {b['p50_ms']:.4f} ms; p95 {b['p95_ms']:.4f} ms.")
    print(f"Results: {args.output}")
    if failures:
        print("Regression gate FAILED: " + "; ".join(failures), file=sys.stderr)
        return 1
    print("Regression gate passed." if args.min_f1 is not None or args.min_class_f1 is not None else "No regression threshold requested.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

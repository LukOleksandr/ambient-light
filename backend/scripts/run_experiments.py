"""Experimental harness for the coursework's research section.

Runs real, measured comparisons (never fabricated) of:
  - the three color algorithms (average / median / weighted_average)
  - processing time vs. LED/zone count (40, 60, 80, 120 - controlled
    scenarios, independent of the physically installed LED count)
  - DDP packet build + loopback send timing

Usage (from backend/):
    python scripts/run_experiments.py --out results.csv
"""
from __future__ import annotations

import argparse
import csv
import socket
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import numpy as np

from app.color_analysis import ColorAlgorithm, analyze_frame
from app.ddp_client import DdpClient
from app.led_mapping import Side, Zone

LED_COUNTS = (40, 60, 80, 120)
ALGORITHMS = (ColorAlgorithm.AVERAGE, ColorAlgorithm.MEDIAN, ColorAlgorithm.WEIGHTED_AVERAGE)
REPEATS = 30


def make_zones(count: int) -> list[Zone]:
    return [Zone(side=Side.TOP, position_on_side=i, count_on_side=count, led_index=i) for i in range(count)]


def measure_analysis(frame: np.ndarray, zones: list[Zone], algorithm: ColorAlgorithm) -> float:
    start = time.perf_counter()
    analyze_frame(frame, zones, algorithm=algorithm)
    return (time.perf_counter() - start) * 1000


def measure_ddp_roundtrip(led_count: int) -> float:
    listener = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    listener.bind(("127.0.0.1", 0))
    port = listener.getsockname()[1]
    listener.settimeout(1.0)
    client = DdpClient("127.0.0.1", port)

    colors = [(255, 128, 0)] * led_count
    start = time.perf_counter()
    client.send_colors(colors)
    listener.recvfrom(4096)
    elapsed = (time.perf_counter() - start) * 1000

    listener.close()
    client.close()
    return elapsed


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", default="experiment_results.csv")
    args = parser.parse_args()

    rng = np.random.default_rng(1234)
    frame = rng.integers(0, 255, size=(1080, 1920, 3), dtype=np.uint8)

    rows = []
    for led_count in LED_COUNTS:
        zones = make_zones(led_count)
        for algorithm in ALGORITHMS:
            for _ in range(REPEATS):
                analysis_ms = measure_analysis(frame, zones, algorithm)
                rows.append(
                    {
                        "led_count": led_count,
                        "algorithm": algorithm.value,
                        "metric": "analysis_ms",
                        "value": analysis_ms,
                    }
                )
        for _ in range(REPEATS):
            ddp_ms = measure_ddp_roundtrip(led_count)
            rows.append({"led_count": led_count, "algorithm": "n/a", "metric": "ddp_roundtrip_ms", "value": ddp_ms})

    out_path = Path(args.out)
    with out_path.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=["led_count", "algorithm", "metric", "value"])
        writer.writeheader()
        writer.writerows(rows)

    print(f"Wrote {len(rows)} measurements to {out_path.resolve()}")
    print("\nSummary (mean ms per led_count/algorithm/metric):")
    by_key: dict[tuple, list[float]] = {}
    for row in rows:
        key = (row["led_count"], row["algorithm"], row["metric"])
        by_key.setdefault(key, []).append(row["value"])
    for key, values in sorted(by_key.items()):
        print(f"  {key}: mean={sum(values) / len(values):.4f} ms, n={len(values)}")


if __name__ == "__main__":
    main()

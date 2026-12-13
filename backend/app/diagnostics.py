"""Performance metrics collection for the ambient loop, plus CSV export for
the experimental/research part of the coursework (comparing algorithms,
LED counts, FPS stability, etc.).
"""
from __future__ import annotations

import csv
import io
import time
from collections import deque
from dataclasses import dataclass, field


@dataclass
class FrameMetric:
    timestamp: float
    capture_ms: float
    analysis_ms: float
    processing_ms: float
    ddp_send_ms: float
    total_ms: float
    led_count: int
    algorithm: str
    cpu_percent: float | None = None
    ddp_success: bool = True


class DiagnosticsCollector:
    """Rolling-window metrics collector. Keeps the last `max_samples` frame
    metrics in memory for live diagnostics and CSV export.
    """

    def __init__(self, max_samples: int = 2000):
        self._samples: deque[FrameMetric] = deque(maxlen=max_samples)

    def record(self, metric: FrameMetric) -> None:
        self._samples.append(metric)

    @property
    def samples(self) -> list[FrameMetric]:
        return list(self._samples)

    def clear(self) -> None:
        self._samples.clear()

    def current_fps(self, window_s: float = 2.0) -> float:
        now = time.time()
        recent = [s for s in self._samples if now - s.timestamp <= window_s]
        if len(recent) < 2:
            return 0.0
        span = recent[-1].timestamp - recent[0].timestamp
        return (len(recent) - 1) / span if span > 0 else 0.0

    def average_total_ms(self, last_n: int = 100) -> float:
        samples = list(self._samples)[-last_n:]
        if not samples:
            return 0.0
        return sum(s.total_ms for s in samples) / len(samples)

    def ddp_success_rate(self, last_n: int = 200) -> float:
        samples = list(self._samples)[-last_n:]
        if not samples:
            return 1.0
        return sum(1 for s in samples if s.ddp_success) / len(samples)

    def summary(self) -> dict:
        return {
            "fps": round(self.current_fps(), 2),
            "avg_total_ms": round(self.average_total_ms(), 3),
            "ddp_success_rate": round(self.ddp_success_rate(), 4),
            "sample_count": len(self._samples),
        }

    def to_csv(self) -> str:
        buffer = io.StringIO()
        writer = csv.writer(buffer)
        writer.writerow(
            [
                "timestamp",
                "capture_ms",
                "analysis_ms",
                "processing_ms",
                "ddp_send_ms",
                "total_ms",
                "led_count",
                "algorithm",
                "cpu_percent",
                "ddp_success",
            ]
        )
        for s in self._samples:
            writer.writerow(
                [
                    s.timestamp,
                    s.capture_ms,
                    s.analysis_ms,
                    s.processing_ms,
                    s.ddp_send_ms,
                    s.total_ms,
                    s.led_count,
                    s.algorithm,
                    s.cpu_percent,
                    s.ddp_success,
                ]
            )
        return buffer.getvalue()

    def export_csv(self, path: str) -> None:
        with open(path, "w", newline="", encoding="utf-8") as f:
            f.write(self.to_csv())

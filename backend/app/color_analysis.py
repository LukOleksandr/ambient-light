"""Zonal edge-color analysis: splits the screen border into zones matching
the active LED layout and computes one RGB color per zone using one of
four selectable algorithms (average/median/weighted_average/dominant).

`dominant` is a Python port of Hyperion.ng's
`ImageToLedsMap::calculateDominantColor` (MIT licensed, see
backend/THIRD_PARTY_NOTICES.md): instead of averaging, it picks the exact
RGB value that occurs most often in the zone - closer to "the color a
human would say this area is" when one color clearly dominates a mixed
region, at the cost of being noisier on gradients than the other three.
"""
from __future__ import annotations

from enum import Enum

import numpy as np

from app.led_mapping import Side, Zone


class ColorAlgorithm(str, Enum):
    AVERAGE = "average"
    MEDIAN = "median"
    WEIGHTED_AVERAGE = "weighted_average"
    DOMINANT = "dominant"


def _edge_strip(frame: np.ndarray, side: Side, depth_fraction: float) -> np.ndarray:
    """Returns the pixel band along one edge of the frame, oriented so that
    axis 0 runs along the side (the dimension zones are sliced from).
    """
    h, w = frame.shape[:2]
    depth_h = max(1, int(h * depth_fraction))
    depth_w = max(1, int(w * depth_fraction))

    if side is Side.TOP:
        return frame[0:depth_h, :, :]
    if side is Side.BOTTOM:
        return frame[h - depth_h : h, :, :][::-1, :, :]
    if side is Side.LEFT:
        strip = frame[:, 0:depth_w, :]
        return np.transpose(strip, (1, 0, 2))
    if side is Side.RIGHT:
        strip = frame[:, w - depth_w : w, :]
        return np.transpose(strip, (1, 0, 2))[::-1, :, :]
    raise ValueError(f"Unknown side {side}")


def _slice_segment(strip: np.ndarray, position: int, count: int) -> np.ndarray:
    length = strip.shape[1]
    start = int(length * position / count)
    end = int(length * (position + 1) / count)
    end = max(end, start + 1)
    return strip[:, start:end, :]


def _average_color(segment: np.ndarray) -> tuple[int, int, int]:
    mean = segment.reshape(-1, 3).mean(axis=0)
    return tuple(int(round(c)) for c in mean)


def _median_color(segment: np.ndarray) -> tuple[int, int, int]:
    median = np.median(segment.reshape(-1, 3), axis=0)
    return tuple(int(round(c)) for c in median)


def _weighted_average_color(segment: np.ndarray) -> tuple[int, int, int]:
    """Weights pixels by their own saturation/brightness so vivid pixels
    influence the result more than dull/gray ones (closer to perceived color
    than a flat average).
    """
    pixels = segment.reshape(-1, 3).astype(np.float64)
    max_c = pixels.max(axis=1)
    min_c = pixels.min(axis=1)
    saturation = np.where(max_c > 0, (max_c - min_c) / np.maximum(max_c, 1e-6), 0.0)
    weights = (saturation + 0.05) * (max_c + 1.0)
    total_weight = weights.sum()
    if total_weight <= 0:
        return _average_color(segment)
    weighted = (pixels * weights[:, None]).sum(axis=0) / total_weight
    return tuple(int(round(c)) for c in np.clip(weighted, 0, 255))


def _dominant_color(segment: np.ndarray) -> tuple[int, int, int]:
    """Ported from Hyperion.ng's `ImageToLedsMap::calculateDominantColor`:
    the exact RGB value (not a bucketed/quantized one) that occurs most
    often in the zone wins, matching the original's exact-match histogram
    rather than an approximation.
    """
    pixels = segment.reshape(-1, 3).astype(np.int64)
    packed = (pixels[:, 0] << 16) | (pixels[:, 1] << 8) | pixels[:, 2]
    values, counts = np.unique(packed, return_counts=True)
    dominant = int(values[np.argmax(counts)])
    return ((dominant >> 16) & 0xFF, (dominant >> 8) & 0xFF, dominant & 0xFF)


_ALGORITHMS = {
    ColorAlgorithm.AVERAGE: _average_color,
    ColorAlgorithm.MEDIAN: _median_color,
    ColorAlgorithm.WEIGHTED_AVERAGE: _weighted_average_color,
    ColorAlgorithm.DOMINANT: _dominant_color,
}


def analyze_frame(
    frame: np.ndarray,
    zones: list[Zone],
    algorithm: ColorAlgorithm = ColorAlgorithm.WEIGHTED_AVERAGE,
    edge_depth_fraction: float = 0.1,
) -> list[tuple[int, int, int]]:
    """Returns one RGB tuple per zone, in the same order as `zones`."""
    compute = _ALGORITHMS[ColorAlgorithm(algorithm)]
    strips: dict[Side, np.ndarray] = {}
    colors: list[tuple[int, int, int]] = []
    for zone in zones:
        if zone.side not in strips:
            strips[zone.side] = _edge_strip(frame, zone.side, edge_depth_fraction)
        segment = _slice_segment(strips[zone.side], zone.position_on_side, zone.count_on_side)
        colors.append(compute(segment))
    return colors


def detect_black_bars(frame: np.ndarray, threshold: int = 16, max_bar_fraction: float = 0.25) -> tuple[int, int]:
    """Detects horizontal letterbox black bars (top, bottom pixel heights).
    Returns (top_bar_px, bottom_bar_px). Best-effort heuristic, not exact.
    """
    h = frame.shape[0]
    max_bar = int(h * max_bar_fraction)
    row_brightness = frame.reshape(h, -1, 3).mean(axis=(1, 2))

    top_bar = 0
    for row in row_brightness[:max_bar]:
        if row > threshold:
            break
        top_bar += 1

    bottom_bar = 0
    for row in row_brightness[::-1][:max_bar]:
        if row > threshold:
            break
        bottom_bar += 1

    return top_bar, bottom_bar

"""Color correction (gamma/saturation/brightness) and temporal smoothing
applied to the raw zone colors before they are sent to the LED strip.
"""
from __future__ import annotations

import colorsys

RGB = tuple[int, int, int]


def apply_gamma(color: RGB, gamma: float) -> RGB:
    """gamma > 1 darkens midtones, gamma < 1 brightens them (output = input**gamma)."""
    if gamma == 1.0:
        return color
    return tuple(int(round(((c / 255.0) ** gamma) * 255)) for c in color)  # type: ignore[return-value]


def apply_saturation(color: RGB, factor: float) -> RGB:
    if factor == 1.0:
        return color
    r, g, b = (c / 255.0 for c in color)
    h, l, s = colorsys.rgb_to_hls(r, g, b)
    s = max(0.0, min(1.0, s * factor))
    r2, g2, b2 = colorsys.hls_to_rgb(h, l, s)
    return (
        int(round(max(0.0, min(1.0, r2)) * 255)),
        int(round(max(0.0, min(1.0, g2)) * 255)),
        int(round(max(0.0, min(1.0, b2)) * 255)),
    )


def apply_brightness(color: RGB, factor: float) -> RGB:
    if factor == 1.0:
        return color
    return tuple(max(0, min(255, int(round(c * factor)))) for c in color)  # type: ignore[return-value]


def correct_color(color: RGB, *, gamma: float = 1.0, saturation: float = 1.0, brightness: float = 1.0) -> RGB:
    color = apply_gamma(color, gamma)
    color = apply_saturation(color, saturation)
    color = apply_brightness(color, brightness)
    return color


def correct_colors(colors: list[RGB], *, gamma: float = 1.0, saturation: float = 1.0, brightness: float = 1.0) -> list[RGB]:
    return [correct_color(c, gamma=gamma, saturation=saturation, brightness=brightness) for c in colors]


class TemporalSmoother:
    """Exponential moving average smoothing per LED to avoid flicker.

    smoothing=0 passes raw colors through unchanged; smoothing close to 1
    makes the output change very slowly.
    """

    def __init__(self, smoothing: float = 0.35):
        self.smoothing = max(0.0, min(0.99, smoothing))
        self._previous: list[RGB] | None = None

    def reset(self) -> None:
        self._previous = None

    def apply(self, colors: list[RGB]) -> list[RGB]:
        if self._previous is None or len(self._previous) != len(colors):
            self._previous = list(colors)
            return list(colors)

        alpha = 1.0 - self.smoothing
        smoothed: list[RGB] = []
        for prev, cur in zip(self._previous, colors):
            smoothed.append(
                tuple(int(round(p * (1 - alpha) + c * alpha)) for p, c in zip(prev, cur))  # type: ignore[arg-type]
            )
        self._previous = smoothed
        return smoothed

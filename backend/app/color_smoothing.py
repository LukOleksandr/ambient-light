"""Python port of Hyperion.ng's temporal color smoothing.

Ported from `libsrc/hyperion/LinearColorSmoothing.cpp` /
`include/hyperion/LinearColorSmoothing.h` in the Hyperion Project's
hyperion.ng repository (https://github.com/hyperion-project/hyperion.ng),
MIT licensed, Copyright (c) 2014-2026 Hyperion Project. See
`backend/THIRD_PARTY_NOTICES.md` for the full license text.

Reproduces both of Hyperion's smoothing modes and runs its own output
loop at `update_frequency_hz`, decoupled from however fast new target
colors arrive (screen capture, in this project) - exactly like Hyperion
decouples its LinearColorSmoothing stage from the grabber feeding it.
This decoupling is what produces the smooth, continuous animation: the
capture loop only ever *sets a target*, while this class is what actually
animates toward it, frame after frame, on its own clock.

- "linear": eases the previous color to the target color over `time_ms`,
  advancing each channel by at least 1 step per output tick so the
  transition always completes on time (`_perform_linear`, ported from
  `LinearColorSmoothing::performLinear`).
- "decay": keeps a short history of recently received target frames and
  reconstructs each output frame as a decay-weighted moving average over
  them (`_perform_decay` / `_interpolate_frame`, ported from
  `performDecay`/`interpolateFrame`). `decay == 1.0` is a linear-in-time
  weighting; raising it skews weight toward more recent frames. Optional
  temporal dithering (`_assemble_and_dither_frame`) diffuses the 8-bit
  rounding error across subsequent frames instead of just truncating it,
  exactly as `assembleAndDitherFrame` does.
"""
from __future__ import annotations

import math
import threading
import time
from collections import deque
from typing import Callable

from app.settings_manager import SmoothingSettings

RGB = tuple[int, int, int]


def _micros() -> int:
    return int(time.perf_counter() * 1_000_000)


def _clamp_round(x: float) -> int:
    return max(0, min(255, round(x)))


class _RememberedFrame:
    __slots__ = ("time_us", "colors")

    def __init__(self, time_us: int, colors: list[RGB]):
        self.time_us = time_us
        self.colors = colors


class ColorSmoothing:
    """Device-agnostic port of Hyperion's LinearColorSmoothing.

    Call `update_target()` whenever a new frame of LED colors becomes
    available (e.g. after capture + analysis + correction). An internal
    thread, ticking at `settings.update_frequency_hz`, continuously
    interpolates toward the latest target and invokes `on_output(colors)`
    with the animated result - this is what should actually be sent to
    the LED strip.

    `_tick()` is exposed separately from the thread loop (and both it and
    `update_target()` accept an explicit `_now` microsecond timestamp) so
    the algorithm can be driven deterministically in tests without real
    wall-clock sleeps.
    """

    def __init__(self, settings: SmoothingSettings, led_count: int, on_output: Callable[[list[RGB]], None]):
        self.settings = settings
        self._on_output = on_output
        self._lock = threading.RLock()
        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None

        self._target_values: list[RGB] = []
        self._previous_values: list[RGB] = []
        self._target_time_us = 0
        self._previous_write_time_us = 0
        self._previous_interpolation_time_us = 0
        self._initialized = False

        self._frame_queue: deque[_RememberedFrame] = deque()
        self._output_queue: deque[list[RGB]] = deque()

        self._mean_values: list[float] = []
        self._residual_errors: list[float] = []

        self._configure()
        self.reset(led_count)

    # -- configuration -----------------------------------------------------
    def _configure(self) -> None:
        s = self.settings
        self._settling_time_us = max(1, s.time_ms) * 1000
        self._update_interval_s = 1.0 / max(1.0, s.update_frequency_hz)
        self._output_interval_us = int(1_000_000 / max(1.0, s.update_frequency_hz))
        self._interpolation_interval_us = int(1_000_000 / max(1.0, s.interpolation_rate_hz))
        inv_window = 1.0 / self._settling_time_us

        decay = max(1.0, s.decay)
        if abs(decay - 1.0) > 1e-9:
            # Exponential decay: weight = (decay+1) * (t^decay - s^decay), ported from
            # LinearColorSmoothing::selectConfig's non-linear _weightFrame branch.
            def weight_frame(fs: int, fe: int, ws: int) -> float:
                sN = (fs - ws) * inv_window
                tN = (fe - ws) * inv_window
                return (decay + 1.0) * (tN**decay - sN**decay)

        else:
            # Linear decay: weight is simply the fraction of the window the frame covered.
            def weight_frame(fs: int, fe: int, ws: int) -> float:  # noqa: ARG001
                return (fe - fs) * inv_window

        self._weight_frame = weight_frame

    def update_settings(self, settings: SmoothingSettings) -> None:
        with self._lock:
            self.settings = settings
            self._configure()

    # -- lifecycle -----------------------------------------------------
    def start(self) -> None:
        self.stop()
        self._stop_event.clear()
        self._thread = threading.Thread(target=self._run, daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop_event.set()
        if self._thread is not None:
            self._thread.join(timeout=2)
            self._thread = None

    def reset(self, led_count: int) -> None:
        with self._lock:
            self._target_values = [(0, 0, 0)] * led_count
            self._previous_values = [(0, 0, 0)] * led_count
            self._frame_queue.clear()
            self._output_queue.clear()
            self._mean_values = [0.0] * (led_count * 3)
            self._residual_errors = [0.0] * (led_count * 3)
            self._initialized = False

    # -- input -----------------------------------------------------
    def update_target(self, colors: list[RGB], *, _now: int | None = None) -> None:
        """Ported from `LinearColorSmoothing::write()` + `rememberFrame()`."""
        now = _now if _now is not None else _micros()
        with self._lock:
            if len(self._target_values) != len(colors):
                self.reset(len(colors))
            self._target_time_us = now + self._settling_time_us
            self._target_values = list(colors)
            self._remember_frame(colors, now)

            if not self._initialized:
                self._initialized = True
                self._previous_write_time_us = now
                self._previous_values = list(colors)
                self._previous_interpolation_time_us = now

    def _remember_frame(self, colors: list[RGB], now: int) -> None:
        window_start = now - self._settling_time_us
        # Keep at least one frame straddling the window start, same as the
        # original's "p starts at -1" trick in rememberFrame().
        while len(self._frame_queue) > 1 and self._frame_queue[0].time_us < window_start:
            self._frame_queue.popleft()
        self._frame_queue.append(_RememberedFrame(now, list(colors)))

    # -- output thread -----------------------------------------------------
    def _run(self) -> None:
        while not self._stop_event.is_set():
            self._tick()
            self._stop_event.wait(self._update_interval_s)

    def _tick(self, _now: int | None = None) -> None:
        """One scheduling step, ported from `LinearColorSmoothing::updateLeds()`."""
        with self._lock:
            if not self._initialized:
                return
            now = _now if _now is not None else _micros()
            delta_time = self._target_time_us - now
            if delta_time < 0:
                self._write_direct(now)
            elif self.settings.type == "decay":
                self._perform_decay(now)
            else:
                self._perform_linear(now)

    def _write_direct(self, now: int) -> None:
        self._previous_values = list(self._target_values)
        self._previous_write_time_us = now
        self._emit(self._previous_values)

    def _perform_linear(self, now: int) -> None:
        write_target = self._previous_write_time_us + self._output_interval_us
        if now <= write_target:
            return

        denom = self._target_time_us - self._previous_write_time_us
        k = 1.0 if denom <= 0 else 1.0 - (self._target_time_us - now) / denom

        new_values: list[RGB] = []
        for target, prev in zip(self._target_values, self._previous_values):
            channels = []
            for t_c, p_c in zip(target, prev):
                diff = t_c - p_c
                step = math.ceil(k * abs(diff))
                sign = -1 if diff < 0 else 1
                channels.append(_clamp_round(p_c + sign * step))
            new_values.append((channels[0], channels[1], channels[2]))

        self._previous_values = new_values
        self._previous_write_time_us = now
        self._emit(self._previous_values)

    def _perform_decay(self, now: int) -> None:
        interpolation_target = self._previous_interpolation_time_us + self._interpolation_interval_us
        write_target = self._previous_write_time_us + self._output_interval_us

        if now > interpolation_target:
            self._interpolate_frame(now)
            if not self.settings.dithering:
                self._assemble_frame()

        if now > write_target:
            if self.settings.dithering:
                self._assemble_and_dither_frame()
            self._previous_write_time_us = now
            self._emit(self._previous_values)

    def _interpolate_frame(self, now: int) -> None:
        """Weighted moving average over the frame queue, ported from `interpolateFrame()`."""
        n = len(self._target_values)
        window_start = now - self._settling_time_us

        totals = [0.0] * (n * 3)
        total_weight = 0.0
        frame_end = now

        for frame in reversed(self._frame_queue):
            if frame_end <= window_start:
                break
            frame_start = max(window_start, frame.time_us)
            weight = self._weight_frame(frame_start, frame_end, window_start)
            total_weight += weight
            for i, (r, g, b) in enumerate(frame.colors):
                totals[3 * i] += r * weight
                totals[3 * i + 1] += g * weight
                totals[3 * i + 2] += b * weight
            frame_end = frame_start

        inv_fs = 1.0 if total_weight < 1.0 else 1.0 / total_weight
        self._mean_values = [v * inv_fs for v in totals]
        self._previous_interpolation_time_us = now

    def _assemble_frame(self) -> None:
        n = len(self._target_values)
        result = []
        for i in range(n):
            r = _clamp_round(self._mean_values[3 * i])
            g = _clamp_round(self._mean_values[3 * i + 1])
            b = _clamp_round(self._mean_values[3 * i + 2])
            result.append((r, g, b))
        self._previous_values = result

    def _assemble_and_dither_frame(self) -> None:
        """Diffuses 8-bit rounding error across frames, ported from `assembleAndDitherFrame()`."""
        n = len(self._target_values)
        result = []
        for i in range(n):
            channels = []
            for c in range(3):
                idx = 3 * i + c
                value = self._mean_values[idx] + self._residual_errors[idx]
                rounded = _clamp_round(value)
                self._residual_errors[idx] = value - rounded
                channels.append(rounded)
            result.append((channels[0], channels[1], channels[2]))
        self._previous_values = result

    def _emit(self, colors: list[RGB]) -> None:
        if self.settings.output_delay <= 0:
            self._on_output(list(colors))
            return
        self._output_queue.append(list(colors))
        if len(self._output_queue) > self.settings.output_delay:
            self._on_output(self._output_queue.popleft())

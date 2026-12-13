"""Orchestrates the capture -> analyze -> map -> process -> send pipeline
and implements the four operating modes: ambient, manual, test (calibration)
and simulation. This is the central coordinator the FastAPI layer drives.
"""
from __future__ import annotations

import logging
import threading
import time
from dataclasses import dataclass, field
from enum import Enum
from typing import Callable, Optional

import numpy as np

from app.color_analysis import ColorAlgorithm, analyze_frame, detect_black_bars
from app.color_processing import correct_colors
from app.color_smoothing import ColorSmoothing
from app.ddp_client import DdpClient
from app.diagnostics import DiagnosticsCollector, FrameMetric
from app.led_mapping import Zone, build_zone_map, led_order_colors
from app.screen_capture import ScreenCapture
from app.settings_manager import Settings, SettingsManager, SmoothingSettings

logger = logging.getLogger(__name__)

RGB = tuple[int, int, int]


class EngineMode(str, Enum):
    AMBIENT = "ambient"
    MANUAL = "manual"
    TEST = "test"
    SIMULATION = "simulation"
    CALIBRATION = "calibration"
    STOPPED = "stopped"


# The only color a per-LED calibration flash is ever allowed to send - kept
# low and non-configurable so the "limited brightness" safety requirement
# can't be bypassed via the API.
CALIBRATION_FLASH_COLOR: RGB = (90, 90, 90)


@dataclass
class EngineState:
    mode: EngineMode = EngineMode.STOPPED
    running: bool = False
    current_colors: list[RGB] = field(default_factory=list)
    zones: list[Zone] = field(default_factory=list)
    last_error: str | None = None


class AmbientEngine:
    def __init__(
        self,
        settings_manager: SettingsManager,
        diagnostics: DiagnosticsCollector,
        ddp_client_factory: Callable[[str, int, float], DdpClient] | None = None,
    ):
        self.settings_manager = settings_manager
        self.diagnostics = diagnostics
        self._ddp_client_factory = ddp_client_factory or (
            lambda host, port, timeout: DdpClient(host, port, timeout)
        )
        self.state = EngineState()
        self._lock = threading.RLock()
        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None
        self._smoothing: ColorSmoothing | None = None
        self._manual_color: RGB = (255, 255, 255)
        self._manual_brightness: float = 1.0
        self._on_frame: Callable[[list[RGB]], None] | None = None
        self._pending_clear_timer: threading.Timer | None = None

    def set_frame_callback(self, callback: Callable[[list[RGB]], None] | None) -> None:
        """Registers a callback invoked with the latest LED colors after
        every processed frame (used by the WebSocket broadcaster).
        """
        self._on_frame = callback

    # -- lifecycle -----------------------------------------------------
    def start(self, mode: EngineMode) -> None:
        self.stop()
        with self._lock:
            self.state = EngineState(mode=mode, running=True)
        self._stop_event.clear()
        self._thread = threading.Thread(target=self._run, args=(mode,), daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop_event.set()
        if self._thread is not None:
            self._thread.join(timeout=3)
            self._thread = None
        with self._lock:
            self.state.running = False
            self.state.mode = EngineMode.STOPPED

    def is_running(self) -> bool:
        with self._lock:
            return self.state.running

    def get_state(self) -> EngineState:
        with self._lock:
            return self.state

    def set_manual_color(self, color: RGB, brightness: float = 1.0) -> None:
        self._manual_color = color
        self._manual_brightness = max(0.0, min(1.0, brightness))

    # -- calibration (per-LED physical verification) ---------------------
    def start_calibration(self) -> None:
        """Arms calibration mode. Request-driven (one HTTP call per flash),
        so unlike the other modes this does not spawn a background loop
        thread - `_run` must never grow a CALIBRATION branch.
        """
        self.stop()
        with self._lock:
            self.state = EngineState(mode=EngineMode.CALIBRATION, running=True)

    def stop_calibration(self) -> None:
        self._cancel_pending_clear()
        try:
            total = self.settings_manager.settings.led_layout.total_leds
            self._build_ddp_client().send_colors([(0, 0, 0)] * total)
        except Exception:  # noqa: BLE001 - best-effort cleanup, never let it crash
            logger.exception("stop_calibration: failed to send all-off frame")
        self.stop()

    def flash_led(self, led_index: int, duration_s: float = 0.6) -> bool:
        """Briefly lights a single physical LED at a capped, fixed color so
        the user can verify the strip's wiring/addressing against the
        configured layout. Returns whether the frame was actually sent -
        DDP is UDP, so this proves the frame left the host, not that the
        LED is visibly lit (no delivery confirmation exists at this layer).
        """
        if self.get_state().mode != EngineMode.CALIBRATION:
            raise RuntimeError("Calibration mode is not active")
        total = self.settings_manager.settings.led_layout.total_leds
        if not (0 <= led_index < total):
            raise ValueError(f"led_index {led_index} out of range [0, {total})")

        self._cancel_pending_clear()
        colors: list[RGB] = [(0, 0, 0)] * total
        colors[led_index] = CALIBRATION_FLASH_COLOR
        sent = self._build_ddp_client().send_colors(colors)
        if sent:
            self._pending_clear_timer = threading.Timer(duration_s, self._clear_after_flash, args=(total,))
            self._pending_clear_timer.daemon = True
            self._pending_clear_timer.start()
        return sent

    def _clear_after_flash(self, total: int) -> None:
        try:
            self._build_ddp_client().send_colors([(0, 0, 0)] * total)
        except Exception:  # noqa: BLE001
            logger.exception("calibration auto-clear failed")

    def _cancel_pending_clear(self) -> None:
        if self._pending_clear_timer is not None:
            self._pending_clear_timer.cancel()
            self._pending_clear_timer = None

    # -- main loop -------------------------------------------------------
    def _run(self, mode: EngineMode) -> None:
        try:
            if mode is EngineMode.AMBIENT:
                self._run_ambient(simulate_only=False)
            elif mode is EngineMode.SIMULATION:
                self._run_ambient(simulate_only=True)
            elif mode is EngineMode.MANUAL:
                self._run_manual()
            elif mode is EngineMode.TEST:
                self._run_test_sequence()
        except Exception as exc:  # noqa: BLE001
            logger.exception("Ambient engine crashed")
            with self._lock:
                self.state.last_error = str(exc)
                self.state.running = False

    def _build_ddp_client(self) -> DdpClient:
        net = self.settings_manager.settings.network
        return self._ddp_client_factory(net.esp32_ip, net.ddp_port, net.send_timeout_s)

    def _run_ambient(self, simulate_only: bool) -> None:
        settings = self.settings_manager.settings
        zones = build_zone_map(settings.led_layout)
        with self._lock:
            self.state.zones = zones

        ddp_client = None if simulate_only else self._build_ddp_client()
        smoothing = self._start_smoothing(settings.smoothing, len(zones), ddp_client)
        try:
            capture_ok = True
            try:
                capture_cm = ScreenCapture(settings.capture.monitor_index, settings.capture.target_fps)
                with capture_cm as capture:
                    while not self._stop_event.is_set():
                        settings = self.settings_manager.settings  # re-read, settings can change live
                        self._sync_smoothing_settings(smoothing, settings.smoothing)
                        frame_start = time.perf_counter()

                        t0 = time.perf_counter()
                        frame = capture.grab()
                        capture_ms = (time.perf_counter() - t0) * 1000

                        led_colors, analysis_ms, processing_ms = self._process_frame(frame, zones, settings)
                        smoothing.update_target(led_colors)

                        total_ms = (time.perf_counter() - frame_start) * 1000
                        self._record_metrics(capture_ms, analysis_ms, processing_ms, 0.0, total_ms, len(zones), settings.capture.zone_algorithm, True)

                        self._sleep_for_fps(frame_start, settings.capture.target_fps)
            except RuntimeError as exc:
                # mss not available / no display attached (e.g. headless dev/test env)
                logger.warning("Screen capture unavailable (%s); falling back to synthetic frames", exc)
                capture_ok = False

            if not capture_ok:
                self._run_ambient_synthetic(zones, settings, smoothing)
        finally:
            smoothing.stop()

    def _start_smoothing(self, smoothing_settings: SmoothingSettings, led_count: int, ddp_client: DdpClient | None) -> ColorSmoothing:
        """The capture loop below only ever sets a *target*; this is what
        actually animates the LEDs toward it, on its own clock, and is what
        gets sent to the strip / published to the UI - see color_smoothing.py.
        """

        def on_output(colors: list[RGB]) -> None:
            t0 = time.perf_counter()
            ddp_ok = True
            if ddp_client is not None:
                ddp_ok = ddp_client.send_colors(colors)
            ddp_ms = (time.perf_counter() - t0) * 1000
            self._record_metrics(0.0, 0.0, 0.0, ddp_ms, ddp_ms, len(colors), "smoothing-output", ddp_ok)
            self._publish_colors(colors)

        smoothing = ColorSmoothing(smoothing_settings, led_count, on_output)
        smoothing.start()
        return smoothing

    def _sync_smoothing_settings(self, smoothing: ColorSmoothing, settings: SmoothingSettings) -> None:
        if smoothing.settings != settings:
            smoothing.update_settings(settings)

    def _run_ambient_synthetic(self, zones: list[Zone], settings: Settings, smoothing: ColorSmoothing) -> None:
        """Fallback used when no real display/mss is available (e.g. CI, or
        developing before the ESP32/strip is wired up): cycles a synthetic
        test pattern through the pipeline so the rest of the system (DDP,
        smoothing, websocket, diagnostics) can still be exercised end-to-end.
        """
        rng = np.random.default_rng(42)
        while not self._stop_event.is_set():
            settings = self.settings_manager.settings
            self._sync_smoothing_settings(smoothing, settings.smoothing)
            frame_start = time.perf_counter()
            frame = rng.integers(0, 255, size=(64, 64, 3), dtype=np.uint8)

            led_colors, analysis_ms, processing_ms = self._process_frame(frame, zones, settings)
            smoothing.update_target(led_colors)
            total_ms = (time.perf_counter() - frame_start) * 1000
            self._record_metrics(0.0, analysis_ms, processing_ms, 0.0, total_ms, len(zones), settings.capture.zone_algorithm, True)
            self._sleep_for_fps(frame_start, settings.capture.target_fps)

    def _process_frame(self, frame: np.ndarray, zones: list[Zone], settings: Settings) -> tuple[list[RGB], float, float]:
        t0 = time.perf_counter()
        zone_colors = analyze_frame(
            frame, zones, ColorAlgorithm(settings.capture.zone_algorithm), settings.capture.edge_depth_fraction
        )
        if settings.capture.black_bar_detection:
            detect_black_bars(frame)  # informational only; reserved for future cropping
        analysis_ms = (time.perf_counter() - t0) * 1000

        t1 = time.perf_counter()
        corrected = correct_colors(
            zone_colors,
            gamma=settings.capture.gamma,
            saturation=settings.capture.saturation,
            brightness=settings.capture.brightness,
        )
        led_colors = led_order_colors(zones, corrected)
        processing_ms = (time.perf_counter() - t1) * 1000

        return led_colors, analysis_ms, processing_ms

    def _run_manual(self) -> None:
        settings = self.settings_manager.settings
        ddp_client = self._build_ddp_client()
        led_count = settings.led_layout.total_leds
        while not self._stop_event.is_set():
            frame_start = time.perf_counter()
            r, g, b = self._manual_color
            scaled = (
                int(r * self._manual_brightness),
                int(g * self._manual_brightness),
                int(b * self._manual_brightness),
            )
            colors = [scaled] * led_count
            t0 = time.perf_counter()
            ok = ddp_client.send_colors(colors)
            ddp_ms = (time.perf_counter() - t0) * 1000
            total_ms = (time.perf_counter() - frame_start) * 1000
            self._record_metrics(0.0, 0.0, 0.0, ddp_ms, total_ms, led_count, "manual", ok)
            self._publish_colors(colors)
            self._stop_event.wait(0.2)

    def _run_test_sequence(self) -> None:
        """Lights each LED in turn (chase pattern) so the user can verify
        strip direction and per-pixel addressing against the configured layout.
        """
        settings = self.settings_manager.settings
        ddp_client = self._build_ddp_client()
        led_count = settings.led_layout.total_leds
        step_delay_s = 0.15
        while not self._stop_event.is_set():
            for i in range(led_count):
                if self._stop_event.is_set():
                    break
                colors = [(0, 0, 0)] * led_count
                colors[i] = (255, 255, 255)
                t0 = time.perf_counter()
                ok = ddp_client.send_colors(colors)
                ddp_ms = (time.perf_counter() - t0) * 1000
                self._record_metrics(0.0, 0.0, 0.0, ddp_ms, ddp_ms, led_count, "test", ok)
                self._publish_colors(colors)
                self._stop_event.wait(step_delay_s)

    # -- helpers -----------------------------------------------------
    def _record_metrics(self, capture_ms, analysis_ms, processing_ms, ddp_ms, total_ms, led_count, algorithm, ddp_ok) -> None:
        self.diagnostics.record(
            FrameMetric(
                timestamp=time.time(),
                capture_ms=capture_ms,
                analysis_ms=analysis_ms,
                processing_ms=processing_ms,
                ddp_send_ms=ddp_ms,
                total_ms=total_ms,
                led_count=led_count,
                algorithm=algorithm,
                ddp_success=ddp_ok,
            )
        )

    def _publish_colors(self, colors: list[RGB]) -> None:
        with self._lock:
            self.state.current_colors = colors
        if self._on_frame is not None:
            try:
                self._on_frame(colors)
            except Exception:  # noqa: BLE001
                logger.exception("Frame callback raised")

    def _sleep_for_fps(self, frame_start: float, target_fps: int) -> None:
        interval = 1.0 / max(1, target_fps)
        elapsed = time.perf_counter() - frame_start
        remaining = interval - elapsed
        if remaining > 0:
            self._stop_event.wait(remaining)

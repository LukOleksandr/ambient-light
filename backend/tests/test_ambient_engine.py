import time

import numpy as np
import pytest

from app.ambient_engine import CALIBRATION_FLASH_COLOR, AmbientEngine, EngineMode
from app.ddp_client import DdpClient
from app.diagnostics import DiagnosticsCollector
from app.led_mapping import build_zone_map
from app.settings_manager import SettingsManager


class FakeDdpClient(DdpClient):
    """Records every call instead of touching a real socket, and can be
    forced to simulate total network loss.
    """

    def __init__(self, host, port, timeout, always_fail: bool = False):
        super().__init__(host, port, timeout)
        self.sent: list[list[tuple[int, int, int]]] = []
        self.always_fail = always_fail

    def send_colors(self, colors):
        self.sent.append(colors)
        if self.always_fail:
            self.stats.send_errors += 1
            self.stats.last_error = "simulated network loss"
            return False
        self.stats.packets_sent += 1
        return True


class AlwaysUnavailableScreenCapture:
    """Stands in for ScreenCapture when no display/mss is present, forcing
    the engine's synthetic-frame fallback path (used for development and CI
    without the ESP32 or a usable display attached).
    """

    def __init__(self, *args, **kwargs):
        pass

    def __enter__(self):
        raise RuntimeError("no display available in this environment")

    def __exit__(self, *exc_info):
        pass


@pytest.fixture
def settings_manager(tmp_path) -> SettingsManager:
    manager = SettingsManager(tmp_path / "settings.json")
    manager.update(led_layout={"total_leds": 12, "top": 4, "bottom": 4, "left": 2, "right": 2})
    manager.update(capture={"target_fps": 30})
    return manager


def test_process_frame_outputs_led_count_colors(settings_manager):
    engine = AmbientEngine(settings_manager, DiagnosticsCollector())
    zones = build_zone_map(settings_manager.settings.led_layout)
    frame = np.random.default_rng(1).integers(0, 255, size=(32, 32, 3), dtype=np.uint8)
    colors, analysis_ms, processing_ms = engine._process_frame(frame, zones, settings_manager.settings)
    assert len(colors) == 12
    assert analysis_ms >= 0.0
    assert processing_ms >= 0.0


def test_simulation_mode_runs_without_hardware(monkeypatch, settings_manager):
    monkeypatch.setattr("app.ambient_engine.ScreenCapture", AlwaysUnavailableScreenCapture)
    diagnostics = DiagnosticsCollector()
    engine = AmbientEngine(settings_manager, diagnostics)

    engine.start(EngineMode.SIMULATION)
    time.sleep(0.5)
    state = engine.get_state()
    assert state.running is True
    assert len(state.current_colors) == 12
    engine.stop()

    assert len(diagnostics.samples) > 0


def test_manual_mode_sends_solid_color_via_ddp(settings_manager):
    fake_clients: list[FakeDdpClient] = []

    def factory(host, port, timeout):
        client = FakeDdpClient(host, port, timeout)
        fake_clients.append(client)
        return client

    engine = AmbientEngine(settings_manager, DiagnosticsCollector(), ddp_client_factory=factory)
    engine.set_manual_color((10, 20, 30), brightness=0.5)
    engine.start(EngineMode.MANUAL)
    time.sleep(0.3)
    engine.stop()

    assert fake_clients, "ddp client factory was never called"
    sent = fake_clients[0].sent
    assert sent
    assert sent[0][0] == (5, 10, 15)  # 50% brightness applied


def test_network_loss_in_manual_mode_does_not_crash_engine(settings_manager):
    def factory(host, port, timeout):
        return FakeDdpClient(host, port, timeout, always_fail=True)

    engine = AmbientEngine(settings_manager, DiagnosticsCollector(), ddp_client_factory=factory)
    engine.set_manual_color((255, 255, 255))
    engine.start(EngineMode.MANUAL)
    time.sleep(0.3)
    state = engine.get_state()
    assert state.running is True  # engine survives repeated send failures
    assert state.last_error is None
    engine.stop()


def test_mode_switching_stops_previous_mode_cleanly(monkeypatch, settings_manager):
    monkeypatch.setattr("app.ambient_engine.ScreenCapture", AlwaysUnavailableScreenCapture)

    def factory(host, port, timeout):
        return FakeDdpClient(host, port, timeout)

    engine = AmbientEngine(settings_manager, DiagnosticsCollector(), ddp_client_factory=factory)
    engine.start(EngineMode.SIMULATION)
    time.sleep(0.2)
    assert engine.get_state().mode == EngineMode.SIMULATION

    engine.start(EngineMode.MANUAL)
    time.sleep(0.2)
    assert engine.get_state().mode == EngineMode.MANUAL
    engine.stop()
    assert engine.is_running() is False


def _make_calibration_engine(settings_manager):
    fake_clients: list[FakeDdpClient] = []

    def factory(host, port, timeout):
        client = FakeDdpClient(host, port, timeout)
        fake_clients.append(client)
        return client

    engine = AmbientEngine(settings_manager, DiagnosticsCollector(), ddp_client_factory=factory)
    return engine, fake_clients


def test_flash_led_before_calibration_raises(settings_manager):
    engine, _ = _make_calibration_engine(settings_manager)
    with pytest.raises(RuntimeError):
        engine.flash_led(0)


def test_flash_led_out_of_range_raises(settings_manager):
    engine, _ = _make_calibration_engine(settings_manager)
    engine.start_calibration()
    with pytest.raises(ValueError):
        engine.flash_led(999)
    engine.stop_calibration()


def test_flash_led_sends_single_lit_frame(settings_manager):
    engine, fake_clients = _make_calibration_engine(settings_manager)
    engine.start_calibration()
    ok = engine.flash_led(3, duration_s=5)  # long duration so the clear doesn't race this assertion
    assert ok is True
    sent = fake_clients[-1].sent
    assert sent
    frame = sent[-1]
    assert frame[3] == CALIBRATION_FLASH_COLOR
    assert all(c == (0, 0, 0) for i, c in enumerate(frame) if i != 3)
    engine.stop_calibration()


def test_flash_led_network_loss_returns_false_no_crash(settings_manager):
    def factory(host, port, timeout):
        return FakeDdpClient(host, port, timeout, always_fail=True)

    engine = AmbientEngine(settings_manager, DiagnosticsCollector(), ddp_client_factory=factory)
    engine.start_calibration()
    ok = engine.flash_led(0)
    assert ok is False
    assert engine._pending_clear_timer is None
    engine.stop_calibration()


def test_flash_led_auto_clears_after_duration(settings_manager):
    engine, fake_clients = _make_calibration_engine(settings_manager)
    engine.start_calibration()
    engine.flash_led(2, duration_s=0.05)
    time.sleep(0.15)
    sent = fake_clients[-1].sent
    assert sent[-1] == [(0, 0, 0)] * 12
    engine.stop_calibration()


def test_second_flash_cancels_pending_clear(settings_manager):
    engine, fake_clients = _make_calibration_engine(settings_manager)
    engine.start_calibration()
    engine.flash_led(1, duration_s=0.1)
    time.sleep(0.03)
    ok = engine.flash_led(5, duration_s=0.1)
    assert ok is True
    time.sleep(0.03)  # before LED 1's original timer would have fired
    sent = fake_clients[-1].sent
    # LED 5's frame must not have been blanked by LED 1's cancelled timer
    assert sent[-1][5] == CALIBRATION_FLASH_COLOR
    time.sleep(0.2)  # let LED 5's own timer clear the strip
    assert fake_clients[-1].sent[-1] == [(0, 0, 0)] * 12
    engine.stop_calibration()


def test_stop_calibration_sends_all_off_frame(settings_manager):
    engine, fake_clients = _make_calibration_engine(settings_manager)
    engine.start_calibration()
    engine.flash_led(0, duration_s=5)
    engine.stop_calibration()
    sent = fake_clients[-1].sent
    assert sent[-1] == [(0, 0, 0)] * 12
    assert engine.get_state().mode == EngineMode.STOPPED

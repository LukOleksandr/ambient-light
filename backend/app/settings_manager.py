"""Centralized, persisted application configuration.

Every other module reads LED count, layout and network settings from the
Settings object produced here instead of hard-coding values. Settings are
persisted to a JSON file so they survive restarts.
"""
from __future__ import annotations

import json
import logging
import threading
from dataclasses import dataclass, field, asdict
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

DEFAULT_SETTINGS_PATH = Path(__file__).resolve().parent.parent / "data" / "settings.json"


@dataclass
class LedLayoutSettings:
    total_leds: int = 56
    top: int = 16
    bottom: int = 16
    left: int = 12
    right: int = 12
    start_position: str = "top-left"  # corner the first LED sits at
    direction: str = "clockwise"  # clockwise | counter-clockwise
    index_offset: int = 0
    sides_enabled: dict[str, bool] = field(
        default_factory=lambda: {"top": True, "bottom": True, "left": True, "right": True}
    )

    def side_counts(self) -> dict[str, int]:
        return {"top": self.top, "bottom": self.bottom, "left": self.left, "right": self.right}

    def validate(self) -> None:
        active_sum = sum(
            count for side, count in self.side_counts().items() if self.sides_enabled.get(side, True)
        )
        if active_sum != self.total_leds:
            raise ValueError(
                f"Sum of LEDs on active sides ({active_sum}) must equal total_leds ({self.total_leds})"
            )
        if self.total_leds <= 0:
            raise ValueError("total_leds must be a positive integer")


@dataclass
class CaptureSettings:
    monitor_index: int = 1
    target_fps: int = 20
    zone_algorithm: str = "weighted_average"  # average | median | weighted_average | dominant
    saturation: float = 1.0
    brightness: float = 1.0
    gamma: float = 1.0
    black_bar_detection: bool = False
    edge_depth_fraction: float = 0.1  # fraction of screen depth sampled at each edge


@dataclass
class SmoothingSettings:
    """Temporal smoothing of the ambient animation, ported from Hyperion.ng's
    LinearColorSmoothing (see app/color_smoothing.py and
    backend/THIRD_PARTY_NOTICES.md). Field names/ranges mirror Hyperion's own
    libsrc/hyperion/schema/schema-smoothing.json.
    """

    enabled: bool = True
    type: str = "linear"  # linear | decay
    time_ms: int = 150  # settling/window time
    update_frequency_hz: float = 25.0
    decay: float = 1.0  # >= 1.0, only used for type=decay
    dithering: bool = True  # only used for type=decay
    interpolation_rate_hz: float = 25.0  # only used for type=decay
    output_delay: int = 0  # output delay, in frames

    def validate(self) -> None:
        if self.type not in ("linear", "decay"):
            raise ValueError("smoothing.type must be 'linear' or 'decay'")
        if not (1 <= self.time_ms <= 5000):
            raise ValueError("smoothing.time_ms must be between 1 and 5000")
        if not (1.0 <= self.update_frequency_hz <= 2000.0):
            raise ValueError("smoothing.update_frequency_hz must be between 1 and 2000")
        if not (1.0 <= self.decay <= 20.0):
            raise ValueError("smoothing.decay must be between 1.0 and 20.0")
        if not (1.0 <= self.interpolation_rate_hz <= 1000.0):
            raise ValueError("smoothing.interpolation_rate_hz must be between 1 and 1000")
        if not (0 <= self.output_delay <= 2048):
            raise ValueError("smoothing.output_delay must be between 0 and 2048")


@dataclass
class NetworkSettings:
    esp32_ip: str = "192.168.0.50"
    ddp_port: int = 4048
    wled_http_port: int = 80
    connect_timeout_s: float = 2.0
    send_timeout_s: float = 0.5


@dataclass
class PowerSettings:
    supply_voltage: float = 5.0
    supply_max_amps: float = 2.0
    wled_current_limit_ma: int = 850
    max_amps_per_led: float = 0.06  # worst case per-LED draw at full white

    def estimate_max_current_ma(self, led_count: int) -> float:
        return led_count * self.max_amps_per_led * 1000

    def is_within_supply(self, led_count: int) -> bool:
        return self.estimate_max_current_ma(led_count) <= self.supply_max_amps * 1000


@dataclass
class Settings:
    led_layout: LedLayoutSettings = field(default_factory=LedLayoutSettings)
    capture: CaptureSettings = field(default_factory=CaptureSettings)
    smoothing: SmoothingSettings = field(default_factory=SmoothingSettings)
    network: NetworkSettings = field(default_factory=NetworkSettings)
    power: PowerSettings = field(default_factory=PowerSettings)
    mode: str = "simulation"  # ambient | manual | test | simulation

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "Settings":
        settings = cls()
        if "led_layout" in data:
            settings.led_layout = LedLayoutSettings(**data["led_layout"])
        if "capture" in data:
            settings.capture = CaptureSettings(**data["capture"])
        if "smoothing" in data:
            settings.smoothing = SmoothingSettings(**data["smoothing"])
        if "network" in data:
            settings.network = NetworkSettings(**data["network"])
        if "power" in data:
            settings.power = PowerSettings(**data["power"])
        settings.mode = data.get("mode", settings.mode)
        return settings


class SettingsManager:
    """Thread-safe load/save/mutate wrapper around a Settings instance."""

    def __init__(self, path: Path | None = None):
        self._path = path or DEFAULT_SETTINGS_PATH
        self._lock = threading.RLock()
        self._settings = self._load()

    def _load(self) -> Settings:
        if self._path.exists():
            try:
                data = json.loads(self._path.read_text(encoding="utf-8"))
                return Settings.from_dict(data)
            except (json.JSONDecodeError, TypeError, KeyError) as exc:
                logger.warning("Failed to parse settings file %s: %s. Using defaults.", self._path, exc)
        return Settings()

    def save(self) -> None:
        with self._lock:
            self._path.parent.mkdir(parents=True, exist_ok=True)
            self._path.write_text(json.dumps(self._settings.to_dict(), indent=2), encoding="utf-8")
            logger.info("Settings saved to %s", self._path)

    @property
    def settings(self) -> Settings:
        with self._lock:
            return self._settings

    def update(self, **sections: dict[str, Any]) -> Settings:
        """Update one or more sections (led_layout=..., capture=..., etc.) and persist."""
        with self._lock:
            current = self._settings.to_dict()
            for key, value in sections.items():
                if key not in current:
                    raise KeyError(f"Unknown settings section: {key}")
                if isinstance(value, dict):
                    current[key].update(value)
                else:
                    current[key] = value
            new_settings = Settings.from_dict(current)
            new_settings.led_layout.validate()
            new_settings.smoothing.validate()
            self._settings = new_settings
            self.save()
            return self._settings

    def replace(self, settings: Settings) -> None:
        with self._lock:
            settings.led_layout.validate()
            settings.smoothing.validate()
            self._settings = settings
            self.save()

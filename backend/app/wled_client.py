"""Thin HTTP client for the WLED JSON API, used for discovery/health checks,
manual control (color, brightness, power, effects, presets) and to switch
WLED between realtime (DDP) and normal rendering.

API reference: https://kno.wled.ge/interfaces/json-api/
"""
from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any

import requests

logger = logging.getLogger(__name__)


@dataclass
class WledInfo:
    name: str
    version: str
    led_count: int
    uptime_s: int
    live: bool


class WledClient:
    def __init__(self, host: str, http_port: int = 80, timeout_s: float = 2.0):
        self.host = host
        self.http_port = http_port
        self.timeout_s = timeout_s

    @property
    def base_url(self) -> str:
        return f"http://{self.host}:{self.http_port}"

    def _get(self, path: str) -> dict[str, Any]:
        resp = requests.get(f"{self.base_url}{path}", timeout=self.timeout_s)
        resp.raise_for_status()
        return resp.json()

    def _post(self, path: str, payload: dict[str, Any]) -> dict[str, Any]:
        resp = requests.post(f"{self.base_url}{path}", json=payload, timeout=self.timeout_s)
        resp.raise_for_status()
        return resp.json()

    def is_reachable(self) -> bool:
        try:
            self._get("/json/info")
            return True
        except requests.RequestException as exc:
            logger.debug("WLED at %s unreachable: %s", self.host, exc)
            return False

    def get_info(self) -> WledInfo:
        data = self._get("/json/info")
        return WledInfo(
            name=data.get("name", "WLED"),
            version=data.get("ver", "unknown"),
            led_count=data.get("leds", {}).get("count", 0),
            uptime_s=data.get("uptime", 0),
            live=data.get("live", False),
        )

    def get_state(self) -> dict[str, Any]:
        return self._get("/json/state")

    def set_power(self, on: bool) -> dict[str, Any]:
        return self._post("/json/state", {"on": on})

    def set_brightness(self, brightness_0_255: int) -> dict[str, Any]:
        brightness = max(0, min(255, brightness_0_255))
        return self._post("/json/state", {"bri": brightness})

    def set_solid_color(self, rgb: tuple[int, int, int], segment_id: int = 0) -> dict[str, Any]:
        return self._post(
            "/json/state",
            {"seg": [{"id": segment_id, "col": [list(rgb)], "fx": 0}]},
        )

    def set_effect(self, effect_id: int, segment_id: int = 0, speed: int | None = None, intensity: int | None = None) -> dict[str, Any]:
        seg: dict[str, Any] = {"id": segment_id, "fx": effect_id}
        if speed is not None:
            seg["sx"] = max(0, min(255, speed))
        if intensity is not None:
            seg["ix"] = max(0, min(255, intensity))
        return self._post("/json/state", {"seg": [seg]})

    def set_live_mode(self, enabled: bool, timeout_s: int = 2) -> dict[str, Any]:
        """Switches WLED into/out of realtime (DDP) override mode."""
        return self._post("/json/state", {"live": enabled, "lor": 0 if enabled else 1})

    def set_led_count(self, count: int) -> dict[str, Any]:
        return self._post("/json/cfg", {"hw": {"led": {"total": count}}})

    def set_current_limit_ma(self, milliamps: int) -> dict[str, Any]:
        return self._post("/json/cfg", {"hw": {"led": {"maxpwr": milliamps}}})

    def save_preset(self, slot: int, name: str) -> dict[str, Any]:
        return self._post("/json/state", {"psave": slot, "n": name})

    def load_preset(self, slot: int) -> dict[str, Any]:
        return self._post("/json/state", {"ps": slot})

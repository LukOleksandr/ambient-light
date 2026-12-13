"""Tracks ESP32/WLED connectivity via on-demand health checks against the
WLED JSON API. The ambient engine runs regardless of connection state (DDP
sends are fire-and-forget over UDP); this module only tracks and reports
status, and only when asked to check - there is no background polling.
"""
from __future__ import annotations

import logging
import threading
import time
from dataclasses import dataclass
from enum import Enum

import requests

from app.wled_client import WledClient, WledInfo

logger = logging.getLogger(__name__)


def _humanize_error(exc: Exception, host: str) -> str:
    """Turns a raw requests exception into a short, user-facing reason.
    The full exception (with the connection-pool internals requests embeds
    in its message) still goes to the log via logger.exception.
    """
    if isinstance(exc, requests.exceptions.ConnectTimeout):
        return f"Connection to {host} timed out"
    if isinstance(exc, requests.exceptions.ReadTimeout):
        return f"{host} accepted the connection but didn't respond in time"
    if isinstance(exc, requests.exceptions.ConnectionError):
        return f"Could not connect to {host} - check it's powered on and on the same network"
    if isinstance(exc, requests.exceptions.HTTPError):
        return f"{host} responded with an error: {exc.response.status_code if exc.response is not None else exc}"
    if isinstance(exc, requests.exceptions.RequestException):
        return f"Request to {host} failed: {exc}"
    return str(exc)


class ConnectionState(str, Enum):
    DISCONNECTED = "disconnected"
    CONNECTING = "connecting"
    CONNECTED = "connected"
    SIMULATION = "simulation"


@dataclass
class DeviceStatus:
    state: ConnectionState = ConnectionState.DISCONNECTED
    info: WledInfo | None = None
    last_check_ts: float = 0.0
    last_error: str | None = None
    consecutive_failures: int = 0


class DeviceManager:
    def __init__(self, wled_client: WledClient):
        self.client = wled_client
        self.status = DeviceStatus()
        self._lock = threading.RLock()

    def check_once(self) -> DeviceStatus:
        with self._lock:
            self.status.state = ConnectionState.CONNECTING
        try:
            info = self.client.get_info()
            with self._lock:
                self.status.state = ConnectionState.CONNECTED
                self.status.info = info
                self.status.last_error = None
                self.status.consecutive_failures = 0
                self.status.last_check_ts = time.time()
        except Exception as exc:  # noqa: BLE001 - any failure means "not connected"
            logger.exception("Health check against %s failed", self.client.host)
            with self._lock:
                self.status.state = ConnectionState.DISCONNECTED
                self.status.last_error = _humanize_error(exc, self.client.host)
                self.status.consecutive_failures += 1
                self.status.last_check_ts = time.time()
        return self.status

    def get_status(self) -> DeviceStatus:
        with self._lock:
            return self.status

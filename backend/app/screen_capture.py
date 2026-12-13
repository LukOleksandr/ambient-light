"""Real-time screen capture via mss, with monitor selection and FPS control."""
from __future__ import annotations

import logging
import time
from dataclasses import dataclass
from typing import Optional

import numpy as np

try:
    import mss
except ImportError:  # pragma: no cover - mss is optional at import time for CI without display
    mss = None  # type: ignore[assignment]

logger = logging.getLogger(__name__)


@dataclass
class MonitorInfo:
    index: int
    left: int
    top: int
    width: int
    height: int


class ScreenCapture:
    """Wraps mss to grab frames as numpy BGRA arrays at a controlled rate."""

    def __init__(self, monitor_index: int = 1, target_fps: int = 20):
        self.monitor_index = monitor_index
        self.target_fps = max(1, target_fps)
        self._sct = None
        self._last_capture_time = 0.0

    def __enter__(self) -> "ScreenCapture":
        if mss is None:
            raise RuntimeError("mss is not installed; screen capture unavailable")
        self._sct = mss.mss()
        return self

    def __exit__(self, *exc_info) -> None:
        if self._sct is not None:
            self._sct.close()
            self._sct = None

    def list_monitors(self) -> list[MonitorInfo]:
        if mss is None:
            return []
        with mss.mss() as sct:
            monitors = sct.monitors[1:]  # index 0 is the "all monitors" bbox
            return [
                MonitorInfo(index=i + 1, left=m["left"], top=m["top"], width=m["width"], height=m["height"])
                for i, m in enumerate(monitors)
            ]

    @property
    def min_frame_interval(self) -> float:
        return 1.0 / self.target_fps

    def grab(self) -> np.ndarray:
        """Returns the current frame as an (H, W, 3) RGB uint8 array."""
        if self._sct is None:
            raise RuntimeError("ScreenCapture must be used as a context manager")
        monitor = self._sct.monitors[self.monitor_index]
        raw = self._sct.grab(monitor)
        frame = np.array(raw, dtype=np.uint8)  # BGRA
        return frame[:, :, [2, 1, 0]]  # -> RGB, drop alpha

    def throttled_grab(self) -> Optional[np.ndarray]:
        """Returns a frame only if enough time has passed since the last grab,
        otherwise returns None. Used to cap CPU usage at target_fps.
        """
        now = time.monotonic()
        elapsed = now - self._last_capture_time
        if elapsed < self.min_frame_interval:
            return None
        self._last_capture_time = now
        return self.grab()

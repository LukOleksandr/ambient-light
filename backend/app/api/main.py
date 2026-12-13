"""FastAPI backend: REST endpoints for every frontend page plus a WebSocket
that streams live LED colors and engine/device status to the dashboard and
simulation view.
"""
from __future__ import annotations

import asyncio
import logging
from typing import Any

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel

from app.ambient_engine import AmbientEngine, EngineMode
from app.device_manager import DeviceManager
from app.diagnostics import DiagnosticsCollector
from app.led_mapping import build_zone_map, distribute_sides_by_aspect
from app.settings_manager import SettingsManager
from app.wled_client import WledClient

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logger = logging.getLogger(__name__)

app = FastAPI(title="Ambient Light Controller")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://127.0.0.1:5173", "http://localhost:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)

settings_manager = SettingsManager()
diagnostics = DiagnosticsCollector()
engine = AmbientEngine(settings_manager, diagnostics)


def _build_wled_client() -> WledClient:
    net = settings_manager.settings.network
    return WledClient(net.esp32_ip, net.wled_http_port, net.connect_timeout_s)


device_manager = DeviceManager(_build_wled_client())

_ws_clients: set[WebSocket] = set()
_main_loop: asyncio.AbstractEventLoop | None = None


def _on_engine_frame(colors: list[tuple[int, int, int]]) -> None:
    if _main_loop is None or not _ws_clients:
        return
    payload = {"type": "frame", "colors": colors}
    asyncio.run_coroutine_threadsafe(_broadcast(payload), _main_loop)


async def _broadcast(payload: dict[str, Any]) -> None:
    dead = []
    for ws in list(_ws_clients):
        try:
            await ws.send_json(payload)
        except Exception:  # noqa: BLE001
            dead.append(ws)
    for ws in dead:
        _ws_clients.discard(ws)


@app.on_event("startup")
async def on_startup() -> None:
    global _main_loop
    _main_loop = asyncio.get_running_loop()
    engine.set_frame_callback(_on_engine_frame)
    logger.info("Ambient Light backend started")


@app.on_event("shutdown")
async def on_shutdown() -> None:
    engine.stop()


# --------------------------------------------------------------------------
# Status / Dashboard
# --------------------------------------------------------------------------
@app.get("/api/status")
def get_status() -> dict[str, Any]:
    state = engine.get_state()
    status = device_manager.get_status()
    return {
        "engine": {
            "mode": state.mode.value,
            "running": state.running,
            "last_error": state.last_error,
            "led_count": len(state.zones),
        },
        "device": {
            "state": status.state.value,
            "checked": status.last_check_ts > 0,
            "last_error": status.last_error,
            "consecutive_failures": status.consecutive_failures,
            "info": None
            if status.info is None
            else {
                "name": status.info.name,
                "version": status.info.version,
                "led_count": status.info.led_count,
                "uptime_s": status.info.uptime_s,
                "live": status.info.live,
            },
        },
        "diagnostics": diagnostics.summary(),
    }


class StartEngineRequest(BaseModel):
    mode: str


@app.post("/api/engine/start")
def start_engine(req: StartEngineRequest) -> dict[str, str]:
    engine.start(EngineMode(req.mode))
    return {"status": "started", "mode": req.mode}


@app.post("/api/engine/stop")
def stop_engine() -> dict[str, str]:
    engine.stop()
    return {"status": "stopped"}


# --------------------------------------------------------------------------
# Settings: Ambient / capture
# --------------------------------------------------------------------------
@app.get("/api/settings")
def get_settings() -> dict[str, Any]:
    return settings_manager.settings.to_dict()


class CaptureSettingsUpdate(BaseModel):
    monitor_index: int | None = None
    target_fps: int | None = None
    zone_algorithm: str | None = None
    saturation: float | None = None
    brightness: float | None = None
    gamma: float | None = None
    black_bar_detection: bool | None = None
    edge_depth_fraction: float | None = None


@app.post("/api/settings/capture")
def update_capture_settings(req: CaptureSettingsUpdate) -> dict[str, Any]:
    updates = {k: v for k, v in req.model_dump().items() if v is not None}
    settings = settings_manager.update(capture=updates)
    return settings.to_dict()


class SmoothingSettingsUpdate(BaseModel):
    enabled: bool | None = None
    type: str | None = None
    time_ms: int | None = None
    update_frequency_hz: float | None = None
    decay: float | None = None
    dithering: bool | None = None
    interpolation_rate_hz: float | None = None
    output_delay: int | None = None


@app.post("/api/settings/smoothing")
def update_smoothing_settings(req: SmoothingSettingsUpdate) -> dict[str, Any]:
    updates = {k: v for k, v in req.model_dump().items() if v is not None}
    try:
        settings = settings_manager.update(smoothing=updates)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return settings.to_dict()


# --------------------------------------------------------------------------
# LED layout
# --------------------------------------------------------------------------
class LedLayoutUpdate(BaseModel):
    total_leds: int | None = None
    top: int | None = None
    bottom: int | None = None
    left: int | None = None
    right: int | None = None
    start_position: str | None = None
    direction: str | None = None
    index_offset: int | None = None
    sides_enabled: dict[str, bool] | None = None


@app.post("/api/settings/led-layout")
def update_led_layout(req: LedLayoutUpdate) -> dict[str, Any]:
    updates = {k: v for k, v in req.model_dump().items() if v is not None}
    settings = settings_manager.update(led_layout=updates)
    return settings.to_dict()


@app.get("/api/led-layout/preview")
def preview_led_layout() -> dict[str, Any]:
    layout = settings_manager.settings.led_layout
    zones = build_zone_map(layout)
    return {
        "total_leds": layout.total_leds,
        "zones": [
            {"side": z.side.value, "position_on_side": z.position_on_side, "led_index": z.led_index}
            for z in zones
        ],
    }


class AutoDistributeRequest(BaseModel):
    aspect_ratio: float


@app.post("/api/led-layout/auto-distribute")
def auto_distribute_led_layout(req: AutoDistributeRequest) -> dict[str, int]:
    """Proposes per-side counts proportional to the given screen aspect
    ratio. Read-only (like /preview) - the frontend must still call
    /api/settings/led-layout to persist the result.
    """
    layout = settings_manager.settings.led_layout
    return distribute_sides_by_aspect(layout.total_leds, req.aspect_ratio, layout.sides_enabled)


# --------------------------------------------------------------------------
# Calibration: light a single physical LED on demand to verify wiring
# --------------------------------------------------------------------------
@app.post("/api/calibration/start")
def start_calibration() -> dict[str, str]:
    engine.start_calibration()
    return {"status": "ok", "mode": "calibration"}


@app.post("/api/calibration/stop")
def stop_calibration() -> dict[str, str]:
    engine.stop_calibration()
    return {"status": "ok"}


class FlashLedRequest(BaseModel):
    led_index: int


@app.post("/api/calibration/flash")
def flash_led(req: FlashLedRequest) -> dict[str, Any]:
    try:
        sent = engine.flash_led(req.led_index)
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"status": "ok" if sent else "unreachable", "sent": sent}


# --------------------------------------------------------------------------
# Manual control
# --------------------------------------------------------------------------
class ManualColorRequest(BaseModel):
    r: int
    g: int
    b: int
    brightness: float = 1.0


@app.post("/api/manual/color")
def set_manual_color(req: ManualColorRequest) -> dict[str, str]:
    engine.set_manual_color((req.r, req.g, req.b), req.brightness)
    if engine.get_state().mode != EngineMode.MANUAL:
        engine.start(EngineMode.MANUAL)
    return {"status": "ok"}


class ManualPowerRequest(BaseModel):
    on: bool


@app.post("/api/manual/power")
def set_manual_power(req: ManualPowerRequest) -> dict[str, str]:
    client = _build_wled_client()
    try:
        client.set_power(req.on)
    except Exception as exc:  # noqa: BLE001
        logger.warning("set_power failed: %s", exc)
    if not req.on:
        engine.stop()
    return {"status": "ok"}


class ManualEffectRequest(BaseModel):
    effect_id: int
    speed: int | None = None
    intensity: int | None = None


@app.post("/api/manual/effect")
def set_manual_effect(req: ManualEffectRequest) -> dict[str, str]:
    client = _build_wled_client()
    try:
        client.set_effect(req.effect_id, speed=req.speed, intensity=req.intensity)
    except Exception as exc:  # noqa: BLE001
        logger.warning("set_effect failed: %s", exc)
    return {"status": "ok"}


class PresetRequest(BaseModel):
    slot: int
    name: str | None = None


@app.post("/api/manual/preset/save")
def save_preset(req: PresetRequest) -> dict[str, str]:
    client = _build_wled_client()
    client.save_preset(req.slot, req.name or f"Preset {req.slot}")
    return {"status": "ok"}


@app.post("/api/manual/preset/load")
def load_preset(req: PresetRequest) -> dict[str, str]:
    client = _build_wled_client()
    client.load_preset(req.slot)
    return {"status": "ok"}


# --------------------------------------------------------------------------
# Connection
# --------------------------------------------------------------------------
class NetworkSettingsUpdate(BaseModel):
    esp32_ip: str | None = None
    ddp_port: int | None = None
    wled_http_port: int | None = None
    connect_timeout_s: float | None = None
    send_timeout_s: float | None = None


@app.post("/api/settings/network")
def update_network_settings(req: NetworkSettingsUpdate) -> dict[str, Any]:
    updates = {k: v for k, v in req.model_dump().items() if v is not None}
    settings = settings_manager.update(network=updates)
    device_manager.client = _build_wled_client()
    return settings.to_dict()


@app.get("/api/connection/check")
def check_connection() -> dict[str, Any]:
    status = device_manager.check_once()
    return {"state": status.state.value, "last_error": status.last_error}


# --------------------------------------------------------------------------
# Diagnostics
# --------------------------------------------------------------------------
@app.get("/api/diagnostics/summary")
def diagnostics_summary() -> dict[str, Any]:
    return diagnostics.summary()


@app.get("/api/diagnostics/export", response_class=PlainTextResponse)
def diagnostics_export() -> str:
    return diagnostics.to_csv()


@app.post("/api/diagnostics/clear")
def diagnostics_clear() -> dict[str, str]:
    diagnostics.clear()
    return {"status": "cleared"}


# --------------------------------------------------------------------------
# Power safety
# --------------------------------------------------------------------------
@app.get("/api/power/check")
def power_check() -> dict[str, Any]:
    power = settings_manager.settings.power
    led_count = settings_manager.settings.led_layout.total_leds
    estimated = power.estimate_max_current_ma(led_count)
    return {
        "led_count": led_count,
        "estimated_max_current_ma": round(estimated, 1),
        "supply_max_ma": power.supply_max_amps * 1000,
        "wled_current_limit_ma": power.wled_current_limit_ma,
        "within_supply_limit": power.is_within_supply(led_count),
    }


# --------------------------------------------------------------------------
# WebSocket
# --------------------------------------------------------------------------
@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket) -> None:
    await websocket.accept()
    _ws_clients.add(websocket)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        pass
    finally:
        _ws_clients.discard(websocket)

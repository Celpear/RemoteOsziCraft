"""Headless OpenAPI service for Hantek/Tekway USB oscilloscopes."""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import RedirectResponse, Response

from dso import (
    ACQ_AVG,
    ACQ_MODE,
    COUPLING,
    DEPTH,
    DISPLAY_FORMAT,
    DISPLAY_MODE,
    FFT_WIN,
    KEYS,
    MATH_MODE,
    PROBE,
    SLOPE,
    TRIG_COUP,
    TRIG_MODE,
    TRIG_SRC,
    TRIG_TYPE,
    VDIV,
    WRITE_FIELDS,
    DsoError,
    list_usb_devices,
    scope,
    timebase_seconds,
)
from models import (
    ActionName,
    CaptureResponse,
    ConnectRequest,
    ConnectResponse,
    ControlResponse,
    DeviceListResponse,
    DisconnectResponse,
    HealthResponse,
    KeyRequest,
    MetaResponse,
    ScopeSettings,
    ServiceInfo,
    SettingsPatch,
    StatusResponse,
)

VERSION = "0.1.0"
ACTIONS = ["run", "stop", "runstop", "autoset", "single", "force", "half", "default", "menu"]
SPECIAL_FIELDS = {"tb_index", "trigger_mode_index", "store_depth"}


@asynccontextmanager
async def lifespan(_app: FastAPI):
    yield
    scope.close()


app = FastAPI(
    title="RemoteOsziCraft",
    version=VERSION,
    summary="Headless control and capture API for USB oscilloscopes with ID 049f:505a.",
    description=(
        "Local HTTP and WebSocket API for live settings, waveforms, and screenshots. "
        "The instruments use the Hantek/Tekway USB protocol. "
        "Only one program can claim the USB device at a time. "
        "The service binds to localhost and has no authentication."
    ),
    lifespan=lifespan,
    contact={"name": "RemoteOsziCraft"},
    license_info={"name": "MIT", "identifier": "MIT"},
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


def _http_error(exc: Exception, status: int = 503) -> HTTPException:
    message = str(exc)
    if "not connected" in message.lower() or "connect first" in message.lower():
        status = 409
    elif "unknown action" in message.lower() or "unknown key" in message.lower():
        status = 422
    elif "no dso" in message.lower() or "no longer connected" in message.lower() or "not found" in message.lower():
        status = 404
    return HTTPException(status_code=status, detail=message)


def _public_settings(settings: dict[str, Any]) -> dict[str, Any]:
    return {key: value for key, value in settings.items() if key != "raw"}


def _validate_patch(payload: SettingsPatch) -> dict[str, Any]:
    fields = payload.model_dump(exclude_none=True)
    extra = payload.model_extra or {}
    for key, value in extra.items():
        if key not in WRITE_FIELDS:
            raise HTTPException(status_code=422, detail=f"Unknown setting: {key}")
        fields[key] = value
    if not fields:
        raise HTTPException(status_code=422, detail="No settings to apply.")
    unknown_special = [key for key in fields if key not in WRITE_FIELDS and key not in SPECIAL_FIELDS]
    if unknown_special:
        raise HTTPException(status_code=422, detail=f"Unknown setting: {unknown_special[0]}")
    return fields


@app.get("/", include_in_schema=False)
def root():
    return RedirectResponse(url="/docs")


@app.get("/api", response_model=ServiceInfo, tags=["service"])
def service_info():
    return {
        "name": "RemoteOsziCraft",
        "version": VERSION,
        "docs": "/docs",
        "openapi": "/openapi.json",
        "redoc": "/redoc",
    }


@app.get("/api/health", response_model=HealthResponse, tags=["service"])
def health():
    return {"ok": True, "service": "RemoteOsziCraft", "connected": scope.connected()}


@app.get("/api/devices", response_model=DeviceListResponse, tags=["device"])
def devices():
    try:
        return {"devices": list_usb_devices()}
    except Exception as exc:
        raise _http_error(exc) from exc


@app.post("/api/connect", response_model=ConnectResponse, tags=["device"])
def connect_device(payload: ConnectRequest | None = None):
    selector = payload.model_dump(exclude_none=True) if payload else {}
    try:
        result = scope.connect(selector or None)
        settings = _public_settings(scope.read_settings())
        return {
            "connected": True,
            "device": result.get("device"),
            "selected": result.get("selected"),
            "settings": settings,
        }
    except Exception as exc:
        raise _http_error(exc) from exc


@app.post("/api/disconnect", response_model=DisconnectResponse, tags=["device"])
def disconnect_device():
    result = scope.disconnect()
    return {"connected": False, "device": None, "selected": result.get("selected")}


@app.get("/api/status", response_model=StatusResponse, tags=["device"])
def status():
    if not scope.connected():
        return {
            "connected": False,
            "device": None,
            "selected": scope.selected_device(),
            "settings": None,
        }
    try:
        return {
            "connected": True,
            "model": "DSO-1062D",
            "device": scope.current_device(),
            "selected": scope.selected_device(),
            "settings": _public_settings(scope.read_settings()),
        }
    except Exception as exc:
        raise _http_error(exc) from exc


@app.get("/api/meta", response_model=MetaResponse, tags=["device"])
def meta():
    return {
        "volt_div": VDIV,
        "probe": PROBE,
        "coupling": COUPLING,
        "trigger_sources": TRIG_SRC,
        "trigger_types": TRIG_TYPE,
        "trigger_modes": TRIG_MODE,
        "trigger_coupling": TRIG_COUP,
        "slopes": SLOPE,
        "acquire_modes": ACQ_MODE,
        "acquire_avg": ACQ_AVG,
        "depths": [{"value": key, "label": label} for key, label in DEPTH.items()],
        "timebases": [{"index": i, "seconds": timebase_seconds(i)} for i in range(32)],
        "display_formats": DISPLAY_FORMAT,
        "display_modes": DISPLAY_MODE,
        "math_modes": MATH_MODE,
        "fft_windows": FFT_WIN,
        "keys": KEYS,
        "actions": ACTIONS,
        "write_fields": sorted(WRITE_FIELDS),
    }


@app.get("/api/settings", response_model=ScopeSettings, tags=["control"])
def read_settings():
    try:
        return _public_settings(scope.read_settings())
    except Exception as exc:
        raise _http_error(exc) from exc


@app.patch("/api/settings", response_model=ControlResponse, tags=["control"])
def patch_settings(payload: SettingsPatch):
    fields = _validate_patch(payload)
    try:
        result = scope.apply(fields)
        return {"settings": result["settings"]}
    except Exception as exc:
        raise _http_error(exc) from exc


@app.post("/api/actions/{name}", response_model=ControlResponse, tags=["control"])
def run_action(name: ActionName):
    try:
        result = scope.action(name)
        return {"settings": result["settings"]}
    except Exception as exc:
        raise _http_error(exc) from exc


@app.post("/api/keys", response_model=ControlResponse, tags=["control"])
def press_key(payload: KeyRequest):
    try:
        if isinstance(payload.key, str) and payload.key not in KEYS:
            raise HTTPException(status_code=422, detail=f"Unknown key: {payload.key}")
        result = None
        for _ in range(payload.count):
            result = scope.press(payload.key)
        assert result is not None
        return {"settings": result["settings"], "menu_id": result.get("menu_id")}
    except HTTPException:
        raise
    except Exception as exc:
        raise _http_error(exc) from exc


@app.get("/api/capture", response_model=CaptureResponse, tags=["capture"])
def capture():
    try:
        payload = scope.capture()
        payload.pop("ok", None)
        return payload
    except Exception as exc:
        raise _http_error(exc) from exc


@app.get(
    "/api/screenshot",
    tags=["capture"],
    responses={200: {"content": {"image/png": {}}}},
    response_class=Response,
)
def screenshot():
    try:
        png = scope.screenshot_png()
        return Response(content=png, media_type="image/png")
    except Exception as exc:
        raise _http_error(exc) from exc


@app.websocket("/ws/capture")
async def websocket_waveforms(ws: WebSocket):
    await ws.accept()
    try:
        while True:
            try:
                payload = await asyncio.to_thread(scope.capture)
                payload.pop("ok", None)
            except Exception as exc:
                payload = {"error": str(exc), "connected": scope.connected()}
            await ws.send_json(payload)
            await asyncio.sleep(0.04)
    except WebSocketDisconnect:
        return

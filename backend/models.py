"""OpenAPI request and response models for the headless scope service."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class ErrorResponse(BaseModel):
    detail: str


class DeviceInfo(BaseModel):
    id: str
    bus: int
    address: int
    vid: int
    pid: int
    vid_hex: str
    pid_hex: str
    manufacturer: str | None = None
    product: str | None = None
    serial: str | None = None
    likely: bool = True
    label: str


class DeviceListResponse(BaseModel):
    devices: list[DeviceInfo]


class ConnectRequest(BaseModel):
    bus: int | None = Field(default=None, description="USB bus number of the selected scope.")
    address: int | None = Field(default=None, description="USB address of the selected scope.")
    vid: int | None = Field(default=None, description="USB vendor ID. Defaults to 0x049f.")
    pid: int | None = Field(default=None, description="USB product ID. Defaults to 0x505a.")


class ChannelSettings(BaseModel):
    id: int
    enabled: bool
    volt_div: float | None = None
    vb_index: int
    probe: int
    probe_index: int
    coupling: str
    coupling_index: int
    position: int
    bandwidth_limit: bool
    invert: bool


class ScopeSettings(BaseModel):
    model_config = ConfigDict(extra="allow")

    time_div: float | None = None
    tb_index: int
    trig_time_s: float
    window: bool
    menu_visible: bool
    menu_id: int
    screen_divs: float
    running: bool
    trigger_state: str
    trigger_source: str
    trigger_source_index: int
    trigger_type: str
    trigger_type_index: int
    trigger_mode: str
    trigger_mode_index: int
    trigger_coupling: str
    trigger_coupling_index: int
    trigger_slope: str
    trigger_slope_index: int
    trigger_level: float
    trigger_vpos: int
    trigger_hz: float | None = None
    holdoff_s: float
    pulse_negative: bool
    pulse_when: int
    pulse_time_s: float
    acquire_mode: str
    acquire_mode_index: int
    acquire_avg: int
    acquire_avg_index: int
    store_depth: int
    store_depth_label: str
    math_enabled: bool
    math_mode: str
    math_mode_index: int
    fft_source: int
    fft_window: str
    display_format: str
    display_format_index: int
    display_mode: str
    display_persist: int
    channels: list[ChannelSettings]


class StatusResponse(BaseModel):
    connected: bool
    model: str | None = None
    device: DeviceInfo | None = None
    selected: DeviceInfo | dict[str, Any] | None = None
    settings: ScopeSettings | None = None
    error: str | None = None


class ConnectResponse(BaseModel):
    connected: bool
    device: DeviceInfo | None = None
    selected: DeviceInfo | dict[str, Any] | None = None
    settings: ScopeSettings | None = None


class DisconnectResponse(BaseModel):
    connected: bool = False
    device: None = None
    selected: DeviceInfo | dict[str, Any] | None = None


class DepthOption(BaseModel):
    value: int
    label: str


class TimebaseOption(BaseModel):
    index: int
    seconds: float


class MetaResponse(BaseModel):
    volt_div: list[float]
    probe: list[int]
    coupling: list[str]
    trigger_sources: list[str]
    trigger_types: list[str]
    trigger_modes: list[str]
    trigger_coupling: list[str]
    slopes: list[str]
    acquire_modes: list[str]
    acquire_avg: list[int]
    depths: list[DepthOption]
    timebases: list[TimebaseOption]
    display_formats: list[str]
    display_modes: list[str]
    math_modes: list[str]
    fft_windows: list[str]
    keys: dict[str, int]
    actions: list[str]
    write_fields: list[str]


class MeasureSet(BaseModel):
    vmin: float | None = None
    vmax: float | None = None
    vpp: float | None = None
    vavg: float | None = None
    vrms: float | None = None
    freq: float | None = None
    period: float | None = None
    duty: float | None = None
    rise: float | None = None
    fall: float | None = None
    vhigh: float | None = None
    vlow: float | None = None


class ChannelTrace(BaseModel):
    id: int
    enabled: bool
    volt_div: float | None = None
    probe: int | None = None
    volts: list[float] = Field(default_factory=list)
    count: int | None = None
    dt: float | None = None
    t0: float | None = None
    measure: MeasureSet | None = None
    error: str | None = None


class CaptureResponse(BaseModel):
    model: str
    timestamp: float
    stopped: bool
    settings: ScopeSettings
    channels: list[ChannelTrace]


class SettingsPatch(BaseModel):
    model_config = ConfigDict(extra="allow")

    tb_index: int | None = Field(default=None, ge=0, le=31, description="Timebase index 0..31.")
    trigger_mode_index: int | None = Field(default=None, ge=0, le=1, description="0 = Auto, 1 = Normal.")
    store_depth: int | None = Field(default=None, description="Memory depth code: 0=4K, 2=20K, 4=40K, 6=1M.")


class ControlResponse(BaseModel):
    settings: ScopeSettings
    menu_id: int | None = None


class KeyRequest(BaseModel):
    key: str | int = Field(description="Front-panel key name from /api/meta or numeric key code.")
    count: int = Field(default=1, ge=1, le=50)


class HealthResponse(BaseModel):
    ok: bool
    service: str
    connected: bool


class ServiceInfo(BaseModel):
    name: str
    version: str
    docs: str
    openapi: str
    redoc: str


ActionName = Literal[
    "run",
    "stop",
    "runstop",
    "autoset",
    "single",
    "force",
    "half",
    "default",
    "menu",
]

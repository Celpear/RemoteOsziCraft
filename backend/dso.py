"""USB client for the Voltcraft DSO-1062D (Hantek/Tekway protocol)."""

from __future__ import annotations

import io
import struct
import threading
import time
from typing import Any

import usb.backend.libusb1
import usb.core
import usb.util
from PIL import Image

from palette import PALETTE

VID = 0x049F
PID = 0x505A
EP_OUT = 0x01
EP_IN = 0x82
MARKER = 0x53
COUNTS_PER_DIV = 25.0
CMD_GAP_S = 0.08

VDIV = [0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1.0, 2.0, 5.0, 10.0]
PROBE = [1, 10, 100, 1000]
COUPLING = ["DC", "AC", "GND"]
TRIG_STATE = ["Stop", "Ready", "Auto", "Trig'd", "Scan", "AStop", "Armed"]
TRIG_SRC = ["CH1", "CH2", "EXT", "EXT/5", "AC50"]
TRIG_TYPE = ["Edge", "Pulse", "Video", "Slope", "Overtime", "Alternate"]
TRIG_MODE = ["Auto", "Normal"]
TRIG_COUP = ["DC", "AC", "Noise", "HF", "LF"]
SLOPE = ["Rising", "Falling"]
ACQ_MODE = ["Normal", "Peak", "Average"]
ACQ_AVG = [4, 8, 16, 32, 64, 128, 256]
DEPTH = {0: "4K", 2: "20K", 4: "40K", 6: "1M"}
DISPLAY_FORMAT = ["YT", "XY"]
DISPLAY_MODE = ["Vectors", "Dots"]
MATH_MODE = ["CH1+CH2", "CH1-CH2", "CH2-CH1", "CH1*CH2", "CH1/CH2", "CH2/CH1", "FFT"]
FFT_WIN = ["Hanning", "Flat top", "Rectangular", "Bartlett", "Blackman"]

KEYS = {
    "menu": 0,
    "f1": 1,
    "f2": 2,
    "f3": 3,
    "f4": 4,
    "f5": 5,
    "f6": 6,
    "f7": 7,
    "measure": 12,
    "acquire": 13,
    "utility": 14,
    "cursor": 15,
    "display": 16,
    "autoset": 17,
    "single": 18,
    "runstop": 19,
    "default": 21,
    "math": 23,
    "ch1_menu": 24,
    "ch1_pos_down": 25,
    "ch1_pos_up": 26,
    "ch1_pos_zero": 27,
    "ch1_v_down": 28,
    "ch1_v_up": 29,
    "ch2_menu": 30,
    "ch2_pos_down": 31,
    "ch2_pos_up": 32,
    "ch2_pos_zero": 33,
    "ch2_v_down": 34,
    "ch2_v_up": 35,
    "horiz_menu": 36,
    "horiz_left": 37,
    "horiz_right": 38,
    "horiz_zero": 39,
    "tb_faster": 40,
    "tb_slower": 41,
    "trig_menu": 42,
    "trig_down": 43,
    "trig_up": 44,
    "trig_zero": 45,
    "trig_half": 46,
    "force": 47,
    "probe_check": 48,
}

# Fields the firmware applies immediately through a settings write.
WRITE_FIELDS = {
    "VERT-CH1-DISP",
    "VERT-CH1-VB",
    "VERT-CH1-COUP",
    "VERT-CH1-20MHZ",
    "VERT-CH1-PROBE",
    "VERT-CH1-RPHASE",
    "VERT-CH1-POS",
    "VERT-CH2-DISP",
    "VERT-CH2-VB",
    "VERT-CH2-COUP",
    "VERT-CH2-20MHZ",
    "VERT-CH2-PROBE",
    "VERT-CH2-RPHASE",
    "VERT-CH2-POS",
    "TRIG-TYPE",
    "TRIG-SRC",
    "TRIG-COUP",
    "TRIG-VPOS",
    "TRIG-HOLDTIME",
    "TRIG-EDGE-SLOPE",
    "TRIG-PULSE-NEG",
    "TRIG-PULSE-WHEN",
    "TRIG-PULSE-TIME",
    "TRIG-SLOPE-SET",
    "TRIG-SLOPE-WHEN",
    "TRIG-SLOPE-V1",
    "TRIG-SLOPE-V2",
    "TRIG-SLOPE-TIME",
    "TRIG-OVERTIME-NEG",
    "TRIG-OVERTIME-TIME",
    "HORIZ-TRIGTIME",
    "HORIZ-WIN-STATE",
    "MATH-DISP",
    "MATH-MODE",
    "MATH-FFT-SRC",
    "MATH-FFT-WIN",
    "DISPLAY-MODE",
    "DISPLAY-PERSIST",
    "DISPLAY-FORMAT",
    "DISPLAY-GRID-KIND",
    "ACQURIE-MODE",
    "ACQURIE-AVG-CNT",
    "ACQURIE-TYPE",
}


def timebase_seconds(index: int) -> float:
    base = (2e-9, 4e-9, 8e-9)[index % 3]
    return base * (10 ** (index // 3))


def _libusb_backend():
    candidates = [
        "/opt/homebrew/lib/libusb-1.0.dylib",
        "/usr/local/lib/libusb-1.0.dylib",
    ]

    def find_library(_name: str):
        import os

        for path in candidates:
            if os.path.exists(path):
                return path
        return None

    backend = usb.backend.libusb1.get_backend(find_library=find_library)
    if backend is None:
        backend = usb.backend.libusb1.get_backend()
    return backend


def _checksum(data: bytes) -> int:
    return sum(data) & 0xFF


def _frame(cmd: int, payload: bytes = b"") -> bytes:
    body = bytes([cmd]) + payload
    length = len(body) + 1
    packet = bytes([MARKER, length & 0xFF, (length >> 8) & 0xFF]) + body
    return packet + bytes([_checksum(packet)])


def _signed8(value: int) -> int:
    return value - 256 if value > 127 else value


def _label(table: list[str], index: int) -> str:
    return table[index] if 0 <= index < len(table) else str(index)


class DsoError(RuntimeError):
    pass


def _usb_string(dev: Any, index: int) -> str | None:
    if not index:
        return None
    try:
        value = usb.util.get_string(dev, index)
    except Exception:
        return None
    text = str(value).strip() if value else ""
    return text or None


def _device_label(info: dict[str, Any]) -> str:
    name = info.get("product") or info.get("manufacturer") or "USB device"
    mark = "Scope · " if info.get("likely") else ""
    return f"{mark}{name} · {info['vid_hex']}:{info['pid_hex']} · Bus {info['bus']} Addr. {info['address']}"


def list_usb_devices() -> list[dict[str, Any]]:
    backend = _libusb_backend()
    devices: list[dict[str, Any]] = []
    for dev in usb.core.find(find_all=True, backend=backend) or []:
        if int(dev.idVendor) != VID or int(dev.idProduct) != PID:
            continue
        manufacturer = _usb_string(dev, getattr(dev, "iManufacturer", 0))
        product = _usb_string(dev, getattr(dev, "iProduct", 0))
        serial = _usb_string(dev, getattr(dev, "iSerialNumber", 0))
        info = {
            "id": f"{dev.bus}:{dev.address}:{dev.idVendor:04x}:{dev.idProduct:04x}",
            "bus": int(dev.bus),
            "address": int(dev.address),
            "vid": int(dev.idVendor),
            "pid": int(dev.idProduct),
            "vid_hex": f"{dev.idVendor:04x}",
            "pid_hex": f"{dev.idProduct:04x}",
            "manufacturer": manufacturer,
            "product": product,
            "serial": serial,
            "likely": True,
        }
        info["label"] = _device_label(info)
        devices.append(info)
    devices.sort(key=lambda item: item["label"])
    return devices


class Dso1062d:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._dev = None
        self._buf = bytearray()
        self._layout: list[tuple[str, int]] | None = None
        self._claimed = False
        self._last_capture: dict[str, Any] | None = None
        self._selector: dict[str, Any] | None = None
        self._device_info: dict[str, Any] | None = None
        self._hold_closed = True

    def connected(self) -> bool:
        return self._dev is not None and self._claimed

    def current_device(self) -> dict[str, Any] | None:
        return dict(self._device_info) if self._device_info else None

    def selected_device(self) -> dict[str, Any] | None:
        return dict(self._selector) if self._selector else None

    def close(self) -> None:
        with self._lock:
            self._close_unlocked()

    def _close_unlocked(self) -> None:
        if self._dev is not None and self._claimed:
            try:
                usb.util.release_interface(self._dev, 0)
            except Exception:
                pass
        if self._dev is not None:
            try:
                usb.util.dispose_resources(self._dev)
            except Exception:
                pass
        self._dev = None
        self._claimed = False
        self._device_info = None
        self._buf.clear()

    def connect(self, selector: dict[str, Any] | None = None) -> dict[str, Any]:
        with self._lock:
            if selector is not None:
                self._selector = dict(selector) if selector else None
            self._hold_closed = False
            self._connect_unlocked()
            return {"ok": True, "device": self.current_device(), "selected": self.selected_device()}

    def disconnect(self) -> dict[str, Any]:
        with self._lock:
            self._hold_closed = True
            self._close_unlocked()
            return {"ok": True, "device": None, "selected": self.selected_device()}

    def _find_device_unlocked(self):
        backend = _libusb_backend()
        selector = self._selector or {}
        bus = selector.get("bus")
        address = selector.get("address")
        vid = int(selector.get("vid", VID))
        pid = int(selector.get("pid", PID))
        devices = list(usb.core.find(find_all=True, backend=backend) or [])
        if bus is not None and address is not None:
            for dev in devices:
                if int(dev.bus) == int(bus) and int(dev.address) == int(address):
                    return dev
        for dev in devices:
            if int(dev.idVendor) == vid and int(dev.idProduct) == pid:
                return dev
        if selector:
            raise DsoError("The selected USB device is no longer connected.")
        raise DsoError("No DSO-1062D scope found on USB (049f:505a). Connect a device from the list.")

    def _connect_unlocked(self) -> None:
        self._close_unlocked()
        dev = self._find_device_unlocked()
        try:
            dev.set_configuration()
        except usb.core.USBError:
            pass
        try:
            usb.util.claim_interface(dev, 0)
        except usb.core.USBError as exc:
            raise DsoError(f"Could not open the USB interface: {exc}") from exc
        self._dev = dev
        self._claimed = True
        self._device_info = {
            "id": f"{dev.bus}:{dev.address}:{dev.idVendor:04x}:{dev.idProduct:04x}",
            "bus": int(dev.bus),
            "address": int(dev.address),
            "vid": int(dev.idVendor),
            "pid": int(dev.idProduct),
            "vid_hex": f"{dev.idVendor:04x}",
            "pid_hex": f"{dev.idProduct:04x}",
            "manufacturer": _usb_string(dev, getattr(dev, "iManufacturer", 0)),
            "product": _usb_string(dev, getattr(dev, "iProduct", 0)),
            "serial": _usb_string(dev, getattr(dev, "iSerialNumber", 0)),
        }
        self._device_info["likely"] = self._device_info["vid"] == VID
        self._device_info["label"] = _device_label(self._device_info)
        self._drain_unlocked(0.25)
        self._sync_unlocked()
        if self._layout is None:
            self._layout = self._read_protocol_unlocked()

    def _drain_unlocked(self, seconds: float) -> None:
        assert self._dev is not None
        deadline = time.time() + seconds
        while time.time() < deadline:
            try:
                self._dev.read(EP_IN, 4096, timeout=60)
            except usb.core.USBTimeoutError:
                break
            except usb.core.USBError:
                break
        self._buf.clear()

    def _write_unlocked(self, packet: bytes) -> None:
        assert self._dev is not None
        self._dev.write(EP_OUT, packet, timeout=2000)
        time.sleep(CMD_GAP_S)

    def _read_frame_unlocked(self, timeout_s: float) -> bytes:
        assert self._dev is not None
        deadline = time.time() + timeout_s
        while time.time() < deadline:
            if len(self._buf) >= 3:
                if self._buf[0] not in (0x53, 0x43):
                    del self._buf[0]
                    continue
                total = 3 + self._buf[1] + (self._buf[2] << 8)
                if total < 4 or total > 20000:
                    del self._buf[0]
                    continue
                if len(self._buf) >= total:
                    packet = bytes(self._buf[:total])
                    del self._buf[:total]
                    if _checksum(packet[:-1]) != packet[-1]:
                        raise DsoError("Invalid checksum from the scope.")
                    return packet
            try:
                chunk = self._dev.read(EP_IN, 4096, timeout=250)
                self._buf.extend(chunk)
            except usb.core.USBTimeoutError:
                continue
        raise DsoError("Timed out while reading from the scope.")

    def _xfer_unlocked(self, cmd: int, payload: bytes = b"", timeout_s: float = 4.0) -> bytes:
        expect = cmd | 0x80
        last_error: Exception | None = None
        for _ in range(4):
            try:
                self._write_unlocked(_frame(cmd, payload))
                packet = self._read_frame_unlocked(timeout_s)
                if packet[3] != expect:
                    last_error = DsoError(
                        f"Unexpected reply 0x{packet[3]:02x}, expected 0x{expect:02x}."
                    )
                    continue
                return packet
            except (DsoError, usb.core.USBError) as exc:
                last_error = exc
                self._drain_unlocked(0.15)
        raise DsoError(str(last_error) if last_error else "Communication failed.")

    def _sync_unlocked(self) -> None:
        last_error: Exception | None = None
        for _ in range(8):
            try:
                packet = self._xfer_unlocked(0x00, b"PING", timeout_s=1.5)
                if packet[4:-1] == b"PING":
                    return
            except Exception as exc:
                last_error = exc
                time.sleep(0.1)
        raise DsoError(f"Scope did not answer the echo: {last_error}")

    def _read_file_unlocked(self, path: str) -> bytes:
        packet = self._xfer_unlocked(0x10, b"\x00" + path.encode("ascii"), timeout_s=5.0)
        chunks: list[bytes] = []
        while True:
            if packet[3] != 0x90 or len(packet) < 6:
                raise DsoError(f"Unexpected file reply for {path}.")
            sub = packet[4]
            if sub == 0x01:
                chunks.append(packet[5:-1])
                packet = self._read_frame_unlocked(5.0)
                continue
            if sub == 0x02:
                return b"".join(chunks)
            raise DsoError(f"Unknown file subcommand {sub} for {path}.")

    def _read_protocol_unlocked(self) -> list[tuple[str, int]]:
        text = self._read_file_unlocked("/protocol.inf").decode("latin1")
        layout: list[tuple[str, int]] = []
        for raw in text.splitlines():
            line = raw.strip()
            if not line.startswith("[") or "]" not in line:
                continue
            name, rest = line[1:].split("]", 1)
            name = name.strip()
            if name in {"TOTAL", "VERSION", "START", "END"}:
                continue
            layout.append((name, int(rest.strip())))
        if not layout:
            raise DsoError("protocol.inf from the scope is empty.")
        return layout

    def _decode_settings(self, payload: bytes) -> dict[str, int]:
        assert self._layout is not None
        values: dict[str, int] = {}
        offset = 0
        for name, size in self._layout:
            raw = payload[offset : offset + size]
            if len(raw) != size:
                raise DsoError("Settings block is shorter than protocol.inf.")
            if size == 1:
                values[name] = raw[0]
            elif size == 2:
                values[name] = struct.unpack("<h", raw)[0]
            elif size == 8:
                values[name] = struct.unpack("<q", raw)[0]
            else:
                values[name] = int.from_bytes(raw, "little", signed=False)
            offset += size
        return values

    def _encode_settings(self, values: dict[str, int]) -> bytes:
        assert self._layout is not None
        out = bytearray()
        for name, size in self._layout:
            value = int(values[name])
            if size == 1:
                out.append(value & 0xFF)
            elif size == 2:
                out += struct.pack("<h", value)
            elif size == 8:
                out += struct.pack("<q", value)
            else:
                out += int(value).to_bytes(size, "little", signed=False)
        return bytes(out)

    def _read_raw_settings_unlocked(self) -> dict[str, int]:
        packet = self._xfer_unlocked(0x01, timeout_s=4.0)
        return self._decode_settings(packet[4:-1])

    def _write_raw_settings_unlocked(self, values: dict[str, int]) -> None:
        packet = self._xfer_unlocked(0x11, self._encode_settings(values), timeout_s=5.0)
        status = packet[4] if len(packet) > 4 else 0xFF
        if status != 0:
            raise DsoError(f"Scope rejected the setting (status {status}).")
        time.sleep(0.28)

    def _press_unlocked(self, key: int, count: int = 1) -> int:
        packet = self._xfer_unlocked(0x13, bytes([key & 0xFF, count & 0xFF]), timeout_s=3.0)
        time.sleep(0.12)
        return packet[4] if len(packet) > 4 else -1

    def _wait_field_unlocked(self, field: str, expected: int, timeout_s: float = 1.6) -> dict[str, int]:
        deadline = time.time() + timeout_s
        latest = self._read_raw_settings_unlocked()
        while time.time() < deadline:
            if int(latest.get(field, expected + 1)) == expected:
                return latest
            time.sleep(0.12)
            latest = self._read_raw_settings_unlocked()
        return latest

    def _ensure_unlocked(self) -> None:
        if self._hold_closed or not self.connected():
            raise DsoError("USB device is not connected. Call connect first.")

    def read_settings(self) -> dict[str, Any]:
        with self._lock:
            self._ensure_unlocked()
            return self._public_settings(self._read_raw_settings_unlocked())

    def _public_settings(self, raw: dict[str, int]) -> dict[str, Any]:
        tb_index = int(raw.get("HORIZ-TB", 0))
        menu_visible = bool(raw.get("CONTROL-DISP-MENU", 1))
        channels = []
        for idx in (1, 2):
            vb = int(raw.get(f"VERT-CH{idx}-VB", 0))
            probe = int(raw.get(f"VERT-CH{idx}-PROBE", 0))
            coup = int(raw.get(f"VERT-CH{idx}-COUP", 0))
            channels.append(
                {
                    "id": idx,
                    "enabled": bool(raw.get(f"VERT-CH{idx}-DISP", 0)),
                    "volt_div": VDIV[vb] if 0 <= vb < len(VDIV) else None,
                    "vb_index": vb,
                    "probe": PROBE[probe] if 0 <= probe < len(PROBE) else 1,
                    "probe_index": probe,
                    "coupling": _label(COUPLING, coup),
                    "coupling_index": coup,
                    "position": int(raw.get(f"VERT-CH{idx}-POS", 0)),
                    "bandwidth_limit": bool(raw.get(f"VERT-CH{idx}-20MHZ", 0)),
                    "invert": bool(raw.get(f"VERT-CH{idx}-RPHASE", 0)),
                }
            )
        freq_mhz = int(raw.get("TRIG-FREQUENCY", 0))
        state = int(raw.get("TRIG-STATE", 0))
        src = int(raw.get("TRIG-SRC", 0))
        trig_type = int(raw.get("TRIG-TYPE", 0))
        trig_mode = int(raw.get("TRIG-MODE", 0))
        trig_coup = int(raw.get("TRIG-COUP", 0))
        slope = int(raw.get("TRIG-EDGE-SLOPE", 0))
        src_ch = channels[src] if src in (0, 1) else channels[0]
        vdiv = (src_ch["volt_div"] or 1.0) * (src_ch["probe"] or 1)
        level = ((int(raw.get("TRIG-VPOS", 0)) - src_ch["position"]) / COUNTS_PER_DIV) * vdiv
        depth = int(raw.get("ACQURIE-STORE-DEPTH", 0))
        acq_mode = int(raw.get("ACQURIE-MODE", 0))
        avg = int(raw.get("ACQURIE-AVG-CNT", 0))
        math_mode = int(raw.get("MATH-MODE", 0))
        fft_win = int(raw.get("MATH-FFT-WIN", 0))
        return {
            "time_div": timebase_seconds(tb_index) if 0 <= tb_index <= 31 else None,
            "tb_index": tb_index,
            "trig_time_s": int(raw.get("HORIZ-TRIGTIME", 0)) * 1e-12,
            "window": bool(raw.get("HORIZ-WIN-STATE", 0)),
            "menu_visible": menu_visible,
            "menu_id": int(raw.get("CONTROL-MENUID", 0)),
            "screen_divs": 16.0 if menu_visible else 19.2,
            "running": state != 0,
            "trigger_state": _label(TRIG_STATE, state),
            "trigger_source": _label(TRIG_SRC, src),
            "trigger_source_index": src,
            "trigger_type": _label(TRIG_TYPE, trig_type),
            "trigger_type_index": trig_type,
            "trigger_mode": _label(TRIG_MODE, trig_mode),
            "trigger_mode_index": trig_mode,
            "trigger_coupling": _label(TRIG_COUP, trig_coup),
            "trigger_coupling_index": trig_coup,
            "trigger_slope": _label(SLOPE, slope),
            "trigger_slope_index": slope,
            "trigger_level": level,
            "trigger_vpos": int(raw.get("TRIG-VPOS", 0)),
            "trigger_hz": freq_mhz / 1000.0 if freq_mhz else None,
            "holdoff_s": int(raw.get("TRIG-HOLDTIME", 0)) * 1e-12,
            "pulse_negative": bool(raw.get("TRIG-PULSE-NEG", 0)),
            "pulse_when": int(raw.get("TRIG-PULSE-WHEN", 0)),
            "pulse_time_s": int(raw.get("TRIG-PULSE-TIME", 0)) * 1e-12,
            "acquire_mode": _label(ACQ_MODE, acq_mode),
            "acquire_mode_index": acq_mode,
            "acquire_avg": ACQ_AVG[avg] if 0 <= avg < len(ACQ_AVG) else avg,
            "acquire_avg_index": avg,
            "store_depth": depth,
            "store_depth_label": DEPTH.get(depth, str(depth)),
            "math_enabled": bool(raw.get("MATH-DISP", 0)),
            "math_mode": _label(MATH_MODE, math_mode),
            "math_mode_index": math_mode,
            "fft_source": int(raw.get("MATH-FFT-SRC", 0)) + 1,
            "fft_window": _label(FFT_WIN, fft_win),
            "display_format": _label(DISPLAY_FORMAT, int(raw.get("DISPLAY-FORMAT", 0))),
            "display_format_index": int(raw.get("DISPLAY-FORMAT", 0)),
            "display_mode": _label(DISPLAY_MODE, int(raw.get("DISPLAY-MODE", 0))),
            "display_persist": int(raw.get("DISPLAY-PERSIST", 0)),
            "channels": channels,
            "raw": raw,
        }

    def _read_waveform_unlocked(self, channel: int) -> list[int]:
        packet = self._xfer_unlocked(0x02, bytes([0x01, channel]), timeout_s=8.0)
        samples = bytearray()
        expected: int | None = None
        while True:
            if packet[3] != 0x82 or len(packet) < 6:
                raise DsoError("Unexpected waveform reply.")
            sub = packet[4]
            if sub == 0x00:
                body = packet[5:-1]
                if len(body) >= 3:
                    expected = body[0] | (body[1] << 8) | (body[2] << 16)
                packet = self._read_frame_unlocked(8.0)
                continue
            if sub == 0x01:
                body = packet[5:-1]
                if body and body[0] in (0, 1):
                    samples.extend(body[1:])
                else:
                    samples.extend(body)
                packet = self._read_frame_unlocked(8.0)
                continue
            if sub == 0x02:
                break
            if sub == 0x03:
                raise DsoError("No sample data for this channel.")
            raise DsoError(f"Unknown waveform subcommand {sub}.")
        if expected is not None and not samples:
            raise DsoError("Waveform length does not match.")
        return [_signed8(b) for b in samples]

    def _trace_from_samples(
        self, ch: dict[str, Any], samples: list[int], settings: dict[str, Any]
    ) -> dict[str, Any]:
        vdiv = ch["volt_div"] or 1.0
        probe = ch["probe"] or 1
        pos = ch["position"]
        signed = [-s for s in samples] if ch.get("invert") else samples
        volts = [((sample - pos) / COUNTS_PER_DIV) * vdiv * probe for sample in signed]
        n = len(samples)
        dt = (settings["time_div"] or 0.0) * settings["screen_divs"] / n if n else 0.0
        t0 = -(n / 2.0) * dt + (settings["trig_time_s"] or 0.0)
        return {
            "id": ch["id"],
            "enabled": True,
            "volt_div": ch["volt_div"],
            "probe": ch["probe"],
            "volts": volts,
            "count": n,
            "dt": dt,
            "t0": t0,
            "measure": _measure(volts, dt),
        }

    def capture(self) -> dict[str, Any]:
        with self._lock:
            self._ensure_unlocked()
            try:
                settings = self._public_settings(self._read_raw_settings_unlocked())
                public = {k: v for k, v in settings.items() if k != "raw"}
                if not settings["running"] and self._last_capture:
                    frozen = dict(self._last_capture)
                    frozen["settings"] = public
                    frozen["stopped"] = True
                    frozen["timestamp"] = time.time()
                    return frozen
                traces = []
                for ch in settings["channels"]:
                    trace: dict[str, Any] = {
                        "id": ch["id"],
                        "enabled": ch["enabled"],
                        "volt_div": ch["volt_div"],
                        "probe": ch["probe"],
                        "volts": [],
                    }
                    if ch["enabled"] and settings["running"]:
                        try:
                            samples = self._read_waveform_unlocked(ch["id"] - 1)
                            trace = self._trace_from_samples(ch, samples, settings)
                        except DsoError as exc:
                            trace["error"] = str(exc)
                    traces.append(trace)
                payload = {
                    "ok": True,
                    "model": "DSO-1062D",
                    "timestamp": time.time(),
                    "stopped": not settings["running"],
                    "settings": public,
                    "channels": traces,
                }
                if settings["running"]:
                    self._last_capture = payload
                return payload
            except (DsoError, usb.core.USBError) as exc:
                self._close_unlocked()
                raise DsoError(str(exc)) from exc

    def press(self, key: str | int) -> dict[str, Any]:
        code = KEYS[key] if isinstance(key, str) else int(key)
        with self._lock:
            self._ensure_unlocked()
            menu = self._press_unlocked(code)
            settings = self._public_settings(self._read_raw_settings_unlocked())
            return {"ok": True, "menu_id": menu, "settings": {k: v for k, v in settings.items() if k != "raw"}}

    def action(self, name: str) -> dict[str, Any]:
        with self._lock:
            self._ensure_unlocked()
            raw = self._read_raw_settings_unlocked()
            if name == "run":
                if int(raw.get("TRIG-STATE", 0)) == 0:
                    self._press_unlocked(KEYS["runstop"])
            elif name == "stop":
                if int(raw.get("TRIG-STATE", 0)) != 0:
                    self._press_unlocked(KEYS["runstop"])
                    time.sleep(0.2)
            elif name == "runstop":
                self._press_unlocked(KEYS["runstop"])
            elif name == "autoset":
                self._press_unlocked(KEYS["autoset"])
                time.sleep(0.8)
            elif name == "single":
                self._press_unlocked(KEYS["single"])
                deadline = time.time() + 4.0
                while time.time() < deadline:
                    raw = self._read_raw_settings_unlocked()
                    if int(raw.get("TRIG-STATE", 1)) == 0:
                        break
                    time.sleep(0.15)
            elif name == "force":
                self._press_unlocked(KEYS["force"])
            elif name == "half":
                self._press_unlocked(KEYS["trig_half"])
            elif name == "default":
                self._press_unlocked(KEYS["default"])
                time.sleep(0.8)
            elif name == "menu":
                self._press_unlocked(KEYS["menu"])
            else:
                raise DsoError(f"Unknown action: {name}")
            settings = self._public_settings(self._read_raw_settings_unlocked())
            return {"ok": True, "settings": {k: v for k, v in settings.items() if k != "raw"}}

    def apply(self, fields: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            self._ensure_unlocked()
            raw = self._read_raw_settings_unlocked()
            pending = dict(raw)
            special_tb = fields.get("tb_index")
            special_mode = fields.get("trigger_mode_index")
            special_depth = fields.get("store_depth")
            for key, value in fields.items():
                if key in WRITE_FIELDS:
                    pending[key] = int(value)
            if pending != raw:
                self._write_raw_settings_unlocked(pending)
            if special_tb is not None:
                self._set_timebase_unlocked(int(special_tb))
            if special_mode is not None:
                self._set_trigger_mode_unlocked(int(special_mode))
            if special_depth is not None:
                self._set_depth_unlocked(int(special_depth))
            if fields.get("VERT-CH1-POS") is not None:
                self._set_channel_position_unlocked(1, int(fields["VERT-CH1-POS"]))
            if fields.get("VERT-CH2-POS") is not None:
                self._set_channel_position_unlocked(2, int(fields["VERT-CH2-POS"]))
            settings = self._public_settings(self._read_raw_settings_unlocked())
            return {"ok": True, "settings": {k: v for k, v in settings.items() if k != "raw"}}

    def _set_channel_position_unlocked(self, channel: int, target: int) -> None:
        field = f"VERT-CH{channel}-POS"
        target = max(-500, min(500, int(round(target))))
        current = int(self._read_raw_settings_unlocked().get(field, 0))
        if current == target:
            return
        raw = self._read_raw_settings_unlocked()
        self._write_raw_settings_unlocked({**raw, field: target})
        current = int(self._read_raw_settings_unlocked().get(field, 0))
        if current == target:
            return

        up = KEYS["ch1_pos_up"] if channel == 1 else KEYS["ch2_pos_up"]
        down = KEYS["ch1_pos_down"] if channel == 1 else KEYS["ch2_pos_down"]
        self._press_unlocked(up)
        probed = int(self._read_raw_settings_unlocked().get(field, 0))
        if probed == current:
            self._press_unlocked(down)
            probed = int(self._read_raw_settings_unlocked().get(field, 0))
        up_increases = probed > current or (probed == current and target > current)
        current = probed
        for _ in range(600):
            if current == target:
                return
            need_up = (target > current) == up_increases
            self._press_unlocked(up if need_up else down)
            nxt = int(self._read_raw_settings_unlocked().get(field, 0))
            if nxt == current:
                break
            if (target - nxt) * (target - current) < 0 and nxt != target:
                current = nxt
                break
            current = nxt
        if current != target:
            raise DsoError(f"Could not set channel {channel} position to {target}.")

    def _set_timebase_unlocked(self, target: int) -> None:
        target = max(0, min(31, target))
        for _ in range(40):
            current = int(self._read_raw_settings_unlocked().get("HORIZ-TB", 0))
            if current == target:
                return
            self._press_unlocked(KEYS["tb_slower"] if current < target else KEYS["tb_faster"])
            self._wait_field_unlocked("HORIZ-TB", current + (1 if current < target else -1))
        raise DsoError("Could not set the timebase.")

    def _set_trigger_mode_unlocked(self, target: int) -> None:
        target = 1 if target else 0
        self._press_unlocked(KEYS["trig_menu"])
        for _ in range(4):
            current = int(self._read_raw_settings_unlocked().get("TRIG-MODE", 0))
            if current == target:
                return
            self._press_unlocked(KEYS["f4"])
            self._wait_field_unlocked("TRIG-MODE", target)
        raise DsoError("Could not set the trigger mode.")

    def _set_depth_unlocked(self, target: int) -> None:
        self._press_unlocked(KEYS["acquire"])
        for _ in range(8):
            current = int(self._read_raw_settings_unlocked().get("ACQURIE-STORE-DEPTH", -1))
            if current == target:
                return
            self._press_unlocked(KEYS["f5"])
            time.sleep(0.2)
        raise DsoError("Could not set memory depth.")

    def screenshot_png(self) -> bytes:
        with self._lock:
            self._ensure_unlocked()
            self._write_unlocked(_frame(0x20))
            data = bytearray()
            while True:
                packet = self._read_frame_unlocked(8.0)
                if packet[3] != 0xA0 or len(packet) < 6:
                    raise DsoError("Unexpected screenshot reply.")
                if packet[4] == 0x01:
                    data.extend(packet[5:-1])
                    continue
                if packet[4] == 0x02:
                    break
                raise DsoError("Screenshot aborted.")
        if len(data) < 800 * 480:
            raise DsoError(f"Screenshot incomplete ({len(data)} bytes).")
        image = Image.frombytes("P", (800, 480), bytes(data[: 800 * 480]))
        flat: list[int] = []
        for rgb in PALETTE:
            flat.extend(rgb)
        image.putpalette(flat)
        image = image.transpose(Image.FLIP_TOP_BOTTOM).convert("RGB")
        out = io.BytesIO()
        image.save(out, format="PNG")
        return out.getvalue()


def _measure(volts: list[float], dt: float) -> dict[str, float | None]:
    empty = {
        "vmin": None,
        "vmax": None,
        "vpp": None,
        "vavg": None,
        "vrms": None,
        "freq": None,
        "period": None,
        "duty": None,
        "rise": None,
        "fall": None,
        "vhigh": None,
        "vlow": None,
    }
    if not volts:
        return empty
    vmin = min(volts)
    vmax = max(volts)
    vavg = sum(volts) / len(volts)
    vrms = (sum(v * v for v in volts) / len(volts)) ** 0.5
    ordered = sorted(volts)
    vlow = ordered[max(0, int(len(ordered) * 0.1))]
    vhigh = ordered[min(len(ordered) - 1, int(len(ordered) * 0.9))]
    freq = period = duty = rise = fall = None
    span = vmax - vmin
    if dt > 0 and span > 1e-9:
        mid = (vlow + vhigh) / 2.0
        rising = []
        high_count = 0
        for i in range(1, len(volts)):
            if volts[i] >= mid:
                high_count += 1
            if volts[i - 1] < mid <= volts[i]:
                rising.append(i)
        duty = high_count / len(volts)
        if len(rising) >= 2:
            periods = [rising[i] - rising[i - 1] for i in range(1, len(rising))]
            mean_period = sum(periods) / len(periods)
            if mean_period > 0:
                period = mean_period * dt
                freq = 1.0 / period
        lo = vlow + 0.1 * (vhigh - vlow)
        hi = vlow + 0.9 * (vhigh - vlow)
        for i in range(1, len(volts)):
            if volts[i - 1] < lo <= volts[i]:
                for j in range(i, len(volts)):
                    if volts[j] >= hi:
                        rise = (j - i) * dt
                        break
                break
        for i in range(1, len(volts)):
            if volts[i - 1] > hi and volts[i] <= hi:
                for j in range(i, len(volts)):
                    if volts[j] <= lo:
                        fall = (j - i) * dt
                        break
                break
    return {
        "vmin": vmin,
        "vmax": vmax,
        "vpp": span,
        "vavg": vavg,
        "vrms": vrms,
        "freq": freq,
        "period": period,
        "duty": duty,
        "rise": rise,
        "fall": fall,
        "vhigh": vhigh,
        "vlow": vlow,
    }


scope = Dso1062d()

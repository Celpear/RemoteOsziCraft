# RemoteOsziCraft

![RemoteOsziCraft showing a live two-channel capture](docs/screenshot.png)

Independent Vue app for live viewing and remote control of USB oscilloscopes on the Hantek/Tekway platform. Control, samples, screenshots, and analysis run in the browser over WebUSB. RemoteOsziCraft is not an official program from Voltcraft, Hantek, or Tekway.

The instruments do not speak SCPI. They use the Hantek/Tekway USB protocol. The app filters on USB ID `049f:505a`. WebUSB works in Chrome, Edge, or Opera. Safari and Firefox do not support it.

The UI follows the browser language: German when the preferred language starts with `de`, otherwise English.

## Live demo

[https://celpear.github.io/RemoteOsziCraft/](https://celpear.github.io/RemoteOsziCraft/)

Open the demo in Chrome, Edge, or Opera. Plug in the oscilloscope, click **Choose device**, and allow it in the browser dialog. WebUSB needs HTTPS or localhost.

## Supported devices

The USB ID `049f:505a` and the same vendor protocol are what matter. Other series with a different USB ID are not supported.

| Device | USB ID | Status |
| --- | --- | --- |
| Voltcraft DSO-1062D | `049f:505a` | tested |
| Voltcraft DSO-3062C | `049f:505a` | same USB ID, not checked individually |
| Hantek DSO5062B / DSO5102B / DSO5202B | `049f:505a` | same platform, not checked individually |
| Tekway DST1062B / DST1102B / DST1202B | `049f:505a` | same platform, not checked individually |

Not supported, among others: Hantek 6022BE, DSO2xxx, DSO3xxx, and other devices without `049f:505a`.

## Requirements

The browser app needs:

- Node.js for development and for building the static files
- Chrome, Edge, or Opera
- A secure context: `http://127.0.0.1`, `http://localhost`, or HTTPS

The headless API needs:

- Python 3.11 or newer
- `libusb`
- The Python packages in `requirements.txt`

The browser app and the headless API cannot use the oscilloscope at the same time. Only one program can claim the USB device.

## Hardware setup

Plug the USB cable into the **rear USB device port** of the oscilloscope, power the instrument on, and leave acquisition running (not STOP). No other program may have the device open at the same time.

## Development

```bash
chmod +x start.sh
./start.sh
```

Then open [http://127.0.0.1:5173](http://127.0.0.1:5173) in Chrome, Edge, or Opera.

On first use, click **Choose device** and allow the oscilloscope in the browser dialog.

## Static export

The production build is a static site. It can be hosted on GitHub Pages, any HTTPS static host, or a local static server.

```bash
chmod +x build.sh
./build.sh
```

The files are written to `frontend/dist`. Asset paths are relative, so the same build works at the site root or in a subdirectory.

Local preview of the static build:

```bash
cd frontend
npm run preview
```

Then open [http://127.0.0.1:4173](http://127.0.0.1:4173).

Opening `frontend/dist/index.html` directly as a `file://` URL will not work. WebUSB needs localhost or HTTPS.

GitHub Pages publishes the live demo from this repository: [https://celpear.github.io/RemoteOsziCraft/](https://celpear.github.io/RemoteOsziCraft/).

## Headless API

The Python service talks to the oscilloscope over USB and exposes a local OpenAPI interface. Use it to build your own application, script captures, or drive the instrument without the Vue UI.

```bash
chmod +x start-backend.sh
./start-backend.sh
```

The service listens on [http://127.0.0.1:8765](http://127.0.0.1:8765).

- Swagger UI: [http://127.0.0.1:8765/docs](http://127.0.0.1:8765/docs)
- ReDoc: [http://127.0.0.1:8765/redoc](http://127.0.0.1:8765/redoc)
- OpenAPI schema: [http://127.0.0.1:8765/openapi.json](http://127.0.0.1:8765/openapi.json)

The API binds to localhost and has no authentication. Connect explicitly before reading or writing the instrument:

```bash
curl http://127.0.0.1:8765/api/devices
curl -X POST http://127.0.0.1:8765/api/connect -H "Content-Type: application/json" -d "{}"
curl http://127.0.0.1:8765/api/capture
curl -X PATCH http://127.0.0.1:8765/api/settings -H "Content-Type: application/json" -d '{"tb_index":15}'
curl -X POST http://127.0.0.1:8765/api/actions/autoset
curl http://127.0.0.1:8765/api/screenshot --output scope.png
```

Live captures are also available on `ws://127.0.0.1:8765/ws/capture`.

Useful routes:

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/devices` | List matching USB scopes |
| `POST` | `/api/connect` | Claim a scope |
| `POST` | `/api/disconnect` | Release the USB device |
| `GET` | `/api/status` | Connection and current settings |
| `GET` | `/api/meta` | Enumerations, timebases, keys, writable fields |
| `GET` | `/api/settings` | Read settings |
| `PATCH` | `/api/settings` | Write settings, timebase, trigger mode, depth, or channel position |
| `POST` | `/api/actions/{name}` | `run`, `stop`, `autoset`, `single`, `force`, `default`, and related actions |
| `POST` | `/api/keys` | Press a front-panel key |
| `GET` | `/api/capture` | One waveform capture with measurements |
| `GET` | `/api/screenshot` | PNG of the instrument display |
| `WS` | `/ws/capture` | Stream captures |

On macOS, install `libusb` with Homebrew if it is missing: `brew install libusb`.

## Views

The UI is split into groups: Signal, Spectrum, Statistics, Digital, and Device.

- Signal: YT, XY, Math, eye diagram, jitter, history, search, mask
- Spectrum: FFT with harmonics, THD, THD+N, SINAD and occupied bandwidth, frequency analyzer, spectrogram, Mel, Mel spectrogram, third-octave/octave, cepstrum, Bode, coherence
- Statistics: histogram, trend, measurements with statistics and limits, power
- Digital: software logic on CH1/CH2 with UART/I2C/SPI/1-Wire, CAN decoder
- Device: screenshot of the scope display

Math can add, subtract, multiply, divide, invert, integrate, differentiate, apply high-res averaging, and low-pass or high-pass filter. FFT can average or peak-hold. YT has cursors, persistence, and phosphor.

Also included: reference trace, mask test against the reference, history of recent captures, search for edges, pulse width, runts and glitches, plus CSV, PNG, measurement log, and report export.

The frequency analyzer uses the analog samples and the instrument hardware counter. The usable upper limit is the Nyquist frequency of the current timebase, capped by the analog bandwidth of the model.

Mel and Mel spectrogram are meant for audible signals. Bode and coherence need both channels. The eye diagram and jitter need a periodic signal with a measurable frequency. Power needs voltage and current on two channels.

A real multi-channel logic analyzer is not possible with these instruments. The logic view digitizes CH1 and CH2 by threshold and decodes UART, I2C, SPI, or 1-Wire. Clean levels and a fast enough timebase are required.

UART supports baud, data bits, parity, stop bits, and invert. SPI has the four modes, MSB/LSB, 8 or 16 bit, CLK assignment, and idle gap. I2C can swap SCL/SDA and use 7- or 10-bit addresses. Per-channel invert, hysteresis, threshold presets, 1-Wire overdrive, and export of the decoded table are also available.

CAN is decoded from the analog samples. Prefer CH1 on CANH and CH2 on CANL, with a differential source. Classic CAN from 10 kbit/s to 1 Mbit/s is the target. CAN FD stays limited because of 8-bit samples and USB capture rate. The instrument has no hardware protocol trigger; decoding runs after capture.

The sections Controls, USB device, Settings, Results, Export, and Scope controls can be collapsed. USB collapses after a successful connection. View, analysis channel, logic, collapse state, and similar UI settings stay stored locally in the browser. **Reset UI** restores the default interface. **Scope default** loads the default setup on the instrument.

## License and disclaimer

RemoteOsziCraft is released under the [MIT License](LICENSE).

RemoteOsziCraft is unofficial software. Device and manufacturer names are used only to identify compatible hardware.

---

Supported by AI.

import { t } from "./i18n.js";
import { PALETTE } from "./palette.js";
import {
  CMD_GAP_MS,
  KEYS,
  PID,
  VID,
  WRITE_FIELDS,
  publicSettings,
  traceFromSamples,
} from "./protocol.js";

const MARKER = 0x53;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function checksum(bytes) {
  let sum = 0;
  for (const value of bytes) sum = (sum + value) & 0xff;
  return sum;
}

function frame(cmd, payload = []) {
  const body = [cmd, ...payload];
  const length = body.length + 1;
  const packet = [MARKER, length & 0xff, (length >> 8) & 0xff, ...body];
  packet.push(checksum(packet));
  return new Uint8Array(packet);
}

function signed8(value) {
  return value > 127 ? value - 256 : value;
}

export function webUsbSupported() {
  return typeof navigator !== "undefined" && Boolean(navigator.usb);
}

export class DsoUsb {
  constructor() {
    this.device = null;
    this.interfaceNumber = 0;
    this.epOut = 1;
    this.epIn = 2;
    this.layout = null;
    this.buf = [];
    this.lastCapture = null;
    this.reader = null;
    this.closed = true;
    this.lock = Promise.resolve();
  }

  connected() {
    return Boolean(this.device?.opened) && !this.closed;
  }

  async withLock(fn) {
    let release;
    const previous = this.lock;
    this.lock = new Promise((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  async requestDevice() {
    if (!webUsbSupported()) throw new Error(t("error.webusbShort"));
    return navigator.usb.requestDevice({
      filters: [{ vendorId: VID, productId: PID }, { vendorId: VID }],
    });
  }

  async permittedDevices() {
    if (!webUsbSupported()) return [];
    const devices = await navigator.usb.getDevices();
    return devices.map((device, index) => this.describe(device, index));
  }

  describe(device, index = 0) {
    const vid = device.vendorId.toString(16).padStart(4, "0");
    const pid = device.productId.toString(16).padStart(4, "0");
    const name = device.productName || device.manufacturerName || t("usb.fallbackName");
    const likely = device.vendorId === VID;
    return {
      id: `${vid}:${pid}:${device.serialNumber || index}`,
      vid: device.vendorId,
      pid: device.productId,
      label: `${likely ? t("usb.scopePrefix") : ""}${name} · ${vid}:${pid}`,
      device,
      likely,
    };
  }

  async connect(device) {
    return this.withLock(async () => {
      await this.closeUnlocked();
      this.device = device;
      await device.open();
      if (device.configuration === null) await device.selectConfiguration(1);
      const iface = device.configuration.interfaces[0];
      this.interfaceNumber = iface.interfaceNumber;
      await device.claimInterface(this.interfaceNumber);
      const endpoints = iface.alternates[0].endpoints;
      const out = endpoints.find((item) => item.direction === "out" && item.type === "bulk");
      const inn = endpoints.find((item) => item.direction === "in" && item.type === "bulk");
      this.epOut = out?.endpointNumber ?? 1;
      this.epIn = inn?.endpointNumber ?? 2;
      this.closed = false;
      this.buf = [];
      this.startReader();
      await sleep(120);
      this.buf = [];
      await this.syncUnlocked();
      if (!this.layout) this.layout = await this.readProtocolUnlocked();
      return this.describe(device);
    });
  }

  async disconnect() {
    return this.withLock(async () => {
      await this.closeUnlocked();
    });
  }

  startReader() {
    const device = this.device;
    this.reader = (async () => {
      while (!this.closed && this.device === device) {
        try {
          const result = await device.transferIn(this.epIn, 4096);
          if (result.data) {
            for (let i = 0; i < result.data.byteLength; i += 1) this.buf.push(result.data.getUint8(i));
          }
        } catch (err) {
          if (!this.closed) this.closed = true;
          break;
        }
      }
    })();
  }

  async closeUnlocked() {
    this.closed = true;
    const device = this.device;
    this.device = null;
    this.lastCapture = null;
    this.buf = [];
    if (!device) return;
    try {
      if (device.opened) {
        try {
          await device.releaseInterface(this.interfaceNumber);
        } catch {
          /* already released */
        }
        await device.close();
      }
    } catch {
      /* ignore close errors */
    }
  }

  async writeUnlocked(packet) {
    const result = await this.device.transferOut(this.epOut, packet);
    if (result.status !== "ok") throw new Error(t("error.writeFailed"));
    await sleep(CMD_GAP_MS);
  }

  async readFrameUnlocked(timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (this.closed) throw new Error(t("error.linkClosed"));
      if (this.buf.length >= 3) {
        if (this.buf[0] !== 0x53 && this.buf[0] !== 0x43) {
          this.buf.shift();
          continue;
        }
        const total = 3 + this.buf[1] + (this.buf[2] << 8);
        if (total < 4 || total > 20000) {
          this.buf.shift();
          continue;
        }
        if (this.buf.length >= total) {
          const packet = this.buf.splice(0, total);
          if (checksum(packet.slice(0, -1)) !== packet[packet.length - 1]) {
            throw new Error(t("error.checksum"));
          }
          return packet;
        }
      }
      await sleep(8);
    }
    throw new Error(t("error.readTimeout"));
  }

  async xferUnlocked(cmd, payload = [], timeoutMs = 4000) {
    const expect = cmd | 0x80;
    let lastError = null;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        await this.writeUnlocked(frame(cmd, payload));
        const packet = await this.readFrameUnlocked(timeoutMs);
        if (packet[3] !== expect) {
          lastError = new Error(t("error.unexpectedReply", { got: packet[3].toString(16), want: expect.toString(16) }));
          continue;
        }
        return packet;
      } catch (err) {
        lastError = err;
        await sleep(150);
        this.buf = [];
      }
    }
    throw lastError || new Error(t("error.commsFailed"));
  }

  async syncUnlocked() {
    let lastError = null;
    for (let attempt = 0; attempt < 8; attempt += 1) {
      try {
        const packet = await this.xferUnlocked(0x00, [...new TextEncoder().encode("PING")], 1500);
        const text = String.fromCharCode(...packet.slice(4, -1));
        if (text === "PING") return;
      } catch (err) {
        lastError = err;
        await sleep(100);
      }
    }
    throw new Error(t("error.echo", { detail: lastError }));
  }

  async readFileUnlocked(path) {
    let packet = await this.xferUnlocked(0x10, [0, ...new TextEncoder().encode(path)], 5000);
    const chunks = [];
    while (true) {
      if (packet[3] !== 0x90 || packet.length < 6) throw new Error(t("error.fileReply", { path }));
      if (packet[4] === 0x01) {
        chunks.push(packet.slice(5, -1));
        packet = await this.readFrameUnlocked(5000);
        continue;
      }
      if (packet[4] === 0x02) return chunks.flat();
      throw new Error(t("error.fileSub", { sub: packet[4], path }));
    }
  }

  async readProtocolUnlocked() {
    const bytes = await this.readFileUnlocked("/protocol.inf");
    const text = new TextDecoder("latin1").decode(Uint8Array.from(bytes));
    const layout = [];
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line.startsWith("[") || !line.includes("]")) continue;
      const name = line.slice(1, line.indexOf("]")).trim();
      if (["TOTAL", "VERSION", "START", "END"].includes(name)) continue;
      layout.push([name, Number(line.slice(line.indexOf("]") + 1).trim())]);
    }
    if (!layout.length) throw new Error(t("error.protocolEmpty"));
    return layout;
  }

  decodeSettings(payload) {
    const values = {};
    let offset = 0;
    const bytes = Uint8Array.from(payload);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (const [name, size] of this.layout) {
      if (offset + size > bytes.length) throw new Error(t("error.settingsShort"));
      if (size === 1) values[name] = view.getUint8(offset);
      else if (size === 2) values[name] = view.getInt16(offset, true);
      else if (size === 8) values[name] = Number(view.getBigInt64(offset, true));
      else {
        let value = 0;
        for (let i = 0; i < size; i += 1) value += view.getUint8(offset + i) * 256 ** i;
        values[name] = value;
      }
      offset += size;
    }
    return values;
  }

  encodeSettings(values) {
    const size = this.layout.reduce((sum, [, fieldSize]) => sum + fieldSize, 0);
    const bytes = new Uint8Array(size);
    const view = new DataView(bytes.buffer);
    let offset = 0;
    for (const [name, fieldSize] of this.layout) {
      const value = Number(values[name] ?? 0);
      if (fieldSize === 1) view.setUint8(offset, value & 0xff);
      else if (fieldSize === 2) view.setInt16(offset, value, true);
      else if (fieldSize === 8) view.setBigInt64(offset, BigInt(value), true);
      else {
        let rest = value;
        for (let i = 0; i < fieldSize; i += 1) {
          view.setUint8(offset + i, rest & 0xff);
          rest = Math.floor(rest / 256);
        }
      }
      offset += fieldSize;
    }
    return [...bytes];
  }

  async readRawSettingsUnlocked() {
    const packet = await this.xferUnlocked(0x01, [], 4000);
    return this.decodeSettings(packet.slice(4, -1));
  }

  async writeRawSettingsUnlocked(values) {
    const packet = await this.xferUnlocked(0x11, this.encodeSettings(values), 5000);
    const status = packet[4] ?? 0xff;
    if (status !== 0) throw new Error(t("error.settingsRejected", { status }));
    await sleep(280);
  }

  async pressUnlocked(key, count = 1) {
    const packet = await this.xferUnlocked(0x13, [key & 0xff, count & 0xff], 3000);
    await sleep(120);
    return packet[4] ?? -1;
  }

  async waitFieldUnlocked(field, expected, timeoutMs = 1600) {
    const deadline = Date.now() + timeoutMs;
    let latest = await this.readRawSettingsUnlocked();
    while (Date.now() < deadline) {
      if (Number(latest[field] ?? expected + 1) === expected) return latest;
      await sleep(120);
      latest = await this.readRawSettingsUnlocked();
    }
    return latest;
  }

  ensureConnected() {
    if (!this.connected()) throw new Error(t("error.notConnected"));
  }

  async readWaveformUnlocked(channel) {
    let packet = await this.xferUnlocked(0x02, [0x01, channel], 8000);
    const samples = [];
    while (true) {
      if (packet[3] !== 0x82 || packet.length < 6) throw new Error(t("error.waveformReply"));
      const sub = packet[4];
      if (sub === 0x00) {
        packet = await this.readFrameUnlocked(8000);
        continue;
      }
      if (sub === 0x01) {
        const body = packet.slice(5, -1);
        const data = body.length && (body[0] === 0 || body[0] === 1) ? body.slice(1) : body;
        samples.push(...data);
        packet = await this.readFrameUnlocked(8000);
        continue;
      }
      if (sub === 0x02) break;
      if (sub === 0x03) throw new Error(t("error.noSamples"));
      throw new Error(t("error.waveformSub", { sub }));
    }
    return samples.map(signed8);
  }

  async capture() {
    return this.withLock(async () => {
      this.ensureConnected();
      const raw = await this.readRawSettingsUnlocked();
      const settings = publicSettings(raw);
      if (!settings.running && this.lastCapture) {
        return { ...this.lastCapture, settings, stopped: true, timestamp: Date.now() / 1000 };
      }
      const traces = [];
      for (const ch of settings.channels) {
        const trace = { id: ch.id, enabled: ch.enabled, volt_div: ch.volt_div, probe: ch.probe, volts: [] };
        if (ch.enabled && settings.running) {
          try {
            const samples = await this.readWaveformUnlocked(ch.id - 1);
            traces.push(traceFromSamples(ch, samples, settings));
            continue;
          } catch (err) {
            trace.error = String(err.message || err);
          }
        }
        traces.push(trace);
      }
      const payload = {
        ok: true,
        model: "DSO-1062D",
        timestamp: Date.now() / 1000,
        stopped: !settings.running,
        settings,
        channels: traces,
      };
      if (settings.running) this.lastCapture = payload;
      return payload;
    });
  }

  async press(key) {
    return this.withLock(async () => {
      this.ensureConnected();
      const code = typeof key === "string" ? KEYS[key] : Number(key);
      await this.pressUnlocked(code);
      const settings = publicSettings(await this.readRawSettingsUnlocked());
      return { ok: true, settings };
    });
  }

  async action(name) {
    return this.withLock(async () => {
      this.ensureConnected();
      let raw = await this.readRawSettingsUnlocked();
      if (name === "run") {
        if (Number(raw["TRIG-STATE"] || 0) === 0) await this.pressUnlocked(KEYS.runstop);
      } else if (name === "stop") {
        if (Number(raw["TRIG-STATE"] || 0) !== 0) {
          await this.pressUnlocked(KEYS.runstop);
          await sleep(200);
        }
      } else if (name === "runstop") await this.pressUnlocked(KEYS.runstop);
      else if (name === "autoset") {
        await this.pressUnlocked(KEYS.autoset);
        await sleep(800);
      } else if (name === "single") {
        await this.pressUnlocked(KEYS.single);
        const deadline = Date.now() + 4000;
        while (Date.now() < deadline) {
          raw = await this.readRawSettingsUnlocked();
          if (Number(raw["TRIG-STATE"] || 1) === 0) break;
          await sleep(150);
        }
      } else if (name === "force") await this.pressUnlocked(KEYS.force);
      else if (name === "half") await this.pressUnlocked(KEYS.trig_half);
      else if (name === "default") {
        await this.pressUnlocked(KEYS.default);
        await sleep(800);
      } else if (name === "menu") await this.pressUnlocked(KEYS.menu);
      else throw new Error(t("error.unknownAction", { name }));
      return { ok: true, settings: publicSettings(await this.readRawSettingsUnlocked()) };
    });
  }

  async apply(fields) {
    return this.withLock(async () => {
      this.ensureConnected();
      const raw = await this.readRawSettingsUnlocked();
      const pending = { ...raw };
      for (const [key, value] of Object.entries(fields)) {
        if (WRITE_FIELDS.has(key)) pending[key] = Number(value);
      }
      if (JSON.stringify(pending) !== JSON.stringify(raw)) await this.writeRawSettingsUnlocked(pending);
      if (fields.tb_index != null) await this.setTimebaseUnlocked(Number(fields.tb_index));
      if (fields.trigger_mode_index != null) await this.setTriggerModeUnlocked(Number(fields.trigger_mode_index));
      if (fields.store_depth != null) await this.setDepthUnlocked(Number(fields.store_depth));
      if (fields["VERT-CH1-POS"] != null) await this.setChannelPositionUnlocked(1, Number(fields["VERT-CH1-POS"]));
      if (fields["VERT-CH2-POS"] != null) await this.setChannelPositionUnlocked(2, Number(fields["VERT-CH2-POS"]));
      return { ok: true, settings: publicSettings(await this.readRawSettingsUnlocked()) };
    });
  }

  async setTimebaseUnlocked(target) {
    target = Math.max(0, Math.min(31, target));
    for (let step = 0; step < 40; step += 1) {
      const current = Number((await this.readRawSettingsUnlocked())["HORIZ-TB"] || 0);
      if (current === target) return;
      await this.pressUnlocked(current < target ? KEYS.tb_slower : KEYS.tb_faster);
      await this.waitFieldUnlocked("HORIZ-TB", current + (current < target ? 1 : -1));
    }
    throw new Error(t("error.timebase"));
  }

  async setTriggerModeUnlocked(target) {
    target = target ? 1 : 0;
    await this.pressUnlocked(KEYS.trig_menu);
    for (let step = 0; step < 4; step += 1) {
      const current = Number((await this.readRawSettingsUnlocked())["TRIG-MODE"] || 0);
      if (current === target) return;
      await this.pressUnlocked(KEYS.f4);
      await this.waitFieldUnlocked("TRIG-MODE", target);
    }
    throw new Error(t("error.triggerMode"));
  }

  async setChannelPositionUnlocked(channel, target) {
    const field = `VERT-CH${channel}-POS`;
    target = Math.max(-500, Math.min(500, Math.round(target)));
    let current = Number((await this.readRawSettingsUnlocked())[field] || 0);
    if (current === target) return;
    const raw = await this.readRawSettingsUnlocked();
    await this.writeRawSettingsUnlocked({ ...raw, [field]: target });
    current = Number((await this.readRawSettingsUnlocked())[field] || 0);
    if (current === target) return;

    const up = channel === 1 ? KEYS.ch1_pos_up : KEYS.ch2_pos_up;
    const down = channel === 1 ? KEYS.ch1_pos_down : KEYS.ch2_pos_down;
    await this.pressUnlocked(up);
    let probed = Number((await this.readRawSettingsUnlocked())[field] || 0);
    if (probed === current) {
      await this.pressUnlocked(down);
      probed = Number((await this.readRawSettingsUnlocked())[field] || 0);
    }
    const upIncreases = probed > current || (probed === current && target > current);
    current = probed;
    for (let step = 0; step < 600 && current !== target; step += 1) {
      const needUp = (target > current) === upIncreases;
      await this.pressUnlocked(needUp ? up : down);
      const next = Number((await this.readRawSettingsUnlocked())[field] || 0);
      if (next === current) break;
      if ((target - next) * (target - current) < 0 && next !== target) {
        current = next;
        break;
      }
      current = next;
    }
    if (current !== target) throw new Error(t("error.position", { channel, target }));
  }

  async setDepthUnlocked(target) {
    await this.pressUnlocked(KEYS.acquire);
    for (let step = 0; step < 8; step += 1) {
      const current = Number((await this.readRawSettingsUnlocked())["ACQURIE-STORE-DEPTH"] ?? -1);
      if (current === target) return;
      await this.pressUnlocked(KEYS.f5);
      await sleep(200);
    }
    throw new Error(t("error.depth"));
  }

  async screenshotDataUrl() {
    return this.withLock(async () => {
      this.ensureConnected();
      await this.writeUnlocked(frame(0x20));
      const data = [];
      while (true) {
        const packet = await this.readFrameUnlocked(8000);
        if (packet[3] !== 0xa0 || packet.length < 6) throw new Error(t("error.screenshotReply"));
        if (packet[4] === 0x01) {
          data.push(...packet.slice(5, -1));
          continue;
        }
        if (packet[4] === 0x02) break;
        throw new Error(t("error.screenshotAbort"));
      }
      if (data.length < 800 * 480) throw new Error(t("error.screenshotShort", { n: data.length }));
      const canvas = document.createElement("canvas");
      canvas.width = 800;
      canvas.height = 480;
      const ctx = canvas.getContext("2d");
      const image = ctx.createImageData(800, 480);
      for (let y = 0; y < 480; y += 1) {
        const srcY = 479 - y;
        for (let x = 0; x < 800; x += 1) {
          const index = data[srcY * 800 + x] || 0;
          const [r, g, b] = PALETTE[index] || [0, 0, 0];
          const offset = (y * 800 + x) * 4;
          image.data[offset] = r;
          image.data[offset + 1] = g;
          image.data[offset + 2] = b;
          image.data[offset + 3] = 255;
        }
      }
      ctx.putImageData(image, 0, 0);
      return canvas.toDataURL("image/png");
    });
  }
}

export const scope = new DsoUsb();

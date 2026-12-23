export function formatSi(value, unit) {
  if (value == null || Number.isNaN(value)) return "–";
  const abs = Math.abs(value);
  const steps = [
    [1e9, "G"],
    [1e6, "M"],
    [1e3, "k"],
    [1, ""],
    [1e-3, "m"],
    [1e-6, "µ"],
    [1e-9, "n"],
  ];
  for (const [scale, prefix] of steps) {
    if (abs >= scale || scale === 1e-9) {
      const digits = abs / scale >= 100 ? 0 : abs / scale >= 10 ? 1 : 2;
      return `${(value / scale).toFixed(digits)} ${prefix}${unit}`;
    }
  }
  return `${value} ${unit}`;
}

export function fftSpectrum(volts, dt) {
  if (!volts?.length || !dt) {
    return { freqs: [], db: [], mag: [], phase: [], re: [], im: [], peakHz: null, peakDb: null, n: 0, dt };
  }
  let n = 1;
  while (n * 2 <= volts.length) n *= 2;
  const re = new Array(n);
  const im = new Array(n).fill(0);
  for (let i = 0; i < n; i += 1) {
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1)));
    re[i] = (volts[i] || 0) * w;
  }
  fftInPlace(re, im);
  const half = n / 2;
  const freqs = [];
  const db = [];
  const mag = [];
  const phase = [];
  const outRe = [];
  const outIm = [];
  let peakDb = -Infinity;
  let peakHz = null;
  for (let i = 1; i < half; i += 1) {
    const magnitude = Math.hypot(re[i], im[i]) / n;
    const value = 20 * Math.log10(Math.max(magnitude, 1e-12));
    const freq = i / (n * dt);
    freqs.push(freq);
    db.push(value);
    mag.push(magnitude);
    phase.push(Math.atan2(im[i], re[i]));
    outRe.push(re[i]);
    outIm.push(im[i]);
    if (value > peakDb) {
      peakDb = value;
      peakHz = freq;
    }
  }
  return { freqs, db, mag, phase, re: outRe, im: outIm, peakHz, peakDb, n, dt };
}

export function fftMagnitudes(volts, dt) {
  const spec = fftSpectrum(volts, dt);
  return { freqs: spec.freqs, db: spec.db, peakHz: spec.peakHz, peakDb: spec.peakDb };
}

function fftInPlace(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wlenRe = Math.cos(ang);
    const wlenIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let wr = 1;
      let wi = 0;
      for (let j = 0; j < len / 2; j += 1) {
        const ur = re[i + j];
        const ui = im[i + j];
        const vr = re[i + j + len / 2] * wr - im[i + j + len / 2] * wi;
        const vi = re[i + j + len / 2] * wi + im[i + j + len / 2] * wr;
        re[i + j] = ur + vr;
        im[i + j] = ui + vi;
        re[i + j + len / 2] = ur - vr;
        im[i + j + len / 2] = ui - vi;
        const nextWr = wr * wlenRe - wi * wlenIm;
        wi = wr * wlenIm + wi * wlenRe;
        wr = nextWr;
      }
    }
  }
}

export function cropSpectrum(spec, maxHz) {
  if (!spec?.freqs?.length) return spec;
  if (!maxHz || maxHz >= spec.freqs[spec.freqs.length - 1]) return spec;
  const freqs = [];
  const db = [];
  let peakDb = -Infinity;
  let peakHz = null;
  for (let i = 0; i < spec.freqs.length; i += 1) {
    if (spec.freqs[i] > maxHz) break;
    freqs.push(spec.freqs[i]);
    db.push(spec.db[i]);
    if (spec.db[i] > peakDb) {
      peakDb = spec.db[i];
      peakHz = spec.freqs[i];
    }
  }
  return { freqs, db, peakHz, peakDb };
}

export function autoFftSpan(spec) {
  const nyquist = spec?.freqs?.[spec.freqs.length - 1];
  if (!nyquist) return null;
  const peak = spec.peakHz || nyquist / 20;
  const target = Math.min(nyquist, Math.max(peak * 16, peak * 4));
  const steps = [1e3, 2e3, 5e3, 1e4, 2e4, 5e4, 1e5, 2e5, 5e5, 1e6, 2e6, 5e6];
  return steps.find((step) => step >= target) || nyquist;
}

export function histogram(volts, bins = 48) {
  if (!volts?.length) return { bins: [], min: 0, max: 0, peak: 0 };
  const min = Math.min(...volts);
  const max = Math.max(...volts);
  const span = Math.max(max - min, 1e-12);
  const counts = new Array(bins).fill(0);
  for (const value of volts) {
    const index = Math.min(bins - 1, Math.max(0, Math.floor(((value - min) / span) * bins)));
    counts[index] += 1;
  }
  return { bins: counts, min, max, peak: Math.max(...counts) };
}

function magAt(spec, freq) {
  if (!spec?.freqs?.length || !freq) return 0;
  let best = 0;
  let bestDist = Infinity;
  for (let i = 0; i < spec.freqs.length; i += 1) {
    const dist = Math.abs(spec.freqs[i] - freq);
    if (dist < bestDist) {
      bestDist = dist;
      best = 10 ** (spec.db[i] / 20);
    }
  }
  return best;
}

export function harmonics(spec, count = 8) {
  const fundamental = spec?.peakHz;
  if (!fundamental) return { fundamental: null, items: [], thd: null };
  const items = [];
  const fund = magAt(spec, fundamental);
  let harmSq = 0;
  for (let n = 1; n <= count; n += 1) {
    const freq = fundamental * n;
    if (spec.freqs.at(-1) && freq > spec.freqs.at(-1)) break;
    const mag = magAt(spec, freq);
    items.push({ n, freq, mag, db: 20 * Math.log10(Math.max(mag, 1e-12)) });
    if (n > 1) harmSq += mag * mag;
  }
  const thd = fund > 0 ? Math.sqrt(harmSq) / fund : null;
  return { fundamental, items, thd };
}

export function findPeaks(spec, count = 8, minProminenceDb = 8) {
  if (!spec?.db?.length) return [];
  const peaks = [];
  for (let i = 1; i < spec.db.length - 1; i += 1) {
    if (spec.db[i] < spec.db[i - 1] || spec.db[i] < spec.db[i + 1]) continue;
    const left = Math.max(0, i - 6);
    const right = Math.min(spec.db.length - 1, i + 6);
    let floor = Infinity;
    for (let j = left; j <= right; j += 1) {
      if (j !== i) floor = Math.min(floor, spec.db[j]);
    }
    if (spec.db[i] - floor < minProminenceDb) continue;
    peaks.push({ freq: spec.freqs[i], db: spec.db[i], index: i });
  }
  peaks.sort((a, b) => b.db - a.db);
  const chosen = [];
  for (const peak of peaks) {
    if (chosen.some((item) => Math.abs(item.freq - peak.freq) / Math.max(peak.freq, 1) < 0.03)) continue;
    chosen.push(peak);
    if (chosen.length >= count) break;
  }
  return chosen;
}

export function bandwidth3db(spec) {
  if (!spec?.peakHz || !spec.db?.length) return null;
  const peakIndex = spec.freqs.findIndex((freq) => freq === spec.peakHz);
  if (peakIndex < 0) return null;
  const limit = spec.peakDb - 3;
  let left = peakIndex;
  let right = peakIndex;
  while (left > 0 && spec.db[left] >= limit) left -= 1;
  while (right < spec.db.length - 1 && spec.db[right] >= limit) right += 1;
  return Math.max(0, spec.freqs[right] - spec.freqs[left]);
}

export function spectrumSnr(spec) {
  if (!spec?.db?.length || spec.peakDb == null) return null;
  const noise = [];
  for (let i = 0; i < spec.db.length; i += 1) {
    if (Math.abs(spec.freqs[i] - spec.peakHz) / Math.max(spec.peakHz, 1) > 0.08) noise.push(spec.db[i]);
  }
  if (!noise.length) return null;
  noise.sort((a, b) => a - b);
  const floor = noise[Math.floor(noise.length / 2)];
  return spec.peakDb - floor;
}

export function frequencyReport(ch, settings) {
  const spec = fftMagnitudes(ch?.volts || [], ch?.dt || 0);
  const harm = harmonics(spec);
  const fs = ch?.dt ? 1 / ch.dt : null;
  return {
    spec,
    harm,
    peaks: findPeaks(spec),
    sampleRate: fs,
    nyquist: fs ? fs / 2 : null,
    snr: spectrumSnr(spec),
    bandwidth: bandwidth3db(spec),
    counterHz: settings?.trigger_hz ?? null,
    measuredHz: ch?.measure?.freq ?? null,
    resolution: spec.freqs.length > 1 ? spec.freqs[1] - spec.freqs[0] : null,
  };
}

export function autoThreshold(ch) {
  const low = ch?.measure?.vlow;
  const high = ch?.measure?.vhigh;
  if (low != null && high != null && high > low) return (low + high) / 2;
  if (ch?.volts?.length) {
    const min = Math.min(...ch.volts);
    const max = Math.max(...ch.volts);
    return (min + max) / 2;
  }
  return 0;
}

export function invertBits(bits) {
  return (bits || []).map((bit) => (bit ? 0 : 1));
}

export function toDigital(volts, threshold, hysteresis = 0) {
  if (!volts?.length) return [];
  const high = threshold + Math.abs(hysteresis);
  const low = threshold - Math.abs(hysteresis);
  const bits = new Array(volts.length);
  let state = volts[0] >= threshold ? 1 : 0;
  for (let i = 0; i < volts.length; i += 1) {
    if (state === 0 && volts[i] >= high) state = 1;
    else if (state === 1 && volts[i] <= low) state = 0;
    bits[i] = state;
  }
  return bits;
}

export function digitalStats(bits, dt) {
  if (!bits?.length || !dt) return { edges: 0, highRatio: null, freq: null, minPulse: null };
  let edges = 0;
  let high = bits[0] ? 1 : 0;
  let lastEdge = 0;
  let minPulse = Infinity;
  const rising = [];
  for (let i = 1; i < bits.length; i += 1) {
    if (bits[i]) high += 1;
    if (bits[i] !== bits[i - 1]) {
      edges += 1;
      minPulse = Math.min(minPulse, (i - lastEdge) * dt);
      lastEdge = i;
      if (bits[i] === 1) rising.push(i);
    }
  }
  let freq = null;
  if (rising.length >= 2) {
    freq = (rising.length - 1) / ((rising[rising.length - 1] - rising[0]) * dt);
  }
  return {
    edges,
    highRatio: high / bits.length,
    freq,
    minPulse: Number.isFinite(minPulse) ? minPulse : null,
  };
}

export function estimateBaud(bits, dt) {
  if (!bits?.length || !dt) return null;
  const widths = [];
  let start = 0;
  for (let i = 1; i < bits.length; i += 1) {
    if (bits[i] !== bits[i - 1]) {
      widths.push((i - start) * dt);
      start = i;
    }
  }
  if (!widths.length) return null;
  widths.sort((a, b) => a - b);
  const pulse = widths[Math.floor(widths.length * 0.15)] || widths[0];
  if (!pulse) return null;
  const baud = 1 / pulse;
  const common = [300, 1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600];
  return common.find((item) => Math.abs(item - baud) / item < 0.12) || Math.round(baud);
}

export function decodeUart(bits, dt, baud, options = 8) {
  if (!bits?.length || !dt || !baud) return [];
  const opt = typeof options === "number" ? { dataBits: options } : options || {};
  const dataBits = [7, 8, 9].includes(Number(opt.dataBits)) ? Number(opt.dataBits) : 8;
  const parity = ["none", "even", "odd"].includes(opt.parity) ? opt.parity : "none";
  const stopBits = Number(opt.stopBits) === 2 ? 2 : 1;
  const samplesPerBit = 1 / (baud * dt);
  if (samplesPerBit < 2) return [];
  const frames = [];
  let i = 1;
  while (i < bits.length - 1) {
    if (!(bits[i - 1] === 1 && bits[i] === 0)) {
      i += 1;
      continue;
    }
    const start = i;
    const sampleAt = (bitIndex) => {
      const index = Math.round(start + (bitIndex + 0.5) * samplesPerBit);
      return index < bits.length ? bits[index] : null;
    };
    if (sampleAt(0) !== 0) {
      i += 1;
      continue;
    }
    let value = 0;
    let ones = 0;
    let complete = true;
    for (let bit = 0; bit < dataBits; bit += 1) {
      const sample = sampleAt(bit + 1);
      if (sample == null) {
        complete = false;
        break;
      }
      value |= sample << bit;
      ones += sample;
    }
    let parityOk = true;
    let next = dataBits + 1;
    if (parity !== "none") {
      const sample = sampleAt(next);
      if (sample == null) complete = false;
      else {
        ones += sample;
        parityOk = parity === "even" ? ones % 2 === 0 : ones % 2 === 1;
      }
      next += 1;
    }
    let stopOk = true;
    for (let stop = 0; stop < stopBits; stop += 1) {
      const sample = sampleAt(next + stop);
      if (sample == null) complete = false;
      else if (sample !== 1) stopOk = false;
    }
    if (!complete) break;
    const hexWidth = dataBits > 8 ? 3 : 2;
    frames.push({
      t: start * dt,
      value,
      hex: value.toString(16).toUpperCase().padStart(hexWidth, "0"),
      ascii: value >= 32 && value < 127 ? String.fromCharCode(value) : ".",
      ok: stopOk && parityOk,
      error: !stopOk ? "frame" : !parityOk ? "parity" : "",
    });
    i = Math.round(start + (1 + dataBits + (parity === "none" ? 0 : 1) + stopBits) * samplesPerBit);
  }
  return frames;
}

export function decodeI2c(scl, sda, dt, options = {}) {
  if (!scl?.length || !sda?.length || !dt) return [];
  const addrBits = Number(options.addrBits) === 10 ? 10 : 7;
  const n = Math.min(scl.length, sda.length);
  const events = [];
  let active = false;
  let bits = [];
  let startIndex = 0;
  let sawAddr = false;
  let pending10 = null;
  const flushByte = (ack) => {
    if (bits.length !== 8) return;
    let value = 0;
    for (const bit of bits) value = (value << 1) | bit;
    if (!sawAddr && addrBits === 10 && (value & 0xf8) === 0xf0) {
      pending10 = { high: value, rw: value & 1 ? "R" : "W", ack, t: startIndex * dt };
      bits = [];
      return;
    }
    if (pending10) {
      const address = ((pending10.high & 0x06) << 7) | value;
      events.push({
        t: pending10.t,
        kind: "addr",
        value: address,
        hex: address.toString(16).toUpperCase().padStart(3, "0"),
        rw: pending10.rw,
        ack: pending10.ack && ack,
      });
      pending10 = null;
      sawAddr = true;
      bits = [];
      return;
    }
    const kind = sawAddr ? "data" : "addr";
    const shown = kind === "addr" ? value >> 1 : value;
    events.push({
      t: startIndex * dt,
      kind,
      value: shown,
      hex: shown.toString(16).toUpperCase().padStart(2, "0"),
      rw: kind === "addr" ? (value & 1 ? "R" : "W") : null,
      ack,
    });
    sawAddr = true;
    bits = [];
  };
  for (let i = 1; i < n; i += 1) {
    const start = scl[i] === 1 && sda[i - 1] === 1 && sda[i] === 0;
    const stop = scl[i] === 1 && sda[i - 1] === 0 && sda[i] === 1;
    if (start) {
      active = true;
      bits = [];
      sawAddr = false;
      pending10 = null;
      startIndex = i;
      events.push({ t: i * dt, kind: "start" });
      continue;
    }
    if (stop && active) {
      events.push({ t: i * dt, kind: "stop" });
      active = false;
      bits = [];
      pending10 = null;
      continue;
    }
    if (!active) continue;
    if (scl[i - 1] === 0 && scl[i] === 1) {
      bits.push(sda[i]);
      if (bits.length === 9) {
        const ack = bits[8] === 0;
        bits = bits.slice(0, 8);
        flushByte(ack);
      }
    }
  }
  return events;
}

export function decodeSpi(clk, data, dt, options = true) {
  if (!clk?.length || !data?.length || !dt) return [];
  const opt = typeof options === "boolean" ? { sampleRising: options } : options || {};
  const mode = [0, 1, 2, 3].includes(Number(opt.mode)) ? Number(opt.mode) : null;
  const sampleRising = mode == null
    ? opt.sampleRising !== false
    : (mode % 2 === 0 ? mode < 2 : mode >= 2);
  const wordBits = Number(opt.wordBits) === 16 ? 16 : 8;
  const lsb = opt.bitOrder === "lsb";
  const n = Math.min(clk.length, data.length);
  const edges = [];
  for (let i = 1; i < n; i += 1) {
    if (clk[i] !== clk[i - 1]) edges.push(i);
  }
  const periods = [];
  for (let i = 1; i < edges.length; i += 1) periods.push((edges[i] - edges[i - 1]) * dt);
  periods.sort((a, b) => a - b);
  const half = periods[Math.floor(periods.length / 2)] || 0;
  const autoIdle = half ? half * 6 : 0;
  const idle = Number(opt.idle) > 0 ? Number(opt.idle) : autoIdle;
  const frames = [];
  let bits = [];
  let start = 0;
  let lastSample = 0;
  const flush = () => {
    if (bits.length !== wordBits) {
      bits = [];
      return;
    }
    let value = 0;
    bits.forEach((bit, index) => {
      value |= bit << (lsb ? index : wordBits - 1 - index);
    });
    frames.push({
      t: start * dt,
      value,
      hex: value.toString(16).toUpperCase().padStart(wordBits / 4, "0"),
      ascii: wordBits === 8 && value >= 32 && value < 127 ? String.fromCharCode(value) : ".",
    });
    bits = [];
  };
  for (let i = 1; i < n; i += 1) {
    const rising = clk[i - 1] === 0 && clk[i] === 1;
    const falling = clk[i - 1] === 1 && clk[i] === 0;
    if (!((sampleRising && rising) || (!sampleRising && falling))) continue;
    if (bits.length && idle && (i - lastSample) * dt > idle) flush();
    if (!bits.length) start = i;
    bits.push(data[i]);
    lastSample = i;
    if (bits.length === wordBits) flush();
  }
  return frames;
}

function hzToMel(hz) {
  return 2595 * Math.log10(1 + hz / 700);
}

function melToHz(mel) {
  return 700 * (10 ** (mel / 2595) - 1);
}

export function melSpectrum(spec, bands = 32) {
  if (!spec?.freqs?.length) return { centers: [], db: [] };
  const fMax = spec.freqs.at(-1);
  const melMin = hzToMel(0);
  const melMax = hzToMel(fMax);
  const points = Array.from({ length: bands + 2 }, (_, i) => melToHz(melMin + ((melMax - melMin) * i) / (bands + 1)));
  const centers = [];
  const db = [];
  for (let b = 1; b <= bands; b += 1) {
    const left = points[b - 1];
    const center = points[b];
    const right = points[b + 1];
    let power = 0;
    for (let i = 0; i < spec.freqs.length; i += 1) {
      const freq = spec.freqs[i];
      let weight = 0;
      if (freq >= left && freq <= center) weight = (freq - left) / Math.max(center - left, 1e-9);
      else if (freq > center && freq <= right) weight = (right - freq) / Math.max(right - center, 1e-9);
      if (weight > 0) power += weight * (spec.mag?.[i] || 10 ** ((spec.db[i] || -120) / 20)) ** 2;
    }
    centers.push(center);
    db.push(10 * Math.log10(Math.max(power, 1e-18)));
  }
  return { centers, db };
}

export function octaveBands(spec, mode = "third") {
  if (!spec?.freqs?.length) return { centers: [], db: [] };
  const fraction = mode === "octave" ? 1 : 3;
  const fMin = Math.max(20, spec.freqs[0] || 20);
  const fMax = spec.freqs.at(-1);
  const centers = [];
  const db = [];
  const start = Math.ceil(fraction * Math.log2(fMin / 1000));
  const end = Math.floor(fraction * Math.log2(fMax / 1000));
  for (let k = start; k <= end; k += 1) {
    const center = 1000 * 2 ** (k / fraction);
    const low = center / 2 ** (1 / (2 * fraction));
    const high = center * 2 ** (1 / (2 * fraction));
    let power = 0;
    let count = 0;
    for (let i = 0; i < spec.freqs.length; i += 1) {
      if (spec.freqs[i] >= low && spec.freqs[i] < high) {
        const mag = spec.mag?.[i] || 10 ** ((spec.db[i] || -120) / 20);
        power += mag * mag;
        count += 1;
      }
    }
    if (!count) continue;
    centers.push(center);
    db.push(10 * Math.log10(Math.max(power, 1e-18)));
  }
  return { centers, db };
}

export function cepstrum(volts, dt) {
  if (!volts?.length || !dt) return { quefrency: [], values: [], peak: null };
  let n = 1;
  while (n * 2 <= volts.length) n *= 2;
  const re = new Array(n);
  const im = new Array(n).fill(0);
  for (let i = 0; i < n; i += 1) {
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1)));
    re[i] = (volts[i] || 0) * w;
  }
  fftInPlace(re, im);
  for (let i = 0; i < n; i += 1) {
    re[i] = Math.log(Math.max(Math.hypot(re[i], im[i]), 1e-12));
    im[i] = 0;
  }
  for (let i = 0; i < n; i += 1) im[i] = -im[i];
  fftInPlace(re, im);
  const quefrency = [];
  const values = [];
  let peak = null;
  let peakVal = -Infinity;
  const minIndex = 32;
  for (let i = 1; i < n / 2; i += 1) {
    const q = i * dt;
    const value = re[i] / n;
    quefrency.push(q);
    values.push(value);
  }
  for (let i = minIndex; i < values.length - 1; i += 1) {
    if (values[i] < values[i - 1] || values[i] < values[i + 1]) continue;
    if (values[i] > peakVal) {
      peakVal = values[i];
      peak = quefrency[i];
    }
  }
  return { quefrency, values, peak };
}

export function bodePlot(ch1, ch2) {
  if (!ch1?.volts?.length || !ch2?.volts?.length || !ch1.dt) {
    return { freqs: [], gain: [], phase: [] };
  }
  const a = fftSpectrum(ch1.volts, ch1.dt);
  const b = fftSpectrum(ch2.volts, ch2.dt || ch1.dt);
  const n = Math.min(a.freqs.length, b.freqs.length);
  const freqs = [];
  const gain = [];
  const phase = [];
  for (let i = 0; i < n; i += 1) {
    const magA = Math.max(a.mag[i], 1e-12);
    const magB = Math.max(b.mag[i], 1e-12);
    let dphi = (b.phase[i] - a.phase[i]) * (180 / Math.PI);
    while (dphi > 180) dphi -= 360;
    while (dphi < -180) dphi += 360;
    freqs.push(a.freqs[i]);
    gain.push(20 * Math.log10(magB / magA));
    phase.push(dphi);
  }
  return { freqs, gain, phase };
}

export function eyeTraces(volts, dt, freq, ui = 2) {
  if (!volts?.length || !dt || !freq || freq <= 0) return [];
  const period = 1 / freq;
  const span = Math.max(1, ui) * period;
  const samples = Math.max(8, Math.round(span / dt));
  if (samples >= volts.length) return [];
  const traces = [];
  const step = Math.max(1, Math.round(period / dt));
  for (let start = 0; start + samples < volts.length && traces.length < 80; start += step) {
    traces.push(volts.slice(start, start + samples));
  }
  return traces;
}

export function mathTrace(ch1, ch2, op) {
  if (!ch1?.length) return [];
  if (["abs", "invert", "integral", "diff", "highres", "lp", "hp"].includes(op)) return ch1.slice();
  if (!ch2?.length) return [];
  const n = Math.min(ch1.length, ch2.length);
  const out = new Array(n);
  for (let i = 0; i < n; i += 1) {
    if (op === "add") out[i] = ch1[i] + ch2[i];
    else if (op === "sub") out[i] = ch1[i] - ch2[i];
    else if (op === "mul") out[i] = ch1[i] * ch2[i];
    else if (op === "div") out[i] = Math.abs(ch2[i]) < 1e-12 ? 0 : ch1[i] / ch2[i];
    else out[i] = ch2[i] - ch1[i];
  }
  return out;
}

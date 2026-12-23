import { fftSpectrum, histogram, toDigital } from "./format.js";

function percentile(sorted, p) {
  if (!sorted.length) return null;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * p)));
  return sorted[index];
}

function crossings(volts, level, rising = true) {
  const hits = [];
  for (let i = 1; i < volts.length; i += 1) {
    if (rising ? volts[i - 1] < level && volts[i] >= level : volts[i - 1] > level && volts[i] <= level) hits.push(i);
  }
  return hits;
}

export function extraMeasures(volts, dt) {
  const empty = {
    vtop: null, vbase: null, vamp: null, overshoot: null, preshoot: null,
    pwidth: null, nwidth: null, burst: null, slewRise: null, slewFall: null,
    area: null, cycleArea: null, pulses: null, edges: null,
  };
  if (!volts?.length) return empty;
  const ordered = [...volts].sort((a, b) => a - b);
  const vbase = percentile(ordered, 0.1);
  const vtop = percentile(ordered, 0.9);
  const vamp = vtop - vbase;
  const vmax = ordered[ordered.length - 1];
  const vmin = ordered[0];
  const overshoot = vamp > 1e-12 ? (vmax - vtop) / vamp : null;
  const preshoot = vamp > 1e-12 ? (vbase - vmin) / vamp : null;
  let area = 0;
  if (dt > 0) {
    for (let i = 1; i < volts.length; i += 1) area += ((volts[i - 1] + volts[i]) / 2) * dt;
  }
  const mid = (vtop + vbase) / 2;
  const rising = crossings(volts, mid, true);
  const falling = crossings(volts, mid, false);
  const widths = (starts, ends) => {
    const values = [];
    for (const start of starts) {
      const end = ends.find((item) => item > start);
      if (end != null) values.push((end - start) * dt);
    }
    return values;
  };
  const high = widths(rising, falling);
  const low = widths(falling, rising);
  const mean = (values) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null);
  const pwidth = mean(high);
  const nwidth = mean(low);
  const burst = rising.length && falling.length ? (Math.max(falling[falling.length - 1], rising[rising.length - 1]) - Math.min(rising[0], falling[0])) * dt : null;
  const lo = vbase + 0.1 * vamp;
  const hi = vbase + 0.9 * vamp;
  const riseIdx = crossings(volts, lo, true)[0];
  const fallIdx = crossings(volts, hi, false)[0];
  let slewRise = null;
  let slewFall = null;
  if (riseIdx != null) {
    for (let j = riseIdx; j < volts.length; j += 1) {
      if (volts[j] >= hi) {
        slewRise = (hi - lo) / Math.max(dt, (j - riseIdx) * dt);
        break;
      }
    }
  }
  if (fallIdx != null) {
    for (let j = fallIdx; j < volts.length; j += 1) {
      if (volts[j] <= lo) {
        slewFall = (hi - lo) / Math.max(dt, (j - fallIdx) * dt);
        break;
      }
    }
  }
  let cycleArea = null;
  if (rising.length >= 2 && dt > 0) {
    let sum = 0;
    for (let i = rising[0] + 1; i <= rising[1]; i += 1) sum += ((volts[i - 1] + volts[i]) / 2) * dt;
    cycleArea = sum;
  }
  return {
    vtop, vbase, vamp, overshoot, preshoot, pwidth, nwidth, burst,
    slewRise, slewFall, area, cycleArea, pulses: high.length, edges: rising.length + falling.length,
  };
}

export function channelTiming(ch1, ch2) {
  const empty = { delay: null, phase: null, setup: null, hold: null };
  if (!ch1?.volts?.length || !ch2?.volts?.length || !ch1.dt) return empty;
  const mid = (ch) => ((ch.measure?.vhigh ?? 0) + (ch.measure?.vlow ?? 0)) / 2;
  const a = crossings(ch1.volts, mid(ch1), true);
  const b = crossings(ch2.volts, mid(ch2), true);
  if (!a.length || !b.length) return empty;
  const delay = (b[0] - a[0]) * ch1.dt;
  const period = ch1.measure?.period;
  const phase = period ? (delay / period) * 360 : null;
  let setup = null;
  let hold = null;
  const dataEdges = [...crossings(ch2.volts, mid(ch2), true), ...crossings(ch2.volts, mid(ch2), false)].sort((x, y) => x - y);
  if (a.length && dataEdges.length) {
    const clock = a[0];
    const before = [...dataEdges].reverse().find((edge) => edge <= clock);
    const after = dataEdges.find((edge) => edge >= clock);
    if (before != null) setup = (clock - before) * ch1.dt;
    if (after != null) hold = (after - clock) * ch1.dt;
  }
  return { delay, phase, setup, hold };
}

export function gatedMeasures(volts, dt, x1, x2) {
  if (!volts?.length) return extraMeasures([], dt);
  const start = Math.max(0, Math.floor(Math.min(x1, x2) * (volts.length - 1)));
  const end = Math.min(volts.length, Math.ceil(Math.max(x1, x2) * (volts.length - 1)) + 1);
  return extraMeasures(volts.slice(start, end), dt);
}

export function updateStats(store, key, value) {
  if (value == null || Number.isNaN(value)) return store[key] || null;
  const prev = store[key] || { n: 0, min: value, max: value, mean: 0, m2: 0 };
  const n = prev.n + 1;
  const delta = value - prev.mean;
  const mean = prev.mean + delta / n;
  const m2 = prev.m2 + delta * (value - mean);
  store[key] = { n, min: Math.min(prev.min, value), max: Math.max(prev.max, value), mean, m2, std: n > 1 ? Math.sqrt(m2 / (n - 1)) : 0 };
  return store[key];
}

export function limitCheck(value, low, high) {
  if (value == null) return "–";
  if (low !== "" && low != null && value < Number(low)) return "Fail";
  if (high !== "" && high != null && value > Number(high)) return "Fail";
  return "Pass";
}

export function applyMath(ch1, ch2, op, dt = 0, cutoff = 0) {
  const a = ch1 || [];
  const b = ch2 || [];
  if (["add", "sub", "rsub", "mul", "div"].includes(op)) {
    if (!a.length || !b.length) return [];
    const n = Math.min(a.length, b.length);
    const out = new Array(n);
    for (let i = 0; i < n; i += 1) {
      if (op === "add") out[i] = a[i] + b[i];
      else if (op === "sub") out[i] = a[i] - b[i];
      else if (op === "mul") out[i] = a[i] * b[i];
      else if (op === "div") out[i] = Math.abs(b[i]) < 1e-12 ? 0 : a[i] / b[i];
      else out[i] = b[i] - a[i];
    }
    return out;
  }
  if (!a.length) return [];
  if (op === "abs") return a.map((value) => Math.abs(value));
  if (op === "invert") return a.map((value) => -value);
  if (op === "integral") {
    const out = new Array(a.length);
    let sum = 0;
    for (let i = 0; i < a.length; i += 1) {
      sum += a[i] * (dt || 1);
      out[i] = sum;
    }
    return out;
  }
  if (op === "diff") {
    const out = new Array(a.length).fill(0);
    for (let i = 1; i < a.length; i += 1) out[i] = (a[i] - a[i - 1]) / (dt || 1);
    return out;
  }
  if (op === "highres") {
    const out = a.slice();
    for (let i = 1; i < a.length - 1; i += 1) out[i] = (a[i - 1] + a[i] + a[i + 1]) / 3;
    return out;
  }
  if (op === "lp" || op === "hp") {
    if (!dt || !cutoff) return a.slice();
    const rc = 1 / (2 * Math.PI * cutoff);
    const alpha = dt / (rc + dt);
    const out = new Array(a.length);
    out[0] = a[0];
    for (let i = 1; i < a.length; i += 1) out[i] = out[i - 1] + alpha * (a[i] - out[i - 1]);
    if (op === "hp") return a.map((value, index) => value - out[index]);
    return out;
  }
  return a.slice();
}

export function deskew(volts, samples) {
  if (!volts?.length || !samples) return volts || [];
  const shift = Math.round(samples);
  if (!shift) return volts.slice();
  const out = new Array(volts.length).fill(0);
  for (let i = 0; i < volts.length; i += 1) {
    const src = i - shift;
    out[i] = src >= 0 && src < volts.length ? volts[src] : 0;
  }
  return out;
}

export function holdSpectrum(prev, spec, mode) {
  if (!spec?.db?.length) return prev;
  if (!prev || prev.db.length !== spec.db.length || mode === "live") {
    return { freqs: spec.freqs.slice(), db: spec.db.slice(), count: 1 };
  }
  const db = prev.db.map((value, index) => {
    if (mode === "peak" || mode === "max") return Math.max(value, spec.db[index]);
    return (value * prev.count + spec.db[index]) / (prev.count + 1);
  });
  return { freqs: spec.freqs.slice(), db, count: prev.count + 1 };
}

export function occupiedBandwidth(spec, fraction = 0.99) {
  if (!spec?.mag?.length) return null;
  const power = spec.mag.map((value) => value * value);
  const total = power.reduce((sum, value) => sum + value, 0);
  if (!total) return null;
  const target = total * fraction;
  let best = spec.freqs.at(-1) || 0;
  for (let i = 0; i < power.length; i += 1) {
    let sum = 0;
    for (let j = i; j < power.length; j += 1) {
      sum += power[j];
      if (sum >= target) {
        best = Math.min(best, spec.freqs[j] - spec.freqs[i]);
        break;
      }
    }
  }
  return best;
}

export function thdnSinad(spec) {
  if (!spec?.mag?.length || !spec.peakHz) return { thdn: null, sinad: null, snr: null };
  const peakIndex = spec.freqs.findIndex((freq) => freq === spec.peakHz);
  if (peakIndex < 0) return { thdn: null, sinad: null, snr: null };
  const signal = spec.mag[peakIndex] ** 2;
  let noise = 0;
  for (let i = 0; i < spec.mag.length; i += 1) {
    if (Math.abs(i - peakIndex) <= 1) continue;
    noise += spec.mag[i] ** 2;
  }
  if (!signal || !noise) return { thdn: null, sinad: null, snr: null };
  const ratio = signal / noise;
  return { thdn: Math.sqrt(noise / signal), sinad: 10 * Math.log10(ratio), snr: 10 * Math.log10(ratio) };
}

export function coherenceSpectrum(ch1, ch2) {
  if (!ch1?.volts?.length || !ch2?.volts?.length || !ch1.dt) return { freqs: [], coh: [], gain: [], phase: [] };
  const a = fftSpectrum(ch1.volts, ch1.dt);
  const b = fftSpectrum(ch2.volts, ch2.dt || ch1.dt);
  const n = Math.min(a.freqs.length, b.freqs.length);
  const freqs = [];
  const coh = [];
  const gain = [];
  const phase = [];
  for (let i = 0; i < n; i += 1) {
    const sxx = a.re[i] ** 2 + a.im[i] ** 2;
    const syy = b.re[i] ** 2 + b.im[i] ** 2;
    const sxyRe = a.re[i] * b.re[i] + a.im[i] * b.im[i];
    const sxyIm = a.re[i] * b.im[i] - a.im[i] * b.re[i];
    const mag = Math.hypot(sxyRe, sxyIm);
    freqs.push(a.freqs[i]);
    coh.push(sxx && syy ? (mag * mag) / (sxx * syy) : 0);
    gain.push(20 * Math.log10(Math.max(b.mag[i], 1e-12) / Math.max(a.mag[i], 1e-12)));
    let dphi = (b.phase[i] - a.phase[i]) * (180 / Math.PI);
    while (dphi > 180) dphi -= 360;
    while (dphi < -180) dphi += 360;
    phase.push(dphi);
  }
  return { freqs, coh, gain, phase };
}

export function searchEvents(volts, dt, kind = "rise", width = 0) {
  if (!volts?.length || !dt) return [];
  const ordered = [...volts].sort((a, b) => a - b);
  const vlow = percentile(ordered, 0.1);
  const vhigh = percentile(ordered, 0.9);
  const mid = (vlow + vhigh) / 2;
  const hits = [];
  if (kind === "rise" || kind === "fall") {
    for (const index of crossings(volts, mid, kind === "rise")) hits.push({ t: index * dt, index, kind });
  } else if (kind === "pulse") {
    const rising = crossings(volts, mid, true);
    const falling = crossings(volts, mid, false);
    for (const start of rising) {
      const end = falling.find((item) => item > start);
      if (end == null) continue;
      const span = (end - start) * dt;
      if (!width || Math.abs(span - width) / Math.max(width, 1e-12) < 0.25) hits.push({ t: start * dt, index: start, kind, width: span });
    }
  } else if (kind === "runt") {
    for (let i = 1; i < volts.length - 1; i += 1) {
      if (volts[i] > mid && volts[i] < vhigh * 0.7 && volts[i - 1] <= mid) hits.push({ t: i * dt, index: i, kind });
    }
  } else if (kind === "glitch") {
    for (let i = 2; i < volts.length - 2; i += 1) {
      const local = Math.abs(volts[i] - volts[i - 1]) > (vhigh - vlow) * 0.4 && Math.abs(volts[i + 1] - volts[i - 1]) < (vhigh - vlow) * 0.15;
      if (local) hits.push({ t: i * dt, index: i, kind });
    }
  }
  return hits.slice(0, 80);
}

export function maskTest(volts, reference, tolerance = 0.1) {
  if (!volts?.length || !reference?.length) return { pass: false, fails: 0, maxErr: null, upper: [], lower: [] };
  const n = Math.min(volts.length, reference.length);
  const upper = [];
  const lower = [];
  let fails = 0;
  let maxErr = 0;
  const span = Math.max(...reference.map(Math.abs), 0.05);
  const tol = Math.max(tolerance, 0.001) * span;
  for (let i = 0; i < n; i += 1) {
    upper.push(reference[i] + tol);
    lower.push(reference[i] - tol);
    const err = Math.abs(volts[i] - reference[i]);
    if (err > maxErr) maxErr = err;
    if (err > tol) fails += 1;
  }
  return { pass: fails === 0, fails, maxErr, upper, lower };
}

export function compareReference(volts, reference) {
  if (!volts?.length || !reference?.length) return { corr: null, maxErr: null, rms: null, diff: [] };
  const n = Math.min(volts.length, reference.length);
  const diff = new Array(n);
  let sumA = 0;
  let sumB = 0;
  let sumAA = 0;
  let sumBB = 0;
  let sumAB = 0;
  let sq = 0;
  let maxErr = 0;
  for (let i = 0; i < n; i += 1) {
    diff[i] = volts[i] - reference[i];
    maxErr = Math.max(maxErr, Math.abs(diff[i]));
    sq += diff[i] * diff[i];
    sumA += volts[i];
    sumB += reference[i];
    sumAA += volts[i] * volts[i];
    sumBB += reference[i] * reference[i];
    sumAB += volts[i] * reference[i];
  }
  const cov = sumAB - (sumA * sumB) / n;
  const den = Math.sqrt(Math.max(0, sumAA - (sumA * sumA) / n) * Math.max(0, sumBB - (sumB * sumB) / n));
  return { corr: den ? cov / den : null, maxErr, rms: Math.sqrt(sq / n), diff };
}

export function jitterReport(volts, dt, freq) {
  const empty = { periods: [], hist: { bins: [], peak: 0, min: 0, max: 0 }, tie: [], cc: [], mean: null, std: null, ccStd: null, tieStd: null };
  if (!volts?.length || !dt) return empty;
  const ordered = [...volts].sort((a, b) => a - b);
  const mid = (percentile(ordered, 0.1) + percentile(ordered, 0.9)) / 2;
  const rising = crossings(volts, mid, true);
  if (rising.length < 3) return empty;
  const periods = [];
  for (let i = 1; i < rising.length; i += 1) periods.push((rising[i] - rising[i - 1]) * dt);
  const cc = [];
  for (let i = 1; i < periods.length; i += 1) cc.push(periods[i] - periods[i - 1]);
  const mean = periods.reduce((sum, value) => sum + value, 0) / periods.length;
  const ideal = freq ? 1 / freq : mean;
  const tie = rising.map((index, n) => index * dt - (rising[0] * dt + n * ideal));
  const stdev = (values) => {
    if (values.length < 2) return 0;
    const avg = values.reduce((sum, value) => sum + value, 0) / values.length;
    return Math.sqrt(values.reduce((sum, value) => sum + (value - avg) ** 2, 0) / (values.length - 1));
  };
  return { periods, hist: histogram(periods, 32), tie, cc, mean, std: stdev(periods), ccStd: stdev(cc), tieStd: stdev(tie) };
}

export function canBusVolts(ch1, ch2, source = "diff") {
  if (source === "ch1") return ch1?.volts || [];
  if (source === "ch2") return (ch2?.volts || []).map((value) => -value);
  if (!ch1?.volts?.length || !ch2?.volts?.length) return [];
  const n = Math.min(ch1.volts.length, ch2.volts.length);
  return Array.from({ length: n }, (_, i) => ch1.volts[i] - ch2.volts[i]);
}

function canCrc(bits) {
  let crc = 0;
  for (const bit of bits) {
    const nxt = bit ^ ((crc >> 14) & 1);
    crc = (crc << 1) & 0x7fff;
    if (nxt) crc ^= 0x4599;
  }
  return crc;
}

function createCanReader(raw) {
  let index = 0;
  let last = null;
  let run = 0;
  let error = false;
  const read = () => {
    if (index >= raw.length) return null;
    const bit = raw[index];
    index += 1;
    if (last === bit) run += 1;
    else {
      last = bit;
      run = 1;
    }
    if (run === 5) {
      const stuff = raw[index];
      index += 1;
      if (stuff == null || stuff === bit) error = true;
      last = stuff;
      run = 1;
    }
    return bit;
  };
  return {
    read,
    take(count) {
      const bits = [];
      for (let i = 0; i < count; i += 1) {
        const bit = read();
        if (bit == null) break;
        bits.push(bit);
      }
      return bits;
    },
    get error() {
      return error;
    },
  };
}

function bitsToInt(bits) {
  return bits.reduce((value, bit) => (value << 1) | bit, 0);
}

export function decodeCan(volts, dt, bitrate = 500000, threshold = 0.9) {
  if (!volts?.length || !dt || !bitrate) return [];
  const samples = 1 / (bitrate * dt);
  if (samples < 3) return [];
  const bits = toDigital(volts, threshold, 0.05).map((high) => (high ? 0 : 1));
  const frames = [];
  for (let i = 1; i < bits.length - 1 && frames.length < 40; i += 1) {
    if (!(bits[i - 1] === 1 && bits[i] === 0)) continue;
    const raw = [];
    for (let sample = 0; sample < 160; sample += 1) {
      const index = Math.round(i + (sample + 0.75) * samples);
      if (index >= bits.length) break;
      raw.push(bits[index]);
    }
    if (raw[0] !== 0) continue;
    const reader = createCanReader(raw);
    const field = [];
    const take = (count) => {
      const slice = reader.take(count);
      field.push(...slice);
      return slice;
    };
    if (take(1)[0] !== 0) continue;
    const idA = take(11);
    const rtr = take(1)[0];
    const ide = take(1)[0];
    let id = bitsToInt(idA);
    let extended = false;
    if (ide === 1) {
      take(1);
      const idB = take(18);
      take(1);
      take(1);
      id = (id << 18) | bitsToInt(idB);
      extended = true;
    } else {
      take(1);
    }
    const dlc = bitsToInt(take(4)) & 0xf;
    const length = Math.min(8, dlc);
    const data = [];
    for (let byte = 0; byte < length; byte += 1) data.push(bitsToInt(take(8)));
    const crcBits = take(15);
    if (field.length < 20 || crcBits.length < 15) continue;
    const crc = bitsToInt(crcBits);
    const expect = canCrc(field.slice(0, -15));
    frames.push({
      t: i * dt,
      id,
      hexId: id.toString(16).toUpperCase(),
      extended,
      rtr: Boolean(rtr),
      dlc,
      data,
      hex: data.map((value) => value.toString(16).toUpperCase().padStart(2, "0")).join(" "),
      crcOk: crc === expect && !reader.error,
      stuffError: reader.error,
    });
    i += Math.round(samples * 20);
  }
  return frames;
}

export function estimateCanBitrate(volts, dt, threshold = 0.9) {
  const rates = [10000, 20000, 50000, 100000, 125000, 250000, 500000, 800000, 1000000];
  let best = null;
  let bestScore = -1;
  for (const rate of rates) {
    const frames = decodeCan(volts, dt, rate, threshold);
    const score = frames.filter((frame) => frame.crcOk).length * 10 + frames.length;
    if (score > bestScore) {
      bestScore = score;
      best = rate;
    }
  }
  return bestScore > 0 ? best : null;
}

export function decodeOneWire(source, dt, options = {}) {
  if (!source?.length || !dt) return [];
  const bitsDigital = source.every((value) => value === 0 || value === 1)
    ? source
    : toDigital(source, options.threshold ?? (Math.min(...source) + Math.max(...source)) / 2, options.hysteresis ?? 0.05);
  const overdrive = Boolean(options.overdrive);
  const resetMin = overdrive ? 48e-6 : 400e-6;
  const zeroMin = overdrive ? 6e-6 : 30e-6;
  const events = [];
  let bits = [];
  let byteStart = 0;
  let i = 1;
  const flushByte = () => {
    if (bits.length !== 8) {
      bits = [];
      return;
    }
    let value = 0;
    bits.forEach((bit, index) => {
      value |= bit << index;
    });
    events.push({
      t: byteStart * dt,
      kind: "byte",
      value,
      hex: value.toString(16).toUpperCase().padStart(2, "0"),
      ascii: value >= 32 && value < 127 ? String.fromCharCode(value) : ".",
    });
    bits = [];
  };
  while (i < bitsDigital.length && events.length < 80) {
    if (bitsDigital[i - 1] === 1 && bitsDigital[i] === 0) {
      const start = i;
      while (i < bitsDigital.length && bitsDigital[i] === 0) i += 1;
      const width = (i - start) * dt;
      if (width > resetMin) {
        bits = [];
        events.push({ t: start * dt, kind: "Reset", hex: "", ascii: "" });
      } else {
        if (!bits.length) byteStart = start;
        bits.push(width > zeroMin ? 0 : 1);
        if (bits.length === 8) flushByte();
      }
    } else i += 1;
  }
  return events;
}

export function powerReport(voltage, current, dt) {
  if (!voltage?.length || !current?.length) return { p: [], mean: null, rms: null, peak: null, energy: null };
  const n = Math.min(voltage.length, current.length);
  const p = new Array(n);
  let sum = 0;
  let sq = 0;
  let peak = 0;
  for (let i = 0; i < n; i += 1) {
    p[i] = voltage[i] * current[i];
    sum += p[i];
    sq += p[i] * p[i];
    peak = Math.max(peak, Math.abs(p[i]));
  }
  const mean = sum / n;
  return { p, mean, rms: Math.sqrt(sq / n), peak, energy: dt ? mean * dt * n : null };
}

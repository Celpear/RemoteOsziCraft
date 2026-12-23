<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { t } from "./i18n.js";
import {
  applyMath,
  canBusVolts,
  coherenceSpectrum,
  jitterReport,
  maskTest,
  powerReport,
} from "./analysis.js";
import {
  autoFftSpan,
  autoThreshold,
  bodePlot,
  cepstrum,
  cropSpectrum,
  eyeTraces,
  fftMagnitudes,
  fftSpectrum,
  findPeaks,
  formatSi,
  frequencyReport,
  harmonics,
  histogram,
  melSpectrum,
  octaveBands,
  toDigital,
} from "./format.js";

const props = defineProps({
  channels: { type: Array, default: () => [] },
  settings: { type: Object, default: null },
  view: { type: String, default: "yt" },
  mathOp: { type: String, default: "add" },
  mathCutoff: { type: Number, default: 1000 },
  fftSpan: { type: String, default: "auto" },
  fftHold: { type: Object, default: null },
  analysisChannel: { type: Number, default: 1 },
  phosphor: { type: Boolean, default: false },
  searchHits: { type: Array, default: () => [] },
  maskTol: { type: Number, default: 0.1 },
  canSource: { type: String, default: "diff" },
  canThr: { type: Number, default: 0.9 },
  powerVolt: { type: Number, default: 1 },
  powerCurr: { type: Number, default: 2 },
  eyeUi: { type: Number, default: 2 },
  octaveMode: { type: String, default: "third" },
  melBands: { type: Number, default: 32 },
  melgram: { type: Array, default: () => [] },
  logicThreshold1: { type: Number, default: null },
  logicThreshold2: { type: Number, default: null },
  logicHyst1: { type: Number, default: null },
  logicHyst2: { type: Number, default: null },
  logicInv1: { type: Boolean, default: false },
  logicInv2: { type: Boolean, default: false },
  cursors: { type: Boolean, default: false },
  persist: { type: Boolean, default: false },
  persistTraces: { type: Array, default: () => [] },
  reference: { type: Array, default: () => [] },
  trend: { type: Array, default: () => [] },
  spectrogram: { type: Array, default: () => [] },
});

const emit = defineEmits(["cursor"]);
const canvas = ref(null);
const cursor = ref({ x1: 0.3, x2: 0.7, y1: 0.35, y2: 0.65 });
let observer = null;
let drag = null;

const COLORS = { 1: "#f5d76e", 2: "#5ad0ff", math: "#d28cff", ref: "#9aa7b8" };

const ch1 = computed(() => props.channels.find((ch) => ch.id === 1));
const ch2 = computed(() => props.channels.find((ch) => ch.id === 2));

function plotBox(width, height) {
  const pad = 18;
  return { pad, plotW: width - pad * 2, plotH: height - pad * 2 };
}

function drawGrid(ctx, box, xDivs, yDivs) {
  const { pad, plotW, plotH } = box;
  const dx = plotW / xDivs;
  const dy = plotH / yDivs;
  ctx.strokeStyle = "#1d3344";
  ctx.lineWidth = 1;
  for (let i = 0; i <= xDivs; i += 1) {
    const x = pad + i * dx;
    ctx.beginPath();
    ctx.moveTo(x, pad);
    ctx.lineTo(x, pad + plotH);
    ctx.stroke();
  }
  for (let i = 0; i <= yDivs; i += 1) {
    const y = pad + i * dy;
    ctx.beginPath();
    ctx.moveTo(pad, y);
    ctx.lineTo(pad + plotW, y);
    ctx.stroke();
  }
  ctx.strokeStyle = "#355066";
  ctx.beginPath();
  ctx.moveTo(pad, pad + plotH / 2);
  ctx.lineTo(pad + plotW, pad + plotH / 2);
  ctx.moveTo(pad + plotW / 2, pad);
  ctx.lineTo(pad + plotW / 2, pad + plotH);
  ctx.stroke();
}

function drawTrace(ctx, box, values, scale, color, alpha = 1, width = 1.6) {
  if (!values?.length || !scale) return;
  const { pad, plotW, plotH } = box;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  values.forEach((value, index) => {
    const x = pad + (index / (values.length - 1 || 1)) * plotW;
    const y = pad + plotH / 2 - (value / scale) * (plotH / 8);
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
  ctx.restore();
}

function drawLabel(ctx, text, x, y, align = "left") {
  ctx.fillStyle = "#8ea0b5";
  ctx.font = "12px Avenir Next, Segoe UI, sans-serif";
  ctx.textAlign = align;
  ctx.fillText(text, x, y);
}

function drawEmpty(ctx, box, text) {
  ctx.fillStyle = "#8ea0b5";
  let size = 15;
  ctx.font = `${size}px Avenir Next, Segoe UI, sans-serif`;
  while (size > 11 && ctx.measureText(text).width > box.plotW - 12) {
    size -= 1;
    ctx.font = `${size}px Avenir Next, Segoe UI, sans-serif`;
  }
  ctx.textAlign = "center";
  ctx.fillText(text, box.pad + box.plotW / 2, box.pad + box.plotH / 2, box.plotW - 12);
  ctx.textAlign = "left";
}

function heatColor(value) {
  const t = Math.min(1, Math.max(0, value));
  const r = Math.round(12 + t * 230);
  const g = Math.round(24 + t * 140);
  const b = Math.round(40 + (1 - t) * 40);
  return `rgb(${r}, ${g}, ${b})`;
}

function draw() {
  const el = canvas.value;
  if (!el) return;
  const ratio = window.devicePixelRatio || 1;
  const width = el.clientWidth;
  const height = el.clientHeight;
  el.width = Math.floor(width * ratio);
  el.height = Math.floor(height * ratio);
  const ctx = el.getContext("2d");
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.fillStyle = "#071018";
  ctx.fillRect(0, 0, width, height);
  const box = plotBox(width, height);
  const xDivs = props.settings?.screen_divs || 16;
  drawGrid(ctx, box, props.view === "xy" ? 8 : xDivs, 8);

  if (props.view === "xy") {
    const a = ch1.value?.volts || [];
    const b = ch2.value?.volts || [];
    const n = Math.min(a.length, b.length);
    if (!n) {
      drawEmpty(ctx, box, t("canvas.xyNeed"));
    } else {
      const sx = (ch1.value?.volt_div || 1) * (ch1.value?.probe || 1);
      const sy = (ch2.value?.volt_div || 1) * (ch2.value?.probe || 1);
      ctx.strokeStyle = "#9be7c4";
      ctx.beginPath();
      for (let i = 0; i < n; i += 1) {
        const x = box.pad + box.plotW / 2 + (a[i] / sx) * (box.plotW / 8);
        const y = box.pad + box.plotH / 2 - (b[i] / sy) * (box.plotH / 8);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      drawLabel(ctx, `X CH1 ${formatSi(sx, "V")}/div`, box.pad + 6, box.pad + 16);
      drawLabel(ctx, `Y CH2 ${formatSi(sy, "V")}/div`, box.pad + box.plotW - 6, box.pad + 16, "right");
    }
  } else if (props.view === "fft") {
    const ch = props.channels.find((item) => item.id === props.analysisChannel);
    const raw = fftMagnitudes(ch?.volts || [], ch?.dt || 0);
    const held = props.fftHold?.db?.length === raw.db.length ? { ...raw, db: props.fftHold.db } : raw;
    const spanHz = props.fftSpan === "full" ? held.freqs.at(-1) : props.fftSpan === "auto" ? autoFftSpan(held) : Number(props.fftSpan);
    const spec = cropSpectrum(held, spanHz);
    if (!spec.db.length) {
      drawEmpty(ctx, box, t("canvas.fftNeed"));
    } else {
      const minDb = Math.min(...spec.db);
      const maxDb = Math.max(...spec.db);
      const span = Math.max(20, maxDb - minDb);
      ctx.strokeStyle = "#f0a36b";
      ctx.beginPath();
      spec.db.forEach((value, index) => {
        const x = box.pad + (index / (spec.db.length - 1 || 1)) * box.plotW;
        const y = box.pad + box.plotH - ((value - minDb) / span) * box.plotH;
        if (index === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      const harm = harmonics(raw);
      for (const item of harm.items) {
        if (item.freq > (spec.freqs.at(-1) || 0)) continue;
        const x = box.pad + (item.freq / (spec.freqs.at(-1) || 1)) * box.plotW;
        ctx.strokeStyle = item.n === 1 ? "#f5d76e" : "#5ad0ff";
        ctx.setLineDash([3, 4]);
        ctx.beginPath();
        ctx.moveTo(x, box.pad);
        ctx.lineTo(x, box.pad + box.plotH);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      const maxF = spec.freqs[spec.freqs.length - 1] || 0;
      drawLabel(ctx, "0 Hz", box.pad, height - 4);
      drawLabel(ctx, formatSi(maxF, "Hz"), box.pad + box.plotW, height - 4, "right");
      drawLabel(ctx, `${maxDb.toFixed(0)} dB`, box.pad + 6, box.pad + 16);
      drawLabel(ctx, `${minDb.toFixed(0)} dB`, box.pad + 6, box.pad + box.plotH - 6);
      if (spec.peakHz) drawLabel(ctx, `Peak ${formatSi(spec.peakHz, "Hz")}`, box.pad + box.plotW - 6, box.pad + 16, "right");
      if (harm.thd != null) drawLabel(ctx, `THD ${(harm.thd * 100).toFixed(1)} %`, box.pad + box.plotW - 6, box.pad + 32, "right");
    }
  } else if (props.view === "freq") {
    const ch = props.channels.find((item) => item.id === props.analysisChannel);
    const report = frequencyReport(ch, props.settings);
    const spec = report.spec;
    if (!spec.db.length) {
      drawEmpty(ctx, box, t("canvas.freqNeed"));
    } else {
      const minDb = Math.min(...spec.db);
      const maxDb = Math.max(...spec.db);
      const span = Math.max(20, maxDb - minDb);
      ctx.strokeStyle = "#7ee0c3";
      ctx.beginPath();
      spec.db.forEach((value, index) => {
        const x = box.pad + (index / (spec.db.length - 1 || 1)) * box.plotW;
        const y = box.pad + box.plotH - ((value - minDb) / span) * box.plotH;
        if (index === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      findPeaks(spec, 6).forEach((peak, index) => {
        const x = box.pad + (peak.freq / (spec.freqs.at(-1) || 1)) * box.plotW;
        const y = box.pad + box.plotH - ((peak.db - minDb) / span) * box.plotH;
        ctx.fillStyle = "#f5d76e";
        ctx.beginPath();
        ctx.arc(x, y, 3, 0, Math.PI * 2);
        ctx.fill();
        drawLabel(ctx, `${index + 1}`, x + 4, y - 6);
      });
      const maxF = spec.freqs.at(-1) || 0;
      drawLabel(ctx, "0 Hz", box.pad, height - 4);
      drawLabel(ctx, formatSi(maxF, "Hz"), box.pad + box.plotW, height - 4, "right");
      drawLabel(ctx, `${maxDb.toFixed(0)} dB`, box.pad + 6, box.pad + 16);
      if (spec.peakHz) drawLabel(ctx, `Peak ${formatSi(spec.peakHz, "Hz")}`, box.pad + box.plotW - 6, box.pad + 16, "right");
      if (report.nyquist) drawLabel(ctx, `Nyquist ${formatSi(report.nyquist, "Hz")}`, box.pad + box.plotW - 6, box.pad + 32, "right");
    }
  } else if (props.view === "logic") {
    const lanes = [ch1.value, ch2.value].filter((ch) => ch?.volts?.length);
    if (!lanes.length) {
      drawEmpty(ctx, box, t("canvas.logicNeed"));
    } else {
      const laneH = box.plotH / Math.max(2, lanes.length);
      lanes.forEach((ch, lane) => {
        const threshold = (ch.id === 1 ? props.logicThreshold1 : props.logicThreshold2) ?? autoThreshold(ch);
        const hyst = (ch.id === 1 ? props.logicHyst1 : props.logicHyst2) ?? Math.max(0.02, ((ch.measure?.vhigh ?? 1) - (ch.measure?.vlow ?? 0)) * 0.08);
        let bits = toDigital(ch.volts, threshold, hyst);
        if ((ch.id === 1 && props.logicInv1) || (ch.id === 2 && props.logicInv2)) bits = bits.map((bit) => (bit ? 0 : 1));
        const top = box.pad + lane * laneH + 10;
        const bottom = box.pad + (lane + 1) * laneH - 10;
        ctx.strokeStyle = COLORS[ch.id] || "#fff";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        bits.forEach((bit, index) => {
          const x = box.pad + (index / (bits.length - 1 || 1)) * box.plotW;
          const y = bit ? top : bottom;
          if (index === 0) ctx.moveTo(x, y);
          else {
            const prevY = bits[index - 1] ? top : bottom;
            ctx.lineTo(x, prevY);
            ctx.lineTo(x, y);
          }
        });
        ctx.stroke();
        drawLabel(ctx, t("canvas.threshold", { n: ch.id, value: formatSi(threshold, "V") }), box.pad + 6, top - 2);
      });
      const ch = lanes[0];
      if (ch?.dt && ch.volts?.length) {
        const t0 = ch.t0 || 0;
        const t1 = t0 + (ch.volts.length - 1) * ch.dt;
        drawLabel(ctx, formatSi(t0, "s"), box.pad, height - 4);
        drawLabel(ctx, formatSi(t1, "s"), box.pad + box.plotW, height - 4, "right");
      }
    }
  } else if (props.view === "eye") {
    const ch = props.channels.find((item) => item.id === props.analysisChannel);
    const freq = ch?.measure?.freq || props.settings?.trigger_hz;
    const traces = eyeTraces(ch?.volts || [], ch?.dt || 0, freq, props.eyeUi);
    if (!traces.length) {
      drawEmpty(ctx, box, t("canvas.eyeNeed"));
    } else {
      const scale = (ch.volt_div || 1) * (ch.probe || 1);
      traces.forEach((trace) => drawTrace(ctx, box, trace, scale, COLORS[ch.id] || "#fff", 0.18, 1.1));
      drawLabel(ctx, t("canvas.eyes", { n: traces.length, ui: props.eyeUi }), box.pad + 6, box.pad + 16);
      drawLabel(ctx, formatSi(freq, "Hz"), box.pad + box.plotW - 6, box.pad + 16, "right");
    }
  } else if (props.view === "bode") {
    const bode = bodePlot(ch1.value, ch2.value);
    if (!bode.freqs.length) {
      drawEmpty(ctx, box, t("canvas.bodeNeed"));
    } else {
      const mid = box.pad + box.plotH / 2;
      const minF = Math.max(bode.freqs.find((freq) => freq > 0) || 1, 1e-3);
      const maxF = Math.max(bode.freqs.at(-1) || minF * 10, minF * 10);
      const logMin = Math.log10(minF);
      const logSpan = Math.max(1e-6, Math.log10(maxF) - logMin);
      const gMax = Math.max(...bode.gain.map(Math.abs), 6);
      const pMax = Math.max(...bode.phase.map(Math.abs), 30);
      const drawHalf = (values, max, color, top, height) => {
        ctx.strokeStyle = color;
        ctx.beginPath();
        let started = false;
        values.forEach((value, index) => {
          const freq = bode.freqs[index];
          if (!(freq > 0)) return;
          const x = box.pad + ((Math.log10(freq) - logMin) / logSpan) * box.plotW;
          const y = top + height / 2 - (value / max) * (height / 2 - 6);
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else ctx.lineTo(x, y);
        });
        ctx.stroke();
      };
      ctx.strokeStyle = "#355066";
      ctx.beginPath();
      ctx.moveTo(box.pad, mid);
      ctx.lineTo(box.pad + box.plotW, mid);
      ctx.stroke();
      drawHalf(bode.gain, gMax, "#f5d76e", box.pad, box.plotH / 2);
      drawHalf(bode.phase, pMax, "#5ad0ff", mid, box.plotH / 2);
      drawLabel(ctx, `Gain ±${gMax.toFixed(0)} dB`, box.pad + 6, box.pad + 16);
      drawLabel(ctx, `Phase ±${pMax.toFixed(0)}°`, box.pad + 6, mid + 16);
      drawLabel(ctx, formatSi(minF, "Hz"), box.pad, height - 4);
      drawLabel(ctx, formatSi(maxF, "Hz"), box.pad + box.plotW, height - 4, "right");
    }
  } else if (props.view === "octave" || props.view === "mel") {
    const ch = props.channels.find((item) => item.id === props.analysisChannel);
    const spec = fftSpectrum(ch?.volts || [], ch?.dt || 0);
    const bands = props.view === "mel" ? melSpectrum(spec, props.melBands) : octaveBands(spec, props.octaveMode);
    if (!bands.db.length) {
      drawEmpty(ctx, box, props.view === "mel" ? t("canvas.melNeed") : t("canvas.octaveNeed"));
    } else {
      const minDb = Math.min(...bands.db);
      const maxDb = Math.max(...bands.db);
      const span = Math.max(12, maxDb - minDb);
      const barW = box.plotW / bands.db.length;
      ctx.fillStyle = props.view === "mel" ? "#d28cff" : "#7ee0c3";
      bands.db.forEach((value, index) => {
        const h = ((value - minDb) / span) * box.plotH;
        ctx.fillRect(box.pad + index * barW + 1, box.pad + box.plotH - h, Math.max(1, barW - 2), h);
      });
      drawLabel(ctx, formatSi(bands.centers[0], "Hz"), box.pad, height - 4);
      drawLabel(ctx, formatSi(bands.centers.at(-1), "Hz"), box.pad + box.plotW, height - 4, "right");
      drawLabel(ctx, `${maxDb.toFixed(0)} dB`, box.pad + 6, box.pad + 16);
    }
  } else if (props.view === "cepstrum") {
    const ch = props.channels.find((item) => item.id === props.analysisChannel);
    const cep = cepstrum(ch?.volts || [], ch?.dt || 0);
    if (!cep.values.length) {
      drawEmpty(ctx, box, t("canvas.cepstrumNeed"));
    } else {
      const min = Math.min(...cep.values);
      const max = Math.max(...cep.values);
      const span = Math.max(1e-6, max - min);
      ctx.strokeStyle = "#f0a36b";
      ctx.beginPath();
      cep.values.forEach((value, index) => {
        const x = box.pad + (index / (cep.values.length - 1 || 1)) * box.plotW;
        const y = box.pad + box.plotH - ((value - min) / span) * box.plotH;
        if (index === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      drawLabel(ctx, "0 s", box.pad, height - 4);
      drawLabel(ctx, formatSi(cep.quefrency.at(-1), "s"), box.pad + box.plotW, height - 4, "right");
      if (cep.peak) drawLabel(ctx, `Peak ${formatSi(cep.peak, "s")} · ${formatSi(1 / cep.peak, "Hz")}`, box.pad + 6, box.pad + 16);
    }
  } else if (props.view === "melgram") {
    const rows = props.melgram;
    if (!rows.length) {
      drawEmpty(ctx, box, t("canvas.melgramWait"));
    } else {
      const cols = rows[0].length;
      const cellW = box.plotW / cols;
      const cellH = box.plotH / rows.length;
      let min = Infinity;
      let max = -Infinity;
      for (const row of rows) {
        for (const value of row) {
          if (value < min) min = value;
          if (value > max) max = value;
        }
      }
      const span = Math.max(20, max - min);
      rows.forEach((row, y) => {
        row.forEach((value, x) => {
          ctx.fillStyle = heatColor((value - min) / span);
          ctx.fillRect(box.pad + x * cellW, box.pad + y * cellH, Math.ceil(cellW), Math.ceil(cellH));
        });
      });
      drawLabel(ctx, t("canvas.older"), box.pad, height - 4);
      drawLabel(ctx, t("canvas.now"), box.pad + box.plotW, height - 4, "right");
    }
  } else if (props.view === "math") {
    const values = applyMath(ch1.value?.volts, ch2.value?.volts, props.mathOp, ch1.value?.dt || ch2.value?.dt || 0, props.mathCutoff);
    if (!values.length) {
      drawEmpty(ctx, box, t("canvas.mathNeed"));
    } else {
      const scale = Math.max(
        (ch1.value?.volt_div || 1) * (ch1.value?.probe || 1),
        (ch2.value?.volt_div || 1) * (ch2.value?.probe || 1),
      );
      drawTrace(ctx, box, values, scale, COLORS.math);
      drawLabel(ctx, `${formatSi(scale, "V")}/div`, box.pad + 6, box.pad + 16);
    }
  } else if (props.view === "hist") {
    const ch = props.channels.find((item) => item.id === props.analysisChannel);
    const hist = histogram(ch?.volts || []);
    if (!hist.bins.length) {
      drawEmpty(ctx, box, t("canvas.histNeed"));
    } else {
      const barW = box.plotW / hist.bins.length;
      ctx.fillStyle = props.analysisChannel === 2 ? COLORS[2] : COLORS[1];
      hist.bins.forEach((count, index) => {
        const h = hist.peak ? (count / hist.peak) * box.plotH : 0;
        ctx.fillRect(box.pad + index * barW + 1, box.pad + box.plotH - h, Math.max(1, barW - 2), h);
      });
      drawLabel(ctx, formatSi(hist.min, "V"), box.pad, height - 4);
      drawLabel(ctx, formatSi(hist.max, "V"), box.pad + box.plotW, height - 4, "right");
      drawLabel(ctx, `n=${ch?.volts?.length || 0}`, box.pad + 6, box.pad + 16);
    }
  } else if (props.view === "trend") {
    const points = props.trend;
    if (points.length < 2) {
      drawEmpty(ctx, box, t("canvas.trendWait"));
    } else {
      const vpp = points.map((item) => item.vpp).filter((value) => value != null);
      const freq = points.map((item) => item.freq).filter((value) => value != null);
      const vMax = Math.max(...vpp, 1e-9);
      const fMax = Math.max(...freq, 1e-9);
      const drawSeries = (key, max, color) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        points.forEach((item, index) => {
          const value = item[key];
          if (value == null) return;
          const x = box.pad + (index / (points.length - 1)) * box.plotW;
          const y = box.pad + box.plotH - (value / max) * box.plotH * 0.92;
          if (index === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
      };
      drawSeries("vpp", vMax, COLORS[1]);
      drawSeries("freq", fMax, COLORS[2]);
      drawLabel(ctx, `Vpp ${formatSi(vMax, "V")}`, box.pad + 6, box.pad + 16);
      drawLabel(ctx, `Freq ${formatSi(fMax, "Hz")}`, box.pad + box.plotW - 6, box.pad + 16, "right");
      drawLabel(ctx, t("canvas.points", { n: points.length }), box.pad, height - 4);
    }
  } else if (props.view === "specgram") {
    const rows = props.spectrogram;
    if (!rows.length) {
      drawEmpty(ctx, box, t("canvas.specgramWait"));
    } else {
      const cols = rows[0].length;
      const cellW = box.plotW / cols;
      const cellH = box.plotH / rows.length;
      let min = Infinity;
      let max = -Infinity;
      for (const row of rows) {
        for (const value of row) {
          if (value < min) min = value;
          if (value > max) max = value;
        }
      }
      const span = Math.max(20, max - min);
      rows.forEach((row, y) => {
        row.forEach((value, x) => {
          ctx.fillStyle = heatColor((value - min) / span);
          ctx.fillRect(box.pad + x * cellW, box.pad + y * cellH, Math.ceil(cellW), Math.ceil(cellH));
        });
      });
      drawLabel(ctx, t("canvas.older"), box.pad, height - 4);
      drawLabel(ctx, t("canvas.now"), box.pad + box.plotW, height - 4, "right");
      drawLabel(ctx, `${max.toFixed(0)} dB`, box.pad + 6, box.pad + 16);
    }
  } else if (props.view === "jitter") {
    const ch = props.channels.find((item) => item.id === props.analysisChannel);
    const report = jitterReport(ch?.volts || [], ch?.dt || 0, ch?.measure?.freq);
    if (!report.hist.bins.length) {
      drawEmpty(ctx, box, t("canvas.jitterNeed"));
    } else {
      const barW = box.plotW / report.hist.bins.length;
      ctx.fillStyle = "#f0a36b";
      report.hist.bins.forEach((count, index) => {
        const h = report.hist.peak ? (count / report.hist.peak) * box.plotH : 0;
        ctx.fillRect(box.pad + index * barW + 1, box.pad + box.plotH - h, Math.max(1, barW - 2), h);
      });
      drawLabel(ctx, formatSi(report.hist.min, "s"), box.pad, height - 4);
      drawLabel(ctx, formatSi(report.hist.max, "s"), box.pad + box.plotW, height - 4, "right");
      drawLabel(ctx, `σ ${formatSi(report.std, "s")} · TIE ${formatSi(report.tieStd, "s")}`, box.pad + 6, box.pad + 16);
    }
  } else if (props.view === "power") {
    const voltage = props.channels.find((item) => item.id === props.powerVolt);
    const current = props.channels.find((item) => item.id === props.powerCurr);
    const report = powerReport(voltage?.volts, current?.volts, voltage?.dt || current?.dt || 0);
    if (!report.p.length) {
      drawEmpty(ctx, box, t("canvas.powerNeed"));
    } else {
      const scale = Math.max(...report.p.map(Math.abs), 0.1);
      drawTrace(ctx, box, report.p, scale / 3, "#f0a36b");
      drawLabel(ctx, `P̄ ${formatSi(report.mean, "W")} · Peak ${formatSi(report.peak, "W")}`, box.pad + 6, box.pad + 16);
    }
  } else if (props.view === "coherence") {
    const report = coherenceSpectrum(ch1.value, ch2.value);
    if (!report.freqs.length) {
      drawEmpty(ctx, box, t("canvas.coherenceNeed"));
    } else {
      ctx.strokeStyle = "#7ee0c3";
      ctx.beginPath();
      report.coh.forEach((value, index) => {
        const x = box.pad + (index / (report.coh.length - 1 || 1)) * box.plotW;
        const y = box.pad + box.plotH - value * box.plotH;
        if (index === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      drawLabel(ctx, "0", box.pad, height - 4);
      drawLabel(ctx, formatSi(report.freqs.at(-1), "Hz"), box.pad + box.plotW, height - 4, "right");
      drawLabel(ctx, t("canvas.coherenceScale"), box.pad + 6, box.pad + 16);
    }
  } else if (props.view === "can") {
    const volts = canBusVolts(ch1.value, ch2.value, props.canSource);
    if (!volts.length) {
      drawEmpty(ctx, box, t("canvas.canNeed"));
    } else {
      const bits = toDigital(volts, props.canThr, 0.05);
      ctx.strokeStyle = "#f5d76e";
      ctx.beginPath();
      bits.forEach((bit, index) => {
        const x = box.pad + (index / (bits.length - 1 || 1)) * box.plotW;
        const y = bit ? box.pad + 16 : box.pad + box.plotH - 16;
        if (index === 0) ctx.moveTo(x, y);
        else {
          ctx.lineTo(x, bits[index - 1] ? box.pad + 16 : box.pad + box.plotH - 16);
          ctx.lineTo(x, y);
        }
      });
      ctx.stroke();
      drawLabel(ctx, props.canSource === "diff" ? t("canvas.canDiff") : `CAN ${props.canSource.toUpperCase()}`, box.pad + 6, box.pad + 16);
    }
  } else if (props.view === "mask" || props.view === "search" || props.view === "history") {
    let drawn = false;
    const ch = props.channels.find((item) => item.id === props.analysisChannel) || props.channels[0];
    if (props.view === "mask" && ch?.volts?.length) {
      const ref = props.reference.find((item) => item.id === ch.id)?.volts || [];
      const mask = maskTest(ch.volts, ref, props.maskTol);
      if (mask.upper.length) {
        const scale = (ch.volt_div || 1) * (ch.probe || 1);
        drawTrace(ctx, box, mask.upper, scale, "#ff6b6b", 0.8, 1);
        drawTrace(ctx, box, mask.lower, scale, "#ff6b6b", 0.8, 1);
      }
    }
    for (const item of props.channels) {
      if (!item.enabled || !item.volts?.length || !item.volt_div) continue;
      drawTrace(ctx, box, item.volts, item.volt_div * (item.probe || 1), COLORS[item.id] || "#fff");
      drawn = true;
    }
    if (props.view === "search") {
      for (const hit of props.searchHits) {
        const x = box.pad + ((hit.index || 0) / Math.max(1, (ch?.volts?.length || 1) - 1)) * box.plotW;
        ctx.strokeStyle = "#f5d76e";
        ctx.beginPath();
        ctx.moveTo(x, box.pad);
        ctx.lineTo(x, box.pad + box.plotH);
        ctx.stroke();
      }
    }
    if (!drawn) drawEmpty(ctx, box, props.view === "history" ? t("canvas.historyEmpty") : t("canvas.viewNeed"));
    if (props.view === "mask" && !props.reference.length) drawLabel(ctx, t("canvas.saveRefFirst"), box.pad + 6, box.pad + 16);
  } else {
    let drawn = false;
    if (props.phosphor) {
      props.persistTraces.forEach((trace) => {
        for (const ch of trace) {
          if (!ch.enabled || !ch.volts?.length || !ch.volt_div) continue;
          drawTrace(ctx, box, ch.volts, ch.volt_div * (ch.probe || 1), COLORS[ch.id] || "#fff", 0.12, 1.4);
        }
      });
    }
    if (props.persist) {
      props.persistTraces.forEach((trace, index) => {
        const alpha = 0.08 + (index / Math.max(1, props.persistTraces.length)) * 0.28;
        for (const ch of trace) {
          if (!ch.enabled || !ch.volts?.length || !ch.volt_div) continue;
          drawTrace(ctx, box, ch.volts, ch.volt_div * (ch.probe || 1), COLORS[ch.id] || "#fff", alpha, 1.1);
        }
      });
    }
    for (const ch of props.reference) {
      if (!ch.enabled || !ch.volts?.length || !ch.volt_div) continue;
      ctx.setLineDash([5, 4]);
      drawTrace(ctx, box, ch.volts, ch.volt_div * (ch.probe || 1), COLORS.ref, 0.9, 1.3);
      ctx.setLineDash([]);
      drawn = true;
    }
    for (const ch of props.channels) {
      if (!ch.enabled || !ch.volts?.length || !ch.volt_div) continue;
      drawTrace(ctx, box, ch.volts, ch.volt_div * (ch.probe || 1), COLORS[ch.id] || "#fff");
      drawn = true;
    }
    if (!drawn) drawEmpty(ctx, box, t("canvas.noChannels"));
    const ch = ch1.value?.enabled ? ch1.value : ch2.value;
    if (ch?.volt_div) {
      const scale = ch.volt_div * (ch.probe || 1);
      drawLabel(ctx, formatSi(4 * scale, "V"), box.pad + 6, box.pad + 16);
      drawLabel(ctx, "0 V", box.pad + 6, box.pad + box.plotH / 2 - 4);
      drawLabel(ctx, formatSi(-4 * scale, "V"), box.pad + 6, box.pad + box.plotH - 6);
    }
    if (ch?.dt && ch.volts?.length) {
      const t0 = ch.t0 || 0;
      const t1 = t0 + (ch.volts.length - 1) * ch.dt;
      drawLabel(ctx, formatSi(t0, "s"), box.pad, height - 4);
      drawLabel(ctx, formatSi(t1, "s"), box.pad + box.plotW, height - 4, "right");
    }
    if (props.settings?.trigger_level != null && ch?.volt_div) {
      const scale = ch.volt_div * (ch.probe || 1);
      const y = box.pad + box.plotH / 2 - (props.settings.trigger_level / scale) * (box.plotH / 8);
      if (y >= box.pad && y <= box.pad + box.plotH) {
        ctx.strokeStyle = "#ffb020";
        ctx.setLineDash([3, 4]);
        ctx.beginPath();
        ctx.moveTo(box.pad, y);
        ctx.lineTo(box.pad + box.plotW, y);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
  }

  if (props.cursors && props.view === "yt") {
    const { pad, plotW, plotH } = box;
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 1;
    const marks = [
      ["x1", pad + cursor.value.x1 * plotW, true],
      ["x2", pad + cursor.value.x2 * plotW, true],
      ["y1", pad + cursor.value.y1 * plotH, false],
      ["y2", pad + cursor.value.y2 * plotH, false],
    ];
    for (const [, pos, vertical] of marks) {
      ctx.strokeStyle = "#f4f7fb";
      ctx.beginPath();
      if (vertical) {
        ctx.moveTo(pos, pad);
        ctx.lineTo(pos, pad + plotH);
      } else {
        ctx.moveTo(pad, pos);
        ctx.lineTo(pad + plotW, pos);
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);
    emitCursor(box);
  }
}

function emitCursor(box) {
  const settings = props.settings;
  const ch = ch1.value?.enabled ? ch1.value : ch2.value;
  if (!settings || !ch?.volts?.length) return;
  const dt = ch.dt || 0;
  const t0 = ch.t0 || 0;
  const i1 = Math.round(cursor.value.x1 * (ch.volts.length - 1));
  const i2 = Math.round(cursor.value.x2 * (ch.volts.length - 1));
  const scale = (ch.volt_div || 1) * (ch.probe || 1);
  const yVolt = (frac) => (0.5 - frac) * 8 * scale;
  emit("cursor", {
    t1: t0 + i1 * dt,
    t2: t0 + i2 * dt,
    dt: (i2 - i1) * dt,
    v1: ch.volts[i1],
    v2: ch.volts[i2],
    y1: yVolt(cursor.value.y1),
    y2: yVolt(cursor.value.y2),
    dy: yVolt(cursor.value.y2) - yVolt(cursor.value.y1),
  });
}

function nearestCursor(event) {
  const el = canvas.value;
  const rect = el.getBoundingClientRect();
  const box = plotBox(rect.width, rect.height);
  const x = (event.clientX - rect.left - box.pad) / box.plotW;
  const y = (event.clientY - rect.top - box.pad) / box.plotH;
  const options = [
    ["x1", Math.abs(x - cursor.value.x1)],
    ["x2", Math.abs(x - cursor.value.x2)],
    ["y1", Math.abs(y - cursor.value.y1)],
    ["y2", Math.abs(y - cursor.value.y2)],
  ];
  options.sort((a, b) => a[1] - b[1]);
  return options[0][1] < 0.04 ? options[0][0] : null;
}

function onPointerDown(event) {
  if (!props.cursors || props.view !== "yt") return;
  drag = nearestCursor(event);
}

function onPointerMove(event) {
  if (!drag) return;
  const el = canvas.value;
  const rect = el.getBoundingClientRect();
  const box = plotBox(rect.width, rect.height);
  const x = Math.min(1, Math.max(0, (event.clientX - rect.left - box.pad) / box.plotW));
  const y = Math.min(1, Math.max(0, (event.clientY - rect.top - box.pad) / box.plotH));
  if (drag.startsWith("x")) cursor.value[drag] = x;
  else cursor.value[drag] = y;
  draw();
}

function onPointerUp() {
  drag = null;
}

onMounted(() => {
  draw();
  observer = new ResizeObserver(draw);
  observer.observe(canvas.value);
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
});

onUnmounted(() => {
  observer?.disconnect();
  window.removeEventListener("pointermove", onPointerMove);
  window.removeEventListener("pointerup", onPointerUp);
});

watch(
  () => [
    props.channels,
    props.settings,
    props.view,
    props.mathOp,
    props.mathCutoff,
    props.fftSpan,
    props.fftHold,
    props.analysisChannel,
    props.phosphor,
    props.searchHits,
    props.maskTol,
    props.canSource,
    props.canThr,
    props.powerVolt,
    props.powerCurr,
    props.eyeUi,
    props.octaveMode,
    props.melBands,
    props.melgram,
    props.logicThreshold1,
    props.logicThreshold2,
    props.logicHyst1,
    props.logicHyst2,
    props.logicInv1,
    props.logicInv2,
    props.cursors,
    props.persist,
    props.persistTraces,
    props.reference,
    props.trend,
    props.spectrogram,
  ],
  draw,
  { deep: true },
);

defineExpose({
  toDataUrl() {
    return canvas.value?.toDataURL("image/png") || "";
  },
});
</script>

<template>
  <canvas ref="canvas" class="scope" @pointerdown="onPointerDown"></canvas>
</template>

<style scoped>
.scope {
  display: block;
  width: 100%;
  height: min(58vh, 560px);
  min-height: 260px;
  touch-action: none;
}

@media (max-width: 720px) {
  .scope {
    height: min(42vh, 340px);
    min-height: 220px;
  }
}

@media (max-height: 520px) {
  .scope {
    height: min(62vh, 280px);
    min-height: 180px;
  }
}
</style>

<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import ScopeCanvas from "./ScopeCanvas.vue";
import {
  canBusVolts,
  channelTiming,
  compareReference,
  decodeCan,
  decodeOneWire,
  estimateCanBitrate,
  holdSpectrum,
  jitterReport,
  limitCheck,
  maskTest,
  occupiedBandwidth,
  powerReport,
  searchEvents,
  thdnSinad,
  updateStats,
} from "./analysis.js";
import {
  autoThreshold,
  decodeI2c,
  decodeSpi,
  decodeUart,
  digitalStats,
  estimateBaud,
  fftMagnitudes,
  fftSpectrum,
  formatSi,
  frequencyReport,
  harmonics,
  invertBits,
  melSpectrum,
  toDigital,
} from "./format.js";
import { t } from "./i18n.js";
import { DEFAULT_PREFS, clearPrefs, loadPrefs, savePrefs } from "./prefs.js";
import { scopeMeta } from "./protocol.js";
import { scope, webUsbSupported } from "./webusb.js";

const saved = loadPrefs();
const viewGroups = [
  { id: "signal", views: ["yt", "xy", "math", "eye", "jitter", "history", "search", "mask"] },
  { id: "spectrum", views: ["fft", "freq", "specgram", "mel", "melgram", "octave", "cepstrum", "bode", "coherence"] },
  { id: "stats", views: ["hist", "trend", "measure", "power"] },
  { id: "digital", views: ["logic", "can"] },
  { id: "device", views: ["screen"] },
];
const measureRows = [
  ["Vpp", "vpp", "V"],
  ["Vmax", "vmax", "V"],
  ["Vmin", "vmin", "V"],
  ["Vavg", "vavg", "V"],
  ["Vrms", "vrms", "V"],
  ["Freq", "freq", "Hz"],
  ["Period", "period", "s"],
  ["Duty", "duty", ""],
  ["Rise", "rise", "s"],
  ["Fall", "fall", "s"],
  ["Top", "vtop", "V"],
  ["Base", "vbase", "V"],
  ["Amplitude", "vamp", "V"],
  ["Overshoot", "overshoot", ""],
  ["Preshoot", "preshoot", ""],
  ["pwidth", "pwidth", "s"],
  ["nwidth", "nwidth", "s"],
  ["Burst", "burst", "s"],
  ["slewRise", "slewRise", "V/s"],
  ["slewFall", "slewFall", "V/s"],
  ["area", "area", "Vs"],
  ["Pulse", "pulses", ""],
  ["edges", "edges", ""],
];
function groupForView(name) {
  return viewGroups.find((item) => item.views.includes(name))?.id || "signal";
}
function measureLabel(key) {
  return ["pwidth", "nwidth", "slewRise", "slewFall", "area", "edges"].includes(key) ? t(`measure.${key}`) : key;
}

function uartStatus(item) {
  if (item.ok) return "ok";
  if (item.error === "frame") return t("results.frame");
  if (item.error === "parity") return t("results.parity");
  return t("export.fail");
}

function permittedHint() {
  if (!usbReady) return t("usb.needBrowser");
  if (!devices.value.length) return t("usb.none");
  return devices.value.length === 1 ? t("usb.permittedOne") : t("usb.permittedMany", { n: devices.value.length });
}
saved.group = groupForView(saved.view);

const connected = ref(false);
const live = ref(true);
const busy = ref(false);
const error = ref("");
const frame = ref(null);
const meta = ref(scopeMeta());
const fps = ref(0);
const view = ref(saved.view);
const group = ref(saved.group);
const panel = ref(saved.panel);
const mathOp = ref(saved.mathOp);
const mathCutoff = ref(saved.mathCutoff);
const analysisChannel = ref(saved.analysisChannel);
const fftSpan = ref(saved.fftSpan);
const fftHoldMode = ref(saved.fftHold);
const logicProtocol = ref(saved.logicProtocol);
const logicChannel = ref(saved.logicChannel);
const logicBaud = ref(saved.logicBaud);
const logicBaudCustom = ref(saved.logicBaudCustom);
const logicUartBits = ref(saved.logicUartBits);
const logicUartParity = ref(saved.logicUartParity);
const logicUartStop = ref(saved.logicUartStop);
const logicUartInvert = ref(saved.logicUartInvert);
const logicSpiMode = ref(saved.logicSpiMode);
const logicSpiOrder = ref(saved.logicSpiOrder);
const logicSpiBits = ref(saved.logicSpiBits);
const logicSpiClk = ref(saved.logicSpiClk);
const logicSpiIdle = ref(saved.logicSpiIdle);
const logicI2cScl = ref(saved.logicI2cScl);
const logicI2cAddr = ref(saved.logicI2cAddr);
const logicInv1 = ref(saved.logicInv1);
const logicInv2 = ref(saved.logicInv2);
const logicHyst = ref(saved.logicHyst);
const logicOwOverdrive = ref(saved.logicOwOverdrive);
const logicThr1 = ref(saved.logicThr1);
const logicThr2 = ref(saved.logicThr2);
const cursors = ref(saved.cursors);
const persist = ref(saved.persist);
const phosphor = ref(saved.phosphor);
const eyeUi = ref(saved.eyeUi);
const octaveMode = ref(saved.octaveMode);
const melBands = ref(saved.melBands);
const canSource = ref(saved.canSource);
const canBitrate = ref(saved.canBitrate);
const canThr = ref(saved.canThr);
const searchKind = ref(saved.searchKind);
const searchWidth = ref(saved.searchWidth);
const maskTol = ref(saved.maskTol);
const powerVolt = ref(saved.powerVolt);
const powerCurr = ref(saved.powerCurr);
const limitKey = ref(saved.limitKey);
const limitLow = ref(saved.limitLow);
const limitHigh = ref(saved.limitHigh);
const folds = ref({ ...saved.folds });
const posDraft = ref("");
const posFocused = ref(false);
const keyLabels = {
  f1: "F1",
  f2: "F2",
  f3: "F3",
  f4: "F4",
  f5: "F5",
  f6: "F6",
  measure: "Measure",
  acquire: "Acquire",
  display: "Display",
  cursor: "Cursor",
  utility: "Utility",
  math: "Math",
  get ch1_menu() { return t("panel.ch1Menu"); },
  get ch2_menu() { return t("panel.ch2Menu"); },
  get horiz_menu() { return t("panel.horizMenu"); },
  get trig_menu() { return t("panel.trigMenu"); },
};
const cursorInfo = ref(null);
const shotUrl = ref("");
const devices = ref([]);
const selectedId = ref(localStorage.getItem("dso-device-id") || "");
const deviceBusy = ref(false);
const usbReady = webUsbSupported();
const reference = ref([]);
const persistTraces = ref([]);
const trend = ref([]);
const spectrogram = ref([]);
const melgram = ref([]);
const scopeCanvas = ref(null);
const captures = ref([]);
const historyIndex = ref(-1);
const measureStats = ref({});
const fftHold = ref(null);
const measureLog = ref([]);

let frames = 0;
let fpsTimer = null;
let captureTimer = null;
let capturing = false;
let alive = true;

const selectedDevice = computed(() => devices.value.find((item) => item.id === selectedId.value) || null);
const settings = computed(() => frame.value?.settings ?? null);
const liveChannels = computed(() => frame.value?.channels ?? []);
const channels = computed(() => {
  if (historyIndex.value >= 0 && captures.value[historyIndex.value]) return captures.value[historyIndex.value];
  return liveChannels.value;
});
const activeChannel = computed(() => settings.value?.channels?.find((ch) => ch.id === (panel.value === "ch2" ? 2 : 1)));
const fftInfo = computed(() => {
  const ch = channels.value.find((item) => item.id === analysisChannel.value);
  return harmonics(fftMagnitudes(ch?.volts || [], ch?.dt || 0));
});
const currentGroup = computed(() => viewGroups.find((item) => item.id === group.value) || viewGroups[0]);
const hasViewTools = computed(() => ["xy", "math", "fft", "freq", "hist", "trend", "specgram", "eye", "mel", "melgram", "octave", "cepstrum", "bode", "logic", "jitter", "history", "search", "mask", "coherence", "power", "can"].includes(view.value));
const hasResults = computed(() => ["fft", "freq", "logic", "can", "jitter", "search", "coherence", "history"].includes(view.value));

function toggleFold(id) {
  folds.value = { ...folds.value, [id]: !folds.value[id] };
}

const freqInfo = computed(() => {
  const ch = channels.value.find((item) => item.id === analysisChannel.value);
  return frequencyReport(ch, settings.value);
});

function channelThreshold(id) {
  const typed = id === 1 ? logicThr1.value : logicThr2.value;
  if (typed !== "" && typed != null && !Number.isNaN(Number(typed))) return Number(typed);
  return autoThreshold(channels.value.find((ch) => ch.id === id));
}

function channelHysteresis(ch) {
  if (logicHyst.value !== "" && logicHyst.value != null && Number.isFinite(Number(logicHyst.value))) {
    return Math.abs(Number(logicHyst.value));
  }
  return Math.max(0.02, ((ch?.measure?.vhigh ?? 1) - (ch?.measure?.vlow ?? 0)) * 0.08);
}

function applyLogicPreset(kind) {
  if (kind === "auto") {
    logicThr1.value = "";
    logicThr2.value = "";
    return;
  }
  const value = kind === "ttl" ? "1.4" : kind === "3v3" ? "1.65" : "2.5";
  logicThr1.value = value;
  logicThr2.value = value;
}

const analysisTrace = computed(() => channels.value.find((item) => item.id === analysisChannel.value) || channels.value[0] || null);
const timingInfo = computed(() => channelTiming(channels.value.find((ch) => ch.id === 1), channels.value.find((ch) => ch.id === 2)));
const searchHits = computed(() => searchEvents(analysisTrace.value?.volts || [], analysisTrace.value?.dt || 0, searchKind.value, Number(searchWidth.value) || 0));
const maskInfo = computed(() => {
  const ref = reference.value.find((item) => item.id === analysisChannel.value);
  return maskTest(analysisTrace.value?.volts || [], ref?.volts || [], maskTol.value);
});
const compareInfo = computed(() => {
  const ref = reference.value.find((item) => item.id === analysisChannel.value);
  return compareReference(analysisTrace.value?.volts || [], ref?.volts || []);
});
const jitterInfo = computed(() => jitterReport(analysisTrace.value?.volts || [], analysisTrace.value?.dt || 0, analysisTrace.value?.measure?.freq));
const spectrumExtra = computed(() => {
  const spec = fftSpectrum(analysisTrace.value?.volts || [], analysisTrace.value?.dt || 0);
  return { obw: occupiedBandwidth(spec), ...thdnSinad(spec) };
});
const canThrUsed = computed(() => {
  const typed = Number(canThr.value);
  if (canSource.value === "diff") return Number.isFinite(typed) ? typed : 0.9;
  if (canThr.value !== "" && Number.isFinite(typed) && String(canThr.value) !== "0.9") return typed;
  const volts = canBusVolts(channels.value.find((ch) => ch.id === 1), channels.value.find((ch) => ch.id === 2), canSource.value);
  return volts.length ? autoThreshold({ volts }) : 2.5;
});
const canInfo = computed(() => {
  const a = channels.value.find((ch) => ch.id === 1);
  const b = channels.value.find((ch) => ch.id === 2);
  const volts = canBusVolts(a, b, canSource.value);
  const dt = a?.dt || b?.dt || 0;
  const rate = canBitrate.value === "auto" ? estimateCanBitrate(volts, dt, canThrUsed.value) : Number(canBitrate.value);
  const frames = decodeCan(volts, dt, rate || 500000, canThrUsed.value);
  return { rate, frames, ok: frames.filter((item) => item.crcOk).length };
});
const powerInfo = computed(() => {
  const voltage = channels.value.find((ch) => ch.id === powerVolt.value);
  const current = channels.value.find((ch) => ch.id === powerCurr.value);
  return powerReport(voltage?.volts, current?.volts, voltage?.dt || 0);
});
const limitState = computed(() => limitCheck(analysisTrace.value?.measure?.[limitKey.value], limitLow.value, limitHigh.value));

const logicInfo = computed(() => {
  const a = channels.value.find((ch) => ch.id === 1);
  const b = channels.value.find((ch) => ch.id === 2);
  let bits1 = toDigital(a?.volts || [], channelThreshold(1), channelHysteresis(a));
  let bits2 = toDigital(b?.volts || [], channelThreshold(2), channelHysteresis(b));
  if (logicInv1.value) bits1 = invertBits(bits1);
  if (logicInv2.value) bits2 = invertBits(bits2);
  const dt = a?.dt || b?.dt || 0;
  let selected = logicChannel.value === 2 ? bits2 : bits1;
  if (logicProtocol.value === "uart" && logicUartInvert.value) selected = invertBits(selected);
  const baud = logicBaud.value === "auto"
    ? estimateBaud(selected, dt)
    : logicBaud.value === "custom"
      ? Number(logicBaudCustom.value)
      : Number(logicBaud.value);
  const samplesPerBit = baud && dt ? 1 / (baud * dt) : null;
  const scl = logicI2cScl.value === 2 ? bits2 : bits1;
  const sda = logicI2cScl.value === 2 ? bits1 : bits2;
  const clk = logicSpiClk.value === 2 ? bits2 : bits1;
  const data = logicSpiClk.value === 2 ? bits1 : bits2;
  return {
    dt,
    baud,
    samplesPerBit,
    sampleRate: dt ? 1 / dt : null,
    stats1: digitalStats(bits1, a?.dt || dt),
    stats2: digitalStats(bits2, b?.dt || dt),
    uart: decodeUart(selected, dt, baud, {
      dataBits: logicUartBits.value,
      parity: logicUartParity.value,
      stopBits: logicUartStop.value,
    }),
    i2c: decodeI2c(scl, sda, dt, { addrBits: logicI2cAddr.value }),
    spi: decodeSpi(clk, data, dt, {
      mode: logicSpiMode.value,
      bitOrder: logicSpiOrder.value,
      wordBits: logicSpiBits.value,
      idle: Number(logicSpiIdle.value) || 0,
    }),
    onewire: decodeOneWire(selected, dt, { overdrive: logicOwOverdrive.value }),
    threshold1: channelThreshold(1),
    threshold2: channelThreshold(2),
    hyst1: channelHysteresis(a),
    hyst2: channelHysteresis(b),
  };
});

function rememberHistory(data) {
  const ch = data.channels?.find((item) => item.id === analysisChannel.value) || data.channels?.[0];
  captures.value = [...captures.value, (data.channels || []).map((item) => ({ ...item, volts: [...(item.volts || [])] }))].slice(-24);
  if (historyIndex.value >= 0) historyIndex.value = Math.min(historyIndex.value, captures.value.length - 1);
  if (ch?.measure) {
    trend.value = [...trend.value, { vpp: ch.measure.vpp, freq: ch.measure.freq }].slice(-180);
    const stats = { ...measureStats.value };
    for (const key of ["vpp", "vrms", "freq", "duty", "vamp"]) updateStats(stats, `${ch.id}-${key}`, ch.measure[key]);
    measureStats.value = stats;
    measureLog.value = [...measureLog.value, { t: Date.now(), ch: ch.id, vpp: ch.measure.vpp, freq: ch.measure.freq, vrms: ch.measure.vrms }].slice(-400);
  }
  if (ch?.volts?.length && ch.dt) {
    const spec = fftSpectrum(ch.volts, ch.dt);
    fftHold.value = holdSpectrum(fftHold.value, spec, fftHoldMode.value);
    const step = Math.max(1, Math.floor(spec.db.length / 96));
    const row = [];
    for (let i = 0; i < spec.db.length; i += step) row.push(spec.db[i]);
    spectrogram.value = [...spectrogram.value, row].slice(-80);
    melgram.value = [...melgram.value, melSpectrum(spec, melBands.value).db].slice(-80);
  }
  if (persist.value || phosphor.value) {
    persistTraces.value = [...persistTraces.value, data.channels || []].slice(phosphor.value ? -40 : -18);
  }
}

function currentPrefs() {
  return {
    view: view.value,
    group: group.value,
    panel: panel.value,
    mathOp: mathOp.value,
    mathCutoff: mathCutoff.value,
    analysisChannel: analysisChannel.value,
    fftSpan: fftSpan.value,
    fftHold: fftHoldMode.value,
    cursors: cursors.value,
    persist: persist.value,
    phosphor: phosphor.value,
    logicProtocol: logicProtocol.value,
    logicChannel: logicChannel.value,
    logicBaud: logicBaud.value,
    logicBaudCustom: logicBaudCustom.value,
    logicUartBits: logicUartBits.value,
    logicUartParity: logicUartParity.value,
    logicUartStop: logicUartStop.value,
    logicUartInvert: logicUartInvert.value,
    logicSpiMode: logicSpiMode.value,
    logicSpiOrder: logicSpiOrder.value,
    logicSpiBits: logicSpiBits.value,
    logicSpiClk: logicSpiClk.value,
    logicSpiIdle: logicSpiIdle.value,
    logicI2cScl: logicI2cScl.value,
    logicI2cAddr: logicI2cAddr.value,
    logicInv1: logicInv1.value,
    logicInv2: logicInv2.value,
    logicHyst: logicHyst.value,
    logicOwOverdrive: logicOwOverdrive.value,
    logicThr1: logicThr1.value,
    logicThr2: logicThr2.value,
    eyeUi: eyeUi.value,
    octaveMode: octaveMode.value,
    melBands: melBands.value,
    canSource: canSource.value,
    canBitrate: canBitrate.value,
    canThr: canThr.value,
    searchKind: searchKind.value,
    searchWidth: searchWidth.value,
    maskTol: maskTol.value,
    powerVolt: powerVolt.value,
    powerCurr: powerCurr.value,
    limitKey: limitKey.value,
    limitLow: limitLow.value,
    limitHigh: limitHigh.value,
    folds: { ...folds.value },
  };
}

function applyPrefs(prefs) {
  view.value = prefs.view;
  group.value = prefs.group;
  panel.value = prefs.panel;
  mathOp.value = prefs.mathOp;
  mathCutoff.value = prefs.mathCutoff;
  analysisChannel.value = prefs.analysisChannel;
  fftSpan.value = prefs.fftSpan;
  fftHoldMode.value = prefs.fftHold;
  cursors.value = prefs.cursors;
  persist.value = prefs.persist;
  phosphor.value = prefs.phosphor;
  logicProtocol.value = prefs.logicProtocol;
  logicChannel.value = prefs.logicChannel;
  logicBaud.value = prefs.logicBaud;
  logicBaudCustom.value = prefs.logicBaudCustom;
  logicUartBits.value = prefs.logicUartBits;
  logicUartParity.value = prefs.logicUartParity;
  logicUartStop.value = prefs.logicUartStop;
  logicUartInvert.value = prefs.logicUartInvert;
  logicSpiMode.value = prefs.logicSpiMode;
  logicSpiOrder.value = prefs.logicSpiOrder;
  logicSpiBits.value = prefs.logicSpiBits;
  logicSpiClk.value = prefs.logicSpiClk;
  logicSpiIdle.value = prefs.logicSpiIdle;
  logicI2cScl.value = prefs.logicI2cScl;
  logicI2cAddr.value = prefs.logicI2cAddr;
  logicInv1.value = prefs.logicInv1;
  logicInv2.value = prefs.logicInv2;
  logicHyst.value = prefs.logicHyst;
  logicOwOverdrive.value = prefs.logicOwOverdrive;
  logicThr1.value = prefs.logicThr1;
  logicThr2.value = prefs.logicThr2;
  eyeUi.value = prefs.eyeUi;
  octaveMode.value = prefs.octaveMode;
  melBands.value = prefs.melBands;
  canSource.value = prefs.canSource;
  canBitrate.value = prefs.canBitrate;
  canThr.value = prefs.canThr;
  searchKind.value = prefs.searchKind;
  searchWidth.value = prefs.searchWidth;
  maskTol.value = prefs.maskTol;
  powerVolt.value = prefs.powerVolt;
  powerCurr.value = prefs.powerCurr;
  limitKey.value = prefs.limitKey;
  limitLow.value = prefs.limitLow;
  limitHigh.value = prefs.limitHigh;
  folds.value = { ...DEFAULT_PREFS.folds, ...(prefs.folds || {}) };
}

function setGroup(id) {
  group.value = id;
  const next = viewGroups.find((item) => item.id === id);
  if (next && !next.views.includes(view.value)) view.value = next.views[0];
}

function setView(next) {
  view.value = next;
  group.value = groupForView(next);
}

function resetUi() {
  if (!confirm(t("action.confirmReset"))) return;
  clearPrefs();
  applyPrefs({ ...DEFAULT_PREFS });
  trend.value = [];
  spectrogram.value = [];
  melgram.value = [];
  persistTraces.value = [];
  reference.value = [];
  captures.value = [];
  historyIndex.value = -1;
  measureStats.value = {};
  fftHold.value = null;
  measureLog.value = [];
}

async function runControl(fn) {
  busy.value = true;
  error.value = "";
  try {
    const result = await fn();
    if (result?.settings && frame.value) frame.value = { ...frame.value, settings: result.settings };
    else if (result?.settings) frame.value = { ok: true, settings: result.settings, channels: [] };
  } catch (err) {
    error.value = String(err.message || err);
    if (!scope.connected()) connected.value = false;
  } finally {
    busy.value = false;
  }
}

function setField(fields) {
  return runControl(() => scope.apply(fields));
}

function applyChannelPosition() {
  const value = Math.round(Number(posDraft.value));
  if (!Number.isFinite(value) || !activeChannel.value) return;
  const clamped = Math.max(-500, Math.min(500, value));
  posDraft.value = String(clamped);
  return setField({ [`VERT-CH${activeChannel.value.id}-POS`]: clamped });
}

function action(name) {
  if (name === "default" && !confirm(t("action.confirmDefault"))) return;
  return runControl(() => scope.action(name));
}

function press(key) {
  return runControl(() => scope.press(key));
}

async function loadShot() {
  busy.value = true;
  error.value = "";
  try {
    shotUrl.value = await scope.screenshotDataUrl();
    setView("screen");
  } catch (err) {
    error.value = String(err.message || err);
  } finally {
    busy.value = false;
  }
}

function saveReference() {
  reference.value = (channels.value || []).map((ch) => ({ ...ch, volts: [...(ch.volts || [])] }));
}

function clearReference() {
  reference.value = [];
}

function download(name, href) {
  const link = document.createElement("a");
  link.href = href;
  link.download = name;
  link.click();
}

function exportCsv() {
  const rows = ["index,t_s,ch1_v,ch2_v"];
  const a = channels.value.find((ch) => ch.id === 1);
  const b = channels.value.find((ch) => ch.id === 2);
  const n = Math.max(a?.volts?.length || 0, b?.volts?.length || 0);
  if (!n) {
    error.value = t("export.noSamples");
    return;
  }
  const dt = a?.dt || b?.dt || 0;
  const t0 = a?.t0 || b?.t0 || 0;
  for (let i = 0; i < n; i += 1) {
    rows.push(`${i},${t0 + i * dt},${a?.volts?.[i] ?? ""},${b?.volts?.[i] ?? ""}`);
  }
  const blob = new Blob([rows.join("\n")], { type: "text/csv" });
  download(`scope-${Date.now()}.csv`, URL.createObjectURL(blob));
}

function exportPng() {
  if (view.value === "screen" && shotUrl.value) {
    download(`scope-display-${Date.now()}.png`, shotUrl.value);
    return;
  }
  const href = scopeCanvas.value?.toDataUrl();
  if (!href) {
    error.value = t("export.noView");
    return;
  }
  download(`scope-${view.value}-${Date.now()}.png`, href);
}

function exportLogic() {
  const rows = [];
  if (logicProtocol.value === "uart") {
    rows.push("t_s,hex,ascii,status");
    for (const item of logicInfo.value.uart) rows.push(`${item.t},${item.hex},${item.ascii},${item.ok ? "ok" : item.error || "fail"}`);
  } else if (logicProtocol.value === "i2c") {
    rows.push("t_s,kind,rw,hex,ack");
    for (const item of logicInfo.value.i2c) rows.push(`${item.t},${item.kind},${item.rw || ""},${item.hex || ""},${item.ack == null ? "" : item.ack ? "ACK" : "NACK"}`);
  } else if (logicProtocol.value === "spi") {
    rows.push("t_s,hex,ascii");
    for (const item of logicInfo.value.spi) rows.push(`${item.t},${item.hex},${item.ascii}`);
  } else {
    rows.push("t_s,kind,hex,ascii");
    for (const item of logicInfo.value.onewire) rows.push(`${item.t},${item.kind},${item.hex || ""},${item.ascii || ""}`);
  }
  if (rows.length < 2) {
    error.value = t("export.noDecode");
    return;
  }
  download(`scope-${logicProtocol.value}-${Date.now()}.csv`, URL.createObjectURL(new Blob([rows.join("\n")], { type: "text/csv" })));
}

function exportLog() {
  if (!measureLog.value.length) {
    error.value = t("export.noLog");
    return;
  }
  const rows = ["t_ms,ch,vpp,vrms,freq"];
  for (const item of measureLog.value) rows.push(`${item.t},${item.ch},${item.vpp ?? ""},${item.vrms ?? ""},${item.freq ?? ""}`);
  download(`scope-measure-log-${Date.now()}.csv`, URL.createObjectURL(new Blob([rows.join("\n")], { type: "text/csv" })));
}

function exportReport() {
  const lines = [
    t("export.reportTitle"),
    new Date().toISOString(),
    t("export.reportView", { view: view.value }),
    t("export.reportTiming", { delay: timingInfo.value.delay ?? "–", phase: timingInfo.value.phase ?? "–" }),
    t("export.reportCan", { frames: canInfo.value.frames.length, ok: canInfo.value.ok, rate: canInfo.value.rate || "–" }),
    t("export.reportPower", { mean: powerInfo.value.mean ?? "–" }),
    t("export.reportLimit", { key: limitKey.value, state: limitState.value }),
  ];
  for (const ch of channels.value) {
    const m = ch.measure || {};
    lines.push(t("export.reportChannel", { id: ch.id, vpp: m.vpp ?? "–", vrms: m.vrms ?? "–", freq: m.freq ?? "–", duty: m.duty ?? "–" }));
  }
  for (const frame of canInfo.value.frames.slice(0, 20)) {
    lines.push(t("export.reportCanFrame", { id: frame.hexId, data: frame.hex, crc: frame.crcOk ? "ok" : t("export.fail") }));
  }
  download(`scope-report-${Date.now()}.txt`, URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/plain" })));
}

async function refreshDevices() {
  if (!usbReady) return;
  try {
    devices.value = await scope.permittedDevices();
    if (selectedId.value && !devices.value.some((item) => item.id === selectedId.value)) {
      const likely = devices.value.find((item) => item.likely);
      selectedId.value = likely?.id || "";
    } else if (!selectedId.value) {
      const likely = devices.value.find((item) => item.likely);
      if (likely) selectedId.value = likely.id;
    }
  } catch (err) {
    error.value = String(err.message || err);
  }
}

async function pickDevice() {
  deviceBusy.value = true;
  error.value = "";
  try {
    const device = await scope.requestDevice();
    const info = scope.describe(device);
    await refreshDevices();
    selectedId.value = info.id;
    localStorage.setItem("dso-device-id", selectedId.value);
    await scope.connect(device);
    connected.value = true;
    folds.value = { ...folds.value, usb: false };
    await captureOnce();
  } catch (err) {
    if (err?.name !== "NotFoundError") error.value = String(err.message || err);
  } finally {
    deviceBusy.value = false;
  }
}

async function connectDevice() {
  if (!selectedDevice.value?.device) {
    await pickDevice();
    return;
  }
  deviceBusy.value = true;
  error.value = "";
  try {
    localStorage.setItem("dso-device-id", selectedId.value);
    await scope.connect(selectedDevice.value.device);
    connected.value = true;
    folds.value = { ...folds.value, usb: false };
    await captureOnce();
  } catch (err) {
    connected.value = false;
    error.value = String(err.message || err);
  } finally {
    deviceBusy.value = false;
  }
}

async function disconnectDevice() {
  deviceBusy.value = true;
  try {
    await scope.disconnect();
    connected.value = false;
  } catch (err) {
    error.value = String(err.message || err);
  } finally {
    deviceBusy.value = false;
  }
}

async function captureOnce() {
  if (!scope.connected() || capturing) return;
  capturing = true;
  try {
    const data = await scope.capture();
    if (!live.value) return;
    connected.value = true;
    if (!busy.value) error.value = "";
    frame.value = data;
    frames += 1;
    rememberHistory(data);
  } catch (err) {
    connected.value = scope.connected();
    error.value = String(err.message || err);
  } finally {
    capturing = false;
  }
}

function startCaptureLoop() {
  const tick = async () => {
    if (!alive) return;
    if (connected.value && live.value && !busy.value && !deviceBusy.value) await captureOnce();
    captureTimer = setTimeout(tick, 30);
  };
  tick();
}

function onUsbDisconnect(event) {
  if (scope.device && event.device === scope.device) {
    connected.value = false;
    error.value = t("error.usbDisconnected");
  }
  refreshDevices();
}

watch(
  [view, group, panel, mathOp, mathCutoff, analysisChannel, fftSpan, fftHoldMode, cursors, persist, phosphor, logicProtocol, logicChannel, logicBaud, logicBaudCustom, logicUartBits, logicUartParity, logicUartStop, logicUartInvert, logicSpiMode, logicSpiOrder, logicSpiBits, logicSpiClk, logicSpiIdle, logicI2cScl, logicI2cAddr, logicInv1, logicInv2, logicHyst, logicOwOverdrive, logicThr1, logicThr2, eyeUi, octaveMode, melBands, canSource, canBitrate, canThr, searchKind, searchWidth, maskTol, powerVolt, powerCurr, limitKey, limitLow, limitHigh, folds],
  () => savePrefs(currentPrefs()),
  { deep: true },
);

watch(
  [panel, () => activeChannel.value?.position],
  () => {
    if (!posFocused.value) posDraft.value = activeChannel.value?.position == null ? "" : String(activeChannel.value.position);
  },
  { immediate: true },
);

onMounted(async () => {
  if (!usbReady) {
    error.value = t("error.webusb");
    return;
  }
  await refreshDevices();
  navigator.usb.addEventListener("disconnect", onUsbDisconnect);
  navigator.usb.addEventListener("connect", refreshDevices);
  startCaptureLoop();
  fpsTimer = setInterval(() => {
    fps.value = frames;
    frames = 0;
  }, 1000);
});

onUnmounted(() => {
  alive = false;
  clearInterval(fpsTimer);
  clearTimeout(captureTimer);
  if (usbReady) {
    navigator.usb.removeEventListener("disconnect", onUsbDisconnect);
    navigator.usb.removeEventListener("connect", refreshDevices);
  }
  scope.disconnect();
});
</script>

<template>
  <main class="page">
    <header class="top">
      <div>
        <p class="eyebrow">{{ t("app.tagline") }}</p>
        <h1>RemoteOsziCraft</h1>
      </div>
      <div class="status">
        <span class="dot" :class="{ on: connected }"></span>
        <span>{{ connected ? t("status.connected") : t("status.waiting") }}</span>
        <span>{{ settings?.trigger_state || "–" }}</span>
        <span>{{ t("status.fps", { n: fps }) }}</span>
        <button type="button" @click="live = !live">{{ live ? t("status.hold") : t("status.live") }}</button>
      </div>
    </header>

    <section class="fold" :class="{ closed: !folds.actions }">
      <button type="button" class="fold-head" :aria-expanded="folds.actions" @click="toggleFold('actions')">
        <span>{{ t("fold.controls") }}</span>
        <span class="fold-meta">{{ settings?.running ? t("status.running") : connected ? t("status.ready") : t("status.disconnected") }}</span>
        <span class="fold-caret">{{ folds.actions ? "▾" : "▸" }}</span>
      </button>
      <div v-show="folds.actions" class="fold-body actions">
        <button type="button" class="run" :disabled="busy || !connected" @click="action(settings?.running ? 'stop' : 'run')">
          {{ settings?.running ? t("action.stop") : t("action.run") }}
        </button>
        <button type="button" :disabled="busy || !connected" @click="action('single')">{{ t("action.single") }}</button>
        <button type="button" :disabled="busy || !connected" @click="action('autoset')">{{ t("action.autoset") }}</button>
        <button type="button" :disabled="busy || !connected" @click="action('force')">{{ t("action.force") }}</button>
        <button type="button" :disabled="busy || !connected" @click="action('half')">{{ t("action.half") }}</button>
        <button type="button" :disabled="busy || !connected" @click="action('default')">{{ t("action.scopeDefault") }}</button>
        <button type="button" :disabled="busy || !connected" @click="loadShot">{{ t("action.screenshot") }}</button>
        <button type="button" class="ghost" @click="resetUi">{{ t("action.resetUi") }}</button>
      </div>
    </section>

    <section class="fold" :class="{ closed: !folds.usb }">
      <button type="button" class="fold-head" :aria-expanded="folds.usb" @click="toggleFold('usb')">
        <span>{{ t("fold.usb") }}</span>
        <span class="fold-meta">{{ connected ? (selectedDevice?.label || t("status.connected")) : t("status.notConnected") }}</span>
        <span class="fold-caret">{{ folds.usb ? "▾" : "▸" }}</span>
      </button>
      <div v-show="folds.usb" class="fold-body device-bar">
        <label>{{ t("usb.device") }}
          <select v-model="selectedId" :disabled="!usbReady">
            <option value="">{{ t("usb.choose") }}</option>
            <option v-for="item in devices" :key="item.id" :value="item.id">{{ item.label }}</option>
          </select>
        </label>
        <button type="button" :disabled="deviceBusy || !usbReady" @click="refreshDevices">{{ t("usb.refresh") }}</button>
        <button type="button" :disabled="deviceBusy || !usbReady" @click="pickDevice">{{ t("usb.pick") }}</button>
        <button type="button" class="run" :disabled="deviceBusy || !usbReady" @click="connectDevice">{{ t("usb.connect") }}</button>
        <button type="button" :disabled="deviceBusy || !connected" @click="disconnectDevice">{{ t("usb.disconnect") }}</button>
        <span class="hint">{{ permittedHint() }}</span>
      </div>
    </section>

    <p v-if="error" class="error">{{ error }}</p>

    <section class="workspace" :class="{ 'device-closed': !folds.device }">
      <div class="display">
        <div class="tabs scroll groups">
          <button v-for="item in viewGroups" :key="item.id" type="button" :class="{ on: group === item.id }" @click="setGroup(item.id)">
            {{ t(`group.${item.id}`) }}
          </button>
        </div>
        <div class="tabs scroll">
          <button v-for="name in currentGroup.views" :key="name" type="button" :class="{ on: view === name }" @click="setView(name)">
            {{ t(`view.${name}`) }}
          </button>
          <label v-if="view === 'yt'" class="check"><input v-model="cursors" type="checkbox" /> {{ t("yt.cursors") }}</label>
          <label v-if="view === 'yt'" class="check"><input v-model="persist" type="checkbox" /> {{ t("yt.persist") }}</label>
          <label v-if="view === 'yt'" class="check"><input v-model="phosphor" type="checkbox" /> {{ t("yt.phosphor") }}</label>
        </div>

        <div v-if="hasViewTools" class="fold" :class="{ closed: !folds.tools }">
          <button type="button" class="fold-head" :aria-expanded="folds.tools" @click="toggleFold('tools')">
            <span>{{ t("fold.settings") }}</span>
            <span class="fold-caret">{{ folds.tools ? "▾" : "▸" }}</span>
          </button>
          <div v-show="folds.tools" class="fold-body view-tools">
          <div v-if="view === 'xy' || (view === 'math' && ['add','sub','rsub','mul','div'].includes(mathOp))" class="mini">
            <span v-if="!settings?.channels?.[1]?.enabled">{{ t("tools.ch2Off") }}</span>
            <button v-if="!settings?.channels?.[1]?.enabled" type="button" :disabled="busy || !connected" @click="setField({ 'VERT-CH2-DISP': 1 })">{{ t("tools.enableCh2") }}</button>
          </div>
          <div v-if="view === 'math'" class="mini">
            <label>{{ t("tools.operation") }}
              <select v-model="mathOp">
                <option value="add">CH1+CH2</option>
                <option value="sub">CH1-CH2</option>
                <option value="rsub">CH2-CH1</option>
                <option value="mul">CH1×CH2</option>
                <option value="div">CH1÷CH2</option>
                <option value="abs">|CH1|</option>
                <option value="invert">−CH1</option>
                <option value="integral">{{ t("tools.mathIntegral") }}</option>
                <option value="diff">{{ t("tools.mathDiff") }}</option>
                <option value="highres">{{ t("tools.mathHighres") }}</option>
                <option value="lp">{{ t("tools.mathLp") }}</option>
                <option value="hp">{{ t("tools.mathHp") }}</option>
              </select>
            </label>
            <label v-if="mathOp === 'lp' || mathOp === 'hp'">{{ t("tools.cutoff") }}
              <input v-model.number="mathCutoff" type="number" min="1" step="1" />
            </label>
          </div>
          <div v-if="['fft','freq','hist','trend','specgram','eye','mel','melgram','octave','cepstrum','jitter','history','search','mask'].includes(view)" class="mini">
            <label>{{ t("tools.analysisChannel") }}
              <select v-model.number="analysisChannel">
                <option :value="1">CH1</option>
                <option :value="2">CH2</option>
              </select>
            </label>
            <label v-if="view === 'fft'">{{ t("tools.span") }}
              <select v-model="fftSpan">
                <option value="auto">Auto</option>
                <option value="10000">10 kHz</option>
                <option value="50000">50 kHz</option>
                <option value="200000">200 kHz</option>
                <option value="full">{{ t("tools.full") }}</option>
              </select>
            </label>
            <label v-if="view === 'fft'">{{ t("tools.spectrum") }}
              <select v-model="fftHoldMode" @change="fftHold = null">
                <option value="live">Live</option>
                <option value="avg">{{ t("tools.average") }}</option>
                <option value="peak">{{ t("tools.peakHold") }}</option>
              </select>
            </label>
            <label v-if="view === 'eye'">{{ t("tools.eyeWidth") }}
              <select v-model.number="eyeUi">
                <option :value="1">1 UI</option>
                <option :value="2">2 UI</option>
                <option :value="4">4 UI</option>
              </select>
            </label>
            <label v-if="view === 'octave'">{{ t("tools.bands") }}
              <select v-model="octaveMode">
                <option value="octave">{{ t("tools.octave") }}</option>
                <option value="third">{{ t("tools.third") }}</option>
              </select>
            </label>
            <label v-if="view === 'mel' || view === 'melgram'">{{ t("tools.melBands") }}
              <select v-model.number="melBands">
                <option :value="16">16</option>
                <option :value="32">32</option>
                <option :value="40">40</option>
              </select>
            </label>
          </div>
          <div v-if="view === 'bode' || view === 'coherence'" class="mini">
            <span>{{ view === 'bode' ? t("tools.bodeHint") : t("tools.coherenceHint") }}</span>
            <button v-if="!settings?.channels?.[1]?.enabled" type="button" :disabled="busy || !connected" @click="setField({ 'VERT-CH2-DISP': 1 })">{{ t("tools.enableCh2") }}</button>
          </div>
          <div v-if="view === 'history'" class="mini">
            <label>{{ t("tools.capture") }}
              <input v-model.number="historyIndex" type="range" min="-1" :max="Math.max(-1, captures.length - 1)" />
            </label>
            <span>{{ historyIndex < 0 ? "Live" : `History ${historyIndex + 1}/${captures.length}` }}</span>
            <button type="button" @click="historyIndex = -1">Live</button>
          </div>
          <div v-if="view === 'search'" class="mini">
            <label>{{ t("tools.event") }}
              <select v-model="searchKind">
                <option value="rise">{{ t("tools.rise") }}</option>
                <option value="fall">{{ t("tools.fall") }}</option>
                <option value="pulse">{{ t("tools.pulse") }}</option>
                <option value="runt">{{ t("tools.runt") }}</option>
                <option value="glitch">{{ t("tools.glitch") }}</option>
              </select>
            </label>
            <label v-if="searchKind === 'pulse'">{{ t("tools.width") }}
              <input v-model="searchWidth" type="number" step="0.000001" :placeholder="t('tools.widthPlaceholder')" />
            </label>
            <span>{{ t("tools.hits", { n: searchHits.length }) }}</span>
          </div>
          <div v-if="view === 'mask'" class="mini">
            <label>{{ t("tools.tolerance") }}
              <input v-model.number="maskTol" type="number" min="0.01" max="1" step="0.01" />
            </label>
            <span>{{ !reference.length ? t("tools.noReference") : maskInfo.pass ? "Pass" : "Fail" }} · {{ t("tools.deviations", { n: maskInfo.fails }) }} · max {{ formatSi(maskInfo.maxErr, "V") }}</span>
            <span>{{ t("tools.correlation", { corr: compareInfo.corr == null ? "–" : compareInfo.corr.toFixed(3), rms: formatSi(compareInfo.rms, "V") }) }}</span>
          </div>
          <div v-if="view === 'power'" class="mini">
            <label>{{ t("tools.voltage") }}
              <select v-model.number="powerVolt">
                <option :value="1">CH1</option>
                <option :value="2">CH2</option>
              </select>
            </label>
            <label>{{ t("tools.current") }}
              <select v-model.number="powerCurr">
                <option :value="1">CH1</option>
                <option :value="2">CH2</option>
              </select>
            </label>
            <span>P̄ {{ formatSi(powerInfo.mean, "W") }} · RMS {{ formatSi(powerInfo.rms, "W") }} · {{ t("tools.energy", { value: formatSi(powerInfo.energy, "J") }) }}</span>
          </div>
          <div v-if="view === 'can'" class="mini logic-panel">
            <label>{{ t("tools.source") }}
              <select v-model="canSource">
                <option value="diff">{{ t("tools.differential") }}</option>
                <option value="ch1">CH1</option>
                <option value="ch2">CH2</option>
              </select>
            </label>
            <label>{{ t("tools.bitrate") }}
              <select v-model="canBitrate">
                <option value="auto">Auto</option>
                <option value="10000">10 kbit/s</option>
                <option value="20000">20 kbit/s</option>
                <option value="50000">50 kbit/s</option>
                <option value="100000">100 kbit/s</option>
                <option value="125000">125 kbit/s</option>
                <option value="250000">250 kbit/s</option>
                <option value="500000">500 kbit/s</option>
                <option value="800000">800 kbit/s</option>
                <option value="1000000">1 Mbit/s</option>
              </select>
            </label>
            <label>{{ t("tools.threshold") }}
              <input v-model="canThr" type="number" step="0.05" />
            </label>
            <span>{{ canInfo.frames.length }} Frames · {{ canInfo.ok }} CRC ok · {{ canInfo.rate ? `${canInfo.rate} bit/s` : t("tools.bitrateUnknown") }}</span>
            <button v-if="!settings?.channels?.[1]?.enabled" type="button" :disabled="busy || !connected" @click="setField({ 'VERT-CH2-DISP': 1 })">{{ t("tools.enableCh2") }}</button>
          </div>
          <div v-if="view === 'logic'" class="mini logic-panel">
            <div class="fold nested" :class="{ closed: !folds.logicProto }">
              <button type="button" class="fold-head" :aria-expanded="folds.logicProto" @click="toggleFold('logicProto')">
                <span>{{ t("fold.protocol") }}</span>
                <span class="fold-caret">{{ folds.logicProto ? "▾" : "▸" }}</span>
              </button>
              <div v-show="folds.logicProto" class="fold-body mini logic-panel">
            <label>{{ t("tools.protocol") }}
              <select v-model="logicProtocol">
                <option value="uart">UART</option>
                <option value="i2c">I2C</option>
                <option value="spi">SPI</option>
                <option value="onewire">1-Wire</option>
              </select>
            </label>
            <label v-if="logicProtocol === 'uart' || logicProtocol === 'onewire'">{{ t("tools.channel") }}
              <select v-model.number="logicChannel">
                <option :value="1">CH1</option>
                <option :value="2">CH2</option>
              </select>
            </label>
            <label v-if="logicProtocol === 'uart'">{{ t("tools.baud") }}
              <select v-model="logicBaud">
                <option value="auto">Auto</option>
                <option value="1200">1200</option>
                <option value="2400">2400</option>
                <option value="4800">4800</option>
                <option value="9600">9600</option>
                <option value="19200">19200</option>
                <option value="38400">38400</option>
                <option value="57600">57600</option>
                <option value="115200">115200</option>
                <option value="230400">230400</option>
                <option value="460800">460800</option>
                <option value="921600">921600</option>
                <option value="custom">{{ t("tools.custom") }}</option>
              </select>
            </label>
            <label v-if="logicProtocol === 'uart' && logicBaud === 'custom'">{{ t("tools.baudValue") }}
              <input v-model="logicBaudCustom" type="number" min="50" step="1" />
            </label>
            <label v-if="logicProtocol === 'uart'">{{ t("tools.dataBits") }}
              <select v-model.number="logicUartBits">
                <option :value="7">7</option>
                <option :value="8">8</option>
                <option :value="9">9</option>
              </select>
            </label>
            <label v-if="logicProtocol === 'uart'">{{ t("tools.parity") }}
              <select v-model="logicUartParity">
                <option value="none">{{ t("tools.none") }}</option>
                <option value="even">{{ t("tools.even") }}</option>
                <option value="odd">{{ t("tools.odd") }}</option>
              </select>
            </label>
            <label v-if="logicProtocol === 'uart'">{{ t("tools.stopBits") }}
              <select v-model.number="logicUartStop">
                <option :value="1">1</option>
                <option :value="2">2</option>
              </select>
            </label>
            <label v-if="logicProtocol === 'uart'" class="check"><input v-model="logicUartInvert" type="checkbox" /> {{ t("tools.invertUart") }}</label>
            <label v-if="logicProtocol === 'i2c'">SCL
              <select v-model.number="logicI2cScl">
                <option :value="1">CH1, SDA=CH2</option>
                <option :value="2">CH2, SDA=CH1</option>
              </select>
            </label>
            <label v-if="logicProtocol === 'i2c'">{{ t("tools.address") }}
              <select v-model.number="logicI2cAddr">
                <option :value="7">7 Bit</option>
                <option :value="10">10 Bit</option>
              </select>
            </label>
            <label v-if="logicProtocol === 'spi'">CLK
              <select v-model.number="logicSpiClk">
                <option :value="1">CH1, DATA=CH2</option>
                <option :value="2">CH2, DATA=CH1</option>
              </select>
            </label>
            <label v-if="logicProtocol === 'spi'">{{ t("tools.spiMode") }}
              <select v-model.number="logicSpiMode">
                <option :value="0">0 · CPOL0 CPHA0</option>
                <option :value="1">1 · CPOL0 CPHA1</option>
                <option :value="2">2 · CPOL1 CPHA0</option>
                <option :value="3">3 · CPOL1 CPHA1</option>
              </select>
            </label>
            <label v-if="logicProtocol === 'spi'">{{ t("tools.bitOrder") }}
              <select v-model="logicSpiOrder">
                <option value="msb">{{ t("tools.msbFirst") }}</option>
                <option value="lsb">{{ t("tools.lsbFirst") }}</option>
              </select>
            </label>
            <label v-if="logicProtocol === 'spi'">{{ t("tools.wordSize") }}
              <select v-model.number="logicSpiBits">
                <option :value="8">8 Bit</option>
                <option :value="16">16 Bit</option>
              </select>
            </label>
            <label v-if="logicProtocol === 'spi'">{{ t("tools.idleGap") }}
              <input v-model="logicSpiIdle" type="number" min="0" step="0.000001" :placeholder="t('tools.idlePlaceholder')" />
            </label>
            <label v-if="logicProtocol === 'onewire'" class="check"><input v-model="logicOwOverdrive" type="checkbox" /> {{ t("tools.overdrive") }}</label>
            <button v-if="!settings?.channels?.[1]?.enabled" type="button" :disabled="busy || !connected" @click="setField({ 'VERT-CH2-DISP': 1 })">{{ t("tools.enableCh2") }}</button>
              </div>
            </div>
            <div class="fold nested" :class="{ closed: !folds.logicLevel }">
              <button type="button" class="fold-head" :aria-expanded="folds.logicLevel" @click="toggleFold('logicLevel')">
                <span>{{ t("fold.levels") }}</span>
                <span class="fold-caret">{{ folds.logicLevel ? "▾" : "▸" }}</span>
              </button>
              <div v-show="folds.logicLevel" class="fold-body mini logic-panel">
            <label>{{ t("tools.thresholdCh", { n: 1 }) }}
              <input v-model="logicThr1" type="number" step="0.01" :placeholder="formatSi(logicInfo.threshold1, 'V')" />
            </label>
            <label>{{ t("tools.thresholdCh", { n: 2 }) }}
              <input v-model="logicThr2" type="number" step="0.01" :placeholder="formatSi(logicInfo.threshold2, 'V')" />
            </label>
            <label>{{ t("tools.hysteresis") }}
              <input v-model="logicHyst" type="number" min="0" step="0.01" placeholder="Auto" />
            </label>
            <label class="check"><input v-model="logicInv1" type="checkbox" /> {{ t("tools.invertCh", { n: 1 }) }}</label>
            <label class="check"><input v-model="logicInv2" type="checkbox" /> {{ t("tools.invertCh", { n: 2 }) }}</label>
            <button type="button" @click="applyLogicPreset('auto')">{{ t("tools.autoThreshold") }}</button>
            <button type="button" @click="applyLogicPreset('ttl')">{{ t("tools.ttl") }}</button>
            <button type="button" @click="applyLogicPreset('3v3')">{{ t("tools.mid33") }}</button>
            <button type="button" @click="applyLogicPreset('5v')">{{ t("tools.mid5") }}</button>
              </div>
            </div>
          </div>
          </div>
        </div>

        <div v-if="view === 'measure'" class="measure">
          <div class="table-wrap">
          <table>
            <thead>
              <tr><th>{{ t("measure.value") }}</th><th>CH1</th><th>CH2</th></tr>
            </thead>
            <tbody>
              <tr v-for="row in measureRows" :key="row[1]">
                <td>{{ measureLabel(row[0]) }}</td>
                <td v-for="id in [1, 2]" :key="id">
                  {{
                    channels.find((ch) => ch.id === id)?.measure
                      ? row[1] === "duty" || row[1] === "overshoot" || row[1] === "preshoot"
                        ? `${((channels.find((ch) => ch.id === id).measure[row[1]] || 0) * 100).toFixed(1)} %`
                        : row[2]
                          ? formatSi(channels.find((ch) => ch.id === id).measure[row[1]], row[2])
                          : (channels.find((ch) => ch.id === id).measure[row[1]] ?? "–")
                      : "–"
                  }}
                </td>
              </tr>
            </tbody>
          </table>
          </div>
          <div class="fold nested" :class="{ closed: !folds.measureExtra }">
            <button type="button" class="fold-head" :aria-expanded="folds.measureExtra" @click="toggleFold('measureExtra')">
              <span>{{ t("fold.stats") }}</span>
              <span class="fold-caret">{{ folds.measureExtra ? "▾" : "▸" }}</span>
            </button>
            <div v-show="folds.measureExtra" class="fold-body">
              <div class="mini">
                <span>Delay {{ formatSi(timingInfo.delay, "s") }} · Phase {{ timingInfo.phase == null ? "–" : `${timingInfo.phase.toFixed(1)} °` }}</span>
                <span>Setup {{ formatSi(timingInfo.setup, "s") }} · Hold {{ formatSi(timingInfo.hold, "s") }}</span>
                <span>{{ t("measure.stats", { ch: analysisChannel, n: measureStats[analysisChannel + '-vpp']?.n || 0, mean: formatSi(measureStats[analysisChannel + '-vpp']?.mean, "V"), std: formatSi(measureStats[analysisChannel + '-vpp']?.std, "V") }) }}</span>
              </div>
              <div class="mini">
                <label>{{ t("measure.limit") }}
                  <select v-model="limitKey">
                    <option value="vpp">Vpp</option>
                    <option value="vrms">Vrms</option>
                    <option value="freq">Freq</option>
                    <option value="duty">Duty</option>
                    <option value="vamp">Amplitude</option>
                  </select>
                </label>
                <label>{{ t("measure.min") }}
                  <input v-model="limitLow" type="number" step="any" />
                </label>
                <label>{{ t("measure.max") }}
                  <input v-model="limitHigh" type="number" step="any" />
                </label>
                <span>{{ limitState }}</span>
              </div>
            </div>
          </div>
        </div>

        <div v-else-if="view === 'screen'" class="shot">
          <img v-if="shotUrl" :src="shotUrl" :alt="t('screen.alt')" />
          <p v-else>{{ t("screen.empty") }}</p>
        </div>

        <ScopeCanvas
          v-else
          ref="scopeCanvas"
          :channels="channels"
          :settings="settings"
          :view="view"
          :math-op="mathOp"
          :math-cutoff="mathCutoff"
          :fft-span="fftSpan"
          :fft-hold="fftHoldMode === 'live' ? null : fftHold"
          :analysis-channel="analysisChannel"
          :phosphor="phosphor"
          :search-hits="searchHits"
          :mask-tol="maskTol"
          :can-source="canSource"
          :can-thr="canThrUsed"
          :power-volt="powerVolt"
          :power-curr="powerCurr"
          :eye-ui="eyeUi"
          :octave-mode="octaveMode"
          :mel-bands="melBands"
          :melgram="melgram"
          :logic-threshold1="logicInfo.threshold1"
          :logic-threshold2="logicInfo.threshold2"
          :logic-hyst1="logicInfo.hyst1"
          :logic-hyst2="logicInfo.hyst2"
          :logic-inv1="logicInv1"
          :logic-inv2="logicInv2"
          :cursors="cursors"
          :persist="persist"
          :persist-traces="persistTraces"
          :reference="reference"
          :trend="trend"
          :spectrogram="spectrogram"
          @cursor="cursorInfo = $event"
        />

        <div class="readout">
          <span>CH1 {{ settings?.channels?.[0]?.volt_div ? formatSi(settings.channels[0].volt_div * (settings.channels[0].probe || 1), "V") + "/div" : "–" }}</span>
          <span>CH2 {{ settings?.channels?.[1]?.enabled ? formatSi((settings.channels[1].volt_div || 0) * (settings.channels[1].probe || 1), "V") + "/div" : t("readout.off") }}</span>
          <span>{{ settings?.time_div ? formatSi(settings.time_div, "s") + "/div" : "–" }}</span>
          <span>{{ settings?.trigger_type }} {{ settings?.trigger_source }} {{ formatSi(settings?.trigger_level, "V") }}</span>
          <span>{{ formatSi(settings?.trigger_hz, "Hz") }}</span>
        </div>
        <p v-if="cursors && cursorInfo" class="cursor-line">
          ΔT {{ formatSi(cursorInfo.dt, "s") }} · 1/ΔT {{ formatSi(cursorInfo.dt ? 1 / cursorInfo.dt : null, "Hz") }} ·
          ΔY {{ formatSi(cursorInfo.dy, "V") }} · X1 {{ formatSi(cursorInfo.v1, "V") }} · X2 {{ formatSi(cursorInfo.v2, "V") }}
        </p>
        <div class="fold" :class="{ closed: !folds.export }">
          <button type="button" class="fold-head" :aria-expanded="folds.export" @click="toggleFold('export')">
            <span>{{ t("fold.export") }}</span>
            <span class="fold-caret">{{ folds.export ? "▾" : "▸" }}</span>
          </button>
          <div v-show="folds.export" class="fold-body mini">
            <button type="button" :disabled="!channels.length" @click="saveReference">{{ t("export.saveRef") }}</button>
            <button type="button" :disabled="!reference.length" @click="clearReference">{{ t("export.clearRef") }}</button>
            <button type="button" :disabled="!channels.length" @click="exportCsv">CSV</button>
            <button type="button" @click="exportPng">PNG</button>
            <button type="button" :disabled="!measureLog.length" @click="exportLog">{{ t("export.log") }}</button>
            <button type="button" @click="exportReport">{{ t("export.report") }}</button>
          </div>
        </div>
        <div v-if="hasResults" class="fold" :class="{ closed: !folds.results }">
          <button type="button" class="fold-head" :aria-expanded="folds.results" @click="toggleFold('results')">
            <span>{{ t("fold.results") }}</span>
            <span class="fold-caret">{{ folds.results ? "▾" : "▸" }}</span>
          </button>
          <div v-show="folds.results" class="fold-body">
        <div v-if="view === 'fft'" class="mini">
          <span v-if="fftInfo.fundamental">{{ t("results.fundamental", { freq: formatSi(fftInfo.fundamental, "Hz"), thd: fftInfo.thd == null ? "–" : `${(fftInfo.thd * 100).toFixed(1)} %` }) }}</span>
          <span>OBW {{ formatSi(spectrumExtra.obw, "Hz") }} · SINAD {{ spectrumExtra.sinad == null ? "–" : `${spectrumExtra.sinad.toFixed(1)} dB` }} · THD+N {{ spectrumExtra.thdn == null ? "–" : `${(spectrumExtra.thdn * 100).toFixed(1)} %` }}</span>
          <span v-for="item in fftInfo.items.slice(0, 6)" :key="item.n">H{{ item.n }} {{ formatSi(item.freq, "Hz") }}</span>
        </div>
        <div v-if="view === 'freq'" class="mini freq-panel">
          <span>{{ t("results.counter", { value: formatSi(freqInfo.counterHz, "Hz") }) }}</span>
          <span>{{ t("results.measured", { value: formatSi(freqInfo.measuredHz, "Hz") }) }}</span>
          <span>FFT-Peak {{ formatSi(freqInfo.spec.peakHz, "Hz") }}</span>
          <span>{{ t("results.sampleRate", { value: formatSi(freqInfo.sampleRate, "Sa/s") }) }}</span>
          <span>Nyquist {{ formatSi(freqInfo.nyquist, "Hz") }}</span>
          <span>{{ t("results.resolution", { value: formatSi(freqInfo.resolution, "Hz") }) }}</span>
          <span>SNR {{ freqInfo.snr == null ? "–" : `${freqInfo.snr.toFixed(1)} dB` }}</span>
          <span>−3 dB {{ formatSi(freqInfo.bandwidth, "Hz") }}</span>
          <span>THD {{ freqInfo.harm.thd == null ? "–" : `${(freqInfo.harm.thd * 100).toFixed(1)} %` }}</span>
          <div class="table-wrap peak-table">
            <table>
              <thead><tr><th>#</th><th>{{ t("results.frequency") }}</th><th>{{ t("results.level") }}</th></tr></thead>
              <tbody>
                <tr v-for="(peak, index) in freqInfo.peaks" :key="peak.freq">
                  <td>{{ index + 1 }}</td>
                  <td>{{ formatSi(peak.freq, "Hz") }}</td>
                  <td>{{ peak.db.toFixed(1) }} dB</td>
                </tr>
                <tr v-if="!freqInfo.peaks.length"><td colspan="3">{{ t("results.noPeaks") }}</td></tr>
              </tbody>
            </table>
          </div>
        </div>
        <div v-if="view === 'logic'" class="mini logic-panel">
          <p class="hint">{{ t("results.logicHint") }}</p>
          <span>CH1 {{ t("results.edges", { n: logicInfo.stats1.edges }) }} · {{ formatSi(logicInfo.stats1.freq, "Hz") }} · {{ t("results.minPulse", { value: formatSi(logicInfo.stats1.minPulse, "s") }) }}</span>
          <span>CH2 {{ t("results.edges", { n: logicInfo.stats2.edges }) }} · {{ formatSi(logicInfo.stats2.freq, "Hz") }} · {{ t("results.minPulse", { value: formatSi(logicInfo.stats2.minPulse, "s") }) }}</span>
          <span>{{ t("results.sampling", { value: formatSi(logicInfo.sampleRate, "Sa/s") }) }}</span>
          <span v-if="logicProtocol === 'uart'">Baud {{ logicInfo.baud || "–" }} · {{ logicInfo.samplesPerBit == null ? "–" : `${logicInfo.samplesPerBit.toFixed(1)} Samples/Bit` }}</span>
          <span v-if="logicProtocol === 'uart' && logicInfo.samplesPerBit != null && logicInfo.samplesPerBit < 4" class="error">{{ t("results.baudSlow") }}</span>
          <button type="button" @click="exportLogic">{{ t("results.exportDecode") }}</button>
          <div class="table-wrap peak-table logic-table">
            <table v-if="logicProtocol === 'uart'">
              <thead><tr><th>{{ t("results.time") }}</th><th>Hex</th><th>ASCII</th><th>Status</th></tr></thead>
              <tbody>
                <tr v-for="(item, index) in logicInfo.uart.slice(0, 80)" :key="index">
                  <td>{{ formatSi(item.t, "s") }}</td>
                  <td>{{ item.hex }}</td>
                  <td>{{ item.ascii }}</td>
                  <td>{{ uartStatus(item) }}</td>
                </tr>
                <tr v-if="!logicInfo.uart.length"><td colspan="4">{{ t("results.noUart") }}</td></tr>
              </tbody>
            </table>
            <table v-else-if="logicProtocol === 'i2c'">
              <thead><tr><th>{{ t("results.time") }}</th><th>{{ t("results.event") }}</th><th>{{ t("measure.value") }}</th><th>ACK</th></tr></thead>
              <tbody>
                <tr v-for="(item, index) in logicInfo.i2c.slice(0, 80)" :key="index">
                  <td>{{ formatSi(item.t, "s") }}</td>
                  <td>{{ item.kind }}{{ item.rw ? ` ${item.rw}` : "" }}</td>
                  <td>{{ item.hex || "–" }}</td>
                  <td>{{ item.ack == null ? "–" : item.ack ? "ACK" : "NACK" }}</td>
                </tr>
                <tr v-if="!logicInfo.i2c.length"><td colspan="4">{{ t("results.noI2c") }}</td></tr>
              </tbody>
            </table>
            <table v-else-if="logicProtocol === 'spi'">
              <thead><tr><th>{{ t("results.time") }}</th><th>Hex</th><th>ASCII</th></tr></thead>
              <tbody>
                <tr v-for="(item, index) in logicInfo.spi.slice(0, 80)" :key="index">
                  <td>{{ formatSi(item.t, "s") }}</td>
                  <td>{{ item.hex }}</td>
                  <td>{{ item.ascii }}</td>
                </tr>
                <tr v-if="!logicInfo.spi.length"><td colspan="3">{{ t("results.noSpi") }}</td></tr>
              </tbody>
            </table>
            <table v-else>
              <thead><tr><th>{{ t("results.time") }}</th><th>{{ t("results.event") }}</th><th>Hex</th><th>ASCII</th></tr></thead>
              <tbody>
                <tr v-for="(item, index) in logicInfo.onewire.slice(0, 80)" :key="index">
                  <td>{{ formatSi(item.t, "s") }}</td>
                  <td>{{ item.kind }}</td>
                  <td>{{ item.hex || "–" }}</td>
                  <td>{{ item.ascii || "–" }}</td>
                </tr>
                <tr v-if="!logicInfo.onewire.length"><td colspan="4">{{ t("results.noOneWire") }}</td></tr>
              </tbody>
            </table>
          </div>
        </div>
        <div v-if="view === 'can'" class="mini logic-panel">
          <p class="hint">{{ t("results.canHint") }}</p>
          <div class="table-wrap peak-table">
            <table>
              <thead><tr><th>{{ t("results.time") }}</th><th>ID</th><th>DLC</th><th>{{ t("results.data") }}</th><th>CRC</th></tr></thead>
              <tbody>
                <tr v-for="(item, index) in canInfo.frames.slice(0, 24)" :key="index">
                  <td>{{ formatSi(item.t, "s") }}</td>
                  <td>{{ item.extended ? "EXT " : "" }}{{ item.hexId }}{{ item.rtr ? " RTR" : "" }}</td>
                  <td>{{ item.dlc }}</td>
                  <td>{{ item.hex || "–" }}</td>
                  <td>{{ item.crcOk ? "ok" : item.stuffError ? "Stuff" : t("export.fail") }}</td>
                </tr>
                <tr v-if="!canInfo.frames.length"><td colspan="5">{{ t("results.noCan") }}</td></tr>
              </tbody>
            </table>
          </div>
        </div>
        <div v-if="view === 'jitter'" class="mini">
          <span>{{ t("results.periods", { n: jitterInfo.periods.length, mean: formatSi(jitterInfo.mean, "s"), std: formatSi(jitterInfo.std, "s") }) }}</span>
          <span>Cycle-to-Cycle {{ formatSi(jitterInfo.ccStd, "s") }} · TIE {{ formatSi(jitterInfo.tieStd, "s") }}</span>
        </div>
        <div v-if="view === 'search'" class="mini logic-panel">
          <div class="table-wrap peak-table">
            <table>
              <thead><tr><th>#</th><th>{{ t("results.time") }}</th><th>{{ t("results.kind") }}</th><th>{{ t("results.width") }}</th></tr></thead>
              <tbody>
                <tr v-for="(hit, index) in searchHits.slice(0, 24)" :key="index">
                  <td>{{ index + 1 }}</td>
                  <td>{{ formatSi(hit.t, "s") }}</td>
                  <td>{{ hit.kind }}</td>
                  <td>{{ hit.width == null ? "–" : formatSi(hit.width, "s") }}</td>
                </tr>
                <tr v-if="!searchHits.length"><td colspan="4">{{ t("results.noHits") }}</td></tr>
              </tbody>
            </table>
          </div>
        </div>
        <div v-if="view === 'coherence'" class="mini">
          <span>{{ t("tools.coherenceHint") }}</span>
        </div>
        <div v-if="view === 'history'" class="mini">
          <span>{{ t("results.historyHint", { n: captures.length }) }}</span>
        </div>
          </div>
        </div>
      </div>

      <button v-if="!folds.device" type="button" class="fold-head device-reopen" :aria-expanded="false" @click="toggleFold('device')">
        <span>{{ t("fold.device") }}</span>
        <span class="fold-caret">▸</span>
      </button>
      <aside v-show="folds.device" class="panel">
        <button type="button" class="fold-head" :aria-expanded="folds.device" @click="toggleFold('device')">
          <span>{{ t("fold.device") }}</span>
          <span class="fold-caret">▾</span>
        </button>
        <div class="panel-tabs">
          <button v-for="item in [['ch1','CH1'],['ch2','CH2'],['horiz','Horiz'],['trig','Trigger'],['acq','Acquire'],['disp','Display'],['keys', t('panel.keys')]]" :key="item[0]" type="button" :class="{ on: panel === item[0] }" @click="panel = item[0]">
            {{ item[1] }}
          </button>
        </div>

        <div v-if="panel === 'ch1' || panel === 'ch2'" class="form">
          <label class="check">
            <input type="checkbox" :checked="activeChannel?.enabled" :disabled="busy || !connected" @change="setField({ ['VERT-CH' + activeChannel.id + '-DISP']: $event.target.checked ? 1 : 0 })" />
            {{ t("panel.channelOn") }}
          </label>
          <label class="span">Volt/div
            <select :value="activeChannel?.vb_index" :disabled="busy || !connected" @change="setField({ ['VERT-CH' + activeChannel.id + '-VB']: Number($event.target.value) })">
              <option v-for="(value, index) in meta?.volt_div || []" :key="index" :value="index">{{ formatSi(value * (activeChannel?.probe || 1), "V") }}</option>
            </select>
          </label>
          <div class="row">
            <button type="button" :disabled="busy || !connected" @click="press(panel === 'ch1' ? 'ch1_v_down' : 'ch2_v_down')">V/div −</button>
            <button type="button" :disabled="busy || !connected" @click="press(panel === 'ch1' ? 'ch1_v_up' : 'ch2_v_up')">V/div +</button>
          </div>
          <label class="span">{{ t("panel.position") }}
            <input
              v-model="posDraft"
              type="number"
              step="1"
              min="-500"
              max="500"
              :placeholder="t('panel.positionPlaceholder')"
              :disabled="busy || !connected"
              @focus="posFocused = true"
              @blur="posFocused = false; applyChannelPosition()"
              @keydown.enter.prevent="applyChannelPosition"
            />
          </label>
          <div class="row">
            <button type="button" :disabled="busy || !connected" @click="press(panel === 'ch1' ? 'ch1_pos_down' : 'ch2_pos_down')">Pos −</button>
            <button type="button" :disabled="busy || !connected" @click="press(panel === 'ch1' ? 'ch1_pos_zero' : 'ch2_pos_zero')">0</button>
            <button type="button" :disabled="busy || !connected" @click="press(panel === 'ch1' ? 'ch1_pos_up' : 'ch2_pos_up')">Pos +</button>
          </div>
          <p class="hint">{{ t("panel.rawPosition", { value: activeChannel?.position ?? "–" }) }}</p>
          <label>{{ t("panel.coupling") }}
            <select :value="activeChannel?.coupling_index" :disabled="busy || !connected" @change="setField({ ['VERT-CH' + activeChannel.id + '-COUP']: Number($event.target.value) })">
              <option v-for="(name, index) in meta?.coupling || []" :key="name" :value="index">{{ name }}</option>
            </select>
          </label>
          <label>{{ t("panel.probe") }}
            <select :value="activeChannel?.probe_index" :disabled="busy || !connected" @change="setField({ ['VERT-CH' + activeChannel.id + '-PROBE']: Number($event.target.value) })">
              <option v-for="(value, index) in meta?.probe || []" :key="value" :value="index">{{ value }}×</option>
            </select>
          </label>
          <label class="check">
            <input type="checkbox" :checked="activeChannel?.bandwidth_limit" :disabled="busy || !connected" @change="setField({ ['VERT-CH' + activeChannel.id + '-20MHZ']: $event.target.checked ? 1 : 0 })" />
            {{ t("panel.bwLimit") }}
          </label>
          <label class="check">
            <input type="checkbox" :checked="activeChannel?.invert" :disabled="busy || !connected" @change="setField({ ['VERT-CH' + activeChannel.id + '-RPHASE']: $event.target.checked ? 1 : 0 })" />
            {{ t("panel.invert") }}
          </label>
        </div>

        <div v-else-if="panel === 'horiz'" class="form">
          <label>{{ t("panel.timeDiv") }}
            <select :value="settings?.tb_index" :disabled="busy || !connected" @change="setField({ tb_index: Number($event.target.value) })">
              <option v-for="item in meta?.timebases || []" :key="item.index" :value="item.index">{{ formatSi(item.seconds, "s") }}</option>
            </select>
          </label>
          <div class="row">
            <button type="button" :disabled="busy || !connected" @click="press('tb_faster')">{{ t("panel.faster") }}</button>
            <button type="button" :disabled="busy || !connected" @click="press('tb_slower')">{{ t("panel.slower") }}</button>
          </div>
          <div class="row">
            <button type="button" :disabled="busy || !connected" @click="press('horiz_left')">←</button>
            <button type="button" :disabled="busy || !connected" @click="press('horiz_zero')">0</button>
            <button type="button" :disabled="busy || !connected" @click="press('horiz_right')">→</button>
          </div>
          <label class="check">
            <input type="checkbox" :checked="settings?.window" :disabled="busy || !connected" @change="setField({ 'HORIZ-WIN-STATE': $event.target.checked ? 1 : 0 })" />
            {{ t("panel.window") }}
          </label>
          <p class="hint">{{ t("panel.delay", { time: formatSi(settings?.trig_time_s, "s"), depth: settings?.store_depth_label || "–" }) }}</p>
        </div>

        <div v-else-if="panel === 'trig'" class="form">
          <label>{{ t("panel.type") }}
            <select :value="settings?.trigger_type_index" :disabled="busy || !connected" @change="setField({ 'TRIG-TYPE': Number($event.target.value) })">
              <option v-for="(name, index) in meta?.trigger_types || []" :key="name" :value="index">{{ name }}</option>
            </select>
          </label>
          <label>{{ t("panel.source") }}
            <select :value="settings?.trigger_source_index" :disabled="busy || !connected" @change="setField({ 'TRIG-SRC': Number($event.target.value) })">
              <option v-for="(name, index) in meta?.trigger_sources || []" :key="name" :value="index">{{ name }}</option>
            </select>
          </label>
          <label>{{ t("panel.mode") }}
            <select :value="settings?.trigger_mode_index" :disabled="busy || !connected" @change="setField({ trigger_mode_index: Number($event.target.value) })">
              <option v-for="(name, index) in meta?.trigger_modes || []" :key="name" :value="index">{{ name }}</option>
            </select>
          </label>
          <label>{{ t("panel.coupling") }}
            <select :value="settings?.trigger_coupling_index" :disabled="busy || !connected" @change="setField({ 'TRIG-COUP': Number($event.target.value) })">
              <option v-for="(name, index) in meta?.trigger_coupling || []" :key="name" :value="index">{{ name }}</option>
            </select>
          </label>
          <label>{{ t("panel.slope") }}
            <select :value="settings?.trigger_slope_index" :disabled="busy || !connected" @change="setField({ 'TRIG-EDGE-SLOPE': Number($event.target.value) })">
              <option v-for="(name, index) in meta?.slopes || []" :key="name" :value="index">{{ name }}</option>
            </select>
          </label>
          <div class="row">
            <button type="button" :disabled="busy || !connected" @click="press('trig_down')">Level −</button>
            <button type="button" :disabled="busy || !connected" @click="press('trig_zero')">0</button>
            <button type="button" :disabled="busy || !connected" @click="press('trig_up')">Level +</button>
          </div>
          <p class="hint">{{ t("panel.triggerHint", { level: formatSi(settings?.trigger_level, "V"), holdoff: formatSi(settings?.holdoff_s, "s"), mode: settings?.trigger_mode, slope: settings?.trigger_slope }) }}</p>
          <template v-if="settings?.trigger_type === 'Pulse'">
            <label class="check">
              <input type="checkbox" :checked="settings?.pulse_negative" :disabled="busy || !connected" @change="setField({ 'TRIG-PULSE-NEG': $event.target.checked ? 1 : 0 })" />
              {{ t("panel.negativePulse") }}
            </label>
            <p class="hint">{{ t("panel.pulseHint", { width: formatSi(settings?.pulse_time_s, "s"), when: settings?.pulse_when }) }}</p>
          </template>
        </div>

        <div v-else-if="panel === 'acq'" class="form">
          <label>{{ t("panel.mode") }}
            <select :value="settings?.acquire_mode_index" :disabled="busy || !connected" @change="setField({ 'ACQURIE-MODE': Number($event.target.value) })">
              <option v-for="(name, index) in meta?.acquire_modes || []" :key="name" :value="index">{{ name }}</option>
            </select>
          </label>
          <label>{{ t("panel.average") }}
            <select :value="settings?.acquire_avg_index" :disabled="busy || !connected" @change="setField({ 'ACQURIE-AVG-CNT': Number($event.target.value) })">
              <option v-for="(value, index) in meta?.acquire_avg || []" :key="value" :value="index">{{ value }}</option>
            </select>
          </label>
          <label>{{ t("panel.memory") }}
            <select :value="settings?.store_depth" :disabled="busy || !connected" @change="setField({ store_depth: Number($event.target.value) })">
              <option v-for="item in meta?.depths || []" :key="item.value" :value="item.value">{{ item.label }}</option>
            </select>
          </label>
          <p class="hint">{{ t("panel.acquireHint", { mode: settings?.acquire_mode || "–", depth: settings?.store_depth_label || "–" }) }}</p>
        </div>

        <div v-else-if="panel === 'disp'" class="form">
          <label>{{ t("panel.format") }}
            <select :value="settings?.display_format_index" :disabled="busy || !connected" @change="setField({ 'DISPLAY-FORMAT': Number($event.target.value) })">
              <option v-for="(name, index) in meta?.display_formats || []" :key="name" :value="index">{{ name }}</option>
            </select>
          </label>
          <label>{{ t("panel.drawing") }}
            <select :value="settings?.display_mode === 'Dots' ? 1 : 0" :disabled="busy || !connected" @change="setField({ 'DISPLAY-MODE': Number($event.target.value) })">
              <option :value="0">Vectors</option>
              <option :value="1">Dots</option>
            </select>
          </label>
          <label class="check">
            <input type="checkbox" :checked="settings?.math_enabled" :disabled="busy || !connected" @change="setField({ 'MATH-DISP': $event.target.checked ? 1 : 0 })" />
            {{ t("panel.mathOnScope") }}
          </label>
          <label>Math
            <select :value="settings?.math_mode_index" :disabled="busy || !connected" @change="setField({ 'MATH-MODE': Number($event.target.value), 'MATH-DISP': 1 })">
              <option v-for="(name, index) in meta?.math_modes || []" :key="name" :value="index">{{ name }}</option>
            </select>
          </label>
          <label>{{ t("panel.fftSource") }}
            <select :value="(settings?.fft_source || 1) - 1" :disabled="busy || !connected" @change="setField({ 'MATH-FFT-SRC': Number($event.target.value), 'MATH-MODE': 6, 'MATH-DISP': 1 })">
              <option :value="0">CH1</option>
              <option :value="1">CH2</option>
            </select>
          </label>
          <label>{{ t("panel.fftWindow") }}
            <select :value="meta?.fft_windows?.indexOf(settings?.fft_window)" :disabled="busy || !connected" @change="setField({ 'MATH-FFT-WIN': Number($event.target.value), 'MATH-MODE': 6, 'MATH-DISP': 1 })">
              <option v-for="(name, index) in meta?.fft_windows || []" :key="name" :value="index">{{ name }}</option>
            </select>
          </label>
          <button type="button" :disabled="busy || !connected" @click="action('menu')">{{ t("panel.menu") }}</button>
        </div>

        <div v-else class="keys">
          <button v-for="key in ['f1','f2','f3','f4','f5','f6','measure','acquire','display','cursor','utility','math','ch1_menu','ch2_menu','horiz_menu','trig_menu']" :key="key" type="button" :disabled="busy || !connected" @click="press(key)">
            {{ keyLabels[key] }}
          </button>
        </div>

        <p class="hint panel-note">{{ t("panel.note") }}</p>
      </aside>
    </section>
    <p class="disclaimer">{{ t("app.disclaimer") }}</p>
  </main>
</template>

<style scoped>
.page {
  width: min(1440px, 100%);
  margin: 0 auto;
  padding: 12px max(14px, env(safe-area-inset-right)) max(24px, env(safe-area-inset-bottom)) max(14px, env(safe-area-inset-left));
}
.top, .actions, .readout, .row, .tabs, .status { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.top { justify-content: space-between; margin-bottom: 8px; gap: 10px; }
.eyebrow { margin: 0; color: var(--muted); letter-spacing: 0.12em; text-transform: uppercase; font-size: 11px; }
h1 { margin: 2px 0 0; font-size: clamp(22px, 3vw, 28px); }
.status { color: var(--muted); font-size: 13px; }
.dot { width: 10px; height: 10px; border-radius: 50%; background: var(--bad); flex: 0 0 auto; }
.dot.on { background: var(--ok); }
button, select {
  border: 1px solid var(--line);
  background: #101824;
  color: var(--text);
  border-radius: 10px;
  padding: 7px 10px;
  min-height: 36px;
}
select { width: 100%; }
button { cursor: pointer; }
button.on, button.run { background: #23415c; }
button.ghost { background: transparent; }
button:disabled { opacity: 0.5; }
.error { background: #3a1d24; color: #ffd0d0; border: 1px solid #6a3038; padding: 10px 12px; border-radius: 10px; overflow-wrap: anywhere; }
.workspace { display: grid; grid-template-columns: minmax(0, 1fr) minmax(300px, 360px); gap: 12px; margin-top: 10px; align-items: start; }
.workspace.device-closed { grid-template-columns: 1fr; }
.fold { margin-top: 8px; border: 1px solid var(--line); border-radius: 12px; background: #0c141d; }
.fold.nested { background: #101824; }
.fold-head {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  background: transparent;
  border: 0;
  border-radius: 12px;
  min-height: 36px;
  padding: 8px 10px;
  color: var(--text);
  font-weight: 600;
  text-align: left;
}
.fold-meta { margin-left: auto; color: var(--muted); font-weight: 400; font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fold-caret { color: var(--muted); font-weight: 400; }
.fold-body { padding: 0 10px 10px; }
.fold.closed .fold-body { display: none; }
.device-reopen { margin-top: 0; border: 1px solid var(--line); background: var(--panel); }
.panel .fold-head { margin: -2px 0 8px; padding-inline: 2px; }
.display, .panel { min-width: 0; background: #071018; border: 1px solid var(--line); border-radius: 14px; padding: 10px; }
.panel { background: var(--panel); position: sticky; top: 10px; max-height: calc(100vh - 20px); overflow: auto; }
.form, .keys { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-top: 10px; }
.keys { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.keys button, .row button { width: 100%; }
.row { display: grid; grid-template-columns: repeat(auto-fit, minmax(72px, 1fr)); grid-column: 1 / -1; }
label { display: grid; gap: 4px; color: var(--muted); font-size: 12px; min-width: 0; }
.form > label:not(.check), .form .span, .form .hint, .form > button { grid-column: 1 / -1; }
.form > label:not(.check):not(.span) { grid-column: auto; }
.check { display: flex; align-items: center; gap: 8px; min-height: 28px; color: var(--text); }
.check input { width: 16px; height: 16px; min-height: 0; margin: 0; accent-color: #5ad0ff; flex: 0 0 auto; }
.tabs.scroll {
  flex-wrap: nowrap;
  overflow-x: auto;
  padding-bottom: 2px;
  scrollbar-width: thin;
}
.tabs.groups { margin-bottom: 6px; }
.tabs.groups button { font-weight: 600; }
.tabs.scroll button, .tabs.scroll .check { flex: 0 0 auto; }
.panel-tabs { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; }
.panel-tabs button { width: 100%; padding-inline: 6px; }
.panel-note { margin: 12px 0 0; }
.view-tools:empty { display: none; }
.view-tools .mini { margin-top: 8px; }
.readout, .hint, .cursor-line, .mini { color: var(--muted); font-size: 13px; margin-top: 8px; display: flex; gap: 8px; align-items: end; flex-wrap: wrap; }
.readout { padding-top: 2px; }
.measure, .shot { min-height: min(52vh, 520px); padding: 12px 4px; }
.table-wrap { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; }
th, td { text-align: left; padding: 8px; border-bottom: 1px solid var(--line); white-space: nowrap; }
.shot img { width: 100%; height: auto; border-radius: 10px; image-rendering: pixelated; }
.mini label { min-width: min(160px, 100%); flex: 1 1 140px; }
.freq-panel, .logic-panel { align-items: stretch; }
.peak-table { width: 100%; max-height: 180px; overflow: auto; }
.logic-table { max-height: 280px; }
.logic-panel .check { min-width: min(180px, 100%); }
.logic-panel > .fold { flex: 1 1 100%; width: 100%; }
.form input:not([type="checkbox"]), .logic-panel input:not([type="checkbox"]) { width: 100%; border: 1px solid var(--line); background: #101824; color: var(--text); border-radius: 10px; padding: 7px 10px; min-height: 36px; }
.disclaimer { margin: 12px 0 0; color: var(--muted); font-size: 12px; line-height: 1.45; }
.device-bar {
  display: flex;
  gap: 8px;
  align-items: end;
  flex-wrap: wrap;
}
.actions { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.device-bar label { flex: 1 1 240px; }
.device-bar select { width: 100%; }
.device-bar .hint { margin: 0 0 6px; }

@media (max-width: 1100px) {
  .workspace, .workspace.device-closed { grid-template-columns: 1fr; }
  .panel { position: static; max-height: none; }
}

@media (max-width: 720px) {
  .page { padding: 10px 10px 20px; }
  .top { align-items: flex-start; }
  .status { width: 100%; }
  .actions { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .actions button { width: 100%; padding-inline: 6px; }
  .device-bar { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .device-bar label, .device-bar .hint { grid-column: 1 / -1; }
  .device-bar button { width: 100%; }
  .display, .panel { border-radius: 12px; padding: 8px; }
  .measure, .shot { min-height: 240px; }
}

@media (max-width: 520px) {
  .actions { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .form { grid-template-columns: 1fr; }
  .form > label:not(.check):not(.span) { grid-column: 1 / -1; }
  .keys { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  h1 { font-size: 22px; }
}

@media (max-height: 520px) and (min-width: 700px) {
  .workspace { grid-template-columns: minmax(0, 1fr) minmax(260px, 320px); }
  .panel { position: sticky; top: 8px; max-height: calc(100vh - 16px); }
}
</style>

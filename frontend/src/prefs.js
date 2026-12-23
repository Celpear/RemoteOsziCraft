export const PREFS_KEY = "remoteoszicraft-prefs";

export const DEFAULT_PREFS = {
  view: "yt",
  group: "signal",
  panel: "ch1",
  mathOp: "add",
  mathCutoff: 1000,
  analysisChannel: 1,
  fftSpan: "auto",
  fftHold: "live",
  cursors: false,
  persist: false,
  phosphor: false,
  logicProtocol: "uart",
  logicChannel: 1,
  logicBaud: "auto",
  logicBaudCustom: "9600",
  logicUartBits: 8,
  logicUartParity: "none",
  logicUartStop: 1,
  logicUartInvert: false,
  logicSpiMode: 0,
  logicSpiOrder: "msb",
  logicSpiBits: 8,
  logicSpiClk: 1,
  logicSpiIdle: "",
  logicI2cScl: 1,
  logicI2cAddr: 7,
  logicInv1: false,
  logicInv2: false,
  logicHyst: "",
  logicOwOverdrive: false,
  logicThr1: "",
  logicThr2: "",
  eyeUi: 2,
  octaveMode: "third",
  melBands: 32,
  canSource: "diff",
  canBitrate: "auto",
  canThr: "0.9",
  searchKind: "rise",
  searchWidth: "",
  maskTol: 0.1,
  powerVolt: 1,
  powerCurr: 2,
  limitKey: "vpp",
  limitLow: "",
  limitHigh: "",
  folds: {
    actions: true,
    usb: true,
    tools: true,
    results: true,
    export: false,
    device: true,
    logicProto: true,
    logicLevel: false,
    measureExtra: true,
  },
};

const VIEWS = new Set(["yt", "xy", "math", "eye", "jitter", "history", "search", "mask", "fft", "freq", "specgram", "mel", "melgram", "octave", "cepstrum", "bode", "coherence", "hist", "trend", "measure", "power", "logic", "can", "screen"]);
const GROUPS = new Set(["signal", "spectrum", "stats", "digital", "device"]);
const PANELS = new Set(["ch1", "ch2", "horiz", "trig", "acq", "disp", "keys"]);
const MATH = new Set(["add", "sub", "rsub", "mul", "div", "abs", "invert", "integral", "diff", "highres", "lp", "hp"]);
const SPANS = new Set(["auto", "10000", "50000", "200000", "full"]);
const HOLDS = new Set(["live", "avg", "peak"]);
const PROTOCOLS = new Set(["uart", "i2c", "spi", "onewire"]);
const BAUDS = new Set(["auto", "1200", "2400", "4800", "9600", "19200", "38400", "57600", "115200", "230400", "460800", "921600", "custom"]);
const UART_BITS = new Set([7, 8, 9]);
const UART_PARITY = new Set(["none", "even", "odd"]);
const SPI_MODES = new Set([0, 1, 2, 3]);
const SPI_ORDERS = new Set(["msb", "lsb"]);
const SPI_BITS = new Set([8, 16]);
const I2C_ADDR = new Set([7, 10]);
const OCTAVES = new Set(["octave", "third"]);
const MEL_BANDS = new Set([16, 32, 40]);
const EYE_UI = new Set([1, 2, 4]);
const CAN_SRC = new Set(["diff", "ch1", "ch2"]);
const CAN_RATES = new Set(["auto", "10000", "20000", "50000", "100000", "125000", "250000", "500000", "800000", "1000000"]);
const SEARCH = new Set(["rise", "fall", "pulse", "runt", "glitch"]);
const LIMITS = new Set(["vpp", "vrms", "freq", "duty", "vamp"]);

function pick(value, allowed, fallback) {
  return allowed.has(value) ? value : fallback;
}

function loadFolds(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const folds = { ...DEFAULT_PREFS.folds };
  for (const key of Object.keys(folds)) {
    if (typeof src[key] === "boolean") folds[key] = src[key];
  }
  return folds;
}

function spiModeFromLegacy(raw) {
  if (SPI_MODES.has(Number(raw.logicSpiMode))) return Number(raw.logicSpiMode);
  if (raw.logicSpiEdge === "falling") return 1;
  return DEFAULT_PREFS.logicSpiMode;
}

export function loadPrefs() {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || "null");
    if (!raw || typeof raw !== "object") return { ...DEFAULT_PREFS };
    const merged = { ...DEFAULT_PREFS, ...raw };
    return {
      view: pick(merged.view, VIEWS, DEFAULT_PREFS.view),
      group: pick(merged.group, GROUPS, DEFAULT_PREFS.group),
      panel: pick(merged.panel, PANELS, DEFAULT_PREFS.panel),
      mathOp: pick(merged.mathOp, MATH, DEFAULT_PREFS.mathOp),
      mathCutoff: Number(merged.mathCutoff) > 0 ? Number(merged.mathCutoff) : DEFAULT_PREFS.mathCutoff,
      analysisChannel: Number(merged.analysisChannel) === 2 ? 2 : 1,
      fftSpan: pick(String(merged.fftSpan), SPANS, DEFAULT_PREFS.fftSpan),
      fftHold: pick(merged.fftHold, HOLDS, DEFAULT_PREFS.fftHold),
      cursors: Boolean(merged.cursors),
      persist: Boolean(merged.persist),
      phosphor: Boolean(merged.phosphor),
      logicProtocol: pick(merged.logicProtocol, PROTOCOLS, DEFAULT_PREFS.logicProtocol),
      logicChannel: Number(merged.logicChannel) === 2 ? 2 : 1,
      logicBaud: pick(String(merged.logicBaud), BAUDS, DEFAULT_PREFS.logicBaud),
      logicBaudCustom: Number(merged.logicBaudCustom) > 0 ? String(merged.logicBaudCustom) : DEFAULT_PREFS.logicBaudCustom,
      logicUartBits: UART_BITS.has(Number(merged.logicUartBits)) ? Number(merged.logicUartBits) : DEFAULT_PREFS.logicUartBits,
      logicUartParity: pick(merged.logicUartParity, UART_PARITY, DEFAULT_PREFS.logicUartParity),
      logicUartStop: Number(merged.logicUartStop) === 2 ? 2 : 1,
      logicUartInvert: Boolean(merged.logicUartInvert),
      logicSpiMode: spiModeFromLegacy(merged),
      logicSpiOrder: pick(merged.logicSpiOrder, SPI_ORDERS, DEFAULT_PREFS.logicSpiOrder),
      logicSpiBits: SPI_BITS.has(Number(merged.logicSpiBits)) ? Number(merged.logicSpiBits) : DEFAULT_PREFS.logicSpiBits,
      logicSpiClk: Number(merged.logicSpiClk) === 2 ? 2 : 1,
      logicSpiIdle: merged.logicSpiIdle == null ? "" : String(merged.logicSpiIdle),
      logicI2cScl: Number(merged.logicI2cScl) === 2 ? 2 : 1,
      logicI2cAddr: I2C_ADDR.has(Number(merged.logicI2cAddr)) ? Number(merged.logicI2cAddr) : DEFAULT_PREFS.logicI2cAddr,
      logicInv1: Boolean(merged.logicInv1),
      logicInv2: Boolean(merged.logicInv2),
      logicHyst: merged.logicHyst == null ? "" : String(merged.logicHyst),
      logicOwOverdrive: Boolean(merged.logicOwOverdrive),
      logicThr1: merged.logicThr1 == null ? "" : String(merged.logicThr1),
      logicThr2: merged.logicThr2 == null ? "" : String(merged.logicThr2),
      eyeUi: EYE_UI.has(Number(merged.eyeUi)) ? Number(merged.eyeUi) : DEFAULT_PREFS.eyeUi,
      octaveMode: pick(merged.octaveMode, OCTAVES, DEFAULT_PREFS.octaveMode),
      melBands: MEL_BANDS.has(Number(merged.melBands)) ? Number(merged.melBands) : DEFAULT_PREFS.melBands,
      canSource: pick(merged.canSource, CAN_SRC, DEFAULT_PREFS.canSource),
      canBitrate: pick(String(merged.canBitrate), CAN_RATES, DEFAULT_PREFS.canBitrate),
      canThr: merged.canThr == null ? DEFAULT_PREFS.canThr : String(merged.canThr),
      searchKind: pick(merged.searchKind, SEARCH, DEFAULT_PREFS.searchKind),
      searchWidth: merged.searchWidth == null ? "" : String(merged.searchWidth),
      maskTol: Number(merged.maskTol) > 0 ? Number(merged.maskTol) : DEFAULT_PREFS.maskTol,
      powerVolt: Number(merged.powerVolt) === 2 ? 2 : 1,
      powerCurr: Number(merged.powerCurr) === 1 ? 1 : 2,
      limitKey: pick(merged.limitKey, LIMITS, DEFAULT_PREFS.limitKey),
      limitLow: merged.limitLow == null ? "" : String(merged.limitLow),
      limitHigh: merged.limitHigh == null ? "" : String(merged.limitHigh),
      folds: loadFolds(merged.folds),
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function savePrefs(prefs) {
  localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
}

export function clearPrefs() {
  localStorage.removeItem(PREFS_KEY);
}

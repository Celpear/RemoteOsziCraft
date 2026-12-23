import { extraMeasures } from "./analysis.js";

export const VID = 0x049f;
export const PID = 0x505a;
export const COUNTS_PER_DIV = 25;
export const CMD_GAP_MS = 80;

export const VDIV = [0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10];
export const PROBE = [1, 10, 100, 1000];
export const COUPLING = ["DC", "AC", "GND"];
export const TRIG_STATE = ["Stop", "Ready", "Auto", "Trig'd", "Scan", "AStop", "Armed"];
export const TRIG_SRC = ["CH1", "CH2", "EXT", "EXT/5", "AC50"];
export const TRIG_TYPE = ["Edge", "Pulse", "Video", "Slope", "Overtime", "Alternate"];
export const TRIG_MODE = ["Auto", "Normal"];
export const TRIG_COUP = ["DC", "AC", "Noise", "HF", "LF"];
export const SLOPE = ["Rising", "Falling"];
export const ACQ_MODE = ["Normal", "Peak", "Average"];
export const ACQ_AVG = [4, 8, 16, 32, 64, 128, 256];
export const DEPTH = { 0: "4K", 2: "20K", 4: "40K", 6: "1M" };
export const DISPLAY_FORMAT = ["YT", "XY"];
export const DISPLAY_MODE = ["Vectors", "Dots"];
export const MATH_MODE = ["CH1+CH2", "CH1-CH2", "CH2-CH1", "CH1*CH2", "CH1/CH2", "CH2/CH1", "FFT"];
export const FFT_WIN = ["Hanning", "Flat top", "Rectangular", "Bartlett", "Blackman"];

export const KEYS = {
  menu: 0,
  f1: 1,
  f2: 2,
  f3: 3,
  f4: 4,
  f5: 5,
  f6: 6,
  f7: 7,
  measure: 12,
  acquire: 13,
  utility: 14,
  cursor: 15,
  display: 16,
  autoset: 17,
  single: 18,
  runstop: 19,
  default: 21,
  math: 23,
  ch1_menu: 24,
  ch1_pos_down: 25,
  ch1_pos_up: 26,
  ch1_pos_zero: 27,
  ch1_v_down: 28,
  ch1_v_up: 29,
  ch2_menu: 30,
  ch2_pos_down: 31,
  ch2_pos_up: 32,
  ch2_pos_zero: 33,
  ch2_v_down: 34,
  ch2_v_up: 35,
  horiz_menu: 36,
  horiz_left: 37,
  horiz_right: 38,
  horiz_zero: 39,
  tb_faster: 40,
  tb_slower: 41,
  trig_menu: 42,
  trig_down: 43,
  trig_up: 44,
  trig_zero: 45,
  trig_half: 46,
  force: 47,
  probe_check: 48,
};

export const WRITE_FIELDS = new Set([
  "VERT-CH1-DISP", "VERT-CH1-VB", "VERT-CH1-COUP", "VERT-CH1-20MHZ", "VERT-CH1-PROBE", "VERT-CH1-RPHASE", "VERT-CH1-POS",
  "VERT-CH2-DISP", "VERT-CH2-VB", "VERT-CH2-COUP", "VERT-CH2-20MHZ", "VERT-CH2-PROBE", "VERT-CH2-RPHASE", "VERT-CH2-POS",
  "TRIG-TYPE", "TRIG-SRC", "TRIG-COUP", "TRIG-VPOS", "TRIG-HOLDTIME", "TRIG-EDGE-SLOPE",
  "TRIG-PULSE-NEG", "TRIG-PULSE-WHEN", "TRIG-PULSE-TIME",
  "TRIG-SLOPE-SET", "TRIG-SLOPE-WHEN", "TRIG-SLOPE-V1", "TRIG-SLOPE-V2", "TRIG-SLOPE-TIME",
  "TRIG-OVERTIME-NEG", "TRIG-OVERTIME-TIME",
  "HORIZ-TRIGTIME", "HORIZ-WIN-STATE",
  "MATH-DISP", "MATH-MODE", "MATH-FFT-SRC", "MATH-FFT-WIN",
  "DISPLAY-MODE", "DISPLAY-PERSIST", "DISPLAY-FORMAT", "DISPLAY-GRID-KIND",
  "ACQURIE-MODE", "ACQURIE-AVG-CNT", "ACQURIE-TYPE",
]);

export function timebaseSeconds(index) {
  const base = [2e-9, 4e-9, 8e-9][index % 3];
  return base * 10 ** Math.floor(index / 3);
}

export function scopeMeta() {
  return {
    volt_div: VDIV,
    probe: PROBE,
    coupling: COUPLING,
    trigger_sources: TRIG_SRC,
    trigger_types: TRIG_TYPE,
    trigger_modes: TRIG_MODE,
    trigger_coupling: TRIG_COUP,
    slopes: SLOPE,
    acquire_modes: ACQ_MODE,
    acquire_avg: ACQ_AVG,
    depths: Object.entries(DEPTH).map(([value, label]) => ({ value: Number(value), label })),
    timebases: Array.from({ length: 32 }, (_, index) => ({ index, seconds: timebaseSeconds(index) })),
    display_formats: DISPLAY_FORMAT,
    display_modes: DISPLAY_MODE,
    math_modes: MATH_MODE,
    fft_windows: FFT_WIN,
    keys: KEYS,
  };
}

function label(table, index) {
  return table[index] ?? String(index);
}

export function publicSettings(raw) {
  const tbIndex = Number(raw["HORIZ-TB"] || 0);
  const menuVisible = Boolean(raw["CONTROL-DISP-MENU"] ?? 1);
  const channels = [1, 2].map((idx) => {
    const vb = Number(raw[`VERT-CH${idx}-VB`] || 0);
    const probe = Number(raw[`VERT-CH${idx}-PROBE`] || 0);
    const coup = Number(raw[`VERT-CH${idx}-COUP`] || 0);
    return {
      id: idx,
      enabled: Boolean(raw[`VERT-CH${idx}-DISP`]),
      volt_div: VDIV[vb] ?? null,
      vb_index: vb,
      probe: PROBE[probe] ?? 1,
      probe_index: probe,
      coupling: label(COUPLING, coup),
      coupling_index: coup,
      position: Number(raw[`VERT-CH${idx}-POS`] || 0),
      bandwidth_limit: Boolean(raw[`VERT-CH${idx}-20MHZ`]),
      invert: Boolean(raw[`VERT-CH${idx}-RPHASE`]),
    };
  });
  const src = Number(raw["TRIG-SRC"] || 0);
  const srcCh = src === 0 || src === 1 ? channels[src] : channels[0];
  const vdiv = (srcCh.volt_div || 1) * (srcCh.probe || 1);
  const level = ((Number(raw["TRIG-VPOS"] || 0) - srcCh.position) / COUNTS_PER_DIV) * vdiv;
  const depth = Number(raw["ACQURIE-STORE-DEPTH"] || 0);
  const acqMode = Number(raw["ACQURIE-MODE"] || 0);
  const avg = Number(raw["ACQURIE-AVG-CNT"] || 0);
  const mathMode = Number(raw["MATH-MODE"] || 0);
  const fftWin = Number(raw["MATH-FFT-WIN"] || 0);
  const freq = Number(raw["TRIG-FREQUENCY"] || 0);
  return {
    time_div: tbIndex >= 0 && tbIndex <= 31 ? timebaseSeconds(tbIndex) : null,
    tb_index: tbIndex,
    trig_time_s: Number(raw["HORIZ-TRIGTIME"] || 0) * 1e-12,
    window: Boolean(raw["HORIZ-WIN-STATE"]),
    menu_visible: menuVisible,
    menu_id: Number(raw["CONTROL-MENUID"] || 0),
    screen_divs: menuVisible ? 16 : 19.2,
    running: Number(raw["TRIG-STATE"] || 0) !== 0,
    trigger_state: label(TRIG_STATE, Number(raw["TRIG-STATE"] || 0)),
    trigger_source: label(TRIG_SRC, src),
    trigger_source_index: src,
    trigger_type: label(TRIG_TYPE, Number(raw["TRIG-TYPE"] || 0)),
    trigger_type_index: Number(raw["TRIG-TYPE"] || 0),
    trigger_mode: label(TRIG_MODE, Number(raw["TRIG-MODE"] || 0)),
    trigger_mode_index: Number(raw["TRIG-MODE"] || 0),
    trigger_coupling: label(TRIG_COUP, Number(raw["TRIG-COUP"] || 0)),
    trigger_coupling_index: Number(raw["TRIG-COUP"] || 0),
    trigger_slope: label(SLOPE, Number(raw["TRIG-EDGE-SLOPE"] || 0)),
    trigger_slope_index: Number(raw["TRIG-EDGE-SLOPE"] || 0),
    trigger_level: level,
    trigger_vpos: Number(raw["TRIG-VPOS"] || 0),
    trigger_hz: freq ? freq / 1000 : null,
    holdoff_s: Number(raw["TRIG-HOLDTIME"] || 0) * 1e-12,
    pulse_negative: Boolean(raw["TRIG-PULSE-NEG"]),
    pulse_when: Number(raw["TRIG-PULSE-WHEN"] || 0),
    pulse_time_s: Number(raw["TRIG-PULSE-TIME"] || 0) * 1e-12,
    acquire_mode: label(ACQ_MODE, acqMode),
    acquire_mode_index: acqMode,
    acquire_avg: ACQ_AVG[avg] ?? avg,
    acquire_avg_index: avg,
    store_depth: depth,
    store_depth_label: DEPTH[depth] || String(depth),
    math_enabled: Boolean(raw["MATH-DISP"]),
    math_mode: label(MATH_MODE, mathMode),
    math_mode_index: mathMode,
    fft_source: Number(raw["MATH-FFT-SRC"] || 0) + 1,
    fft_window: label(FFT_WIN, fftWin),
    display_format: label(DISPLAY_FORMAT, Number(raw["DISPLAY-FORMAT"] || 0)),
    display_format_index: Number(raw["DISPLAY-FORMAT"] || 0),
    display_mode: label(DISPLAY_MODE, Number(raw["DISPLAY-MODE"] || 0)),
    display_persist: Number(raw["DISPLAY-PERSIST"] || 0),
    channels,
  };
}

export function measure(volts, dt) {
  const empty = {
    vmin: null, vmax: null, vpp: null, vavg: null, vrms: null,
    freq: null, period: null, duty: null, rise: null, fall: null,
    vhigh: null, vlow: null,
  };
  if (!volts?.length) return empty;
  const vmin = Math.min(...volts);
  const vmax = Math.max(...volts);
  const vavg = volts.reduce((sum, value) => sum + value, 0) / volts.length;
  const vrms = Math.sqrt(volts.reduce((sum, value) => sum + value * value, 0) / volts.length);
  const ordered = [...volts].sort((a, b) => a - b);
  const vlow = ordered[Math.max(0, Math.floor(ordered.length * 0.1))];
  const vhigh = ordered[Math.min(ordered.length - 1, Math.floor(ordered.length * 0.9))];
  let freq = null;
  let period = null;
  let duty = null;
  let rise = null;
  let fall = null;
  const span = vmax - vmin;
  if (dt > 0 && span > 1e-9) {
    const mid = (vlow + vhigh) / 2;
    const rising = [];
    let highCount = 0;
    for (let i = 1; i < volts.length; i += 1) {
      if (volts[i] >= mid) highCount += 1;
      if (volts[i - 1] < mid && volts[i] >= mid) rising.push(i);
    }
    duty = highCount / volts.length;
    if (rising.length >= 2) {
      let total = 0;
      for (let i = 1; i < rising.length; i += 1) total += rising[i] - rising[i - 1];
      const mean = total / (rising.length - 1);
      if (mean > 0) {
        period = mean * dt;
        freq = 1 / period;
      }
    }
    const lo = vlow + 0.1 * (vhigh - vlow);
    const hi = vlow + 0.9 * (vhigh - vlow);
    for (let i = 1; i < volts.length; i += 1) {
      if (volts[i - 1] < lo && volts[i] >= lo) {
        for (let j = i; j < volts.length; j += 1) {
          if (volts[j] >= hi) {
            rise = (j - i) * dt;
            break;
          }
        }
        break;
      }
    }
    for (let i = 1; i < volts.length; i += 1) {
      if (volts[i - 1] > hi && volts[i] <= hi) {
        for (let j = i; j < volts.length; j += 1) {
          if (volts[j] <= lo) {
            fall = (j - i) * dt;
            break;
          }
        }
        break;
      }
    }
  }
  return { vmin, vmax, vpp: span, vavg, vrms, freq, period, duty, rise, fall, vhigh, vlow, ...extraMeasures(volts, dt) };
}

export function traceFromSamples(ch, samples, settings) {
  const vdiv = ch.volt_div || 1;
  const probe = ch.probe || 1;
  const signed = ch.invert ? samples.map((sample) => -sample) : samples;
  const volts = signed.map((sample) => ((sample - ch.position) / COUNTS_PER_DIV) * vdiv * probe);
  const n = samples.length;
  const dt = n ? ((settings.time_div || 0) * settings.screen_divs) / n : 0;
  const t0 = -(n / 2) * dt + (settings.trig_time_s || 0);
  return {
    id: ch.id,
    enabled: true,
    volt_div: ch.volt_div,
    probe: ch.probe,
    volts,
    count: n,
    dt,
    t0,
    measure: measure(volts, dt),
  };
}

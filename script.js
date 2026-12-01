/* ══════════════════════════════════════════════════════════════════
   ANALOG COMMUNICATION SIMULATOR — merged script.js
   Section 1: MAIN SIMULATOR (AM/FM/PM/DSB-SC/SSB-SC/PAM/PWM)
   Section 2: ADVANCED (VSB/PPM/PCM + FoM/Efficiency/Threshold/Emphasis)
   Section 3: TAB SWITCHING (single-page, no separate pages anymore)
   Each section is wrapped in its own IIFE so identically-named
   top-level consts/functions (PI2, $, numOr, lpfRun, calcSNR, ...)
   in the two original files never collide in the global scope.
   Only the functions referenced by inline onclick/onchange in the
   HTML are exported onto window at the end of each IIFE.
   ══════════════════════════════════════════════════════════════════ */

/* Global build marker — deliberately OUTSIDE every section's IIFE (see
   note above) so it's a real global, readable from any section or from
   an inline onclick handler. Bump the date/suffix whenever this file
   changes, so a hard-refresh vs a stale cached copy is easy to tell
   apart just by looking at the small "build:" tag in the Advanced tab
   or the DevTools console line printed on load. */
window.BUILD_ID = '2026-09-22-phasor-audio-ab-analytical-1';
console.log('%c[Analog Sim] script.js loaded — build ' + window.BUILD_ID, 'color:#00ee88;font-weight:bold;');
window.addEventListener('load', () => { const bt = document.getElementById('buildTag'); if (bt) bt.textContent = window.BUILD_ID; });

/* ──────────── SECTION 1: MAIN SIMULATOR ──────────── */
(function(){
'use strict';
/* ══ ANALOG COMMUNICATION SIMULATOR — script.js v3.2 ══ */

const PI2 = 2 * Math.PI;
const $   = id => document.getElementById(id);

/* ── Safe numeric-field reader ──
   BUG FIX: every call site used to read inputs as
   `parseFloat($('X').value) || default`. In JS, `0 || default` evaluates
   to `default` because 0 is falsy — so typing an explicit 0 into fm, Am,
   fc, or Ac was silently swapped for the fallback *before* runSim()'s
   own `<=0` validation ever ran, meaning that validation could never
   actually fire for a zero input; the sim just quietly used a made-up
   default instead of telling the user the value was invalid. Using
   isNaN() to decide when to fall back (instead of falsiness) preserves
   a real, intentional 0 while still defaulting blank/garbage input. */
function numOr(id, def) {
  const v = parseFloat($(id).value);
  return isNaN(v) ? def : v;
}

/* ── Frequency formatter: auto Hz / kHz / MHz / GHz ── */
function fmtHz(f) {
  if (f >= 1e9)  return (f / 1e9).toFixed(3)  + ' GHz';
  if (f >= 1e6)  return (f / 1e6).toFixed(3)  + ' MHz';
  if (f >= 1e3)  return (f / 1e3).toFixed(2)  + ' kHz';
  return f.toFixed(0) + ' Hz';
}

/* ── Seeded PRNG (mulberry32) + string hash ──
   Previously randn() always drew from Math.random(), so clicking RUN
   SIMULATION repeatedly with the exact same parameters still produced
   a brand-new random noise realization each time — the SNR/BER numbers
   and the noisy waveforms would visibly jump around even though nothing
   changed. Seeding a PRNG from a hash of the current parameter values
   (right before generating noise, see runSim()) makes the whole
   simulation reproducible: same inputs → same noise → same outputs,
   every time you press RUN. Changing any parameter changes the seed,
   so different settings still get their own (still reproducible)
   noise pattern. */
function hashSeed(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function mulberry32(seed) {
  let t = seed >>> 0;
  return function () {
    t |= 0; t = (t + 0x6D2B79F5) | 0;
    let x = Math.imul(t ^ (t >>> 15), 1 | t);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}
let rngNext = Math.random; /* reseeded deterministically at the top of runSim() */

/* ── Box-Muller Gaussian — draws from the seeded PRNG (rngNext) above,
   so results are reproducible whenever parameters are unchanged. ── */
function randn() {
  let u = 0, v = 0;
  while (!u) u = rngNext();
  while (!v) v = rngNext();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(PI2 * v);
}

/* ── Safe min/max for large arrays (avoids stack overflow from spread) ── */
function aMin(a) { let m = Infinity;  for (let i = 0; i < a.length; i++) if (a[i] < m) m = a[i]; return m; }
function aMax(a) { let m = -Infinity; for (let i = 0; i < a.length; i++) if (a[i] > m) m = a[i]; return m; }
function aAbsMax(a) { let m = 0; for (let i = 0; i < a.length; i++) { const v = Math.abs(a[i]); if (v > m) m = v; } return m || 1e-9; }

/* ── Mean over finite samples only ──
   Every demodulator removes a DC offset computed as the mean of its
   own output. A plain running sum makes that mean NaN the instant a
   single sample is non-finite, and dividing by a NaN mean turns the
   ENTIRE array into NaN — one bad sample silently blanks a whole plot
   instead of leaving one gap. Skipping non-finite samples keeps a
   local glitch local. */
function aMeanFinite(a) {
  let s = 0, c = 0;
  for (let i = 0; i < a.length; i++) { const v = a[i]; if (isFinite(v)) { s += v; c++; } }
  return c ? s / c : 0;
}

/* ── Canvas setup ── */
function setupCanvas(cvs) {
  const r = cvs.getBoundingClientRect();
  const W = r.width  || cvs.offsetWidth  || 300;
  const H = r.height || cvs.offsetHeight || 80;
  const dpr = window.devicePixelRatio || 1;
  cvs.width  = Math.round(W * dpr);
  cvs.height = Math.round(H * dpr);
  const ctx = cvs.getContext('2d');
  ctx.scale(dpr, dpr);
  return { ctx, W, H };
}

/* ── Grid ── */
function drawGrid(ctx, W, H) {
  ctx.lineWidth = 0.5;
  ctx.strokeStyle = 'rgba(255,255,255,0.045)';
  for (let y = H/4; y < H; y += H/4) { ctx.beginPath(); ctx.moveTo(0,y); ctx.lineTo(W,y); ctx.stroke(); }
  for (let x = W/4; x < W; x += W/4) { ctx.beginPath(); ctx.moveTo(x,0); ctx.lineTo(x,H); ctx.stroke(); }
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.beginPath(); ctx.moveTo(0,H/2); ctx.lineTo(W,H/2); ctx.stroke();
}

/* ── Draw waveform ── */
/* mode: 'raw'      = normal connected line
         'envelope' = AM envelope (upper+lower band)
         'decimate' = FM/PM at high fc — smart rendering based on density */
function drawWave(id, sig, color, mode) {
  const cvs = $(id); if (!cvs || !sig.length) return;
  const { ctx, W, H } = setupCanvas(cvs);
  ctx.fillStyle = '#070b10'; ctx.fillRect(0, 0, W, H);
  drawGrid(ctx, W, H);
  const pad = 7;
  const n = sig.length;

  /* BUG FIX: getBoundingClientRect().width is usually fractional (CSS grid
     columns rarely land on whole pixels), so `new Float32Array(W)` silently
     truncated to floor(W) while every `for (px = 0; px < W; px++)` loop ran
     one index PAST the end. Reading past a typed array yields undefined, so
     the final column fed NaN into ctx.lineTo() and killed the whole path —
     the min-max band / envelope plots lost their last pixel column and
     occasionally the entire fill. PW is the integer pixel count used for
     every per-pixel buffer and loop from here on. */
  const PW = Math.max(2, Math.floor(W));

  /* Single-sample signals would divide by (n-1) = 0 below → NaN path. */
  if (n === 1) {
    ctx.strokeStyle = color; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(0, H / 2); ctx.lineTo(W, H / 2); ctx.stroke();
    return;
  }

  /* ── Helper: draw upper+lower band ── */
  function drawBand(upper, lower, mn, mx) {
    const rng = (mx - mn) || 1;
    const toY = v => H - pad - ((v - mn) / rng) * (H - 2 * pad);
    /* fill */
    ctx.beginPath();
    for (let px = 0; px < PW; px++) px === 0 ? ctx.moveTo(px, toY(upper[px])) : ctx.lineTo(px, toY(upper[px]));
    for (let px = PW-1; px >= 0; px--) ctx.lineTo(px, toY(lower[px]));
    ctx.closePath();
    ctx.fillStyle = color + '28'; ctx.fill();
    /* upper line */
    ctx.strokeStyle = color; ctx.lineWidth = 1.5;
    ctx.shadowColor = color; ctx.shadowBlur = 5;
    ctx.beginPath();
    for (let px = 0; px < PW; px++) px === 0 ? ctx.moveTo(px, toY(upper[px])) : ctx.lineTo(px, toY(upper[px]));
    ctx.stroke();
    /* lower line (mirror) */
    ctx.beginPath();
    for (let px = 0; px < PW; px++) px === 0 ? ctx.moveTo(px, toY(lower[px])) : ctx.lineTo(px, toY(lower[px]));
    ctx.stroke();
    ctx.shadowBlur = 0;
  }

  if (mode === 'envelope') {
    /* AM: min-max per pixel shows amplitude modulation clearly */
    const upper = new Float32Array(PW), lower = new Float32Array(PW);
    for (let px = 0; px < PW; px++) {
      const i0 = Math.floor(px * n / PW);
      const i1 = Math.min(n - 1, Math.floor((px + 1) * n / PW));
      let lo = sig[i0], hi = sig[i0];
      for (let j = i0; j <= i1; j++) { if (sig[j] < lo) lo = sig[j]; if (sig[j] > hi) hi = sig[j]; }
      upper[px] = hi; lower[px] = lo;
    }
    drawBand(upper, lower, aMin(lower), aMax(upper));
    return;
  }

  if (mode === 'decimate') {
    /* FM/PM at high fc/fm:
       samplesPerPixel = n/W
       - If < 8: raw line (few enough samples to connect directly)
       - If 8–200: min-max band (each pixel sees a few carrier cycles)
       - If > 200: analytic envelope — compute instantaneous amplitude
         via abs-value smoothing so the modulation shape is visible
         even when thousands of carrier cycles compress into one pixel */
    const spp = n / PW; /* samples per pixel */

    if (spp < 8) {
      /* raw line */
      const mn = aMin(sig), mx = aMax(sig), rng = (mx - mn) || 1;
      ctx.strokeStyle = color; ctx.lineWidth = 1.4;
      ctx.shadowColor = color; ctx.shadowBlur = 4;
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const px = (i / (n - 1)) * W;
        const py = H - pad - ((sig[i] - mn) / rng) * (H - 2 * pad);
        i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
      }
      ctx.stroke(); ctx.shadowBlur = 0;
      return;
    }

    if (spp <= 200) {
      /* min-max band — good for moderate density */
      const upper = new Float32Array(PW), lower = new Float32Array(PW);
      for (let px = 0; px < PW; px++) {
        const i0 = Math.floor(px * n / PW);
        const i1 = Math.min(n - 1, Math.floor((px + 1) * n / PW));
        let lo = sig[i0], hi = sig[i0];
        for (let j = i0; j <= i1; j++) { if (sig[j] < lo) lo = sig[j]; if (sig[j] > hi) hi = sig[j]; }
        upper[px] = hi; lower[px] = lo;
      }
      drawBand(upper, lower, aMin(lower), aMax(upper));
      return;
    }

    /* spp > 200: analytic envelope via running-abs LPF
       Window = 1 carrier period worth of samples (smooths out carrier ripple
       but preserves the slow message-rate amplitude/frequency variation).
       For FM: amplitude is constant → band is a flat ribbon.
       For PM: amplitude is also constant → same.
       BUT we can show the instantaneous-frequency "density" variation:
       compute local zero-crossing rate per pixel as a brightness/width hint.
       Simple approach: use abs-value LPF for envelope, show as symmetric band. */
    const lpWin = Math.max(4, Math.round(spp)); /* ~1 carrier period */
    const env = new Float32Array(n);
    let s = 0;
    /* causal running sum of abs */
    for (let i = 0; i < n; i++) {
      s += Math.abs(sig[i]);
      if (i >= lpWin) s -= Math.abs(sig[i - lpWin]);
      env[i] = s / Math.min(i + 1, lpWin);
    }
    /* For FM/PM the carrier envelope is flat (≈ Ac).
       To make the display informative, we also compute local instantaneous
       frequency variation via zero-crossing density per pixel window,
       and encode it as line thickness / inner fill intensity. */
    const upper = new Float32Array(PW), lower = new Float32Array(PW);
    const density = new Float32Array(PW); /* zero-crossing density 0..1 */
    const Ac_est = aAbsMax(env);
    for (let px = 0; px < PW; px++) {
      const i0 = Math.floor(px * n / PW);
      const i1 = Math.min(n - 1, Math.floor((px + 1) * n / PW));
      /* envelope value = mean of abs-LPF in this pixel window */
      let eSum = 0, zc = 0;
      for (let j = i0; j <= i1; j++) {
        eSum += env[j];
        if (j > i0 && sig[j] * sig[j-1] < 0) zc++; /* zero crossing */
      }
      const eVal = eSum / (i1 - i0 + 1);
      upper[px] = eVal;
      lower[px] = -eVal;
      const maxZC = (i1 - i0 + 1) / 2; /* theoretical max ZC per window */
      density[px] = maxZC > 0 ? Math.min(1, zc / maxZC) : 0;
    }
    /* draw fill with density-modulated alpha */
    const rng = (Ac_est * 2) || 1;
    const toY = v => H - pad - ((v + Ac_est) / rng) * (H - 2 * pad);
    /* inner glow fill — brighter where freq is higher (FM) */
    for (let px = 0; px < PW; px++) {
      const y0 = toY(upper[px]);
      const y1 = toY(lower[px]);
      const alpha = Math.round(10 + density[px] * 45).toString(16).padStart(2,'0');
      ctx.fillStyle = color + alpha;
      ctx.fillRect(px, y0, 1, y1 - y0);
    }
    /* envelope lines */
    ctx.strokeStyle = color; ctx.lineWidth = 1.5;
    ctx.shadowColor = color; ctx.shadowBlur = 6;
    ctx.beginPath();
    for (let px = 0; px < PW; px++) px === 0 ? ctx.moveTo(px, toY(upper[px])) : ctx.lineTo(px, toY(upper[px]));
    ctx.stroke();
    ctx.beginPath();
    for (let px = 0; px < PW; px++) px === 0 ? ctx.moveTo(px, toY(lower[px])) : ctx.lineTo(px, toY(lower[px]));
    ctx.stroke();
    ctx.shadowBlur = 0;
    return;
  }

  /* Default raw draw */
  const mn = aMin(sig), mx = aMax(sig), rng = (mx - mn) || 1;
  if (!isFinite(mn) || !isFinite(mx)) {
    /* No finite samples at all — say so rather than leaving a plot that
       looks identical to "signal is exactly zero". */
    ctx.fillStyle = 'rgba(255,77,109,0.75)';
    ctx.font = 'bold 9px JetBrains Mono,monospace'; ctx.textAlign = 'center';
    ctx.fillText('no finite samples', W / 2, H / 2 + 3);
    return;
  }
  ctx.strokeStyle = color; ctx.lineWidth = 1.4;
  ctx.shadowColor = color; ctx.shadowBlur = 4;
  ctx.beginPath();
  let started = false;
  for (let i = 0; i < n; i++) {
    if (!isFinite(sig[i])) { started = false; continue; }   /* gap, not a dead plot */
    const px = (i / (n-1)) * W;
    const py = H - pad - ((sig[i] - mn) / rng) * (H - 2*pad);
    started ? ctx.lineTo(px, py) : (ctx.moveTo(px, py), started = true);
  }
  ctx.stroke(); ctx.shadowBlur = 0;
}

/* ── Overlay: AM + FM + PM on one canvas — min-max decimation per pixel ── */
function drawOverlay(am, fm, pm) {
  const cvs = $('c_over'); if (!cvs) return;
  const { ctx, W, H } = setupCanvas(cvs);
  ctx.fillStyle = '#070b10'; ctx.fillRect(0, 0, W, H);
  drawGrid(ctx, W, H);
  const allVals = [...am, ...fm, ...pm];
  const gMn = aMin(allVals), gMx = aMax(allVals), gRng = (gMx - gMn) || 1;
  const pad = 8;
  [[am,'#ff5555'],[fm,'#00ee88'],[pm,'#cc77ff']].forEach(([sig, c]) => {
    if (!sig.length) return;
    const n = sig.length;
    ctx.strokeStyle = c; ctx.lineWidth = 1.1; ctx.shadowColor = c; ctx.shadowBlur = 2;
    for (let px = 0; px < W; px++) {
      const i0 = Math.floor(px * n / W);
      const i1 = Math.min(n - 1, Math.floor((px + 1) * n / W));
      let lo = sig[i0], hi = sig[i0];
      for (let j = i0; j <= i1; j++) { if (sig[j] < lo) lo = sig[j]; if (sig[j] > hi) hi = sig[j]; }
      const y0 = H - pad - ((hi - gMn) / gRng) * (H - 2 * pad);
      const y1 = H - pad - ((lo - gMn) / gRng) * (H - 2 * pad);
      ctx.beginPath(); ctx.moveTo(px + 0.5, y0); ctx.lineTo(px + 0.5, y1); ctx.stroke();
    }
  });
  ctx.shadowBlur = 0;
  ctx.font = '8px JetBrains Mono,monospace';
  [['AM','#ff5555'],['FM','#00ee88'],['PM','#cc77ff']].forEach(([l,c],i) => {
    ctx.fillStyle = c; ctx.fillRect(6+i*38, 5, 10, 7);
    ctx.fillStyle = '#8aacbe'; ctx.fillText(l, 18+i*38, 13);
  });
  ctx.shadowBlur = 0;
}



/* ── MHz-safe Zoom-DFT Spectrum ──
   Adaptive window: tight around fc ± (beta+2)×fm so sidebands always visible.
   dB scale (−40 dB floor) so carrier peak AND sidebands show clearly. */
function drawFFT(id, sig, fc, fm_val, fs, color, beta) {
  color = color || '#ffd24d';
  beta  = (beta != null) ? beta : 2;
  const cvs = $(id); if (!cvs) return;
  const { ctx, W, H } = setupCanvas(cvs);
  ctx.fillStyle = '#070b10'; ctx.fillRect(0, 0, W, H);
  drawGrid(ctx, W, H);

  const n = sig.length;
  if (n < 16) return;

  /* Adaptive half-span: show main lobes + a couple extra sidebands */
  const halfSpan = Math.max(2.5, Math.ceil(beta) + 2) * fm_val;
  let fLo = fc - halfSpan;
  let fHi = fc + halfSpan;
  /* fc ≤ fm case: the lower sideband sits at fc − fm ≤ 0, i.e. below DC,
     where it folds back to |fc − fm| as a real, positive-frequency line.
     A window centred on fc and clipped at 0 would hide both that folded
     line and the upper sideband at fc + fm, so switch to a DC-anchored
     window wide enough to contain everything the folding produces. */
  if (fLo < 0) {
    fLo = 0;
    fHi = Math.max(fHi, (fc + fm_val) * 1.3, fm_val * 1.3);
  }
  const fSpan = fHi - fLo;
  if (fSpan <= 0) return;

  const NPTS = Math.min(512, W * 2);

  /* For large N_fft, cap compute cost by using only the first `nEff`
     samples (not full block-averaging — just a straight truncation).
     NOTE: this means the *actual* frequency resolution achieved is
     fs/nEff, not fs/N_fft. In ordinary use (fm in the tens of Hz to
     several kHz range) N_fft stays well under this cap and the fm/8
     resolution target above is met exactly. Only extreme combinations
     (very high fc together with very low fm) hit this cap and get a
     slightly coarser spectrum than advertised — a deliberate
     performance/accuracy trade-off, not incorrect math. */
  const maxOps  = 12_000_000;
  const nEff    = Math.max(1, Math.min(n, Math.floor(maxOps / NPTS))); /* samples to use */

  /* Hann window — only over nEff samples */
  const win = new Float32Array(nEff);
  for (let j = 0; j < nEff; j++)
    win[j] = sig[j] * (nEff > 1 ? (0.5 - 0.5 * Math.cos(PI2 * j / (nEff - 1))) : 1);

  /* Zoom-DFT */
  const ys = new Float32Array(NPTS);
  for (let k = 0; k < NPTS; k++) {
    const f  = fLo + (k / (NPTS - 1)) * fSpan;
    const fn = f / fs;
    let re = 0, im = 0;
    for (let j = 0; j < nEff; j++) {
      const a = PI2 * fn * j;
      re += win[j] * Math.cos(a);
      im -= win[j] * Math.sin(a);
    }
    ys[k] = Math.sqrt(re * re + im * im) / nEff;
  }

  const maxM    = aMax(ys) || 1;
  const dB_floor = -40;
  const pad_b = 14, pad_t = 6;
  const plotH = H - pad_b - pad_t;
  const stemW = Math.max(1.0, (W / NPTS) * 0.9);

  for (let k = 0; k < NPTS; k++) {
    const dB   = 20 * Math.log10(Math.max((isFinite(ys[k]) ? ys[k] : 0) / (isFinite(maxM) && maxM > 0 ? maxM : 1), 1e-5));
    const norm = Math.max(0, (dB - dB_floor) / (-dB_floor));
    const bH   = isFinite(norm) ? norm * plotH : 0;
    const px   = (k / (NPTS - 1)) * (W - 4) + 2;
    if (!isFinite(bH) || bH < 0.5) continue;

    const g = ctx.createLinearGradient(px, H - pad_b - bH, px, H - pad_b);
    g.addColorStop(0, color);
    g.addColorStop(1, color + '22');
    ctx.fillStyle = g;
    ctx.fillRect(px - stemW / 2, H - pad_b - bH, stemW, bH);

    if (norm > 0.5) {
      ctx.shadowColor = color; ctx.shadowBlur = 8;
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(px, H - pad_b - bH, 2.2, 0, PI2); ctx.fill();
      ctx.shadowBlur = 0;
    }
  }

  /* Axis labels */
  ctx.fillStyle = '#5a7a96'; ctx.font = '7px JetBrains Mono,monospace'; ctx.textAlign = 'center';
  const fmtF = f => f >= 1e6 ? (f/1e6).toFixed(3)+'M' : f >= 1000 ? (f/1000).toFixed(2)+'k' : f.toFixed(0);
  [[0, fLo], [Math.floor(NPTS/2), (fLo+fHi)/2], [NPTS-1, fHi]].forEach(([idx, f]) => {
    const px = (idx / (NPTS - 1)) * (W - 4) + 2;
    ctx.fillText(fmtF(f), px, H - 1);
  });

  /* fc dashed marker */
  const fcPx = ((fc - fLo) / fSpan) * (W - 4) + 2;
  if (fcPx > 4 && fcPx < W - 4) {
    ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.lineWidth = 0.8;
    ctx.setLineDash([2, 3]);
    ctx.beginPath(); ctx.moveTo(fcPx, pad_t); ctx.lineTo(fcPx, H - pad_b); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(255,255,255,0.5)'; ctx.font = 'bold 7px JetBrains Mono,monospace';
    ctx.fillText('fc', fcPx, pad_t + 7);
  }
}

/* ── SNR Bar Chart ── */
function drawSNRChart(id, snr_am, snr_fm, snr_pm, snr_dsb, snr_ssb) {
  const cvs = $(id); if (!cvs) return;
  const { ctx, W, H } = setupCanvas(cvs);
  ctx.fillStyle = '#070b10'; ctx.fillRect(0, 0, W, H);

  const bars = [
    { l:'AM', v: isFinite(snr_am) ? snr_am : 0, c:'#ff5555' },
    { l:'FM', v: isFinite(snr_fm) ? snr_fm : 0, c:'#00ee88' },
    { l:'PM', v: isFinite(snr_pm) ? snr_pm : 0, c:'#cc77ff' },
  ];
  if (snr_dsb != null) bars.push({ l:'DSB', v: isFinite(snr_dsb) ? snr_dsb : 0, c:'#ff9d5c' });
  if (snr_ssb != null) bars.push({ l:'SSB', v: isFinite(snr_ssb) ? snr_ssb : 0, c:'#4de6c8' });

  const pL=48, pB=22, pT=12;
  const plotW = W-pL-8, plotH = H-pB-pT;

  /* maxVal: correct loop-based max, ceil to nearest 5 */
  let maxVal = 10;
  for (let i=0; i<bars.length; i++) if (bars[i].v > maxVal) maxVal = bars[i].v;
  maxVal = Math.ceil(maxVal / 5) * 5;

  /* Y-axis grid */
  ctx.font = '8px JetBrains Mono,monospace'; ctx.textAlign = 'right';
  for (let i=0; i<=4; i++) {
    const y = pT + plotH - (i/4)*plotH;
    ctx.strokeStyle = i===0 ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.05)';
    ctx.lineWidth = 0.5;
    ctx.beginPath(); ctx.moveTo(pL,y); ctx.lineTo(pL+plotW,y); ctx.stroke();
    ctx.fillStyle = '#5a7a96';
    ctx.fillText(((i/4)*maxVal).toFixed(0), pL-4, y+3);
  }
  ctx.fillStyle = '#5a7a96'; ctx.textAlign = 'center';
  ctx.fillText('Output SNR (dB)', pL+plotW/2, H-2);

  /* Bars */
  const bW = plotW / bars.length;
  bars.forEach((bar, i) => {
    const ratio = maxVal > 0 ? Math.max(bar.v, 0) / maxVal : 0;
    const bHraw = bar.v > 0 ? Math.max(ratio * plotH, 4) : 0;
    const bH    = isFinite(bHraw) ? bHraw : 0;
    const bX    = pL + i*bW + bW*0.12;
    const bWd   = bW * 0.76;
    const bY    = pT + plotH - bH;

    if (bH > 0) {
      const g = ctx.createLinearGradient(bX, bY, bX, bY+bH);
      g.addColorStop(0, bar.c);
      g.addColorStop(1, bar.c + '33');
      ctx.fillStyle = g;
      ctx.fillRect(bX, bY, bWd, bH);
      /* bright top edge */
      ctx.fillStyle = bar.c;
      ctx.fillRect(bX, bY, bWd, 2);
    }

    /* value label */
    ctx.fillStyle = bar.c;
    ctx.font = 'bold 9px JetBrains Mono,monospace'; ctx.textAlign = 'center';
    ctx.fillText(bar.v.toFixed(1)+' dB', bX+bWd/2, bH > 0 ? bY-4 : pT+plotH-4);

    /* name label */
    ctx.fillStyle = '#8aacbe'; ctx.font = '9px JetBrains Mono,monospace';
    ctx.fillText(bar.l, bX+bWd/2, pT+plotH+14);
  });
}

/* ── "Equivalent BER" helpers ──
   IMPORTANT: BER (Bit Error Rate) is strictly a *digital* transmission
   metric. Analog AM/FM/PM voice signals don't have a real BER — there
   are no bits to get wrong. What we compute here is an ILLUSTRATIVE
   analogy: take each scheme's well-known analog SNR-improvement factor
   (the same factors used for output-SNR formulas in Haykin/Carlson),
   plug it into the standard coherent-BPSK error-probability shape
   Q(√(2·SNR_eff)), and use the resulting curve purely to *compare*
   how "noise-resistant" AM vs FM vs PM are relative to each other.
   It is NOT a rigorously defined theoretical BER for analog systems —
   treat/label it as an equivalent/illustrative BER, not a textbook one.

   SNR-improvement factors used (these parts ARE standard textbook
   results):
     AM  (envelope detector): mu²/(2+mu²)      [Haykin]
     FM  (discriminator)    : 3·β²·(β+1)        [Carlson/Haykin]
     PM  (coherent)         : βp²               [Carlson/Haykin] */
function erfc(x) {
  const t = 1/(1+0.3275911*Math.abs(x));
  return t*(0.254829592+t*(-0.284496736+t*(1.421413741+t*(-1.453152027+t*1.061405429))))*Math.exp(-x*x);
}
function Q(x) { return 0.5*erfc(x/Math.SQRT2); }
function BER_AM(snrdB,mu){ const s=Math.pow(10,snrdB/10),m=mu*mu; return Q(Math.sqrt(2*m/(2+m)*s)); }
function BER_FM(snrdB,b) { const s=Math.pow(10,snrdB/10); return Q(Math.sqrt(3*b*b*(b+1)*s)); }
function BER_PM(snrdB,bp){ const s=Math.pow(10,snrdB/10); return Q(Math.sqrt(2*bp*bp*s)); }

/* ── BER Chart ── */
function drawBERChart(id, snr_am, snr_fm, snr_pm, mu, bFM, bPM) {
  const cvs = $(id); if (!cvs) return;
  const { ctx, W, H } = setupCanvas(cvs);
  ctx.fillStyle = '#070b10'; ctx.fillRect(0, 0, W, H);

  const pL=40, pB=20, pT=8;
  const plotW=W-pL-8, plotH=H-pB-pT, snrMax=25;

  ctx.lineWidth=0.5; ctx.font='7px JetBrains Mono,monospace';
  [-1,-2,-3,-4,-5].forEach(lv => {
    const y = pT + plotH*(1-(lv+6)/6);
    if (y<pT||y>pT+plotH) return;
    ctx.strokeStyle='rgba(255,255,255,0.045)';
    ctx.beginPath(); ctx.moveTo(pL,y); ctx.lineTo(pL+plotW,y); ctx.stroke();
    ctx.fillStyle='#5a7a96'; ctx.textAlign='right';
    ctx.fillText('10^'+lv, pL-2, y+3);
  });
  ctx.fillStyle='#5a7a96'; ctx.textAlign='center';
  ctx.fillText('SNR (dB)', pL+plotW/2, H-2);
  for (let s=0; s<=snrMax; s+=5) ctx.fillText(s, pL+(s/snrMax)*plotW, pT+plotH+12);

  [
    { fn: s=>BER_AM(s,mu),  c:'#ff5555', l:'AM', snr:snr_am },
    { fn: s=>BER_FM(s,bFM), c:'#00ee88', l:'FM', snr:snr_fm },
    { fn: s=>BER_PM(s,bPM), c:'#cc77ff', l:'PM', snr:snr_pm },
  ].forEach(({fn,c,l,snr}) => {
    ctx.strokeStyle=c; ctx.lineWidth=1.4; ctx.shadowColor=c; ctx.shadowBlur=3;
    ctx.beginPath(); let first=true;
    for (let k=0; k<=80; k++) {
      const s=(k/80)*snrMax, b=fn(s);
      if (b<=0||!isFinite(b)){first=true;continue;}
      const lb=Math.log10(b);
      if (lb<-6||lb>0){first=true;continue;}
      const px=pL+(s/snrMax)*plotW, py=pT+plotH*(1-(lb+6)/6);
      first?(ctx.moveTo(px,py),first=false):ctx.lineTo(px,py);
    }
    ctx.stroke(); ctx.shadowBlur=0;
    /* operating point dot */
    const sv = isFinite(snr) ? Math.max(0,Math.min(snrMax,snr)) : 15;
    const bv = fn(sv);
    if (bv>0&&isFinite(bv)) {
      const lb=Math.log10(Math.max(bv,1e-7));
      if (lb>=-6&&lb<=0) {
        const px=pL+(sv/snrMax)*plotW, py=pT+plotH*(1-(lb+6)/6);
        ctx.fillStyle=c; ctx.strokeStyle='#070b10'; ctx.lineWidth=2;
        ctx.beginPath(); ctx.arc(px,py,4,0,PI2); ctx.fill(); ctx.stroke();
      }
    }
    /* curve label */
    const b22=fn(22);
    if (b22>0&&isFinite(b22)&&Math.log10(b22)>-6) {
      const lb=Math.log10(b22);
      const px=pL+(22/snrMax)*plotW, py=pT+plotH*(1-(lb+6)/6);
      ctx.fillStyle=c; ctx.font='bold 8px JetBrains Mono,monospace'; ctx.textAlign='left';
      ctx.fillText(l, Math.min(px+2,pL+plotW-14), Math.max(py-2,pT+10));
    }
  });
}

/* ── O(n) running-sum LPF ── */
function lpfRun(src, win) {
  const n=src.length, dst=new Float32Array(n);
  let s=0, c=0;
  for (let j=0; j<Math.min(win,n); j++) { s+=src[j]; c++; }
  for (let i=0; i<n; i++) {
    if (i+win<n) { s+=src[i+win]; c++; }
    dst[i] = s/c;
    if (i-win>=0) { s-=src[i-win]; c--; }
  }
  return dst;
}

/* ════ EXTRA NOISE SOURCES (additive, on top of the base AWGN σ² control) ════
   Each generator returns a Float32Array of length n with ~zero mean and
   an RMS level set by `power`. All draw from the seeded rngNext()/randn()
   used everywhere else in the sim, so results stay reproducible for a
   given parameter set (same seedStr → same noise, every RUN). ── */

/* Thermal noise: physically this IS just AWGN (Johnson–Nyquist noise) —
   same distribution as the base σ² control, just exposed as its own
   independently toggle-able/scalable contribution. */
function genThermalNoise(n, power) {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = power * randn();
  return out;
}

/* High-frequency noise: white noise emphasised at high frequencies.
   First-differencing a white sequence scales each frequency component
   by ~2sin(pi f/fs) — a rising (high-pass) response — giving a cheap,
   audibly/visibly "hissier" noise than flat white noise. Re-normalised
   to the requested RMS since differencing changes total power. */
function genHFNoise(n, power) {
  const raw = new Float32Array(n);
  for (let i = 0; i < n; i++) raw[i] = randn();
  const out = new Float32Array(n);
  out[0] = raw[0];
  for (let i = 1; i < n; i++) out[i] = raw[i] - raw[i - 1];
  let rms = 0; for (let i = 0; i < n; i++) rms += out[i] * out[i];
  rms = Math.sqrt(rms / n) || 1e-9;
  const scale = power / rms;
  for (let i = 0; i < n; i++) out[i] *= scale;
  return out;
}

/* Flicker (1/f, "pink") noise: Paul Kellet's economy IIR pink-noise
   filter — a standard, cheap approximation used widely in audio/DSP
   work. Gives a spectrum that falls off toward high frequencies
   (power ~ 1/f), matching the low-frequency-heavy "flickering"
   character of real flicker/1-f noise in semiconductors. */
function genFlickerNoise(n, power) {
  const out = new Float32Array(n);
  let b0=0,b1=0,b2=0,b3=0,b4=0,b5=0,b6=0;
  for (let i = 0; i < n; i++) {
    const white = randn();
    b0 = 0.99886*b0 + white*0.0555179;
    b1 = 0.99332*b1 + white*0.0750759;
    b2 = 0.96900*b2 + white*0.1538520;
    b3 = 0.86650*b3 + white*0.3104856;
    b4 = 0.55000*b4 + white*0.5329522;
    b5 = -0.7616*b5 - white*0.0168980;
    out[i] = b0+b1+b2+b3+b4+b5+b6+white*0.5362;
    b6 = white*0.115926;
  }
  let rms = 0; for (let i = 0; i < n; i++) rms += out[i] * out[i];
  rms = Math.sqrt(rms / n) || 1e-9;
  const scale = power / rms;
  for (let i = 0; i < n; i++) out[i] *= scale;
  return out;
}

/* Shot noise: random current-pulse process (Poisson-arrival impulses —
   Schottky's-formula territory), modelled as a Poisson impulse train
   with random-sign, random-magnitude spikes. `power` scales spike
   amplitude. Simplified teaching model, not a literal device-physics
   derivation.

   BUG FIX: the arrival rate used to be a fixed 300 impulses/second,
   converted to a per-sample probability as 300/fs. But fs here is
   12× the carrier — tens of kHz to tens of MHz — and the plotted window
   is only a few cycles of the message, i.e. microseconds to a few
   milliseconds long. At the default settings that worked out to under
   one impulse per window: the preview showed two or three lonely
   spikes, the number of them changed every time fs changed, and mixing
   the source into the modulated signals often added literally nothing.
   Specifying the density per sample instead makes the character of the
   noise visible and consistent at any fs — which is the whole point of
   a source you toggle on to see what it does. The trade-off is that the
   impulse rate is now tied to the sample rate rather than to absolute
   time; for a discrete-time model of a broadband process that is the
   more useful of the two, but it is a modelling choice, not physics. */
const SHOT_DENSITY = 0.03;      /* impulses per sample (~3 per 100) */
function genShotNoise(n, fs, power) {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (rngNext() < SHOT_DENSITY) {
      const sign = rngNext() < 0.5 ? -1 : 1;
      out[i] = sign * power * (0.5 + rngNext());
    }
  }
  return out;
}

/* Partition noise: excess noise from randomly-split current paths in
   multi-electrode devices. Approximated here as a slower random-
   telegraph-like process (held random levels that jump at random
   intervals) — visually/statistically distinct from shot noise's sharp
   spikes. Like shot noise above, this is a teaching-level approximation,
   not an exact device-physics model, and its jump rate is specified per
   sample for the same visibility reason (it used to be 40 jumps/second,
   which across a 6 ms preview window meant the level usually never
   changed at all — hence the single flat step). */
const PARTITION_DENSITY = 0.012; /* level jumps per sample (~1 per 85) */
function genPartitionNoise(n, fs, power) {
  const out = new Float32Array(n);
  let level = 0;
  for (let i = 0; i < n; i++) {
    if (rngNext() < PARTITION_DENSITY) level = (rngNext() < 0.5 ? -1 : 1) * power * (0.4 + 0.6 * rngNext());
    out[i] = level;
  }
  return out;
}

/* ── Read the 5 extra-noise toggle/power controls from the DOM.
   Missing elements default to off/0 so this is safe to call even if
   the controls aren't present. ── */
function readExtraNoiseCfg() {
  const on  = id => { const el = $(id); return !!(el && el.checked); };
  return {
    thermalOn:   on('noiseThermalOn'),   thermalPow:   numOr('noiseThermalPow', 0.03),
    hfOn:        on('noiseHFOn'),        hfPow:        numOr('noiseHFPow', 0.03),
    flickerOn:   on('noiseFlickerOn'),   flickerPow:   numOr('noiseFlickerPow', 0.03),
    shotOn:      on('noiseShotOn'),      shotPow:      numOr('noiseShotPow', 0.15),
    partitionOn: on('noisePartitionOn'), partitionPow: numOr('noisePartitionPow', 0.08),
  };
}

/* ── Build the combined extra-noise array (length n) from whichever of
   the 5 sources are toggled on. fs needed for the rate-based ones. ── */
function buildExtraNoise(n, fs, cfg) {
  const out = new Float32Array(n);
  if (cfg.thermalOn)   { const a = genThermalNoise(n, cfg.thermalPow);      for (let i=0;i<n;i++) out[i]+=a[i]; }
  if (cfg.hfOn)        { const a = genHFNoise(n, cfg.hfPow);                for (let i=0;i<n;i++) out[i]+=a[i]; }
  if (cfg.flickerOn)   { const a = genFlickerNoise(n, cfg.flickerPow);      for (let i=0;i<n;i++) out[i]+=a[i]; }
  if (cfg.shotOn)      { const a = genShotNoise(n, fs, cfg.shotPow);        for (let i=0;i<n;i++) out[i]+=a[i]; }
  if (cfg.partitionOn) { const a = genPartitionNoise(n, fs, cfg.partitionPow); for (let i=0;i<n;i++) out[i]+=a[i]; }
  return out;
}

/* ── Preview plots: show each of the 5 extra noise types on its own
   canvas at its currently-set power, regardless of whether its toggle
   is on — so the person can see the character/shape before enabling
   it in the actual modulated signals. Fixed preview length, real fs
   passed in so shot/partition rates look correct at the current
   sampling rate. ── */
function drawNoisePreviews(fs, cfg) {
  const nPrev = 900;
  /* BUG FIX: `cfg.xPow || default` re-introduced the exact falsy-zero bug
     numOr() was written to avoid (see top of file) — cfg.xPow already
     went through numOr('...', default) inside readExtraNoiseCfg(), so it
     is never NaN/undefined; but if the user explicitly typed 0 into a
     power field, `0 || 0.03` silently swapped it back to 0.03, making the
     live preview show noise at a power the user had deliberately zeroed
     out. cfg already carries the correct resolved value, so use it
     directly with no extra fallback. */
  const th = genThermalNoise(nPrev, cfg.thermalPow);
  const hf = genHFNoise(nPrev, cfg.hfPow);
  const fl = genFlickerNoise(nPrev, cfg.flickerPow);
  const sh = genShotNoise(nPrev, fs, cfg.shotPow);
  const pa = genPartitionNoise(nPrev, fs, cfg.partitionPow);
  drawWave('c_noise_thermal',   Array.from(th), '#ff8866', 'raw');
  drawWave('c_noise_hf',        Array.from(hf), '#ffd24d', 'raw');
  drawWave('c_noise_flicker',   Array.from(fl), '#cc77ff', 'raw');
  drawWave('c_noise_shot',      Array.from(sh), '#ff4d6d', 'raw');
  drawWave('c_noise_partition', Array.from(pa), '#4de6c8', 'raw');
}

/* ── Per-source metadata: canvas id, generator fn, power-field id/default,
   colour, and whether the generator needs `fs` (rate-based sources do). ── */
const NOISE_SOURCES = [
  { key:'thermal',   powId:'noiseThermalPow',   defPow:0.03, canvas:'c_noise_thermal',   gen:genThermalNoise,   color:'#ff8866', needsFs:false },
  { key:'hf',         powId:'noiseHFPow',         defPow:0.03, canvas:'c_noise_hf',         gen:genHFNoise,         color:'#ffd24d', needsFs:false },
  { key:'flicker',    powId:'noiseFlickerPow',    defPow:0.03, canvas:'c_noise_flicker',    gen:genFlickerNoise,    color:'#cc77ff', needsFs:false },
  { key:'shot',       powId:'noiseShotPow',       defPow:0.15, canvas:'c_noise_shot',       gen:genShotNoise,       color:'#ff4d6d', needsFs:true  },
  { key:'partition',  powId:'noisePartitionPow',  defPow:0.08, canvas:'c_noise_partition',  gen:genPartitionNoise,  color:'#4de6c8', needsFs:true  },
];

/* ── BUG FIX: previously every noise-preview slider (Thermal, HF, Flicker,
   Shot, Partition) called the same updateNoisePreviews(), which redrew
   ALL FIVE preview canvases together by drawing all five generators back
   to back off one shared, still-advancing rngNext() stream. Because that
   stream keeps moving forward every time ANY slider fires, touching just
   one source's power silently reshuffled the random draws consumed by
   the OTHER four generators too — so all five preview waveforms visibly
   changed shape even though only one control was touched.
   Fix: give each source its own private, deterministic seed derived only
   from its own key + current power (hashSeed → mulberry32), swap it in
   for just that one generator call, then restore the shared rngNext
   afterwards. Now a source's preview shape depends ONLY on that source's
   own power — moving the Thermal slider redraws only the Thermal canvas,
   with everything else untouched, and re-entering the same power always
   reproduces the exact same shape (bonus: previews are now stable/
   reproducible per source instead of drifting on every interaction). ── */
function updateSingleNoisePreview(key) {
  const s = NOISE_SOURCES.find(x => x.key === key);
  if (!s) return;
  const pow = numOr(s.powId, s.defPow);
  const fs  = (lastCtx && lastCtx.fs) ? lastCtx.fs : 400000;
  const nPrev = 900;

  const savedRng = rngNext;
  rngNext = mulberry32(hashSeed('preview:' + key + ':' + pow));
  const data = s.needsFs ? s.gen(nPrev, fs, pow) : s.gen(nPrev, pow);
  rngNext = savedRng;

  drawWave(s.canvas, Array.from(data), s.color, 'raw');
}

/* ── Live preview update: reads the current toggle/power values and
   redraws only the 5 noise-preview canvases, WITHOUT running the full
   simulation — so the preview shape changes instantly as sliders move,
   while the actual AM/FM/PM/DSB-SC/SSB-SC plots stay untouched until
   the person presses RUN SIMULATION. Falls back to a sensible fs if
   runSim() hasn't executed yet (e.g. page just loaded).
   Kept for full-batch redraws (e.g. Reset Defaults); per-slider updates
   now go through updateSingleNoisePreview() above instead. ── */
function updateNoisePreviews() {
  const fs = (lastCtx && lastCtx.fs) ? lastCtx.fs : 400000;
  drawNoisePreviews(fs, readExtraNoiseCfg());
}

/* ── User Manual modal ── */
function openManual() {
  const el = $('manualOverlay');
  if (el) el.classList.add('open');
}
function closeManual() {
  const el = $('manualOverlay');
  if (el) el.classList.remove('open');
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeManual();
});
document.addEventListener('click', (e) => {
  if (e.target && e.target.id === 'manualOverlay') closeManual();
});

/* ── AM Demodulation: envelope detector ── */
function demodAM(sig, mu, fc, fs) {
  const n=sig.length;
  const rect=new Float32Array(n);
  for (let i=0; i<n; i++) rect[i]=Math.abs(sig[i]);
  /* LPF window: must pass message (fm) but kill carrier (fc).
     Use ~1 carrier period width = fs/fc samples.
     Cascaded twice: a single boxcar pass only attenuates ~13 dB between
     nulls (slow sinc rolloff), which leaves visible carrier ripple on
     the recovered envelope. Two passes square the response for a much
     cleaner result at negligible extra cost. */
  const lpWin = Math.max(2, Math.round(fs / fc));
  const lp1 = lpfRun(rect, lpWin);
  const lp  = lpfRun(lp1, lpWin);
  const dc = aMeanFinite(lp);
  const out=new Float32Array(n);
  const sc=Math.max(mu,0.01);
  for (let i=0; i<n; i++) out[i]=(lp[i]-dc)/sc;
  return out;
}

/* ── FM Demodulation: 3-point cross-product discriminator + 2-stage LPF ── */
function demodFM(sig, fc, fs, fm) {
  const n   = sig.length;
  const dt  = 1 / fs;

  /* ── Hilbert-like FM demod via analytic signal (I/Q method) ──
     Multiply by cos and sin reference, then LPF to get I and Q.
     Instantaneous freq = (I·dQ/dt − Q·dI/dt) / (I²+Q²)
     This is far more stable than 3-point cross-product alone. */

  /* LPF window sized to pass message, block carrier */
  const lpWin = Math.max(3, Math.round(fs / (fc * 2)));

  const refI = new Float32Array(n);
  const refQ = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    refI[i] = sig[i] *  2 * Math.cos(PI2 * fc * i * dt);
    refQ[i] = sig[i] * -2 * Math.sin(PI2 * fc * i * dt);
  }

  /* BUG FIX: a single boxcar pass only attenuates the 2fc image ~13 dB
     (slow sinc rolloff) — same issue documented in demodAM/demodPM/
     demodDSBSC/demodSSBSC, all of which cascade the LPF twice. This
     function was the one place that filtered I/Q only once, and because
     instantaneous frequency is computed from dI/dt & dQ/dt just below,
     that leftover 2fc ripple gets multiplied by frequency in the
     derivative and blows up into visible high-frequency noise on the
     recovered FM waveform — exactly the jagged look in the
     "FM Demodulated" plot. Cascading here (like the other four demod
     functions) fixes it. */
  const I = lpfRun(lpfRun(refI, lpWin), lpWin);
  const Q = lpfRun(lpfRun(refQ, lpWin), lpWin);

  /* instantaneous frequency from I/Q */
  const ifreq = new Float32Array(n);
  for (let i = 1; i < n - 1; i++) {
    const dI = (I[i+1] - I[i-1]) / (2 * dt);
    const dQ = (Q[i+1] - Q[i-1]) / (2 * dt);
    const env2 = I[i]*I[i] + Q[i]*Q[i];
    ifreq[i] = env2 > 1e-10 ? (I[i]*dQ - Q[i]*dI) / (PI2 * env2) : 0;
  }
  ifreq[0] = ifreq[1]; ifreq[n-1] = ifreq[n-2];

  /* final LPF: pass only message band.
     BUG FIX: in voice mode, `fm` no longer means "message frequency" —
     it's repurposed as the display "Window Length (3/fm)" control. Using
     it directly as the audio cutoff here made the recovered voice's
     clarity depend on that unrelated window-length slider (muffled when
     fm was lowered for a longer window, hissy/noisy when fm was raised
     for a shorter one). Use a fixed, sensible voice-bandwidth cutoff
     (standard ~3.4 kHz telephone bandwidth, capped below fc/4 as a
     safety margin for unusually low carrier frequencies) instead, and
     only fall back to the old fm-based cutoff for the synthetic-tone
     mode where fm genuinely is the message frequency. */
  const msgBW  = (voiceMode && micReady) ? Math.min(3400, fc / 4) : fm;
  const msgWin = Math.max(2, Math.round(fs / (msgBW * 6)));
  const lp = lpfRun(ifreq, msgWin);

  /* DC remove + normalise */
  const dc = aMeanFinite(lp);
  const mx = aAbsMax(lp);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = (lp[i] - dc) / mx;
  return out;
}

/* ── PM Demodulation: coherent I/Q phase detection ──
   Mixing down with both a cosine and sine reference gives
     I(t) ≈ Ac·cos(kp·m(t))   Q(t) ≈ Ac·sin(kp·m(t))
   so atan2(Q, I) recovers kp·m(t) directly and unambiguously as long
   as |kp·m(t)| < π. This replaces an earlier arcsin-only approach,
   which only stayed accurate up to kp < π/2 — its derivative blows up
   as the argument nears ±1, which visibly distorted/sharpened the
   recovered wave's peaks even at the tool's own default kp = 1.5 rad
   (just under π/2 ≈ 1.5708). atan2 has no such singularity and doubles
   the usable range. */
function demodPM(sig, fc, kp, fs, fm) {
  const n=sig.length, dt=1/fs;
  const refI=new Float32Array(n), refQ=new Float32Array(n);
  for (let i=0; i<n; i++) {
    const wt = PI2*fc*i*dt;
    refI[i] = sig[i]*2*Math.cos(wt);
    refQ[i] = sig[i]*2*Math.sin(wt);
  }
  /* Window sized to null at 2fc (kills the upconverted image), cascaded
     twice so nearby sideband energy is well attenuated too. */
  const lpWin = Math.max(2, Math.round(fs / (fc * 2)));
  const I = lpfRun(lpfRun(refI, lpWin), lpWin);
  const Q = lpfRun(lpfRun(refQ, lpWin), lpWin);
  const out=new Float32Array(n);
  for (let i=0; i<n; i++) out[i] = Math.atan2(-Q[i], I[i]) / Math.max(kp,0.01);
  const dc = aMeanFinite(out);
  const tmp=new Float32Array(n);
  for (let i=0;i<n;i++) tmp[i]=out[i]-dc;
  const mx=aAbsMax(tmp);
  const fin=new Float32Array(n);
  for (let i=0;i<n;i++) fin[i]=tmp[i]/mx;
  return fin;
}

/* ── DSB-SC Demodulation: coherent (synchronous) detection ──
   Multiply by local oscillator 2·cos(wc t), then LPF removes the
   2wc component leaving Ac·m(t). Requires a phase-locked local
   carrier — that phase-sync requirement is the whole practical
   cost of suppressed-carrier systems (unlike plain AM). */
function demodDSBSC(sig, fc, fs, fm) {
  const n=sig.length, dt=1/fs;
  const mixed=new Float32Array(n);
  for (let i=0;i<n;i++) mixed[i]=sig[i]*2*Math.cos(PI2*fc*i*dt);
  const lpWin=Math.max(2, Math.round(fs/(fc*2)));
  const lp1=lpfRun(mixed, lpWin);
  const lp=lpfRun(lp1, lpWin);
  const dc = aMeanFinite(lp);
  const mx=aAbsMax(lp);
  const out=new Float32Array(n);
  for (let i=0;i<n;i++) out[i]=(lp[i]-dc)/mx;
  return out;
}

/* ── SSB-SC Demodulation: coherent detection ──
   Same local-oscillator multiply-and-LPF trick recovers m(t)
   from a single sideband directly — no envelope or phase tricks
   needed once the receiver's carrier reference is phase-locked. */
function demodSSBSC(sig, fc, fs, fm) {
  const n=sig.length, dt=1/fs;
  const mixed=new Float32Array(n);
  for (let i=0;i<n;i++) mixed[i]=sig[i]*2*Math.cos(PI2*fc*i*dt);
  const lpWin=Math.max(2, Math.round(fs/(fc*2)));
  const lp1=lpfRun(mixed, lpWin);
  const lp=lpfRun(lp1, lpWin);
  const dc = aMeanFinite(lp);
  const mx=aAbsMax(lp);
  const out=new Float32Array(n);
  for (let i=0;i<n;i++) out[i]=(lp[i]-dc)/mx;
  return out;
}


function calcSNR(ref, sig) {
  const n = Math.min(ref.length, sig.length);
  let sp = 0;
  for (let i = 0; i < n; i++) sp += ref[i] * ref[i];
  sp /= n;
  if (sp < 1e-14) return 0;

  /* find best alignment lag — LPF introduces group delay so demod is shifted */
  const maxLag = Math.min(Math.floor(n * 0.25), 300);
  let bestLag = 0, bestCorr = -Infinity;
  for (let lag = 0; lag <= maxLag; lag++) {
    let corr = 0;
    const len = n - lag;
    for (let i = 0; i < len; i++) corr += ref[i] * sig[i + lag];
    if (corr > bestCorr) { bestCorr = corr; bestLag = lag; }
  }

  /* compute SNR at best lag */
  const len = n - bestLag;
  let num = 0, den = 0;
  for (let i = 0; i < len; i++) {
    num += ref[i] * sig[i + bestLag];
    den += sig[i + bestLag] * sig[i + bestLag];
  }
  if (den < 1e-14) return 0;
  const sc = num / den;
  let ep = 0;
  for (let i = 0; i < len; i++) {
    const e = ref[i] - sc * sig[i + bestLag];
    ep += e * e;
  }
  ep /= len;
  return ep < 1e-14 ? Infinity : 10 * Math.log10(sp / ep);
}

/* ════ LIVE VOICE INPUT (mic → message signal m(t)) ════
   When enabled, m(t) is no longer a synthetic tone — it's the user's
   live microphone audio. Everything downstream (AM/FM/PM/DSB/SSB build,
   demod, spectra, SNR) consumes whatever getMessageArray() returns, so
   no other math needs to know the difference.

   fm's role in voice mode becomes "display window length" (3/fm sec,
   same as before) instead of a tone frequency. Am's role becomes the
   peak output amplitude (V) the captured voice is normalised to. */
let voiceMode   = false;
let micReady    = false;
let audioCtx    = null;
let micStream   = null;
let micSource   = null;
let micProcessor= null;
let micRing     = null;   /* circular buffer of raw mic samples */
let micRingLen  = 0;
let micPeakEver = 0;      /* running peak-abs of the CURRENT take (reset each new 5s take).
                              Used to normalise every window pulled from this take by the
                              SAME scale factor — previously each call re-scanned just its own
                              extracted slice for its own max, so the main simulation array and
                              the separately-sized FFT array (different N/dt, see runSim) could
                              end up scaled slightly differently even though they're supposed to
                              represent the same voice. */
let micWritePos = 0;
let fsMic       = 48000;
let micLevelRAF = null;

/* ── 5-second capture / freeze state ──
   'recording' = still filling the 5s window, wave is live/scrolling
   'frozen'    = 5s window captured, wave is a fixed static snapshot
   'idle'      = voice mode is off */
let voiceCaptureState    = 'idle';
let voiceCaptureDuration = 5;      /* seconds captured per take */
let voiceRecordStartTime = 0;      /* performance.now() ms when this take started */
let frozenVoiceRing      = null;   /* Float32Array — the frozen 5s snapshot */
let frozenFsMic          = 48000;  /* sample rate the frozen snapshot was captured at */
let frozenVoicePeak      = 0;      /* peak-abs of this take, locked in at freeze time (see micPeakEver) */
let voiceCountdownTimer  = null;
let voiceCaptureVersion  = 0;      /* bumped every time a NEW frozen take (mic or uploaded file)
                                       becomes available, so the full-length Listen audio (see
                                       buildFullVoiceSchemeAudio) knows when to recompute vs reuse
                                       its cache. */

async function enableVoice() {
  const vs = $('voiceStatus');
  vs.style.display = 'block';
  try {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('getUserMedia unsupported (needs HTTPS or localhost)');
    }
    /* Raw audio, not browser-processed: this is a signal-processing demo,
       so the "message" fed into the modulator should be the actual mic
       waveform, not something the browser has already run its own
       echo-cancellation / noise-suppression / auto-gain DSP on top of. */
    micStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
    });
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    /* Chrome/Safari hand back a suspended context unless it was created
       inside a user gesture; the checkbox click qualifies, but a context
       that has been suspended by a previous teardown will not restart on
       its own and onaudioprocess then never fires (silent mic, flat
       level meter, empty capture). Resuming explicitly is harmless when
       the context is already running. */
    if (audioCtx.state === 'suspended') { try { await audioCtx.resume(); } catch (e) { /* ignore */ } }
    fsMic = audioCtx.sampleRate;
    /* Ring buffer must hold at least a full capture window (voiceCaptureDuration)
       plus margin, or freezeVoiceCapture() would wrap around and read
       corrupted/duplicated samples instead of the actual last 5s. */
    micRingLen = Math.round(fsMic * (voiceCaptureDuration + 1));
    micRing = new Float32Array(micRingLen);
    micWritePos = 0;
    micPeakEver = 0;

    micSource = audioCtx.createMediaStreamSource(micStream);
    /* ScriptProcessorNode is deprecated but universally supported and
       simple — good enough for this teaching-tool use case. */
    micProcessor = audioCtx.createScriptProcessor(2048, 1, 1);
    micProcessor.onaudioprocess = (e) => {
      const inp = e.inputBuffer.getChannelData(0);
      for (let i = 0; i < inp.length; i++) {
        micRing[micWritePos] = inp[i];
        micWritePos = (micWritePos + 1) % micRingLen;
        const a = Math.abs(inp[i]);
        if (a > micPeakEver) micPeakEver = a;
      }
    };
    /* Route through a silent gain so the processor keeps firing
       without echoing the mic back out of the speakers. */
    const silent = audioCtx.createGain();
    silent.gain.value = 0;
    micSource.connect(micProcessor);
    micProcessor.connect(silent);
    silent.connect(audioCtx.destination);

    micReady  = true;
    voiceMode = true;
    $('lbl_fm').innerHTML = 'Window Length (3/fm) <span class="auto-tag">voice mode</span>';
    $('lbl_Am').innerHTML = 'Voice Output Amplitude (V)';
    vs.className = 'status';
    vs.innerHTML = '<span class="live-dot"></span>🎙️ Mic live — recording…';
    $('micLevelWrap').style.display = 'block';
    startMicLevelMeter();

    /* Begin a fresh 5-second take: wave scrolls live while recording,
       then freezes into a stable snapshot once the 5s window fills. */
    frozenVoiceRing   = null;
    voiceCaptureState = 'recording';
    voiceRecordStartTime = performance.now();
    const btn = $('btnVoiceReset');
    if (btn) btn.style.display = 'none';
    startVoiceCountdown();
  } catch (err) {
    console.error('Mic init failed:', err);
    voiceMode = false;
    micReady  = false;
    $('voiceToggle').checked = false;
    vs.className = 'status error';
    vs.innerHTML = '❌ Mic access failed: ' + (err.message || err);
    return;
  }
  /* Mic is connected at this point — run the sim separately so any
     unrelated rendering hiccup doesn't get mislabeled as a mic error
     or tear the mic connection back down. */
  try {
    runSim();
  } catch (err) {
    console.error('runSim failed after enabling voice:', err);
    vs.className = 'status error';
    vs.innerHTML = '⚠️ Mic is live, but the redraw hit an error — try RUN SIMULATION. (' + (err.message || err) + ')';
  }
}

function disableVoice() {
  voiceMode = false;
  micReady  = false;
  try {
    if (micProcessor) micProcessor.disconnect();
    if (micSource) micSource.disconnect();
    if (micStream) micStream.getTracks().forEach(t => t.stop());
    if (audioCtx) audioCtx.close();
  } catch (e) { /* already torn down */ }
  micProcessor = micSource = micStream = audioCtx = micRing = null;
  if (micLevelRAF) { cancelAnimationFrame(micLevelRAF); micLevelRAF = null; }
  if (voiceCountdownTimer) { clearInterval(voiceCountdownTimer); voiceCountdownTimer = null; }
  voiceCaptureState = 'idle';
  frozenVoiceRing   = null;
  $('lbl_fm').textContent = 'Frequency fm (Hz)';
  $('lbl_Am').textContent = 'Amplitude Am (V)';
  $('voiceStatus').style.display = 'none';
  $('micLevelWrap').style.display = 'none';
  const btn = $('btnVoiceReset');
  if (btn) btn.style.display = 'none';
  runSim();
}

function toggleVoiceMode() {
  const cb = $('voiceToggle');
  if (cb.checked) enableVoice(); else disableVoice();
}

/* ── Countdown while recording: updates status text every 100ms and
   freezes the wave automatically once voiceCaptureDuration elapses. ── */
function startVoiceCountdown() {
  if (voiceCountdownTimer) clearInterval(voiceCountdownTimer);
  const vs = $('voiceStatus');
  voiceCountdownTimer = setInterval(() => {
    if (!voiceMode || !micReady) { clearInterval(voiceCountdownTimer); voiceCountdownTimer = null; return; }
    if (voiceCaptureState !== 'recording') return;
    const elapsed = (performance.now() - voiceRecordStartTime) / 1000;
    const remain  = Math.max(0, voiceCaptureDuration - elapsed);
    vs.className = 'status';
    vs.innerHTML = `<span class="live-dot"></span>🎙️ Recording voice… ${remain.toFixed(1)}s left`;
    if (elapsed >= voiceCaptureDuration) freezeVoiceCapture();
  }, 100);
}

/* ── Grab the last voiceCaptureDuration seconds out of the rolling mic
   ring buffer and lock them in as a fixed snapshot. From this point on,
   sampleVoiceWindow() serves this frozen buffer instead of "now", so the
   displayed wave stops scrolling and stays stable. ── */
function freezeVoiceCapture() {
  if (voiceCountdownTimer) { clearInterval(voiceCountdownTimer); voiceCountdownTimer = null; }
  if (!micRing) return;
  const nSamples = Math.min(micRingLen, Math.round(voiceCaptureDuration * fsMic));
  frozenVoiceRing = new Float32Array(nSamples);
  for (let i = 0; i < nSamples; i++) {
    const idx = ((micWritePos - nSamples + i) % micRingLen + micRingLen) % micRingLen;
    frozenVoiceRing[i] = micRing[idx];
  }
  voiceCaptureState = 'frozen';
  frozenFsMic = fsMic;
  frozenVoicePeak = micPeakEver;
  voiceCaptureVersion++;
  const vs = $('voiceStatus');
  vs.className = 'status';
  vs.innerHTML = '✅ 5.0s captured — wave is now frozen/stable.';
  const btn = $('btnVoiceReset');
  if (btn) btn.style.display = 'block';
  runSim();
}

/* ── Manual reset: discard the frozen snapshot and start a brand-new
   5-second take, without needing to re-toggle the mic checkbox. ── */
function resetVoiceCapture() {
  if (!voiceMode || !micReady) return;
  frozenVoiceRing   = null;
  voiceCaptureState = 'recording';
  voiceRecordStartTime = performance.now();
  micPeakEver = 0;
  const btn = $('btnVoiceReset');
  if (btn) btn.style.display = 'none';
  startVoiceCountdown();
  runSim();
}

/* ── Upload any audio file as the message, instead of (or in addition
   to) live mic input ──
   Decodes the file, downmixes to mono, and drops it straight into the
   SAME frozenVoiceRing/frozenFsMic/frozenVoicePeak state that a
   finished 5s mic take would leave behind. Everything downstream
   (getMessageArray, getHilbertArray, drawing, demod, and the full-
   length Listen playback below) already only cares about that frozen
   snapshot plus the voiceMode/micReady flags, so a user-supplied "any
   message" file needs no separate code path — it just becomes a take. */
async function handleVoiceFileUpload(input) {
  const file = input && input.files && input.files[0];
  if (!file) return;
  const vs = $('voiceStatus');
  vs.style.display = 'block';
  vs.className = 'status';
  vs.innerHTML = '⏳ Reading "' + file.name + '"…';
  try {
    const arrBuf = await file.arrayBuffer();
    const tmpCtx = new (window.AudioContext || window.webkitAudioContext)();
    const audioBuf = await tmpCtx.decodeAudioData(arrBuf);

    /* Downmix to mono by averaging channels (same convention as the
       mic path, which only ever records channel 0 of a mono stream). */
    const chCount = audioBuf.numberOfChannels;
    const srcLen  = audioBuf.length;
    const mono = new Float32Array(srcLen);
    if (chCount <= 1) {
      mono.set(audioBuf.getChannelData(0));
    } else {
      for (let c = 0; c < chCount; c++) {
        const d = audioBuf.getChannelData(c);
        for (let i = 0; i < srcLen; i++) mono[i] += d[i] / chCount;
      }
    }

    /* Cap length so a long/huge file can't stall the browser — this is
       a teaching demo, not a media player. 12s is comfortably more
       than the mic's own 5s take. */
    const CAP_SEC = 12;
    const nSamples = Math.min(srcLen, Math.round(CAP_SEC * audioBuf.sampleRate));
    frozenVoiceRing = mono.subarray(0, nSamples).slice();
    frozenFsMic = audioBuf.sampleRate;
    let pk = 1e-6;
    for (let i = 0; i < nSamples; i++) { const a = Math.abs(frozenVoiceRing[i]); if (a > pk) pk = a; }
    frozenVoicePeak = pk;
    voiceCaptureVersion++;

    /* Tear down any live mic connection — the uploaded file is now the
       message source, so an open mic stream would be pointless and
       just keeps recording over nothing anyone will hear. */
    try {
      if (micProcessor) micProcessor.disconnect();
      if (micSource) micSource.disconnect();
      if (micStream) micStream.getTracks().forEach(t => t.stop());
      if (audioCtx) audioCtx.close();
    } catch (e) { /* nothing was open */ }
    micProcessor = micSource = micStream = audioCtx = null;
    if (micLevelRAF) { cancelAnimationFrame(micLevelRAF); micLevelRAF = null; }
    if (voiceCountdownTimer) { clearInterval(voiceCountdownTimer); voiceCountdownTimer = null; }

    voiceMode = true;
    micReady  = true;
    voiceCaptureState = 'frozen';
    $('voiceToggle').checked = true;
    $('lbl_fm').innerHTML = 'Window Length (3/fm) <span class="auto-tag">voice mode</span>';
    $('lbl_Am').innerHTML = 'Voice Output Amplitude (V)';
    $('micLevelWrap').style.display = 'none';
    const btn = $('btnVoiceReset');
    if (btn) btn.style.display = 'none';

    const durTxt = (nSamples / frozenFsMic).toFixed(1);
    vs.className = 'status';
    vs.innerHTML = '✅ "' + file.name + '" loaded (' + durTxt + 's) — used as the message exactly like a mic capture.';
    tmpCtx.close();
    runSim();
  } catch (err) {
    console.error('Audio file upload failed:', err);
    vs.className = 'status error';
    vs.innerHTML = '❌ Could not use that file: ' + (err.message || err);
  } finally {
    input.value = '';   /* allow re-selecting the same file later */
  }
}

function startMicLevelMeter() {
  const fill = $('micLevelFill');
  function tick() {
    if (!voiceMode || !micReady) return;
    /* peak over the last ~30ms */
    const win = Math.min(micRingLen, Math.round(fsMic * 0.03));
    let peak = 0;
    for (let k = 0; k < win; k++) {
      const idx = ((micWritePos - k) % micRingLen + micRingLen) % micRingLen;
      const a = Math.abs(micRing[idx]);
      if (a > peak) peak = a;
    }
    fill.style.width = Math.min(100, peak * 140) + '%';
    micLevelRAF = requestAnimationFrame(tick);
  }
  micLevelRAF = requestAnimationFrame(tick);
}

/* ── Pull the most recent `N` samples spaced `dt` apart out of the mic
   ring buffer (linear-interpolated resample), peak-normalised to Am. ── */
function sampleVoiceWindow(N, dt) {
  /* Once a 5s take is frozen, always serve a window anchored at a FIXED
     point in the snapshot — same data every call means the drawn wave
     no longer moves, while still respecting real time-scale (dt). */
  if (voiceCaptureState === 'frozen' && frozenVoiceRing) {
    return sampleFrozenVoiceWindow(N, dt);
  }
  const out = new Float32Array(N);
  if (!micReady || !micRing) return out;
  const T = N * dt;
  for (let i = 0; i < N; i++) {
    const tBack   = T - i * dt;           /* seconds before "now" */
    const idxF    = micWritePos - tBack * fsMic;
    let idx0 = Math.floor(idxF);
    const frac = idxF - idx0;
    idx0 = ((idx0 % micRingLen) + micRingLen) % micRingLen;
    const idx1 = (idx0 + 1) % micRingLen;
    out[i] = micRing[idx0] * (1 - frac) + micRing[idx1] * frac;
  }
  let mx = micPeakEver;
  const Am = numOr('Am', 1);
  const scale = mx > 1e-6 ? Am / mx : 1;
  for (let i = 0; i < N; i++) out[i] *= scale;
  return out;
}

/* ── Sample an N-point, N·dt-second-long window out of the frozen 5s
   snapshot, anchored at the END of that snapshot (i.e. "now" is pinned
   to the freeze moment instead of the live mic pointer). Using the real
   dt here — instead of stretching the whole 5s over N points — keeps
   the message samples on the same time-scale as the carrier math, so
   AM/FM/PM stay correct instead of aliasing. Because the anchor never
   moves, repeated calls (including animation frames) return identical
   data and the drawn wave stays stable. ── */
function sampleFrozenVoiceWindow(N, dt) {
  const out = new Float32Array(N);
  const total = frozenVoiceRing.length;
  if (total < 2) return out;
  const T = N * dt;
  for (let i = 0; i < N; i++) {
    const tBack = T - i * dt;                     /* seconds before the fixed anchor */
    const idxF  = (total - 1) - tBack * frozenFsMic;
    let idx0 = Math.floor(idxF);
    const frac = idxF - idx0;
    idx0 = Math.max(0, Math.min(total - 2, idx0));
    const idx1 = idx0 + 1;
    out[i] = frozenVoiceRing[idx0] * (1 - frac) + frozenVoiceRing[idx1] * frac;
  }
  const mx = frozenVoicePeak;
  const Am = numOr('Am', 1);
  const scale = mx > 1e-6 ? Am / mx : 1;
  for (let i = 0; i < N; i++) out[i] *= scale;
  return out;
}

/* ── Discrete Hilbert transform (windowed-sinc FIR, type-III, odd taps
   only) — the general-purpose 90°-phase-shift needed for SSB when the
   message isn't a pure tone (i.e. real recorded/live voice). ── */
function hilbertFIR(sig, halfTaps, stride) {
  halfTaps = halfTaps || 15;
  const M = halfTaps;
  /* ── stride ──
     A 63-tap Hilbert transformer only approximates the 90° shift over
     roughly [fs/(2M), fs/2]. The sim runs at fs = 12× the carrier —
     tens of kHz — so at voice frequencies (300 Hz–3 kHz) the taps had
     essentially zero gain and m̂(t) came out as near-silence, which
     quietly turned voice-mode SSB-SC into a half-amplitude DSB-SC
     signal instead of a real single-sideband one. Spacing the taps
     `stride` samples apart moves that usable band down to the audio
     range at no extra cost: it is the same filter designed for an
     effective rate of fs/stride. */
  const D = Math.max(1, Math.round(stride || 1));
  const taps = new Float32Array(2 * M + 1);
  for (let n = -M; n <= M; n++) {
    if (n === 0 || n % 2 === 0) { taps[n + M] = 0; continue; }
    const h = 2 / (Math.PI * n);
    const w = 0.54 - 0.46 * Math.cos(PI2 * (n + M) / (2 * M));
    taps[n + M] = h * w;
  }
  const N = sig.length;
  const out = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    let acc = 0;
    /* BUG FIX: the loop body reads sig[i − k·D], so k must satisfy
       0 ≤ i − k·D ≤ N−1, i.e. k ≤ i/D and k ≥ (i − N + 1)/D. The old
       bounds were max(-M, -i) … min(M, N-1-i) — the bounds for
       sig[i + k], not sig[i − k] — so both ends of the array indexed
       out of range. Out-of-range reads on a Float32Array return
       undefined, so `acc` became NaN for the first M and last M
       samples. That alone was survivable, but every demodulator
       normalises by the MEAN of its input, and a single NaN makes the
       mean NaN, which makes the whole output NaN — which is why the
       SSB-SC Demodulated plot rendered completely empty in voice mode
       while AM/FM/PM/DSB-SC all looked fine. */
    const kLo = Math.max(-M, Math.ceil((i - N + 1) / D));
    const kHi = Math.min(M, Math.floor(i / D));
    for (let k = kLo; k <= kHi; k++) acc += taps[k + M] * sig[i - k * D];
    out[i] = acc;
  }
  return out;
}

/* ── Message signal m(t), sampled over N points at spacing dt.
   Sine mode: synthetic Am·cos(2π·fm·(t+t0)). Voice mode: live mic. ── */
function getMessageArray(N, dt, t0) {
  t0 = t0 || 0;
  if (voiceMode && micReady) return sampleVoiceWindow(N, dt);
  const fm = numOr('fm', 1000);
  const Am = numOr('Am', 1);
  const arr = new Float32Array(N);
  for (let i = 0; i < N; i++) arr[i] = Am * Math.cos(PI2 * fm * (i * dt + t0));
  return arr;
}

/* ── Hilbert companion of m(t)/Am (unit-amplitude), used by SSB.
   Sine mode: exact analytic sin(2π·fm·(t+t0)). Voice mode: FIR-based
   approximate Hilbert transform of the actual captured waveform. ── */
function getHilbertArray(N, dt, t0, mArr) {
  t0 = t0 || 0;
  if (voiceMode && micReady) {
    const Am = numOr('Am', 1);
    /* Place the transformer's usable band over the voice band rather
       than up near fs/2 — see the stride note in hilbertFIR(). */
    const fsLocal = dt > 0 ? 1 / dt : 48000;
    const msgBW   = 3400;
    const stride  = Math.max(1, Math.round(fsLocal / (4 * msgBW)));
    const h = hilbertFIR(mArr, 31, stride); /* 63 taps — more accurate than the 31-tap default at low voice frequencies */
    const out = new Float32Array(N);
    for (let i = 0; i < N; i++) out[i] = h[i] / Am;
    return out;
  }
  const fm = numOr('fm', 1000);
  const arr = new Float32Array(N);
  for (let i = 0; i < N; i++) arr[i] = Math.sin(PI2 * fm * (i * dt + t0));
  return arr;
}

/* ════ LIVE WAVEFORM ANIMATION ════
   Keeps the base/modulated waveform canvases "flowing" by redrawing them
   at an advancing time offset (animT0), without re-running the full
   simulation (demod / SNR / spectra stay fixed until the next RUN or
   parameter change — only the visible waveforms scroll). Toggle with
   the "Animate Waveforms" checkbox. */
let lastCtx    = null;   /* cached display params from the last full runSim() */
let animT0      = 0;      /* rolling time offset (s) for sine-tone mode: scaled to message cycles */
let voiceAnimT0 = 0;      /* rolling time offset (s) for voice mode: real elapsed seconds, since the
                              message itself already scrolls on real mic time — using the same
                              message-cycle-scaled clock as animT0 here desynced the carrier phase
                              from the live message samples during recording. */
let animPlaying = true;
let animRAF     = null;
let animLastTS  = null;

/* ── Regenerate modulated display arrays at time offset t0 ──
   Mirrors the math in runSim() exactly, just parameterised on (N_d, dt_d, t0)
   so it can be called every animation frame cheaply. */
function genModArrays(N_d, dt_d, t0, fm, Am, fc, Ac, mu, df, kp, sigN, exCfg, fs) {
  const am=new Array(N_d), amN=new Array(N_d), fmA=new Array(N_d), fmN=new Array(N_d),
        pmA=new Array(N_d), pmN=new Array(N_d), dsb=new Array(N_d), dsbN=new Array(N_d),
        ssb=new Array(N_d), ssbN=new Array(N_d);
  const mArr  = getMessageArray(N_d, dt_d, t0);
  const mhArr = getHilbertArray(N_d, dt_d, t0, mArr);
  /* Same extra-noise sources as runSim(), regenerated for this display
     window so the animated "+Noise" plots show them too. */
  const exNoise = exCfg ? buildExtraNoise(N_d, fs || (1/dt_d), exCfg) : null;
  let intg = 0;
  for (let i = 0; i < N_d; i++) {
    const t  = i * dt_d + t0;
    const mi = mArr[i];
    intg += (mi / Am) * dt_d;
    const ai   = Ac * (1 + mu * (mi / Am)) * Math.cos(PI2 * fc * t);
    const fi   = Ac * Math.cos(PI2 * fc * t + PI2 * df * intg);
    const pmi  = Ac * Math.cos(PI2 * fc * t + kp * (mi / Am));
    const dsbi = Ac * (mi / Am) * Math.cos(PI2 * fc * t);
    const mh   = mhArr[i];
    const ssbi = Ac * 0.5 * ((mi / Am) * Math.cos(PI2 * fc * t) - mh * Math.sin(PI2 * fc * t));
    const ex   = exNoise ? exNoise[i] : 0;
    am[i]  = ai;   amN[i]  = ai   + sigN * randn() + ex;
    fmA[i] = fi;   fmN[i]  = fi   + sigN * randn() + ex;
    pmA[i] = pmi;  pmN[i]  = pmi  + sigN * randn() + ex;
    dsb[i] = dsbi; dsbN[i] = dsbi + sigN * randn() + ex;
    ssb[i] = ssbi; ssbN[i] = ssbi + sigN * randn() + ex;
  }
  return { am, amN, fmA, fmN, pmA, pmN, dsb, dsbN, ssb, ssbN };
}

/* ── Draw one waveform frame (base signals + all modulated/noisy canvases + overlay)
   at time offset t0, using the cached context from the last full run. ── */
function drawFrame(t0) {
  const c = lastCtx; if (!c) return;
  const { fm, Am, fc, Ac, mu, df, kp, sigN, fs, dt, nM_disp, nC_disp, amMode, fmpmMode, N_d, dt_d, exCfg } = c;

  const m_disp = getMessageArray(N_d, dt_d, t0);
  const c_disp = new Float32Array(nC_disp);
  for (let i = 0; i < nC_disp; i++) c_disp[i] = Ac * Math.cos(PI2 * fc * (i * dt + t0));
  drawWave('c_msg', Array.from(m_disp), '#29b8e8', 'raw');
  drawWave('c_car', Array.from(c_disp), '#f0a020', 'raw');

  const g = genModArrays(N_d, dt_d, t0, fm, Am, fc, Ac, mu, df, kp, sigN, exCfg, fs);

  drawWave('c_am',  g.am,  '#ff5555', amMode);
  drawWave('c_amn', g.amN, '#ff8866', amMode);
  drawWave('c_fm',  g.fmA, '#00ee88', fmpmMode);
  drawWave('c_fmn', g.fmN, '#55ee99', fmpmMode);
  drawWave('c_pm',  g.pmA, '#cc77ff', fmpmMode);
  drawWave('c_pmn', g.pmN, '#bb88ff', fmpmMode);
  drawWave('c_dsb',  g.dsb,  '#ff9d5c', amMode);
  drawWave('c_dsbn', g.dsbN, '#ffb87d', amMode);
  drawWave('c_ssb',  g.ssb,  '#4de6c8', amMode);
  drawWave('c_ssbn', g.ssbN, '#7cf0da', amMode);
  drawOverlay(g.am, g.fmA, g.pmA);
}

function animTick(ts) {
  if (!animPlaying) { animRAF = null; return; }
  if (animLastTS === null) animLastTS = ts;
  const dtReal = (ts - animLastTS) / 1000;
  animLastTS = ts;
  if (lastCtx) {
    if (voiceMode && micReady) {
      /* Voice mode: message already advances on real mic time inside
         sampleVoiceWindow(); keep the carrier reference on the same
         real-time clock instead of the message-cycle-scaled one below,
         or the two would drift out of phase relative to each other. */
      voiceAnimT0 += dtReal;
      drawFrame(voiceAnimT0);
    } else {
      /* scroll speed: ~0.4 cycles of the slower signal per real second —
         a gentle, readable flow regardless of how high/low fm and fc are.
         (Keyed to fm alone, this ran absurdly fast whenever fc < fm.) */
      animT0 += dtReal * (0.4 / (lastCtx.fSlow || lastCtx.fm));
      drawFrame(animT0);
    }
  }
  animRAF = requestAnimationFrame(animTick);
}

function setAnimating(on) {
  animPlaying = !!on;
  if (animPlaying) {
    animLastTS = null;
    if (!animRAF) animRAF = requestAnimationFrame(animTick);
  } else if (animRAF) {
    cancelAnimationFrame(animRAF);
    animRAF = null;
  }
}

function toggleAnim() {
  const cb = $('animToggle');
  setAnimating(cb ? cb.checked : true);
}

/* ════ MAIN SIMULATION ════ */
function runSim() {
  const fm    = numOr('fm', 1000);
  const Am    = numOr('Am', 1);
  const fc    = numOr('fc', 10000);
  const Ac    = numOr('Ac', 1);
  const mu    = numOr('ka', 0);
  const df    = numOr('df', 2000);
  const kp    = numOr('kp', 1.5);
  const nPow  = numOr('noise', 0);
  const tStop_input = parseFloat($('tstop').value);
  const st    = $('status');

  /* ── PAM (Pulse Amplitude Modulation) inputs ──
     Read here alongside the rest so they can be validated and folded
     into the reproducibility seed below; the actual PAM signal build
     lives in its own self-contained block further down (see the PAM
     section near the spectrum plots). */
  const fp      = numOr('fp', 8000);
  const pamDuty = Math.min(0.95, Math.max(0.02, numOr('pamDuty', 20) / 100));

  /* ── PWM (Pulse Width Modulation) inputs ──
     Same read-here-build-later pattern as the PAM inputs just above; the
     actual PWM signal build lives in its own self-contained block further
     down (see the PWM section right after PAM, near the spectrum plots). */
  const fpwm     = numOr('fpwm', 8000);
  const pwmSwing = Math.min(0.49, Math.max(0.01, numOr('pwmSwing', 40) / 100));

  if (fm<=0||fc<=0||Am<=0||Ac<=0||fp<=0||fpwm<=0||(tStop_input && tStop_input<=0)) {
    st.className='status error';
    st.innerHTML='❌ Invalid! fm, fc, Am, Ac, fp and fpwm must all be greater than 0.';
    updateInvertedDiag({ show: false });
    return;
  }

  /* ── fc ≤ fm : "role reversal" mode ──
     This used to be a hard error. It is not an impossible signal — the
     modulation maths is perfectly well defined for fc ≤ fm, it is the
     *receiver* side (envelope detection, coherent detection) and the
     sideband layout that fall apart, which is exactly the thing worth
     showing. So it now runs and reports what breaks, instead of
     refusing to plot. Voice mode is excluded because there `fm` is the
     display-window control, not a message frequency (see enableVoice). */
  const toneMode = !(voiceMode && micReady);
  const inverted = toneMode && fc <= fm;

  /* Slowest / fastest frequency actually present in the signals.
     Everything about the *window* should follow the slow one (you need
     several of its cycles on screen to see the shape) and everything
     about the *sample rate* should follow the fast one. Previously both
     were hard-wired to fm and fc respectively, which is only correct
     while fc > fm. */
  const fSlow = toneMode ? Math.min(fm, fc) : fm;
  const fFast = toneMode ? Math.max(fm, fc, fc + Math.abs(df)) : Math.max(fc, fc + Math.abs(df));

  /* auto T: show exactly 3 cycles of the slower signal */
  const tStop = (tStop_input && tStop_input > 0) ? tStop_input : (3 / fSlow);

  const fs_input = parseFloat(document.getElementById("fs_manual").value);

  /* Reseed noise generator from the current parameters — same inputs
     will now always regenerate the exact same noise sequence, so the
     SNR/BER numbers and noisy waveforms stop changing between RUN
     clicks unless a parameter actually changed. */
  const exCfg = readExtraNoiseCfg();
  const seedStr = [fm, Am, fc, Ac, mu, df, kp, nPow, tStop_input || 0, fs_input || 0,
    exCfg.thermalOn, exCfg.thermalPow, exCfg.hfOn, exCfg.hfPow, exCfg.flickerOn, exCfg.flickerPow,
    exCfg.shotOn, exCfg.shotPow, exCfg.partitionOn, exCfg.partitionPow, fp, pamDuty, fpwm, pwmSwing].join('|');
  rngNext = mulberry32(hashSeed(seedStr));

  /* ══ MHz-capable sampling strategy ══
     We never try to show every carrier cycle — just compute math correctly
     and let min-max decimation handle the display.

     Strategy:
     - fs = PTS_PER_CYCLE × fc  (12 samples per carrier cycle — enough for correct math)
     - Cap N = 16000 max for browser performance
     - If fs × T > 16000, shrink T automatically (show fewer message cycles)
     - drawWave's 'decimate' mode renders correctly even when N >> pixel count
  */
  const PTS_PER_CYCLE = 12;
  const MAX_N         = 48000;  /* increased for MHz fc */

  /* BUG FIX: fs_ideal used to be 12×fc only. That undersamples two real
     cases: (a) large FM deviation, where the instantaneous frequency
     reaches fc + Δf and the sim was aliasing its own FM signal whenever
     Δf was a sizeable fraction of fc, and (b) fc ≤ fm, where the message
     is the fastest thing on screen. Sizing from fFast covers both, so
     the plots always show the true maths rather than a simulator
     artefact. */
  const fs_ideal      = PTS_PER_CYCLE * fFast;
  const tMax_at_ideal = MAX_N / fs_ideal;

  let tEff     = tStop;
  let cappedNote = '';
  if (tEff > tMax_at_ideal) {
    tEff = tMax_at_ideal;
    const cycleFrac = tEff * fSlow; /* cycles of the slower signal actually captured */
    const slowName  = (toneMode && fc < fm) ? 'carrier' : 'message';
    const fracTxt = cycleFrac < 0.98
      ? `only ${(cycleFrac*100).toFixed(0)}% of one ${slowName} cycle — demod/overlay will look like a partial arc, not a full sine`
      : `${(cycleFrac).toFixed(1)} ${slowName} cycle(s)`;
    const wTxt = tEff < 1e-3 ? `${(tEff*1e6).toFixed(2)} µs` : `${(tEff*1e3).toFixed(3)} ms`;
    cappedNote = `⚠ ${fmtHz(fFast)} vs ${fmtHz(fSlow)} is a very wide frequency spread — window auto-capped to ${wTxt} (${fracTxt}). Move fc and fm closer together to see full cycles.`;
  }

  const fs = (fs_input && fs_input > 0) ? fs_input : fs_ideal;
  const N  = Math.min(Math.round(tEff * fs), MAX_N);
  const dt = 1 / fs;

  /* Sparse check now guards the fastest component, not just the carrier —
     a manual fs of 40 kHz is plenty for fc = 1 kHz but nowhere near
     enough if fm is 50 kHz. */
  const ptsPerCycle = fs / fFast;
  const tooSparse   = ptsPerCycle < 4;

  if (tooSparse) {
    st.className = 'status error';
    st.innerHTML = `❌ Manual fs too low. Highest frequency present is ${fmtHz(fFast)}, so fs must be ≥ ${fmtHz(4*fFast)}. Clear the fs field to use auto.`;
    updateInvertedDiag({ show: false });
    return;
  }

  /* BUG FIX: with a manual fs the displayed duration is N/fs, but the
     T readout kept reporting the pre-cap tEff, so a large manual fs
     silently plotted a much shorter stretch than the metric claimed. */
  tEff = N / fs;

  /* ── nM for modulated signal display windows ── */
  const nM   = Math.min(Math.round((3 / fSlow) * fs), N);
  const sigN = Math.sqrt(nPow);

  if (cappedNote) { st.className = 'status warn'; st.innerHTML = cappedNote; }

  /* ── Pre-roll margin ──
     BUG FIX: demodulators use causal low-pass filters (lpfRun), which
     need some run-in time before their output settles. Previously the
     demodulated arrays were generated over exactly the N samples that
     get displayed, so each filter's startup transient was baked right
     into the start of every recovered waveform — and since AM/FM/PM/
     DSB-SC/SSB-SC each use differently-sized filters, they each showed
     a different-looking "warm-up" distortion instead of all five
     converging on the same recovered message shape.
     Fix: generate `preRoll` extra samples *before* the window we
     actually display/measure, run everything (modulation + noise +
     demod) over that longer stretch so the filters settle, then throw
     the pre-roll portion away and keep only the tail N samples — same
     length as before, just filter-clean now. */
  const msgBW_est = (voiceMode && micReady) ? Math.min(3400, fc / 4) : fm;
  const preRoll   = Math.min(4000, Math.max(100, Math.round(3 * fs / (msgBW_est * 6))));
  const Npre      = N + preRoll;

  /* ── Base signals (used for demod-reference & spectra — always static, t0=0) ──
     Generated over the padded Npre length; `m` below is the tail
     N-sample slice used everywhere downstream (SNR reference etc),
     same as before the fix — just now backed by settled filters. */
  const mFull  = getMessageArray(Npre, dt, 0);
  const mhFull = getHilbertArray(Npre, dt, 0, mFull); /* Hilbert companion of m(t)/Am, full padded length */
  const m      = mFull.slice(preRoll);

  /* ── Extra noise sources (thermal/HF/flicker/shot/partition) ──
     Generated once over Npre and added on top of the existing per-
     sample AWGN (sigN*randn()) in every channel below, per user request:
     these are additive extras, the base σ² noise stays as-is. */
  const exNoise = buildExtraNoise(Npre, fs, exCfg);
  drawNoisePreviews(fs, exCfg);

  /* ── AM ── */
  const s_am=new Float32Array(Npre), s_amN=new Float32Array(Npre);
  for (let i=0;i<Npre;i++){
    s_am[i] =Ac*(1+mu*(mFull[i]/Am))*Math.cos(PI2*fc*i*dt);
    s_amN[i]=s_am[i]+sigN*randn()+exNoise[i];
  }

  /* ── FM ── */
  const s_fm=new Float32Array(Npre), s_fmN=new Float32Array(Npre);
  let intg=0;
  for (let i=0;i<Npre;i++){
    intg+=( mFull[i]/Am)*dt;
    s_fm[i] =Ac*Math.cos(PI2*fc*i*dt+PI2*df*intg);
    s_fmN[i]=s_fm[i]+sigN*randn()+exNoise[i];
  }

  /* ── PM ── */
  const s_pm=new Float32Array(Npre), s_pmN=new Float32Array(Npre);
  for (let i=0;i<Npre;i++){
    s_pm[i] =Ac*Math.cos(PI2*fc*i*dt+kp*(mFull[i]/Am));
    s_pmN[i]=s_pm[i]+sigN*randn()+exNoise[i];
  }

  /* ── DSB-SC (Double Sideband, Suppressed Carrier) ──
     s(t) = Ac · m(t) · cos(wc t)   — carrier fully suppressed */
  const s_dsb=new Float32Array(Npre), s_dsbN=new Float32Array(Npre);
  for (let i=0;i<Npre;i++){
    s_dsb[i] =Ac*(mFull[i]/Am)*Math.cos(PI2*fc*i*dt);
    s_dsbN[i]=s_dsb[i]+sigN*randn()+exNoise[i];
  }

  /* ── SSB-SC (Single Sideband, Suppressed Carrier — Upper Sideband) ──
     Phasing method: s(t) = (Ac/2)·[m(t)cos(wc t) − m̂(t)sin(wc t)]
     For a pure tone message m(t)=Am·cos(wm t), its Hilbert transform
     is m̂(t) = Am·sin(wm t) (a 90° phase shift), so USB collapses to
     a single tone at fc+fm — the classic single-sideband spectrum. */
  const s_ssb=new Float32Array(Npre), s_ssbN=new Float32Array(Npre);
  for (let i=0;i<Npre;i++){
    const mh=mhFull[i];
    s_ssb[i] =Ac*0.5*((mFull[i]/Am)*Math.cos(PI2*fc*i*dt) - mh*Math.sin(PI2*fc*i*dt));
    s_ssbN[i]=s_ssb[i]+sigN*randn()+exNoise[i];
  }

  /* ── Carson BW ──
     BUG FIX: in voice mode `fm` is repurposed as the "Window Length
     (3/fm sec)" control (see enableVoice()), not the message frequency
     — the real message bandwidth in that mode is msgBW_est (computed
     above for preRoll sizing: ~3.4kHz voice band, capped to fc/4).
     Using raw `fm` here made every displayed BW/modulation-index metric
     (μ, β, βp, and all five BW readouts) track an unrelated slider
     value instead of the actual voice bandwidth whenever voice mode
     was on. bwBasis picks the right quantity for either mode. */
  const bwBasis = msgBW_est;
  const betaFM=df/bwBasis, betaPM=kp;
  const bwAM=2*bwBasis, bwFM=2*(df+bwBasis), bwPM=2*(kp*bwBasis+bwBasis), bwDSB=2*bwBasis, bwSSB=bwBasis;

  /* ── Display parameters (base + modulated waveform canvases) ──
     If N was capped (high fc), a plain slice would give < 3 message
     cycles worth of samples. In that case we regenerate a dedicated
     display-only array at a LOWER sample rate (200 pts/message-cycle
     — plenty for the envelope shape) so 3 full message cycles are
     always visible, even at 500 kHz+ carrier.
     This same regeneration path is reused every animation frame
     (see drawFrame/genModArrays below) so waveforms can flow smoothly
     without recomputing the full N-sample simulation each frame. */
  const nM_disp = Math.max(64, Math.round((3 / fSlow) * fs));
  const nC_disp = Math.max(16, Math.round((5 / fc) * fs));
  const ratio = fc / fm;
  /* Envelope / decimate rendering only makes sense while the carrier is
     the fast component. At fc ≤ fm the true sample-by-sample waveform is
     the whole point, so ratio ≤ 20 already keeps us in 'raw' — which is
     what makes the role reversal visible. */
  const amMode   = (ratio > 20) ? 'envelope' : 'raw';
  const fmpmMode = (ratio > 20) ? 'decimate'  : 'raw';
  const nM_full  = Math.round((3 / fSlow) * fs);
  const needRegen = nM_full > N; /* true when N was capped */
  const fs_d = needRegen ? Math.min(fs_ideal, 200 * fFast) : fs;
  const N_d  = needRegen ? Math.round((3 / fSlow) * fs_d) : nM_disp;
  const dt_d = 1 / fs_d;

  lastCtx = { fm, Am, fc, Ac, mu, df, kp, sigN, fs, dt, nM_disp, nC_disp, amMode, fmpmMode, N_d, dt_d, exCfg, fSlow };
  animT0 = 0;
  voiceAnimT0 = 0;
  drawFrame(0);

  /* ── Spectrum — dedicated high-resolution arrays ──
     Problem: when fc is high (500kHz+), N is capped so freq resolution
     = fs/N is too coarse to separate sidebands (fc±fm looks like 1 bin).

     Solution: compute spectrum-specific arrays with:
       fs_fft = minimum needed for correct math = PTS_PER_CYCLE×fc = 12×fc (same as before)
       N_fft  = chosen so freq_resolution ≤ fm/8  →  N_fft = fs_fft/(fm/8)
       Cap N_fft at 80000 to keep DFT fast (Zoom-DFT is O(N×NPTS))

     This gives sharp, well-separated peaks at any fc from Hz to MHz. */
  const fs_fft   = fs_ideal;                        /* 12×fc */
  const dt_fft   = 1 / fs_fft;
  /* Spectral lines sit fSlow apart (at fc ≤ fm the interesting pair is
     |fc − fm| and fc, separated by the slower frequency), so target the
     resolution off fSlow rather than fm. */
  const N_fft    = Math.min(80000, Math.round(fs_fft / (fSlow / 8)));  /* res ≤ fSlow/8 */
  const s_am_fft = new Float32Array(N_fft);
  const s_fm_fft = new Float32Array(N_fft);
  const s_pm_fft = new Float32Array(N_fft);
  const s_dsb_fft = new Float32Array(N_fft);
  const s_ssb_fft = new Float32Array(N_fft);
  const m_fft  = getMessageArray(N_fft, dt_fft, 0);
  const mh_fft = getHilbertArray(N_fft, dt_fft, 0, m_fft);
  let intg_fft = 0;
  for (let i = 0; i < N_fft; i++) {
    const mi_f = m_fft[i];
    intg_fft  += (mi_f / Am) * dt_fft;
    s_am_fft[i] = Ac * (1 + mu * (mi_f / Am)) * Math.cos(PI2 * fc * i * dt_fft);
    s_fm_fft[i] = Ac * Math.cos(PI2 * fc * i * dt_fft + PI2 * df * intg_fft);
    s_pm_fft[i] = Ac * Math.cos(PI2 * fc * i * dt_fft + kp * (mi_f / Am));
    s_dsb_fft[i] = Ac * (mi_f / Am) * Math.cos(PI2 * fc * i * dt_fft);
    const mh_f = mh_fft[i];
    s_ssb_fft[i] = Ac * 0.5 * ((mi_f / Am) * Math.cos(PI2 * fc * i * dt_fft) - mh_f * Math.sin(PI2 * fc * i * dt_fft));
  }
  drawFFT('c_fft_am', s_am_fft, fc, fm, fs_fft, '#ffd24d', mu);
  drawFFT('c_fft_fm', s_fm_fft, fc, fm, fs_fft, '#00ee88', betaFM);
  drawFFT('c_fft_pm', s_pm_fft, fc, fm, fs_fft, '#cc77ff', betaPM);
  drawFFT('c_fft_dsb', s_dsb_fft, fc, fm, fs_fft, '#ff9d5c', 1);
  drawFFT('c_fft_ssb', s_ssb_fft, fc, fm, fs_fft, '#4de6c8', 1);

  /* ══════════════════════════════════════════════════════════════════
     PAM (Pulse Amplitude Modulation) — added section, fully self-
     contained. It deliberately does NOT reuse fs/N/Npre/preRoll from
     above (unlike AM/FM/PM/DSB-SC/SSB-SC, which all share that grid):
     PAM has its own natural sample-rate requirement (resolving pulse
     edges at fp, not carrier cycles at fc), so giving it its own
     dt_pam/N_pam — exactly the same "independent high-res array"
     pattern already used for the spectrum blocks just above — means
     adding PAM changes nothing about fs, N, or any other signal's
     accuracy, even if fp is set far above or below fc.

     Natural (gating) PAM: s(t) = Ac·(m(t)/Am)·p(t), where p(t) is a
     unipolar rectangular switching pulse train of period Tp = 1/fp and
     duty cycle η. This is DSB-SC's Ac·m(t)·cos(wc t) with the sinusoidal
     carrier swapped for a periodic gate: because m(t) has zero mean,
     the pulse train's own line at each harmonic k·fp is suppressed just
     like DSB-SC's carrier, leaving sideband pairs at k·fp ± fm — so the
     existing drawFFT() (built for exactly that carrier+sidebands shape)
     is reused unmodified below, just centred on fp instead of fc.
     ══════════════════════════════════════════════════════════════════ */
  /* Samples per pulse PERIOD must scale with duty cycle: at 16 samples/period
     a narrow 5% pulse only gets ~0.8 samples of ON-time — below 1 sample,
     i.e. the gate itself becomes randomly quantized on/off between periods
     rather than a clean rectangular pulse. Requiring ≥6 samples across the
     ON-time specifically (6/η) keeps pulse edges resolved across the full
     2–95% duty-cycle range the sidebar allows, while the `16` floor keeps
     resolution sensible at high duty where 6/η alone would be too coarse. */
  const PAM_PTS_PER_PULSE = Math.max(16, Math.ceil(6 / pamDuty));
  const fs_pam_ideal = PAM_PTS_PER_PULSE * fp;
  const MAX_N_PAM     = 30000;                      /* independent perf cap, mirrors MAX_N above */
  const T_pam = (tStop_input && tStop_input > 0) ? tStop_input : (3 / fm); /* 3 message cycles, same convention as the rest */
  let fs_pam = fs_pam_ideal;
  let N_pam  = Math.round(T_pam * fs_pam);
  if (N_pam > MAX_N_PAM) { fs_pam = MAX_N_PAM / T_pam; N_pam = MAX_N_PAM; }
  const dt_pam = 1 / fs_pam;
  const Tp     = 1 / fp;

  /* Pre-roll so demodPAM's causal LPF settles before the displayed
     window, same reasoning as `preRoll` above for AM/FM/PM/DSB/SSB. */
  const preRoll_pam = Math.min(2000, Math.max(50, Math.round(3 * fs_pam / (fm * 6))));
  const Npre_pam     = N_pam + preRoll_pam;

  const mFull_pam   = getMessageArray(Npre_pam, dt_pam, 0);
  const exNoise_pam = buildExtraNoise(Npre_pam, fs_pam, exCfg);

  const s_pam = new Float32Array(Npre_pam), s_pamN = new Float32Array(Npre_pam);
  for (let i = 0; i < Npre_pam; i++) {
    const tp   = (i * dt_pam) % Tp;
    const gate = (tp < pamDuty * Tp) ? 1 : 0;
    s_pam[i]  = Ac * (mFull_pam[i] / Am) * gate;
    s_pamN[i] = s_pam[i] + sigN * randn() + exNoise_pam[i];
  }

  /* ── PAM Demodulation: reconstruction low-pass filter ──
     Unlike AM/FM/PM/DSB-SC/SSB-SC, PAM never leaves baseband — it is
     m(t) itself, just gated on and off, not frequency-shifted — so
     recovery needs no local-oscillator mixing step, only a low-pass
     filter that passes fm and rejects fp and its harmonics. Cascaded
     twice for the same reason as every demodulator above (a single
     boxcar pass only attenuates ~13 dB between nulls). */
  function demodPAM(sig, fpv, fsv) {
    const nn = sig.length;
    const lpWin = Math.max(2, Math.round(fsv / fpv));
    const lp1 = lpfRun(sig, lpWin);
    const lp  = lpfRun(lp1, lpWin);
    const dc  = aMeanFinite(lp);
    const tmp = new Float32Array(nn);
    for (let i = 0; i < nn; i++) tmp[i] = lp[i] - dc;
    const mx  = aAbsMax(tmp);
    const out = new Float32Array(nn);
    for (let i = 0; i < nn; i++) out[i] = tmp[i] / mx;
    return out;
  }
  const d_pam = demodPAM(s_pamN, fp, fs_pam).slice(preRoll_pam);

  const pamRatio = fp / fm;
  const pamMode  = (pamRatio > 20) ? 'envelope' : 'raw';
  drawWave('c_pam',       Array.from(s_pam.slice(preRoll_pam)),  '#ffcc33', pamMode);
  drawWave('c_pamn',      Array.from(s_pamN.slice(preRoll_pam)), '#ffe066', pamMode);
  drawWave('c_demod_pam', Array.from(d_pam),                     '#ffcc33', 'raw');

  /* ── PAM spectrum — reuse drawFFT(), centred on fp (see comment above) ── */
  const fs_pam_fft = fs_pam_ideal;
  const dt_pam_fft = 1 / fs_pam_fft;
  const N_pam_fft  = Math.min(80000, Math.round(fs_pam_fft / (fm / 8)));
  const m_pam_fft  = getMessageArray(N_pam_fft, dt_pam_fft, 0);
  const s_pam_fft  = new Float32Array(N_pam_fft);
  for (let i = 0; i < N_pam_fft; i++) {
    const tp   = (i * dt_pam_fft) % Tp;
    const gate = (tp < pamDuty * Tp) ? 1 : 0;
    s_pam_fft[i] = Ac * (m_pam_fft[i] / Am) * gate;
  }
  drawFFT('c_fft_pam', s_pam_fft, fp, fm, fs_pam_fft, '#ffcc33', 1);

  /* ── PAM SNR (same lag-aligned method as every other scheme, via calcSNR) ── */
  const m_pam_disp = mFull_pam.slice(preRoll_pam);
  const absMaxPam  = aAbsMax(m_pam_disp);
  const mNormPam   = Array.from(m_pam_disp).map(v => v / absMaxPam);
  const snr_pam    = calcSNR(mNormPam, Array.from(d_pam));

  /* ── PAM bandwidth & Nyquist check ──
     Transmission bandwidth is set by the sidebands nearest fp (same
     2×message-BW logic as DSB-SC, just repeated at fp instead of fc).
     Separately, sampling theory requires fp ≥ 2·fm or the message
     replica at fp − fm folds back and overlaps the baseband copy that
     the receiver's low-pass filter is trying to isolate — i.e. aliasing,
     the same failure mode a real PAM/PCM front end has if undersampled. */
  const bwPAM_val = 2 * bwBasis;
  const nyquistOK = fp >= 2 * bwBasis;

  $('r_snr_pam').textContent = isFinite(snr_pam) ? snr_pam.toFixed(2) : '∞';
  $('r_bwpam').textContent   = 'BW: ' + fmtHz(bwPAM_val);
  $('r_fp').textContent      = fmtHz(fp);
  $('r_pamduty').textContent = 'Duty: ' + (pamDuty * 100).toFixed(0) + '%  |  ' + (nyquistOK ? 'Nyquist OK' : 'Nyquist VIOLATED');
  const pamWarnEl = $('pamwarn');
  if (pamWarnEl) pamWarnEl.style.display = nyquistOK ? 'none' : 'block';

  /* ══════════════════════════════════════════════════════════════════
     PWM (Pulse Width Modulation) — added section, fully self-contained,
     mirroring the PAM block just above. It gets its own independent
     dt_pwm/N_pwm grid for exactly the same reason PAM does: PWM's own
     natural sample-rate requirement is resolving pulse edges at fpwm,
     not carrier cycles at fc, so this changes nothing about fs, N, or
     any other signal's accuracy.

     Where PAM gates a FIXED-width pulse on/off with the message riding
     on pulse HEIGHT, PWM keeps the pulse height fixed at Ac and instead
     varies the pulse WIDTH: duty(t) = η0 + Δη·(m(t)/Am), with η0 = 50%
     so the width swings symmetrically wider/narrower around mid-pulse
     as m(t) rises and falls. The average value of a rectangular pulse
     over one period is proportional to its duty cycle, so — just like
     PAM's suppressed-carrier pulse train — the information sits in
     sidebands around k·fpwm rather than in a discrete line there,
     which is why the existing drawFFT() is reused unmodified below,
     centred on fpwm instead of fc/fp.
     ══════════════════════════════════════════════════════════════════ */
  /* Samples per pulse PERIOD must scale with the narrowest width PWM can
     produce (η0 − Δη, at the most negative message excursion), for the
     same reason PAM scales PAM_PTS_PER_PULSE with its duty cycle. */
  const pwmMinDuty      = Math.max(0.02, 0.5 - pwmSwing);
  const PWM_PTS_PER_PULSE = Math.max(16, Math.ceil(6 / pwmMinDuty));
  const fs_pwm_ideal = PWM_PTS_PER_PULSE * fpwm;
  const MAX_N_PWM    = 30000;                        /* independent perf cap, mirrors MAX_N_PAM above */
  const T_pwm = (tStop_input && tStop_input > 0) ? tStop_input : (3 / fm); /* 3 message cycles, same convention as the rest */
  let fs_pwm = fs_pwm_ideal;
  let N_pwm  = Math.round(T_pwm * fs_pwm);
  if (N_pwm > MAX_N_PWM) { fs_pwm = MAX_N_PWM / T_pwm; N_pwm = MAX_N_PWM; }
  const dt_pwm  = 1 / fs_pwm;
  const Tpwm    = 1 / fpwm;

  /* Pre-roll so demodPAM's causal LPF (reused below) settles before the
     displayed window, same reasoning as preRoll_pam above. */
  const preRoll_pwm = Math.min(2000, Math.max(50, Math.round(3 * fs_pwm / (fm * 6))));
  const Npre_pwm     = N_pwm + preRoll_pwm;

  const mFull_pwm   = getMessageArray(Npre_pwm, dt_pwm, 0);
  const exNoise_pwm = buildExtraNoise(Npre_pwm, fs_pwm, exCfg);

  const s_pwm = new Float32Array(Npre_pwm), s_pwmN = new Float32Array(Npre_pwm);
  for (let i = 0; i < Npre_pwm; i++) {
    const tp    = (i * dt_pwm) % Tpwm;
    const duty  = Math.min(0.98, Math.max(0.02, 0.5 + pwmSwing * (mFull_pwm[i] / Am)));
    const gate  = (tp < duty * Tpwm) ? 1 : 0;
    s_pwm[i]  = Ac * gate;
    s_pwmN[i] = s_pwm[i] + sigN * randn() + exNoise_pwm[i];
  }

  /* ── PWM Demodulation: reuses demodPAM() unchanged ──
     demodPAM is already just "LPF twice at the pulse-rate window, strip
     DC, normalize" — nothing in it assumes the message rides on pulse
     height rather than width, so it recovers m(t) from PWM's duty-cycle
     variation exactly as it recovers PAM's amplitude variation. */
  const d_pwm = demodPAM(s_pwmN, fpwm, fs_pwm).slice(preRoll_pwm);

  const pwmRatio = fpwm / fm;
  const pwmMode  = (pwmRatio > 20) ? 'envelope' : 'raw';
  drawWave('c_pwm',       Array.from(s_pwm.slice(preRoll_pwm)),  '#ff5fa2', pwmMode);
  drawWave('c_pwmn',      Array.from(s_pwmN.slice(preRoll_pwm)), '#ff9ecf', pwmMode);
  drawWave('c_demod_pwm', Array.from(d_pwm),                     '#ff5fa2', 'raw');

  /* ── PWM spectrum — reuse drawFFT(), centred on fpwm (see comment above) ── */
  const fs_pwm_fft = fs_pwm_ideal;
  const dt_pwm_fft = 1 / fs_pwm_fft;
  const N_pwm_fft  = Math.min(80000, Math.round(fs_pwm_fft / (fm / 8)));
  const m_pwm_fft  = getMessageArray(N_pwm_fft, dt_pwm_fft, 0);
  const s_pwm_fft  = new Float32Array(N_pwm_fft);
  for (let i = 0; i < N_pwm_fft; i++) {
    const tp_f   = (i * dt_pwm_fft) % Tpwm;
    const duty_f = Math.min(0.98, Math.max(0.02, 0.5 + pwmSwing * (m_pwm_fft[i] / Am)));
    s_pwm_fft[i] = Ac * ((tp_f < duty_f * Tpwm) ? 1 : 0);
  }
  drawFFT('c_fft_pwm', s_pwm_fft, fpwm, fm, fs_pwm_fft, '#ff5fa2', 1);

  /* ── PWM SNR (same lag-aligned method as every other scheme, via calcSNR) ── */
  const m_pwm_disp = mFull_pwm.slice(preRoll_pwm);
  const absMaxPwm  = aAbsMax(m_pwm_disp);
  const mNormPwm   = Array.from(m_pwm_disp).map(v => v / absMaxPwm);
  const snr_pwm    = calcSNR(mNormPwm, Array.from(d_pwm));

  /* ── PWM bandwidth & Nyquist check — same reasoning as PAM's, repeated
     at fpwm: transmission bandwidth from the sidebands nearest fpwm, and
     fpwm ≥ 2·fm needed or the message replica at fpwm − fm folds back and
     overlaps the baseband copy the receiver's low-pass filter wants. ── */
  const bwPWM_val    = 2 * bwBasis;
  const nyquistOKpwm = fpwm >= 2 * bwBasis;

  $('r_snr_pwm').textContent = isFinite(snr_pwm) ? snr_pwm.toFixed(2) : '∞';
  $('r_bwpwm').textContent   = 'BW: ' + fmtHz(bwPWM_val);
  $('r_fpwm').textContent    = fmtHz(fpwm);
  $('r_pwmswing').textContent = 'Swing: ±' + (pwmSwing * 100).toFixed(0) + '%  |  ' + (nyquistOKpwm ? 'Nyquist OK' : 'Nyquist VIOLATED');
  const pwmWarnEl = $('pwmwarn');
  if (pwmWarnEl) pwmWarnEl.style.display = nyquistOKpwm ? 'none' : 'block';

  /* ── Demodulate over the padded array, then drop the pre-roll ──
     so downstream code (display slicing, SNR) sees exactly N settled
     samples, same as before this fix, just without the transient. */
  const d_am=demodAM(s_amN, mu, fc, fs).slice(preRoll);
  const d_fm=demodFM(s_fmN, fc, fs, fm).slice(preRoll);
  const d_pm=demodPM(s_pmN, fc, kp, fs, fm).slice(preRoll);
  const d_dsb=demodDSBSC(s_dsbN, fc, fs, fm).slice(preRoll);
  const d_ssb=demodSSBSC(s_ssbN, fc, fs, fm).slice(preRoll);

  drawWave('c_demod_am', Array.from(d_am.slice(0,nM)), '#29b8e8', 'raw');
  drawWave('c_demod_fm', Array.from(d_fm.slice(0,nM)), '#00ee88', 'raw');
  drawWave('c_demod_pm', Array.from(d_pm.slice(0,nM)), '#cc77ff', 'raw');
  drawWave('c_demod_dsb', Array.from(d_dsb.slice(0,nM)), '#ff9d5c', 'raw');
  drawWave('c_demod_ssb', Array.from(d_ssb.slice(0,nM)), '#4de6c8', 'raw');

  /* ── SNR ── */
  const absMax = aAbsMax(m.slice(0,nM));
  const mNorm  = Array.from(m.slice(0,nM)).map(v=>v/absMax);
  const snr_am=calcSNR(mNorm, Array.from(d_am.slice(0,nM)));
  const snr_fm=calcSNR(mNorm, Array.from(d_fm.slice(0,nM)));
  const snr_pm=calcSNR(mNorm, Array.from(d_pm.slice(0,nM)));
  const snr_dsb=calcSNR(mNorm, Array.from(d_dsb.slice(0,nM)));
  const snr_ssb=calcSNR(mNorm, Array.from(d_ssb.slice(0,nM)));

  drawSNRChart('c_snr', snr_am, snr_fm, snr_pm, snr_dsb, snr_ssb);
  drawBERChart('c_ber', snr_am, snr_fm, snr_pm, mu, betaFM, betaPM);

  /* ── BER values ── */
  const sa=isFinite(snr_am)?snr_am:20;
  const sf=isFinite(snr_fm)?snr_fm:20;
  const sp2=isFinite(snr_pm)?snr_pm:20;
  const ber_am=BER_AM(sa,mu), ber_fm=BER_FM(sf,betaFM), ber_pm=BER_PM(sp2,betaPM);

  /* ── Update display ── */
  $('r_snr_am').textContent = isFinite(snr_am)?snr_am.toFixed(2):'∞';
  $('r_snr_fm').textContent = isFinite(snr_fm)?snr_fm.toFixed(2):'∞';
  $('r_snr_pm').textContent = isFinite(snr_pm)?snr_pm.toFixed(2):'∞';
  $('r_snr_dsb').textContent = isFinite(snr_dsb)?snr_dsb.toFixed(2):'∞';
  $('r_snr_ssb').textContent = isFinite(snr_ssb)?snr_ssb.toFixed(2):'∞';
  $('r_bwdsb').textContent = 'BW: '+fmtHz(bwDSB);
  $('r_bwssb').textContent = 'BW: '+fmtHz(bwSSB);
  $('r_ber').textContent    = ber_am<1e-10?'≈ 0':ber_am.toExponential(2);
  $('r_ber_note').textContent = `AM·${ber_am.toExponential(1)}  FM·${ber_fm.toExponential(1)}  PM·${ber_pm.toExponential(1)}`;
  $('r_mu').textContent   = mu.toFixed(3);   $('r_bwam').textContent = 'BW: '+fmtHz(bwAM);
  $('r_bfm').textContent  = betaFM.toFixed(3); $('r_bwfm').textContent = 'BW: '+fmtHz(bwFM);
  $('r_bpm').textContent  = betaPM.toFixed(3); $('r_bwpm').textContent = 'BW: '+fmtHz(bwPM);
  $('r_fm').textContent   = fmtHz(fm);
  $('r_am').textContent   = 'Am: '+Am+' V';
  $('r_fc').textContent   = fmtHz(fc);
  $('r_ac').textContent   = 'Ac: '+Ac+' V';
  $('r_sigma').textContent = sigN.toFixed(4)+' V';
  $('r_dur').textContent   = tEff < 1e-3 ? 'T: '+(tEff*1e6).toFixed(2)+' µs'
                           : tEff < 1    ? 'T: '+(tEff*1000).toFixed(2)+' ms'
                           :               'T: '+tEff.toFixed(3)+' s';
  $('overmod').style.display = mu>1?'block':'none';

  updateInvertedDiag({ show: inverted, fc, fm, df, mu, kp, fs, N, betaFM });

  const bwLine = `BW — AM: ${fmtHz(bwAM)}  FM: ${fmtHz(bwFM)}  PM: ${fmtHz(bwPM)}  DSB-SC: ${fmtHz(bwDSB)}  SSB-SC: ${fmtHz(bwSSB)}  |  fs: ${fmtHz(fs)}  N: ${N}`;
  if (inverted) {
    st.className = 'status error';
    st.innerHTML = `⚠ fc (${fmtHz(fc)}) ≤ fm (${fmtHz(fm)}) — running anyway. Message and carrier have swapped roles; every detector below is outside its working range. See the red panel for what breaks.<br>${bwLine}`;
  } else if (cappedNote) {
    st.className = 'status warn';
    st.innerHTML = cappedNote + '<br>' + bwLine;
  } else {
    st.className='status';
    st.innerHTML=`<span class="live-dot"></span>✅ ${bwLine}`;
  }

  /* ── New panels: phasor diagram, audio playback, A/B compare,
     analytical-vs-simulated SNR. Bundled into one object and handed to
     updateExtraFeatures() (defined below, still inside this IIFE) so
     none of runSim()'s many local consts need to become globals — a
     failure in any one new panel is caught here so it can never stop
     the core simulation from finishing. ── */
  try {
    updateExtraFeatures({
      fc, fs, fm, Am, Ac, mu, df, kp, betaFM, betaPM,
      sigN, nPow, msgBW: msgBW_est, preRoll, nM,
      voiceMode, micReady,
      m,
      s_amN, s_fmN, s_pmN, s_dsbN, s_ssbN,
      d_am, d_fm, d_pm, d_dsb, d_ssb,
      snr_am, snr_fm, snr_pm, snr_dsb, snr_ssb,
    });
  } catch (err) {
    console.error('Extra-features (phasor/audio/A-B/analytical SNR) update failed:', err);
  }
}

/* ── fc ≤ fm diagnostics ──
   Fills the red panel at the top of the right-hand column with the four
   conditions a working AM/FM/PM/DSB/SSB link depends on, whether each one
   currently holds, and what the plots below therefore show. Hidden
   entirely whenever fc > fm. ── */
function updateInvertedDiag(p) {
  const box = $('invBox');
  if (!box) return;
  if (!p.show) {
    box.style.display = 'none';
    $('invMetrics').innerHTML = '';
    $('invChecks').innerHTML  = '';
    return;
  }
  box.style.display = 'block';

  const { fc, fm, df, fs, betaFM } = p;
  const fold = Math.abs(fc - fm);
  const ratio = fc / fm;

  const mCards = [
    ['fc / fm',            ratio.toFixed(3),        'needs ≫ 1',                    'var(--red)'],
    ['Folded LSB |fc−fm|', fmtHz(fold),             `true LSB: ${(fc-fm).toFixed(0)} Hz`, 'var(--col-car)'],
    ['USB fc+fm',          fmtHz(fc + fm),          'still above DC',               'var(--col-ssb)'],
    ['FM index β',         betaFM.toFixed(3),       `Δf/fm, was Δf/${fmtHz(fm)}`,   'var(--col-fm)'],
    ['Samples / msg cycle',(fs / fm).toFixed(1),    'sim resolution',               'var(--col-msg)'],
    ['Samples / car cycle',(fs / fc).toFixed(1),    'sim resolution',               'var(--text)'],
  ];
  $('invMetrics').innerHTML = mCards.map(([l, v, s, c]) =>
    `<div class="metric"><div class="m-label">${l}</div>` +
    `<div class="m-val" style="color:${c}">${v}</div>` +
    `<div class="m-sub">${s}</div></div>`).join('');

  const checks = [
    {
      ok: fc >= 10 * fm,
      cond: 'Envelope detection needs fc ≫ fm',
      got: `one message cycle now holds ${ratio.toFixed(2)} carrier cycles`,
      why: `An envelope detector rectifies and smooths, which only recovers m(t) when many carrier cycles fit inside one message cycle. Here the carrier is the slow signal, so |s(t)| follows the carrier and the smoothing filter throws the message away with it. Look at the AM plot: the fast ripple is at fm and its amplitude is shaped at fc — the message is acting as the carrier and the carrier as the modulating signal.`
    },
    {
      ok: fm < fc,
      cond: 'Coherent detection needs fm < fc',
      got: `fm exceeds fc by ${fmtHz(fm - fc)}`,
      why: `Multiplying by the local oscillator cos(2π·fc·t) lands the wanted message at fm and an unwanted image at 2fc ± fm. The receiver's low-pass filter can only separate them while fm < 2fc − fm, i.e. while fm < fc. Past that point the image sits inside the message band, so no filter cutoff exists that keeps one and rejects the other — which is why DSB-SC, SSB-SC and PM all come back as distorted, DC-shifted mush.`
    },
    {
      ok: fc > fm,
      cond: 'Lower sideband must stay above DC',
      got: `fc − fm = ${(fc - fm).toFixed(0)} Hz, folds to ${fmtHz(fold)}`,
      why: `AM and DSB-SC put sidebands at fc ± fm. With fm > fc the lower one is a negative frequency, and a real signal has no negative frequencies — it folds back and appears at |fc − fm|. The spectrum is no longer symmetric about fc, and SSB-SC in particular stops being single-sideband in any useful sense because the sideband it was built to keep has wrapped around DC onto the other one.`
    },
    {
      ok: Math.abs(df) < fc,
      cond: 'FM instantaneous frequency must stay positive',
      got: `fc − Δf = ${(fc - Math.abs(df)).toFixed(0)} Hz`,
      why: `FM's instantaneous frequency is fc + Δf·m(t), swinging between fc − Δf and fc + Δf. Once Δf > fc that swing crosses zero, the phase briefly runs backwards, and the spectrum folds around DC. The discriminator measures the rate of phase change without knowing its sign, so the recovered waveform gets rectified-looking kinks on the negative excursions. Note β = Δf/fm has also collapsed, so what is drawn is barely modulated at all.`
    },
  ];

  $('invChecks').innerHTML = checks.map(c =>
    `<div class="inv-check">
       <span class="inv-chip ${c.ok ? 'ok' : 'bad'}">${c.ok ? 'HOLDS' : 'BROKEN'}</span>
       <div>
         <div class="inv-cond">${c.cond}</div>
         <div class="inv-got">${c.got}</div>
         <div class="inv-why">${c.why}</div>
       </div>
     </div>`).join('');
}

/* ── Export Values: dump all input params + computed metrics to a .txt file ── */
function exportTXT() {
  try {
    const val = id => { const el = $(id); return el ? el.value : ''; };
    const txt = id => { const el = $(id); return el ? el.textContent : ''; };

    const lines = [];
    lines.push('══════════════════════════════════════════════════');
    lines.push('  ANALOG COMMUNICATION SIMULATOR — Exported Values');
    lines.push('  Generated: ' + new Date().toLocaleString());
    lines.push('══════════════════════════════════════════════════');
    lines.push('');
    lines.push('── INPUT PARAMETERS ──');
    lines.push(`Message    : fm = ${val('fm')} Hz,  Am = ${val('Am')} V`);
    lines.push(`Carrier    : fc = ${val('fc')} Hz,  Ac = ${val('Ac')} V`);
    lines.push(`AM Index   : mu (ka) = ${val('ka')}`);
    lines.push(`FM Dev     : delta_f = ${val('df')} Hz`);
    lines.push(`PM Dev     : kp = ${val('kp')} rad`);
    lines.push(`PAM Pulse  : fp = ${val('fp')} Hz,  Duty = ${val('pamDuty')}%`);
    lines.push(`PWM Pulse  : fpwm = ${val('fpwm')} Hz,  Swing = ±${val('pwmSwing')}%`);
    lines.push(`Noise Power: sigma^2 = ${val('noise')}`);
    const xchk = id => { const el = $(id); return el && el.checked ? 'ON' : 'off'; };
    lines.push(`Extra Noise: Thermal=${xchk('noiseThermalOn')}(${val('noiseThermalPow')})  HF=${xchk('noiseHFOn')}(${val('noiseHFPow')})  Flicker=${xchk('noiseFlickerOn')}(${val('noiseFlickerPow')})  Shot=${xchk('noiseShotOn')}(${val('noiseShotPow')})  Partition=${xchk('noisePartitionOn')}(${val('noisePartitionPow')})`);
    lines.push(`Duration   : T = ${val('tstop') || 'auto (3/fm)'}`);
    lines.push(`Sampling   : fs = ${val('fs_manual') || 'auto'}`);
    lines.push('');
    lines.push('── DERIVED INDICES & BANDWIDTH ──');
    lines.push(`AM      mu       = ${txt('r_mu')}        ${txt('r_bwam')}`);
    lines.push(`FM      beta     = ${txt('r_bfm')}        ${txt('r_bwfm')}`);
    lines.push(`PM      beta_p   = ${txt('r_bpm')}        ${txt('r_bwpm')}`);
    lines.push(`DSB-SC                    ${txt('r_bwdsb')}`);
    lines.push(`SSB-SC                    ${txt('r_bwssb')}`);
    lines.push(`PAM     fp       = ${txt('r_fp')}    ${txt('r_bwpam')}    ${txt('r_pamduty')}`);
    lines.push(`PWM     fpwm     = ${txt('r_fpwm')}    ${txt('r_bwpwm')}    ${txt('r_pwmswing')}`);
    lines.push('');
    lines.push('── OUTPUT SNR (dB) ──');
    lines.push(`AM     : ${txt('r_snr_am')}`);
    lines.push(`FM     : ${txt('r_snr_fm')}`);
    lines.push(`PM     : ${txt('r_snr_pm')}`);
    lines.push(`DSB-SC : ${txt('r_snr_dsb')}`);
    lines.push(`SSB-SC : ${txt('r_snr_ssb')}`);
    lines.push(`PAM    : ${txt('r_snr_pam')}`);
    lines.push(`PWM    : ${txt('r_snr_pwm')}`);
    lines.push('');
    lines.push('── EQUIVALENT BER (illustrative BPSK-analogy, not rigorous analog BER) ──');
    lines.push(`AM BER (headline) : ${txt('r_ber')}`);
    lines.push(`Breakdown         : ${txt('r_ber_note')}`);
    lines.push('');
    lines.push('══════════════════════════════════════════════════');

    const blob = new Blob([lines.join('\n')], { type: 'text/plain' });
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `AnalogCommSim_Values_${ts}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(a.href);
  } catch (err) {
    console.error('TXT export failed:', err);
    const st = $('status');
    if (st) { st.className = 'status error'; st.innerHTML = '❌ TXT export failed — see console.'; }
  }
}

/* Auto-run after layout paint */
window.addEventListener('load', () => requestAnimationFrame(() => {
  runSim();
  const cb = $('animToggle');
  setAnimating(cb ? cb.checked : true);
}));

/* ── Redraw cleanly on window resize (canvases are sized from their
   CSS box each draw, so a stale internal resolution left over from
   before the resize would render blurry/mis-scaled) ── */
let _resizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(_resizeTimer);
  _resizeTimer = setTimeout(() => runSim(), 150);
});

/* ── Reset to default values ── */
function resetParams() {
  const defaults = { fm:1000, Am:1, fc:10000, Ac:1, ka:0.5, df:2000, kp:1.5, noise:0.05,
    noiseThermalPow:0.03, noiseHFPow:0.03, noiseFlickerPow:0.03, noiseShotPow:0.15, noisePartitionPow:0.08,
    fp:8000, pamDuty:20, fpwm:8000, pwmSwing:40 };
  /* clear tstop and fs_manual so auto kicks in */
  ['tstop','fs_manual'].forEach(id => { const el=document.getElementById(id); if(el) el.value=''; });
  for (const [id, val] of Object.entries(defaults)) {
    const el = document.getElementById(id);
    if (el) el.value = val;
  }
  /* extra noise sources default to OFF */
  ['noiseThermalOn','noiseHFOn','noiseFlickerOn','noiseShotOn','noisePartitionOn'].forEach(id => {
    const el = document.getElementById(id); if (el) el.checked = false;
  });
  const animCb = $('animToggle');
  if (animCb) animCb.checked = true;
  setAnimating(true);
  if (voiceMode) {
    $('voiceToggle').checked = false;
    disableVoice();
  } else {
    runSim();
  }
}

/* expose functions referenced by inline onclick/onchange in the main page */
/* ══════════════════════════════════════════════════════════════════
   NEW FEATURES — Phasor/Constellation diagram, demodulated-audio
   playback, A/B compare mode, and analytical-vs-simulated SNR.
   All four are driven from one data bundle (window.__lastSim) filled
   in at the end of runSim() above, so they never re-run the heavy
   simulation math themselves — just re-read and re-render from it.
   Kept inside this IIFE so they can reuse lpfRun/PI2/$/drawWave/
   setupCanvas/fmtHz/aAbsMax without re-implementing any of them.
   ══════════════════════════════════════════════════════════════════ */

const SCHEME_INFO = {
  am:  { label: 'AM',     color: '#ff5555' },
  fm:  { label: 'FM',     color: '#00ee88' },
  pm:  { label: 'PM',     color: '#cc77ff' },
  dsb: { label: 'DSB-SC', color: '#ff9d5c' },
  ssb: { label: 'SSB-SC', color: '#4de6c8' },
};

function updateExtraFeatures(data) {
  /* stash the whole bundle so button/select handlers outside runSim's
     own scope (audio buttons, A/B dropdowns) can read it on demand */
  window.__lastSim = data;
  try { drawPhasorPanel(data);   } catch (e) { console.error('Phasor diagram failed:', e); }
  try { updateAnalyticalSNR(data); } catch (e) { console.error('Analytical SNR panel failed:', e); }
  try { updateABCompare();       } catch (e) { console.error('A/B compare panel failed:', e); }
}

/* ── Phasor / Constellation diagram ──
   Mixes the noisy passband signal down to baseband I/Q against local
   cos/sin references at fc (same technique demodFM/demodPM already use
   internally), then plots the I(t),Q(t) trajectory. A clean tone traces
   a smooth arc; channel noise visibly roughens the path. ── */
function mixDownIQ(sig, fc, fs, lpWin) {
  const n = sig.length, dt = 1 / fs;
  const rawI = new Float32Array(n), rawQ = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const wt = PI2 * fc * i * dt;
    rawI[i] = sig[i] *  2 * Math.cos(wt);
    rawQ[i] = sig[i] * -2 * Math.sin(wt);
  }
  const I = lpfRun(lpfRun(rawI, lpWin), lpWin);
  const Q = lpfRun(lpfRun(rawQ, lpWin), lpWin);
  return { I, Q };
}

function drawPhasor(id, I, Q, color) {
  const cvs = $(id); if (!cvs || !I.length) return;
  const { ctx, W, H } = setupCanvas(cvs);
  ctx.fillStyle = '#070b10'; ctx.fillRect(0, 0, W, H);
  const cx = W / 2, cy = H / 2;
  const R = Math.min(W, H) / 2 - 10;

  let mx = 1e-6;
  for (let i = 0; i < I.length; i++) { const r = Math.hypot(I[i], Q[i]); if (r > mx) mx = r; }
  const scale = R / mx;

  /* reference circle + crosshair */
  ctx.strokeStyle = 'rgba(255,255,255,0.10)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, PI2); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(0, cy); ctx.lineTo(W, cy);
  ctx.moveTo(cx, 0); ctx.lineTo(cx, H);
  ctx.stroke();

  /* trajectory, fading in from oldest to newest sample so direction is readable */
  const n = I.length;
  for (let i = 1; i < n; i++) {
    ctx.globalAlpha = 0.12 + 0.8 * (i / n);
    ctx.strokeStyle = color; ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(cx + I[i - 1] * scale, cy - Q[i - 1] * scale);
    ctx.lineTo(cx + I[i] * scale,     cy - Q[i] * scale);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  /* current-sample marker */
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.arc(cx + I[n - 1] * scale, cy - Q[n - 1] * scale, 3.5, 0, PI2); ctx.fill();
}

function drawPhasorPanel(data) {
  const { fc, fs, s_fmN, s_pmN, preRoll, nM } = data;
  if (!$('c_phasor_fm')) return;
  const lpWin = Math.max(2, Math.round(fs / (fc * 2)));
  const segFM = s_fmN.slice(preRoll, preRoll + nM);
  const segPM = s_pmN.slice(preRoll, preRoll + nM);
  const iqFM = mixDownIQ(segFM, fc, fs, lpWin);
  const iqPM = mixDownIQ(segPM, fc, fs, lpWin);
  drawPhasor('c_phasor_fm', iqFM.I, iqFM.Q, SCHEME_INFO.fm.color);
  drawPhasor('c_phasor_pm', iqPM.I, iqPM.Q, SCHEME_INFO.pm.color);
}

/* ── Demodulated-audio playback ──
   Builds a Web Audio AudioBuffer straight from the already-demodulated
   Float32 arrays at the sample rate the simulation itself used (fs).
   Short synthetic-tone windows (a few ms) are looped for ~1.6s so they
   stay audible; a full voice-mode capture just plays once through. ── */
let __playbackCtx = null;
let __activeAudioSource = null;

function getPlaybackCtx() {
  if (!__playbackCtx) __playbackCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (__playbackCtx.state === 'suspended') { try { __playbackCtx.resume(); } catch (e) {} }
  return __playbackCtx;
}

function playArrayAsAudio(arr, sr, label) {
  const st = $('audioPlayStatus');
  try {
    if (!arr || !arr.length) {
      if (st) { st.className = 'status error'; st.innerHTML = '❌ Nothing to play yet — press ▶ RUN SIMULATION first.'; }
      return;
    }
    const ctx = getPlaybackCtx();
    if (__activeAudioSource) { try { __activeAudioSource.stop(); } catch (e) {} __activeAudioSource = null; }

    const n = arr.length;
    const rate = Math.min(192000, Math.max(3000, Math.round(sr)));
    const buf = ctx.createBuffer(1, n, rate);
    const ch = buf.getChannelData(0);
    let mx = 1e-9;
    for (let i = 0; i < n; i++) { const v = Math.abs(arr[i]); if (v > mx) mx = v; }
    const sc = 0.9 / mx;
    for (let i = 0; i < n; i++) ch[i] = arr[i] * sc;

    const durSec = n / rate;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = durSec < 1.4;   /* loop short tone-mode snippets so they're actually audible */
    const gain = ctx.createGain();
    gain.gain.value = 0.85;
    src.connect(gain).connect(ctx.destination);
    src.start();
    __activeAudioSource = src;

    const playLenMs = (src.loop ? 1.6 : durSec) * 1000 + 40;
    setTimeout(() => {
      try { src.stop(); } catch (e) {}
      if (__activeAudioSource === src) __activeAudioSource = null;
    }, playLenMs);

    if (st) {
      st.className = 'status';
      st.innerHTML = '<span class="live-dot"></span>🔊 Playing: ' + label +
        (src.loop ? ` (looped ${(durSec * 1000).toFixed(1)} ms snippet @ ${fmtHz(rate)})`
                   : ` (${durSec.toFixed(2)} s @ ${fmtHz(rate)})`);
    }
  } catch (err) {
    console.error('Audio playback failed:', err);
    if (st) { st.className = 'status error'; st.innerHTML = '❌ Playback failed: ' + (err.message || err); }
  }
}

/* ── Full-length voice-mode audio for Listen playback ──
   BUG FIX: playScheme() used to hand the already-truncated per-run
   arrays (d_am, d_fm, ..., and m itself) straight to playArrayAsAudio.
   Those arrays are only as long as the MAIN pipeline's N, which in
   voice mode is sized off `tEff = 3/fSlow` — i.e. "3 × the repurposed
   Window Length control", a few MILLISECONDS at that control's default
   value. Because that duration is under playArrayAsAudio's 1.4s
   looping threshold, the button looped a few-ms slice of the capture
   over and over — which sounds like a single continuous "tuuu" tone,
   not the actual recorded word. The plots only ever needed that short
   window; audio playback needs the real thing.
   Fix: on demand (only when a Listen button is pressed), re-synthesize
   AM/FM/PM/DSB-SC/SSB-SC over the ENTIRE frozen take (mic or uploaded
   file — see freezeVoiceCapture/handleVoiceFileUpload) using the exact
   same formulas runSim() uses, then demodulate with the same demodAM/
   demodFM/demodPM/demodDSBSC/demodSSBSC functions. Completely separate
   from, and never used by, the on-screen plots — those keep using the
   short window exactly as before, unaffected by this fix. Cached by a
   signature of the parameters that matter so repeatedly pressing Play
   without changing anything doesn't needlessly recompute. */
let __voiceAudioCache = { sig: null, data: null };

function buildFullVoiceSchemeAudio() {
  if (!(voiceMode && micReady)) return null;
  if (voiceCaptureState !== 'frozen' || !frozenVoiceRing || frozenVoiceRing.length < 2) return null;

  const fc = numOr('fc', 10000), Ac = numOr('Ac', 1), mu = numOr('ka', 0),
        df = numOr('df', 2000), kp = numOr('kp', 1.5), Am = numOr('Am', 1),
        nPow = numOr('noise', 0), fm = numOr('fm', 1000);
  const exCfg = readExtraNoiseCfg();
  const sig = [fc, Ac, mu, df, kp, Am, nPow,
    exCfg.thermalOn, exCfg.thermalPow, exCfg.hfOn, exCfg.hfPow,
    exCfg.flickerOn, exCfg.flickerPow, exCfg.shotOn, exCfg.shotPow,
    exCfg.partitionOn, exCfg.partitionPow, voiceCaptureVersion].join('|');
  if (__voiceAudioCache.sig === sig && __voiceAudioCache.data) return __voiceAudioCache.data;

  /* Sample rate for this dedicated pipeline: high enough to represent
     fc (and fc+Δf) properly, but not tied to the 12×-carrier/48000-cap
     budget the main display pipeline uses — that budget exists to keep
     N small for smooth-looking plots, which isn't a concern here. Cap
     total sample count so an extreme fc/duration combo can't stall the
     browser on a button click. */
  const durSec    = frozenVoiceRing.length / frozenFsMic;
  const fFastFull = Math.max(fc, fc + Math.abs(df));
  const MAX_N_FULL = 600000;
  let fsFull = Math.max(frozenFsMic, Math.min(200000, 8 * fFastFull));
  let Nfull  = Math.round(durSec * fsFull);
  if (Nfull > MAX_N_FULL) { fsFull = MAX_N_FULL / durSec; Nfull = MAX_N_FULL; }
  const dtFull = 1 / fsFull;

  /* Pre-roll so the demodulators' causal filters settle before the
     part we actually keep/play — same reasoning as runSim()'s preRoll. */
  const msgBWfull = Math.min(3400, fc / 4);
  const preRoll = Math.min(4000, Math.max(100, Math.round(3 * fsFull / (msgBWfull * 6))));
  const Npre = Nfull + preRoll;

  /* sampleFrozenVoiceWindow anchors "now" at the END of the frozen take
     and walks backward by T = Npre·dtFull seconds; since that equals
     (approximately) the whole take's own duration, this sweeps start
     to end of the full recording/upload, resampled to fsFull. */
  const mFull = sampleFrozenVoiceWindow(Npre, dtFull);
  const mh    = getHilbertArray(Npre, dtFull, 0, mFull);
  const sigN  = Math.sqrt(nPow);
  const exNoise = buildExtraNoise(Npre, fsFull, exCfg);

  /* Reseed so the same parameters always regenerate the same noise
     draw for this playback — pressing the same button twice in a row
     without changing anything sounds identical, matching the "runs are
     reproducible" behaviour the rest of the app already promises. */
  const savedRng = rngNext;
  rngNext = mulberry32(hashSeed('voiceaudio|' + sig));

  const s_amN = new Float32Array(Npre), s_fmN = new Float32Array(Npre),
        s_pmN = new Float32Array(Npre), s_dsbN = new Float32Array(Npre),
        s_ssbN = new Float32Array(Npre);
  let intg = 0;
  for (let i = 0; i < Npre; i++) {
    const carrier = PI2 * fc * i * dtFull;
    const mn = mFull[i] / Am;
    s_amN[i]  = Ac * (1 + mu * mn) * Math.cos(carrier) + sigN * randn() + exNoise[i];
    intg += mn * dtFull;
    s_fmN[i]  = Ac * Math.cos(carrier + PI2 * df * intg) + sigN * randn() + exNoise[i];
    s_pmN[i]  = Ac * Math.cos(carrier + kp * mn) + sigN * randn() + exNoise[i];
    s_dsbN[i] = Ac * mn * Math.cos(carrier) + sigN * randn() + exNoise[i];
    s_ssbN[i] = Ac * 0.5 * (mn * Math.cos(carrier) - mh[i] * Math.sin(carrier)) + sigN * randn() + exNoise[i];
  }
  rngNext = savedRng; /* don't disturb the main sim's RNG stream */

  const result = {
    fs: fsFull,
    m: mFull.slice(preRoll),
    d_am:  demodAM(s_amN, mu, fc, fsFull).slice(preRoll),
    d_fm:  demodFM(s_fmN, fc, fsFull, fm).slice(preRoll),
    d_pm:  demodPM(s_pmN, fc, kp, fsFull, fm).slice(preRoll),
    d_dsb: demodDSBSC(s_dsbN, fc, fsFull, fm).slice(preRoll),
    d_ssb: demodSSBSC(s_ssbN, fc, fsFull, fm).slice(preRoll),
  };
  __voiceAudioCache = { sig, data: result };
  return result;
}

function playScheme(key) {
  const data = window.__lastSim;
  if (!data) {
    const st = $('audioPlayStatus');
    if (st) { st.className = 'status error'; st.innerHTML = '❌ Press ▶ RUN SIMULATION first.'; }
    return;
  }
  const { nM, fs, m, voiceMode: vm, micReady: mr } = data;

  if (vm && mr) {
    const st = $('audioPlayStatus');
    const full = buildFullVoiceSchemeAudio();
    if (!full) {
      if (st) { st.className = 'status error'; st.innerHTML = '❌ Still recording — wait for the 5s take to freeze (or finish an upload) before pressing Play.'; }
      return;
    }
    if (key === 'msg') {
      playArrayAsAudio(Array.from(full.m), full.fs, 'Original Message (your voice/audio)');
      return;
    }
    const info = SCHEME_INFO[key];
    const arr  = full['d_' + key];
    if (!info || !arr) return;
    playArrayAsAudio(Array.from(arr), full.fs, info.label + ' Demodulated (full take)');
    return;
  }

  /* synthetic-tone mode: unchanged — short displayed window, looped */
  if (key === 'msg') {
    const seg = Array.from(m.slice(0, nM));
    playArrayAsAudio(seg, fs, 'Original Message m(t)');
    return;
  }
  const info = SCHEME_INFO[key];
  const arr  = data['d_' + key];
  if (!info || !arr) return;
  const seg = Array.from(arr.slice(0, nM));
  playArrayAsAudio(seg, fs, info.label + ' Demodulated');
}

function stopAudio() {
  if (__activeAudioSource) { try { __activeAudioSource.stop(); } catch (e) {} __activeAudioSource = null; }
  const st = $('audioPlayStatus');
  if (st) { st.className = 'status'; st.innerHTML = '⏹ Stopped.'; }
}

/* ── A/B Compare mode ──
   Purely a re-render of already-computed data for two chosen schemes
   from the SAME simulation run (same noise draw/power), so it's a fair
   side-by-side rather than two separate runs. ── */
function renderABSide(side, key, data) {
  const info = SCHEME_INFO[key]; if (!info) return;
  const noisyArr = data['s_' + key + 'N'];
  const demodArr = data['d_' + key];
  const snrVal   = data['snr_' + key];
  const { preRoll, nM } = data;
  if (!noisyArr || !demodArr) return;

  const noisySeg = Array.from(noisyArr.slice(preRoll, preRoll + nM));
  const demodSeg = Array.from(demodArr.slice(0, nM));
  drawWave('c_ab_mod_' + side, noisySeg, info.color, 'raw');
  drawWave('c_ab_dem_' + side, demodSeg, info.color, 'raw');

  const lm = $('abLabelMod' + side), ld = $('abLabelDem' + side);
  if (lm) { lm.textContent = side + ' — ' + info.label + ' (noisy)'; lm.style.color = info.color; }
  if (ld) { ld.textContent = side + ' — ' + info.label + ' (demod)'; ld.style.color = info.color; }
  const snrEl = $('abSNR' + side);
  if (snrEl) snrEl.textContent = isFinite(snrVal) ? snrVal.toFixed(2) + ' dB' : '∞';
}

function updateABCompare() {
  const data = window.__lastSim; if (!data) return;
  const selA = $('abSchemeA'), selB = $('abSchemeB');
  if (!selA || !selB) return;
  renderABSide('A', selA.value, data);
  renderABSide('B', selB.value, data);
}

/* ── Analytical (textbook, single-tone) vs simulated (Monte-Carlo) SNR ──
   γ = Ac²/(2·N0·W) is only an approximate channel-SNR reference: the
   simulator injects broadband time-domain AWGN of power σ² rather than
   a fixed-bandwidth channel, so N0 ≈ 2σ²/fs treats that variance as
   spread evenly over the Nyquist band. Good enough for a sanity check
   and an error-% ballpark, not a precision benchmark — see the panel's
   own formula-note in the HTML for the same caveat, shown to the user. */
function updateAnalyticalSNR(data) {
  const tbody = $('analyticalSnrBody'), gEl = $('analyticalGamma');
  if (!tbody) return;
  const { fc, fs, Ac, mu, kp, betaFM, msgBW, fm, nPow,
          snr_am, snr_fm, snr_pm, snr_dsb, snr_ssb } = data;

  const W = msgBW || fm || 1000;
  if (!(nPow > 0) || !(fs > 0) || !(W > 0)) {
    tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;color:var(--dim)">Set Noise σ² &gt; 0 (sidebar) to compute a finite channel SNR for comparison.</td></tr>';
    if (gEl) gEl.textContent = 'γ undefined while σ² = 0 (noiseless channel).';
    return;
  }

  const N0    = 2 * nPow / fs;
  const gamma = (Ac * Ac) / (2 * N0 * W);
  const gammaDB = 10 * Math.log10(Math.max(gamma, 1e-12));

  const rows = [
    ['AM',     (mu * mu / 2) * gamma,                     snr_am],   /* Ac²μ²Pm/(2N0W), Pm=½ → γμ²/2 */
    ['DSB-SC', 0.5 * gamma,                               snr_dsb],  /* Ac²Pm/(2N0W), Pm=½ → γ/2 */
    ['SSB-SC', 0.25 * gamma,                              snr_ssb],  /* Ac²Pm/(4N0W), Pm=½ → γ/4 */
    ['FM',     1.5 * betaFM * betaFM * gamma,             snr_fm],   /* (3/2)β²γ, γ over message band W */
    ['PM',     0.5 * kp * kp * gamma,                     snr_pm],
  ];

  tbody.innerHTML = rows.map(([label, analytical, simulated]) => {
    const aDB  = 10 * Math.log10(Math.max(analytical, 1e-12));
    const sOk  = isFinite(simulated);
    const err  = sOk ? ((simulated - aDB) / (Math.abs(aDB) || 1)) * 100 : null;
    const errTxt = err === null ? '—' : (err >= 0 ? '+' : '') + err.toFixed(1) + '%';
    const errColor = err === null ? 'var(--dim)'
                    : Math.abs(err) < 25 ? 'var(--green)'
                    : Math.abs(err) < 60 ? 'var(--col-car)' : 'var(--red)';
    return `<tr>
      <td>${label}</td>
      <td>${aDB.toFixed(2)} dB</td>
      <td>${sOk ? simulated.toFixed(2) + ' dB' : '∞'}</td>
      <td style="color:${errColor}">${errTxt}</td>
    </tr>`;
  }).join('');

  if (gEl) gEl.textContent =
    `γ (channel SNR, Ac²/2N0W) ≈ ${gammaDB.toFixed(2)} dB   |   N0 ≈ ${N0.toExponential(2)} (from σ²=${nPow.toFixed(4)}, fs=${fmtHz(fs)})   |   W ≈ ${fmtHz(W)}`;
}

/* ── Mini user-study / feedback log (localStorage-backed) ── */
const FEEDBACK_KEY = 'analogSim_userStudyFeedback_v1';

function loadFeedback() {
  try { return JSON.parse(localStorage.getItem(FEEDBACK_KEY) || '[]'); } catch (e) { return []; }
}
function saveFeedback(arr) {
  try { localStorage.setItem(FEEDBACK_KEY, JSON.stringify(arr)); } catch (e) { console.error('Feedback save failed:', e); }
}

function submitFeedback() {
  const idEl = $('fbStudentId'), schemeEl = $('fbScheme'), clarityEl = $('fbClarity'),
        usefulEl = $('fbUseful'), commentEl = $('fbComment'), st = $('fbStatus');

  const clarity = clarityEl ? Number(clarityEl.value) : NaN;
  const useful  = usefulEl  ? Number(usefulEl.value)  : NaN;
  if (!clarity || !useful) {
    if (st) { st.className = 'status error'; st.innerHTML = '❌ Please set both Clarity and Usefulness ratings before recording.'; }
    return;
  }

  const entry = {
    ts: new Date().toISOString(),
    id: ((idEl && idEl.value) || '').trim() || 'anon',
    scheme: schemeEl ? schemeEl.value : '',
    clarity, useful,
    comment: ((commentEl && commentEl.value) || '').trim(),
  };
  const arr = loadFeedback();
  arr.push(entry);
  saveFeedback(arr);

  if (idEl) idEl.value = '';
  if (commentEl) commentEl.value = '';
  renderFeedback();
  if (st) { st.className = 'status'; st.innerHTML = `✅ Response recorded — thank you! (${arr.length} total so far)`; }
}

function renderFeedback() {
  const arr = loadFeedback();
  const tb = $('fbTableBody');
  if (tb) {
    const esc = s => String(s == null ? '' : s).replace(/</g, '&lt;');
    tb.innerHTML = arr.slice().reverse().slice(0, 15).map(e =>
      `<tr><td>${esc(e.id)}</td><td>${esc(e.scheme)}</td><td>${e.clarity}</td><td>${e.useful}</td>` +
      `<td style="max-width:260px;white-space:normal">${esc(e.comment)}</td></tr>`
    ).join('') || '<tr><td colspan="5" style="text-align:center;color:var(--dim)">No responses yet.</td></tr>';
  }
  const n = arr.length;
  const avg = k => n ? (arr.reduce((s, e) => s + (Number(e[k]) || 0), 0) / n).toFixed(2) : '—';
  const sEl = $('fbSummary');
  if (sEl) sEl.textContent = `n = ${n}   |   Avg Clarity = ${avg('clarity')} / 5   |   Avg Usefulness = ${avg('useful')} / 5`;
}

function exportFeedbackCSV() {
  const arr = loadFeedback();
  const st = $('fbStatus');
  if (!arr.length) {
    if (st) { st.className = 'status error'; st.innerHTML = '❌ No responses to export yet.'; }
    return;
  }
  const esc = s => '"' + String(s == null ? '' : s).replace(/"/g, '""') + '"';
  const header = ['timestamp', 'student_id', 'scheme', 'clarity_1to5', 'usefulness_1to5', 'comment'];
  const lines = [header.join(',')];
  arr.forEach(e => lines.push([e.ts, e.id, e.scheme, e.clarity, e.useful, e.comment].map(esc).join(',')));

  const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `UserStudyFeedback_${ts}.csv`;
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  URL.revokeObjectURL(a.href);
  if (st) { st.className = 'status'; st.innerHTML = `⭳ Exported ${arr.length} response(s).`; }
}

function clearFeedback() {
  if (!confirm('Clear all locally stored feedback responses? This cannot be undone.')) return;
  saveFeedback([]);
  renderFeedback();
  const st = $('fbStatus');
  if (st) { st.className = 'status'; st.innerHTML = '🗑 All responses cleared.'; }
}

window.addEventListener('load', renderFeedback);

window.runSim = runSim;
window.resetParams = resetParams;
window.exportTXT = exportTXT;
window.openManual = openManual;
window.closeManual = closeManual;
window.toggleAnim = toggleAnim;
window.toggleVoiceMode = toggleVoiceMode;
window.resetVoiceCapture = resetVoiceCapture;
window.handleVoiceFileUpload = handleVoiceFileUpload;
window.updateSingleNoisePreview = updateSingleNoisePreview;
window.playScheme = playScheme;
window.stopAudio = stopAudio;
window.updateABCompare = updateABCompare;
window.submitFeedback = submitFeedback;
window.exportFeedbackCSV = exportFeedbackCSV;
window.clearFeedback = clearFeedback;
})();

/* ──────────── SECTION 2: ADVANCED (VSB · PPM · PCM · METRICS) ──────────── */
(function(){
'use strict';
/* ══ ANALOG COMMUNICATION SIMULATOR — advanced.js v1.0 ══
   Page 2: VSB / PPM / PCM modulation schemes, plus Figure-of-Merit,
   power efficiency, the FM threshold effect, and pre-/de-emphasis.
   Self-contained — does not touch or depend on script.js. */

const PI2 = 2 * Math.PI;
const $   = id => document.getElementById(id);

/* Canvas APIs don't resolve CSS custom properties, so every color handed
   to a draw*() function must be a literal — these mirror style.css /
   advanced.css's :root tokens. */
const COL = {
  msg: '#29b8e8', car: '#f0a020', am: '#ff5555', fm: '#00ee88', pm: '#cc77ff',
  dsb: '#ff9d5c', ssb: '#4de6c8', pam: '#ffcc33', pwm: '#ff5fa2',
  vsb: '#ff7a45', ppm: '#7affc4', pcm: '#b98cff',
  green: '#00ff88', red: '#ff4d6d', dim: '#5a7a96', fft: '#ffd24d',
};

function numOr(id, def) {
  const el = $(id); if (!el) return def;
  const v = parseFloat(el.value);
  return isNaN(v) ? def : v;
}
function fmtHz(f) {
  if (f >= 1e9) return (f / 1e9).toFixed(3) + ' GHz';
  if (f >= 1e6) return (f / 1e6).toFixed(3) + ' MHz';
  if (f >= 1e3) return (f / 1e3).toFixed(2) + ' kHz';
  return f.toFixed(0) + ' Hz';
}
function aMin(a) { let m = Infinity;  for (let i = 0; i < a.length; i++) if (a[i] < m) m = a[i]; return m; }
function aMax(a) { let m = -Infinity; for (let i = 0; i < a.length; i++) if (a[i] > m) m = a[i]; return m; }

/* ── O(n) running-sum low-pass (reconstruction) filter — same construction
   as the main simulator's lpfRun(), used here for coherent-detector and
   ZOH-reconstruction low-pass stages. ── */
function lpfRun(src, win) {
  const n = src.length, dst = new Float32Array(n);
  let s = 0, c = 0;
  for (let j = 0; j < Math.min(win, n); j++) { s += src[j]; c++; }
  for (let i = 0; i < n; i++) {
    if (i + win < n) { s += src[i + win]; c++; }
    dst[i] = s / c;
    if (i - win >= 0) { s -= src[i - win]; c--; }
  }
  return dst;
}

/* ── Lag-aligned output SNR, identical method to the main simulator's
   calcSNR(): correlate to find the reconstruction filter's group delay,
   then compare error power to reference power at that best lag. ── */
function calcSNR(ref, sig) {
  const n = Math.min(ref.length, sig.length);
  let sp = 0;
  for (let i = 0; i < n; i++) sp += ref[i] * ref[i];
  sp /= n;
  if (sp < 1e-14) return 0;
  const maxLag = Math.min(Math.floor(n * 0.25), 300);
  let bestLag = 0, bestCorr = -Infinity;
  for (let lag = 0; lag <= maxLag; lag++) {
    let corr = 0; const len = n - lag;
    for (let i = 0; i < len; i++) corr += ref[i] * sig[i + lag];
    if (corr > bestCorr) { bestCorr = corr; bestLag = lag; }
  }
  const len = n - bestLag;
  let num = 0, den = 0;
  for (let i = 0; i < len; i++) { num += ref[i] * sig[i + bestLag]; den += sig[i + bestLag] * sig[i + bestLag]; }
  if (den < 1e-14) return 0;
  const sc = num / den;
  let ep = 0;
  for (let i = 0; i < len; i++) { const e = ref[i] - sc * sig[i + bestLag]; ep += e * e; }
  ep /= len;
  return ep < 1e-14 ? Infinity : 10 * Math.log10(sp / ep);
}

/* ══ CANVAS HELPERS ══ */
function setupCanvas(cvs) {
  const r = cvs.getBoundingClientRect();
  const W = r.width || cvs.offsetWidth || 300;
  const H = r.height || cvs.offsetHeight || 80;
  const dpr = window.devicePixelRatio || 1;
  cvs.width = Math.round(W * dpr); cvs.height = Math.round(H * dpr);
  const ctx = cvs.getContext('2d'); ctx.scale(dpr, dpr);
  return { ctx, W, H };
}
function drawGrid(ctx, W, H) {
  ctx.lineWidth = 0.5; ctx.strokeStyle = 'rgba(255,255,255,0.045)';
  for (let y = H / 4; y < H; y += H / 4) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  for (let x = W / 4; x < W; x += W / 4) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.beginPath(); ctx.moveTo(0, H / 2); ctx.lineTo(W, H / 2); ctx.stroke();
}

/* Plain connected-line waveform plot. `sig2` (optional, dashed) overlays
   a reference curve — used to show the original message under a
   recovered/demodulated signal. */
function drawLine(id, sig, color, sig2, color2) {
  const cvs = $(id); if (!cvs || !sig || !sig.length) return;
  const { ctx, W, H } = setupCanvas(cvs);
  ctx.fillStyle = '#070b10'; ctx.fillRect(0, 0, W, H);
  drawGrid(ctx, W, H);
  const pad = 7, n = sig.length;
  const PW = Math.max(2, Math.floor(W));
  let mn = aMin(sig), mx = aMax(sig);
  if (sig2 && sig2.length) { mn = Math.min(mn, aMin(sig2)); mx = Math.max(mx, aMax(sig2)); }
  const rng = (mx - mn) || 1;
  const toY = v => H - pad - ((v - mn) / rng) * (H - 2 * pad);

  function stroke(arr, col, dashed) {
    ctx.strokeStyle = col; ctx.lineWidth = 1.5;
    ctx.shadowColor = col; ctx.shadowBlur = 4;
    ctx.setLineDash(dashed ? [3, 3] : []);
    ctx.beginPath();
    for (let px = 0; px < PW; px++) {
      const i = Math.min(n - 1, Math.floor(px * n / PW));
      const y = toY(arr[i]);
      px === 0 ? ctx.moveTo(px, y) : ctx.lineTo(px, y);
    }
    ctx.stroke();
    ctx.setLineDash([]); ctx.shadowBlur = 0;
  }
  if (sig2 && sig2.length) stroke(sig2, color2 || 'rgba(255,255,255,0.35)', true);
  stroke(sig, color, false);
}

/* Step/pulse-train plot (PPM pulses, PCM bit stream) — same line drawer
   works fine since the arrays already hold 0/1-style step data, but we
   skip the shadow blur for crisper edges. */
function drawStep(id, sig, color) {
  const cvs = $(id); if (!cvs || !sig || !sig.length) return;
  const { ctx, W, H } = setupCanvas(cvs);
  ctx.fillStyle = '#070b10'; ctx.fillRect(0, 0, W, H);
  drawGrid(ctx, W, H);
  const pad = 8, n = sig.length;
  const PW = Math.max(2, Math.floor(W));
  const mn = aMin(sig), mx = aMax(sig);
  const rng = (mx - mn) || 1;
  const toY = v => H - pad - ((v - mn) / rng) * (H - 2 * pad);
  ctx.strokeStyle = color; ctx.lineWidth = 1.4;
  ctx.shadowColor = color; ctx.shadowBlur = 5;
  ctx.beginPath();
  let prevY = null;
  for (let px = 0; px < PW; px++) {
    const i = Math.min(n - 1, Math.floor(px * n / PW));
    const y = toY(sig[i]);
    if (px === 0) { ctx.moveTo(px, y); }
    else { ctx.lineTo(px, prevY); ctx.lineTo(px, y); }
    prevY = y;
  }
  ctx.stroke(); ctx.shadowBlur = 0;
}

/* Stem/line spectrum — draws vertical stems at given frequencies with
   given relative heights (0..1), inside a window [fLo, fHi]. Used for
   VSB since a single-tone message has an exact, known line spectrum
   (cheaper & more legible than a numerical DFT for this case). */
function drawStems(id, stems, fLo, fHi, fc) {
  const cvs = $(id); if (!cvs) return;
  const { ctx, W, H } = setupCanvas(cvs);
  ctx.fillStyle = '#070b10'; ctx.fillRect(0, 0, W, H);
  drawGrid(ctx, W, H);
  const pad_b = 14, pad_t = 6, plotH = H - pad_b - pad_t;
  const fSpan = (fHi - fLo) || 1;
  const toX = f => ((f - fLo) / fSpan) * (W - 8) + 4;

  stems.forEach(s => {
    const px = toX(s.f);
    const bH = Math.max(0, Math.min(1, s.h)) * plotH;
    const stemW = 5;
    const g = ctx.createLinearGradient(px, H - pad_b - bH, px, H - pad_b);
    g.addColorStop(0, s.color); g.addColorStop(1, s.color + '22');
    ctx.fillStyle = g;
    ctx.fillRect(px - stemW / 2, H - pad_b - bH, stemW, Math.max(1, bH));
    ctx.shadowColor = s.color; ctx.shadowBlur = 7;
    ctx.fillStyle = s.color;
    ctx.beginPath(); ctx.arc(px, H - pad_b - bH, 2.4, 0, PI2); ctx.fill();
    ctx.shadowBlur = 0;
    if (s.label) {
      ctx.fillStyle = s.color; ctx.font = 'bold 7px JetBrains Mono,monospace'; ctx.textAlign = 'center';
      ctx.fillText(s.label, px, H - pad_b - bH - 5);
    }
  });

  ctx.fillStyle = '#5a7a96'; ctx.font = '7px JetBrains Mono,monospace'; ctx.textAlign = 'center';
  const fmtF = f => f >= 1e6 ? (f / 1e6).toFixed(2) + 'M' : f >= 1000 ? (f / 1000).toFixed(2) + 'k' : f.toFixed(0);
  [[fLo, 0], [(fLo + fHi) / 2, (W) / 2], [fHi, W - 4]].forEach(([f]) => {
    ctx.fillText(fmtF(f), toX(f), H - 1);
  });
  if (fc >= fLo && fc <= fHi) {
    const fcPx = toX(fc);
    ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.lineWidth = 0.8; ctx.setLineDash([2, 3]);
    ctx.beginPath(); ctx.moveTo(fcPx, pad_t); ctx.lineTo(fcPx, H - pad_b); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(255,255,255,0.5)'; ctx.font = 'bold 7px JetBrains Mono,monospace';
    ctx.fillText('fc', fcPx, pad_t + 7);
  }
}

/* Generic multi-series line chart with linear axes — used for the FM
   threshold curve and the pre/de-emphasis PSD comparison. `series` is
   an array of {xs:[], ys:[], color}. `marker` (optional) draws a
   vertical dashed line + label at a given x. */
function drawXYChart(id, series, xMin, xMax, yMin, yMax, xLabel, yLabel, marker) {
  const cvs = $(id); if (!cvs) return;
  const { ctx, W, H } = setupCanvas(cvs);
  ctx.fillStyle = '#070b10'; ctx.fillRect(0, 0, W, H);
  const padL = 30, padR = 8, padT = 8, padB = 16;
  const plotW = W - padL - padR, plotH = H - padT - padB;

  ctx.strokeStyle = 'rgba(255,255,255,0.06)'; ctx.lineWidth = 0.5;
  for (let i = 0; i <= 4; i++) {
    const y = padT + (i / 4) * plotH;
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
  }
  const toX = x => padL + ((x - xMin) / (xMax - xMin || 1)) * plotW;
  const toY = y => padT + plotH - ((y - yMin) / (yMax - yMin || 1)) * plotH;

  series.forEach(s => {
    ctx.strokeStyle = s.color; ctx.lineWidth = 1.6;
    ctx.shadowColor = s.color; ctx.shadowBlur = 4;
    ctx.beginPath();
    for (let i = 0; i < s.xs.length; i++) {
      const x = toX(s.xs[i]), y = toY(Math.max(yMin, Math.min(yMax, s.ys[i])));
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.stroke(); ctx.shadowBlur = 0;
  });

  if (marker != null) {
    const mx = toX(marker);
    ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.moveTo(mx, padT); ctx.lineTo(mx, padT + plotH); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(255,255,255,0.55)'; ctx.font = 'bold 7px JetBrains Mono,monospace'; ctx.textAlign = 'center';
    ctx.fillText('threshold', mx, padT + 8);
  }

  ctx.fillStyle = '#5a7a96'; ctx.font = '7px JetBrains Mono,monospace'; ctx.textAlign = 'right';
  ctx.fillText(yMax.toFixed(0), padL - 3, padT + 6);
  ctx.fillText(yMin.toFixed(0), padL - 3, padT + plotH);
  ctx.textAlign = 'center';
  ctx.fillText(xMin.toFixed(0), padL, H - 2);
  ctx.fillText(xMax.toFixed(0), W - padR, H - 2);
  if (xLabel) ctx.fillText(xLabel, padL + plotW / 2, H - 2);
}

/* Simple vertical bar chart for named values (FoM comparison, power split). */
function drawBarChart(id, labels, values, colors, maxVal, labelVals) {
  const cvs = $(id); if (!cvs) return;
  const { ctx, W, H } = setupCanvas(cvs);
  ctx.fillStyle = '#070b10'; ctx.fillRect(0, 0, W, H);
  const padB = 16, padT = 8;
  const plotH = H - padB - padT;
  const n = values.length;
  const slot = W / n;
  const mx = maxVal != null ? maxVal : Math.max(1e-9, aMax(values)) * 1.15;
  const labs = labelVals || values;
  for (let i = 0; i < n; i++) {
    const bw = slot * 0.5;
    const bx = i * slot + (slot - bw) / 2;
    const bH = Math.max(1, (Math.min(values[i], mx) / mx) * plotH);
    const g = ctx.createLinearGradient(bx, H - padB - bH, bx, H - padB);
    g.addColorStop(0, colors[i]); g.addColorStop(1, colors[i] + '25');
    ctx.fillStyle = g;
    ctx.fillRect(bx, H - padB - bH, bw, bH);
    ctx.fillStyle = colors[i]; ctx.font = 'bold 8px JetBrains Mono,monospace'; ctx.textAlign = 'center';
    ctx.fillText(labs[i].toFixed(2), bx + bw / 2, H - padB - bH - 3);
    ctx.fillStyle = '#5a7a96'; ctx.font = '7px JetBrains Mono,monospace';
    ctx.fillText(labels[i], bx + bw / 2, H - 3);
  }
}

/* ══ TIME-BASE HELPER — mirrors the main simulator's auto fs/T logic ══ */
function autoTime(fSlow, fHigh, cycles) {
  const fs = Math.max(2000, 12 * fHigh);
  const T = (cycles || 3) / Math.max(1, fSlow);
  const N = Math.max(200, Math.min(20000, Math.floor(T * fs)));
  const t = new Float32Array(N);
  for (let i = 0; i < N; i++) t[i] = i / fs;
  return { fs, N, t };
}

/* ════════════════════════════════════════════════════════════════
   VSB — Vestigial Sideband
   For a single-tone message, DSB-SC has two exact spectral lines at
   fc±fm of equal amplitude Ac·Am/2. A VSB filter with the standard
   odd-symmetric roll-off around fc keeps one sideband in full and lets
   a fraction v ("vestige") of the other through. v=0 reduces to pure
   SSB (one sideband only); v=1 reduces to full DSB-SC.
   ════════════════════════════════════════════════════════════════ */
function runVSB() {
  const fm = numOr('v_fm', 1000), Am = numOr('v_Am', 1);
  const fc = numOr('v_fc', 10000), Ac = numOr('v_Ac', 1);
  const vPct = numOr('v_vestige', 30);
  const v = Math.max(0, Math.min(100, vPct)) / 100;

  const { fs, N, t } = autoTime(fm, fc + fm, 3);
  const wm = PI2 * fm, wc = PI2 * fc;
  const A = Ac * Am / 2;

  const m = new Float32Array(N);
  const s = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    m[i] = Am * Math.cos(wm * t[i]);
    s[i] = A * Math.cos((wc + wm) * t[i]) + v * A * Math.cos((wc - wm) * t[i]);
  }

  /* Coherent detection: multiply by local carrier, then low-pass. */
  const mixed = new Float32Array(N);
  for (let i = 0; i < N; i++) mixed[i] = s[i] * Math.cos(wc * t[i]);
  const winLen = Math.max(3, Math.round(fs / (fc * 0.5)));
  const lpf = lpfRun(mixed, winLen);
  const dcRemoved = new Float32Array(N);
  let mean = 0; for (let i = 0; i < N; i++) mean += lpf[i]; mean /= N;
  const scale = A * (1 + v) / 2; /* theoretical low-passed amplitude: 0.5·A·(1+v)·cos(ωm t) */
  for (let i = 0; i < N; i++) dcRemoved[i] = (lpf[i] - mean) * (Am / (scale || 1e-9));

  drawLine('c_vsb', s, COL.vsb);
  drawLine('c_vsb_demod', dcRemoved.slice(0, N), '#ffb38a', m, COL.msg);

  const span = 1.8 * fm;
  drawStems('c_vsb_spec', [
    { f: fc - fm, h: v, color: '#ff9d6c', label: v > 0.03 ? 'LSB' : '' },
    { f: fc + fm, h: 1, color: COL.vsb, label: 'USB' },
  ], fc - span, fc + span, fc);

  const bw = fm * (1 + v);
  const snr = calcSNR(Array.from(m), Array.from(dcRemoved));
  const powUSB = (A * A) / 2, powLSB = (v * v * A * A) / 2; /* LSB amplitude is v×USB, so power ratio is v² */
  const powRatio = powLSB / (powUSB || 1e-9);

  $('r_vsb_bw').textContent = fmtHz(bw);
  $('r_vsb_bw_sub').textContent = `SSB ${fmtHz(fm)} ↔ DSB ${fmtHz(2 * fm)}`;
  $('r_vsb_vest').textContent = (v * 100).toFixed(0) + '%';
  $('r_vsb_vest_sub').textContent = v === 0 ? 'pure SSB' : (v === 1 ? 'pure DSB' : 'partial LSB kept');
  $('r_vsb_pow').textContent = (powRatio * 100).toFixed(1) + '%';
  $('r_vsb_pow_sub').textContent = 'LSB power ÷ USB power';
  $('r_vsb_snr').textContent = isFinite(snr) ? snr.toFixed(1) : '∞';
}

/* ════════════════════════════════════════════════════════════════
   PPM — Pulse Position Modulation
   Fixed-height, fixed-width pulses on a slotted grid of period
   Tp = 1/fp; each pulse's position is shifted from the centre of its
   slot by an amount proportional to the message sample at that slot.
   ════════════════════════════════════════════════════════════════ */
function runPPM() {
  const fm = numOr('p_fm', 1000), Am = numOr('p_Am', 1);
  const fp = numOr('p_fp', 8000);
  const shiftPct = numOr('p_shift', 35);
  const shiftFrac = Math.max(1, Math.min(49, shiftPct)) / 100;

  const Tp = 1 / fp;
  const { fs, N, t } = autoTime(fm, Math.max(fp * 6, fm * 12), 3);
  const wm = PI2 * fm;
  const pulseW = 0.06 * Tp; /* fixed narrow pulse width */

  const m = new Float32Array(N);
  for (let i = 0; i < N; i++) m[i] = Am * Math.cos(wm * t[i]);

  const s = new Float32Array(N);
  const T = N / fs;
  const nSlots = Math.ceil(T / Tp) + 1;
  const slotShift = []; /* actual time-shift used per slot, for demod */
  for (let k = 0; k < nSlots; k++) {
    const nominalCenter = k * Tp + Tp / 2;
    const mk = Am * Math.cos(wm * nominalCenter);
    const shift = shiftFrac * (Tp / 2) * (mk / (Am || 1e-9));
    const center = nominalCenter + shift;
    slotShift.push({ nominalCenter, center });
    const i0 = Math.max(0, Math.floor((center - pulseW / 2) * fs));
    const i1 = Math.min(N - 1, Math.ceil((center + pulseW / 2) * fs));
    for (let i = i0; i <= i1; i++) s[i] = 1;
  }

  /* Demod: for each slot, recover message estimate from the actual
     pulse shift, then zero-order-hold it across the slot. */
  const d = new Float32Array(N);
  for (let k = 0; k < nSlots; k++) {
    const { nominalCenter, center } = slotShift[k];
    const shift = center - nominalCenter;
    const est = (shift / (shiftFrac * (Tp / 2))) * Am;
    const i0 = Math.max(0, Math.floor(k * Tp * fs));
    const i1 = Math.min(N, Math.floor((k + 1) * Tp * fs));
    for (let i = i0; i < i1; i++) d[i] = est;
  }
  const smoothWin = Math.max(3, Math.round(fs / (fm * 8)));
  const dSmooth = lpfRun(d, smoothWin);

  drawLine('c_ppm', s, COL.ppm, m.map(v => v / Am * 0.9), 'rgba(255,255,255,0.3)');
  drawLine('c_ppm_demod', dSmooth, '#a8ffdd', m, COL.msg);

  const nyquistOK = fp >= 2 * fm;
  $('ppmwarn').style.display = nyquistOK ? 'none' : 'block';
  const bwApprox = 1 / (2 * shiftFrac * (Tp / 2)) / 2; /* rough: inverse of min resolvable pulse spacing */
  const snr = calcSNR(Array.from(m), Array.from(dSmooth));

  $('r_ppm_fp').textContent = fmtHz(fp);
  $('r_ppm_fp_sub').textContent = `Tp = ${(Tp * 1e6).toFixed(1)} µs`;
  $('r_ppm_shift').textContent = '±' + (shiftFrac * 100).toFixed(0) + '%';
  $('r_ppm_shift_sub').textContent = 'of half-slot (Tp/2)';
  $('r_ppm_bw').textContent = fmtHz(Math.max(bwApprox, fp));
  $('r_ppm_bw_sub').textContent = '≈ pulse-edge bandwidth';
  $('r_ppm_snr').textContent = isFinite(snr) ? snr.toFixed(1) : '∞';
}

/* ════════════════════════════════════════════════════════════════
   PCM — Pulse Code Modulation (basic: sample → quantize → encode)
   Bridges analog → digital: shown as the quantized staircase, the
   serialized NRZ bit stream, and the low-pass-reconstructed output,
   with theoretical vs measured SQNR as the headline metric.
   ════════════════════════════════════════════════════════════════ */
function runPCM() {
  const fm = numOr('c_pcmfm', 1000), Am = numOr('c_Am', 1);
  const fsPcm = numOr('c_fspcm', 8000);
  const bits = Math.round(Math.max(1, Math.min(8, numOr('c_bits', 4))));

  const Ts = 1 / fsPcm;
  const { fs, N, t } = autoTime(fm, Math.max(fsPcm * bits, fm * 12), 3);
  const wm = PI2 * fm;
  const levels = Math.pow(2, bits);
  const step = (2 * Am) / (levels - 1 || 1);

  const m = new Float32Array(N);
  for (let i = 0; i < N; i++) m[i] = Am * Math.cos(wm * t[i]);

  const T = N / fs;
  const nSamp = Math.ceil(T / Ts) + 1;
  const qSamples = new Float32Array(nSamp);
  const bitsOut = [];
  for (let k = 0; k < nSamp; k++) {
    const tk = k * Ts;
    const mk = Am * Math.cos(wm * tk);
    let idx = Math.round((mk + Am) / step);
    idx = Math.max(0, Math.min(levels - 1, idx));
    qSamples[k] = idx * step - Am;
    for (let b = bits - 1; b >= 0; b--) bitsOut.push((idx >> b) & 1);
  }

  /* Quantized staircase (ZOH) at full sample rate `t` */
  const q = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const k = Math.min(nSamp - 1, Math.floor(t[i] / Ts));
    q[i] = qSamples[k];
  }
  /* NRZ bit stream, rendered on the same time base */
  const fb = fsPcm * bits;
  const Tb = 1 / fb;
  const bitWave = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const bIdx = Math.min(bitsOut.length - 1, Math.floor(t[i] / Tb));
    bitWave[i] = bitsOut[bIdx] || 0;
  }
  /* Reconstruction: LPF the staircase */
  const smoothWin = Math.max(3, Math.round(fs / (fm * 6)));
  const recon = lpfRun(q, smoothWin);

  drawLine('c_pcm_quant', q, COL.pcm, m, COL.msg);
  drawStep('c_pcm_bits', bitWave, '#d6bbff');
  drawLine('c_pcm_recon', recon, '#c7a8ff', m, COL.msg);

  /* SQNR — theoretical (full-scale sine, standard mid-rise quantizer)
     vs measured from actual sample-vs-quantized-sample error power. */
  let sigPow = 0, errPow = 0;
  for (let k = 0; k < nSamp; k++) {
    const tk = k * Ts, mk = Am * Math.cos(wm * tk);
    sigPow += mk * mk;
    errPow += (mk - qSamples[k]) * (mk - qSamples[k]);
  }
  sigPow /= nSamp; errPow /= nSamp;
  const sqnrMeasured = errPow < 1e-14 ? Infinity : 10 * Math.log10(sigPow / errPow);
  const sqnrTheory = 6.02 * bits + 1.76;
  const snrRecon = calcSNR(Array.from(m), Array.from(recon));

  $('r_pcm_bits').textContent = bits + '-bit';
  $('r_pcm_bits_sub').textContent = levels + ' levels';
  $('r_pcm_rate').textContent = fmtHz(fb);
  $('r_pcm_rate_sub').textContent = `${fmtHz(fsPcm)} × ${bits} bits`;
  $('r_pcm_sqnr_th').textContent = sqnrTheory.toFixed(1) + ' dB';
  $('r_pcm_sqnr_th_sub').textContent = '6.02·N + 1.76';
  $('r_pcm_sqnr_m').textContent = isFinite(sqnrMeasured) ? sqnrMeasured.toFixed(1) + ' dB' : '∞';
  $('r_pcm_sqnr_m_sub').textContent = 'measured, this tone';
  $('r_pcm_snr').textContent = isFinite(snrRecon) ? snrRecon.toFixed(1) : '∞';
}

/* ════════════════════════════════════════════════════════════════
   FIGURE OF MERIT (FoM = output SNR ÷ channel SNR) — standard
   single-tone textbook comparison formulas (Haykin / Carlson), each
   driven live from the sidebar's modulation-index fields. Pn = 0.5
   is the normalized power of a sinusoidal message (Am folds out of
   the FoM ratio, so only the index matters).
   ════════════════════════════════════════════════════════════════ */
function computeFoM() {
  const mu = numOr('a_mu', 0.5);
  const beta = numOr('a_beta', 2);
  const kp = numOr('a_kp', 1.5);
  const Pn = 0.5;

  const fomAM  = (mu * mu * Pn) / (1 + mu * mu * Pn);
  const fomDSB = 1;
  const fomSSB = 1;
  const fomVSB = 1; /* same baseband SNR ratio as DSB/SSB for a distortionless VSB filter */
  const fomFM  = 3 * beta * beta * (beta + 1) * Pn * 2; /* 3β²(β+1) for Pn=0.5 tone, standard form */
  const fomPM  = kp * kp * Pn; /* PM: kp^2*Pn = kp^2/2 for a tone — same as the Listen & Tools analytical value (gamma*kp^2/2) */

  const rows = [
    ['AM',     fomAM,  'var(--col-am)',  COL.am,  'μ²Pn/(1+μ²Pn)'],
    ['DSB-SC', fomDSB, 'var(--col-dsb)', COL.dsb, '= 1 (reference)'],
    ['SSB-SC', fomSSB, 'var(--col-ssb)', COL.ssb, '= 1 (same as DSB)'],
    ['VSB',    fomVSB, 'var(--col-vsb)', COL.vsb, '≈ 1 (ideal filter)'],
    ['FM',     fomFM,  'var(--col-fm)',  COL.fm,  '3β²(β+1) vs Carson-BW CNR'],
    ['PM',     fomPM,  'var(--col-pm)',  COL.pm,  'kp²Pn'],
  ];
  $('fomTable').innerHTML = rows.map(([l, v, c, , f]) =>
    `<div class="metric"><div class="m-label">${l}</div>` +
    `<div class="m-val" style="color:${c}">${v.toFixed(2)}×</div>` +
    `<div class="m-sub">${f}</div></div>`).join('');

  drawBarChart('c_fom', rows.map(r => r[0]), rows.map(r => r[1]), rows.map(r => r[3]), 30);

  /* ── Power efficiency: what % of transmitted power carries the
     message (sidebands) vs is "wasted" on the unmodulated carrier —
     the classic AM-vs-DSB-SC comparison. ── */
  const etaAM = (mu * mu * Pn) / (1 + mu * mu * Pn) * 100;
  $('r_eta_am_side').textContent = etaAM.toFixed(1) + '%';
  $('r_eta_am_car').textContent = (100 - etaAM).toFixed(1) + '%';
  $('r_eta_dsb_side').textContent = '100.0%';
  $('r_eta_dsb_car').textContent = '0.0%';
  drawBarChart('c_eta', ['AM side', 'AM carr', 'DSB side', 'DSB carr'],
    [etaAM, 100 - etaAM, 100, 0],
    [COL.am, COL.dim, COL.dsb, COL.dim], 100);
}

/* ════════════════════════════════════════════════════════════════
   FM THRESHOLD EFFECT — above threshold, FM's output SNR tracks the
   channel CNR with a fixed processing-gain offset of 3β²(β+1); below
   threshold, impulsive "click noise" from the discriminator makes
   output SNR collapse toward the raw CNR. This uses a smooth logistic
   knee positioned at the classic rule-of-thumb threshold
   CNR_th ≈ 10 dB, rising with β — illustrative, matching the level of
   the main simulator's own "illustrative" BER-vs-SNR chart, not a
   substitute for the exact click-noise integral. ════════════════════ */
function computeThreshold() {
  const beta = numOr('a_beta', 2);
  const linGain = 3 * beta * beta * (beta + 1);
  const linGainDB = 10 * Math.log10(Math.max(linGain, 1e-9));
  const threshDB = 10 + 10 * Math.log10(1 + beta);

  const xs = [], ysIdeal = [], ysReal = [];
  for (let cnr = -5; cnr <= 40; cnr += 1) {
    const idealDB = cnr + linGainDB;
    const x = cnr - threshDB;
    const factor = 1 / (1 + Math.exp(-0.55 * x));
    const belowDB = cnr; /* no processing gain once clicks dominate */
    const outDB = belowDB + factor * (idealDB - belowDB);
    xs.push(cnr); ysIdeal.push(idealDB); ysReal.push(outDB);
  }
  drawXYChart('c_threshold',
    [
      { xs, ys: ysIdeal, color: 'rgba(0,238,136,0.35)' },
      { xs, ys: ysReal,  color: COL.fm },
    ], -5, 40, -5, Math.max(45, aMax(ysIdeal)), 'Channel CNR (dB)', 'Output SNR (dB)', threshDB);

  $('r_thresh_cnr').textContent = threshDB.toFixed(1) + ' dB';
  $('r_thresh_cnr_sub').textContent = 'rises with β';
  $('r_thresh_gain').textContent = linGainDB.toFixed(1) + ' dB';
  $('r_thresh_gain_sub').textContent = '3β²(β+1), above threshold';
  $('r_thresh_beta').textContent = beta.toFixed(2);
}

/* ════════════════════════════════════════════════════════════════
   PRE-EMPHASIS / DE-EMPHASIS — standard single-pole RC shaping.
   Pre-emphasis boosts the message at the transmitter above the
   turnover frequency f1 = 1/(2πRC); de-emphasis applies the exact
   inverse at the receiver, restoring a flat message spectrum while
   cutting the FM discriminator's triangular (∝f²) noise PSD at high
   frequencies — the standard reason for the ~13 dB broadcast-FM gain.
   ════════════════════════════════════════════════════════════════ */
function computeEmphasis() {
  const on = $('e_toggle').checked;
  const f1 = numOr('e_f1', 2122);
  const W = numOr('a_fm_bw', 15000); /* message/channel bandwidth for the improvement integral */
  const beta = numOr('a_beta', 2);
  const fm = numOr('a_fm_tone', 1000);

  const x = W / f1;
  const improvementDB = 10 * Math.log10(Math.pow(x, 3) / (3 * (x - Math.atan(x))));
  const betaEff = beta * Math.sqrt(1 + Math.pow(fm / f1, 2));

  $('r_emph_f1').textContent = fmtHz(f1);
  $('r_emph_f1_sub').textContent = 'turnover, RC = ' + (1e6 / PI2 / f1).toFixed(1) + ' µs';
  $('r_emph_improve').textContent = improvementDB.toFixed(1) + ' dB';
  $('r_emph_improve_sub').textContent = on ? 'active for W=' + fmtHz(W) : 'toggle ON to apply';
  $('r_emph_beta').textContent = on ? betaEff.toFixed(2) : beta.toFixed(2);
  $('r_emph_beta_sub').textContent = on ? `β boosted at fm=${fmtHz(fm)}` : 'pre-emphasis off';

  /* Analytic PSD curves over 0..W: flat FM discriminator noise (∝f²)
     with and without the de-emphasis roll-off applied. Normalized to
     1 at f=W for the "no de-emphasis" curve. */
  const xs = [], yFlatFM = [], yDeemph = [];
  const npts = 60;
  for (let i = 0; i <= npts; i++) {
    const f = (i / npts) * W;
    const triangular = (f / W) * (f / W); /* ∝ f² triangular FM noise PSD, normalized */
    const deemphResp = 1 / (1 + Math.pow(f / f1, 2)); /* |H_de(f)|² */
    xs.push(f);
    yFlatFM.push(triangular);
    yDeemph.push(on ? triangular * deemphResp : triangular);
  }
  drawXYChart('c_emphasis',
    [
      { xs, ys: yFlatFM, color: 'rgba(255,77,109,0.4)' },
      { xs, ys: yDeemph, color: on ? COL.green : COL.fm },
    ], 0, W, 0, 1.05, 'f (Hz)', 'Noise PSD (norm.)', null);
}

/* ════════════════════════════════════════════════════════════════
   RUN ALL / RESET / INIT
   ════════════════════════════════════════════════════════════════ */
let _runAllCount = 0;
function runAll() {
  _runAllCount++;
  /* Debug trace: open DevTools (F12) → Console tab and look for this line
     right after clicking RUN / UPDATE. If the numbers here don't match
     what you typed into the boxes, the page didn't pick up your edit —
     if they DO match here but the on-screen result panels still show the
     old numbers, the redraw itself is failing (different bug, tell us
     what error line appears right above/below this log). */
  console.log('[runAll] a_mu=', $('a_mu') && $('a_mu').value,
              ' a_beta=', $('a_beta') && $('a_beta').value,
              ' a_kp=', $('a_kp') && $('a_kp').value,
              ' a_fm_tone=', $('a_fm_tone') && $('a_fm_tone').value,
              ' a_fm_bw=', $('a_fm_bw') && $('a_fm_bw').value,
              ' e_f1=', $('e_f1') && $('e_f1').value,
              ' BUILD=', window.BUILD_ID);
  try { runVSB(); } catch (e) { console.error('VSB error', e); }
  try { runPPM(); } catch (e) { console.error('PPM error', e); }
  try { runPCM(); } catch (e) { console.error('PCM error', e); }
  try { computeFoM(); } catch (e) { console.error('FoM error', e); }
  try { computeThreshold(); } catch (e) { console.error('Threshold error', e); }
  try { computeEmphasis(); } catch (e) { console.error('Emphasis error', e); }
  const st = $('status_adv');
  if (st) {
    st.className = 'status';
    const av = id => { const el = $(id); return el ? el.value : '?'; };
    st.innerHTML = '✅ Update #' + _runAllCount + ' — read μ=' + av('a_mu') + ' β=' + av('a_beta') +
      ' kp=' + av('a_kp') + ' (build ' + window.BUILD_ID + ')';
  }
}

function resetAdvanced() {
  const defaults = {
    v_fm: 1000, v_Am: 1, v_fc: 10000, v_Ac: 1, v_vestige: 30,
    p_fm: 1000, p_Am: 1, p_fp: 8000, p_shift: 35,
    c_pcmfm: 1000, c_Am: 1, c_fspcm: 8000, c_bits: 4,
    a_mu: 0.5, a_beta: 2, a_kp: 1.5, a_fm_bw: 15000, a_fm_tone: 1000, e_f1: 2122,
  };
  for (const [id, val] of Object.entries(defaults)) { const el = $(id); if (el) el.value = val; }
  const e = $('e_toggle'); if (e) e.checked = true;
  runAll();
}

window.addEventListener('load', () => requestAnimationFrame(runAll));
let _rTimer = null;
window.addEventListener('resize', () => { clearTimeout(_rTimer); _rTimer = setTimeout(runAll, 150); });

/* ── Export every advanced-tab input + computed result to a .txt file,
   mirroring the main tab's exportTXT() format/style ── */
function exportAdvancedTXT() {
  try {
    const val = id => { const el = $(id); return el ? el.value : ''; };
    const txt = id => { const el = $(id); return el ? el.textContent : ''; };
    const chk = id => { const el = $(id); return el && el.checked ? 'ON' : 'off'; };

    const lines = [];
    lines.push('══════════════════════════════════════════════════');
    lines.push('  ADVANCED MODULATION & METRICS — Exported Values');
    lines.push('  VSB · PPM · PCM  +  FoM · Efficiency · Threshold · Emphasis');
    lines.push('  Generated: ' + new Date().toLocaleString());
    lines.push('══════════════════════════════════════════════════');

    lines.push('');
    lines.push('── VSB — INPUTS ──');
    lines.push(`Message  : fm = ${val('v_fm')} Hz,  Am = ${val('v_Am')} V`);
    lines.push(`Carrier  : fc = ${val('v_fc')} Hz,  Ac = ${val('v_Ac')} V`);
    lines.push(`Vestige  : v = ${val('v_vestige')}%  (0=SSB, 100=DSB)`);
    lines.push('── VSB — RESULTS ──');
    lines.push(`Bandwidth     : ${txt('r_vsb_bw')}  ${txt('r_vsb_bw_sub')}`);
    lines.push(`Vestige Kept  : ${txt('r_vsb_vest')}  ${txt('r_vsb_vest_sub')}`);
    lines.push(`Power         : ${txt('r_vsb_pow')}  ${txt('r_vsb_pow_sub')}`);
    lines.push(`Output SNR    : ${txt('r_vsb_snr')} dB`);

    lines.push('');
    lines.push('── PPM — INPUTS ──');
    lines.push(`Message    : fm = ${val('p_fm')} Hz,  Am = ${val('p_Am')} V`);
    lines.push(`Pulse Rate : fp = ${val('p_fp')} Hz`);
    lines.push(`Max Shift  : ${val('p_shift')}% of Tp/2`);
    lines.push('── PPM — RESULTS ──');
    lines.push(`Pulse Rate fp   : ${txt('r_ppm_fp')}  ${txt('r_ppm_fp_sub')}`);
    lines.push(`Max Time Shift  : ${txt('r_ppm_shift')}  ${txt('r_ppm_shift_sub')}`);
    lines.push(`Bandwidth       : ${txt('r_ppm_bw')}  ${txt('r_ppm_bw_sub')}`);
    lines.push(`Output SNR      : ${txt('r_ppm_snr')} dB`);

    lines.push('');
    lines.push('── PCM — INPUTS ──');
    lines.push(`Message         : fm = ${val('c_pcmfm')} Hz,  Am = ${val('c_Am')} V`);
    lines.push(`Sampling Rate   : fs = ${val('c_fspcm')} Hz`);
    lines.push(`Quantization    : N = ${val('c_bits')} bits`);
    lines.push('── PCM — RESULTS ──');
    lines.push(`Quantization    : ${txt('r_pcm_bits')}  ${txt('r_pcm_bits_sub')}`);
    lines.push(`Bit Rate        : ${txt('r_pcm_rate')}  ${txt('r_pcm_rate_sub')}`);
    lines.push(`SQNR (theory)   : ${txt('r_pcm_sqnr_th')}  ${txt('r_pcm_sqnr_th_sub')}`);
    lines.push(`SQNR (measured) : ${txt('r_pcm_sqnr_m')}  ${txt('r_pcm_sqnr_m_sub')}`);
    lines.push(`Output SNR      : ${txt('r_pcm_snr')} dB (after LPF)`);

    lines.push('');
    lines.push('── ANALYSIS INPUTS ──');
    lines.push(`AM Index mu       : ${val('a_mu')}`);
    lines.push(`FM Index beta     : ${val('a_beta')}`);
    lines.push(`PM Index kp       : ${val('a_kp')} rad`);
    lines.push(`Message tone fm   : ${val('a_fm_tone')} Hz`);
    lines.push(`Channel/Msg BW W  : ${val('a_fm_bw')} Hz`);

    lines.push('');
    lines.push('── FIGURE OF MERIT (output SNR ÷ channel SNR) ──');
    const fomTable = $('fomTable');
    if (fomTable && fomTable.textContent.trim()) {
      lines.push(fomTable.textContent.replace(/\s+/g, ' ').trim());
    } else {
      lines.push('(not yet computed — press RUN / UPDATE)');
    }

    lines.push('');
    lines.push('── POWER EFFICIENCY — AM vs DSB-SC ──');
    lines.push(`AM  -> Sidebands (message) : ${txt('r_eta_am_side')}`);
    lines.push(`AM  -> Carrier   (wasted)  : ${txt('r_eta_am_car')}`);
    lines.push(`DSB -> Sidebands (message) : ${txt('r_eta_dsb_side')}`);
    lines.push(`DSB -> Carrier   (wasted)  : ${txt('r_eta_dsb_car')}`);

    lines.push('');
    lines.push('── FM THRESHOLD EFFECT ──');
    lines.push(`Threshold CNR    : ${txt('r_thresh_cnr')}  ${txt('r_thresh_cnr_sub')}`);
    lines.push(`Processing Gain  : ${txt('r_thresh_gain')}  ${txt('r_thresh_gain_sub')}`);
    lines.push(`FM Index beta    : ${txt('r_thresh_beta')}`);

    lines.push('');
    lines.push('── PRE-/DE-EMPHASIS ──');
    const emphOn = $('e_toggle');
    lines.push(`Enabled          : ${chk('e_toggle')}`);
    lines.push(`Turnover f1      : ${val('e_f1')} Hz  (${txt('r_emph_f1_sub')})`);
    lines.push(`SNR Improvement  : ${txt('r_emph_improve')}  ${txt('r_emph_improve_sub')}`);
    lines.push(`Effective beta   : ${txt('r_emph_beta')}  ${txt('r_emph_beta_sub')}`);

    lines.push('');
    lines.push('══════════════════════════════════════════════════');

    const blob = new Blob([lines.join('\n')], { type: 'text/plain' });
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `AnalogCommSim_Advanced_${ts}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(a.href);
  } catch (err) {
    console.error('Advanced TXT export failed:', err);
    const st = $('status_adv');
    if (st) { st.className = 'status error'; st.innerHTML = '❌ TXT export failed — see console.'; }
  }
}

/* expose functions referenced by inline onclick/onchange in the advanced tab */
window.runAll = runAll;
window.resetAdvanced = resetAdvanced;
window.exportAdvancedTXT = exportAdvancedTXT;
})();

/* ──────────── SECTION 3: TAB SWITCHING (single-page merge) ────────────
   The app used to be three separate pages (home.html + index.html +
   advanced.html) sharing style.css. They are now three panels on one
   page, toggled by these tabs. Canvases in a display:none panel measure
   0 width, so switching tabs re-runs that panel's full compute+draw
   pass once the panel is visible again (mirrors what the window
   'resize' handlers inside each section already do). */
function switchTab(which) {
  const pages = {
    home:     document.getElementById('page-home'),
    main:     document.getElementById('page-main'),
    advanced: document.getElementById('page-advanced'),
    tools:    document.getElementById('page-tools'),
  };
  const btns = {
    home:     document.getElementById('tabBtnHome'),
    main:     document.getElementById('tabBtnMain'),
    advanced: document.getElementById('tabBtnAdv'),
    tools:    document.getElementById('tabBtnTools'),
  };
  if (!pages.home || !pages.main || !pages.advanced) return;
  if (!pages[which]) which = 'home';

  for (const key of Object.keys(pages)) {
    if (!pages[key]) continue;
    pages[key].style.display = (key === which) ? '' : 'none';
    if (btns[key]) btns[key].classList.toggle('active', key === which);
  }

  if (which === 'advanced') {
    requestAnimationFrame(() => { if (window.runAll) window.runAll(); });
  } else if (which === 'main') {
    requestAnimationFrame(() => { if (window.runSim) window.runSim(); });
  } else if (which === 'tools') {
    /* Don't re-run the simulation (see note above) — just redraw the
       A/B Compare canvases from the last computed run. Like every other
       canvas in this app, they measure 0×0 while their panel was
       display:none, so a plain re-render (not a resimulate) is needed
       once the panel is actually visible, same reasoning as the
       runAll()/runSim() calls just above for the other two tabs. */
    requestAnimationFrame(() => { if (window.updateABCompare) window.updateABCompare(); });
  }
  /* 'tools' intentionally does NOT re-run anything — it only reads
     window.__lastSim from whatever was last computed on the Main tab
     (see the panel's own note), same philosophy as the rest of this
     function: switching tabs shows/hides panels, it never resets state. */
}
window.switchTab = switchTab;

/* Deep-link support: index.html#advanced, #main or #tools opens
   straight into that tab (used by the Home tab's CTA links and by
   external links/bookmarks). No hash keeps the default Home view. */
if (location.hash === '#advanced') {
  window.addEventListener('load', () => switchTab('advanced'));
} else if (location.hash === '#main') {
  window.addEventListener('load', () => switchTab('main'));
} else if (location.hash === '#tools') {
  window.addEventListener('load', () => switchTab('tools'));
}

/* ──────────── SECTION 3b: LIVE UPDATE FOR THE ADVANCED TAB ────────────
   OFF by default: the Advanced tab only recomputes when you press
   ▶ RUN / UPDATE (or the emphasis switch / Reset button, which call
   runAll() directly regardless of this setting). Tick "⚡ Auto-update
   while typing" (id=advAutoToggle) to switch on a debounced live
   recompute instead, so plots update a moment after you stop typing —
   handy while sweeping a value but noisy/flickery if left on, which is
   why it's opt-in rather than the default. */
(function () {
  'use strict';
  let advDebounceTimer = null;
  let advAutoOn = false;

  function scheduleAdvancedRun() {
    if (!advAutoOn) return;
    clearTimeout(advDebounceTimer);
    advDebounceTimer = setTimeout(() => {
      if (window.runAll) {
        try { window.runAll(); } catch (e) { console.error('Advanced live-update error', e); }
      }
    }, 300);
  }

  window.toggleAdvAuto = function () {
    const cb = document.getElementById('advAutoToggle');
    advAutoOn = cb ? cb.checked : false;
    const st = document.getElementById('status_adv');
    if (st) {
      st.className = 'status';
      st.innerHTML = advAutoOn
        ? '⚡ Auto-update ON — plots refresh as you type.'
        : '⏸ Auto-update OFF — press ▶ RUN / UPDATE to refresh.';
    }
  };

  window.addEventListener('load', () => {
    const advPanel = document.getElementById('page-advanced');
    if (!advPanel) return;
    const cb = document.getElementById('advAutoToggle');
    advAutoOn = cb ? cb.checked : false;
    advPanel.addEventListener('input', (e) => {
      const t = e.target;
      if (t && t.tagName === 'INPUT' && t.type === 'number') scheduleAdvancedRun();
    });
  });
})();


/* ──────────── SECTION 4: HOME LANDING PAGE (merged from home.html) ────────────
   Purely decorative hero oscilloscope animation for the Home tab. Runs
   continuously via requestAnimationFrame regardless of which tab is
   visible (same low-cost pattern as the main simulator's own animation
   loop) — the canvas draw calls just no-op harmlessly while its panel
   is display:none, and pick back up instantly when Home is shown again. */
(function(){
'use strict';

(function heroScope(){
  const cvs = document.getElementById('heroScope');
  if (!cvs) return;
  const ctx = cvs.getContext('2d');
  const labelEl = document.getElementById('heroSchemeLabel');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const TAU = Math.PI * 2;

  /* Each fn(angle, carrierPhase, m) implements the exact single-tone
     textbook formula for that scheme — the same construction the
     simulator itself uses, just drawn continuously instead of once. */
  const schemes = [
    { key:'am',  short:'AM',      color:'#ff5555', pulse:false, fn:(a,c,m)=> (1 + 0.65*m) * Math.cos(c) },
    { key:'dsb', short:'DSB-SC',  color:'#ff9d5c', pulse:false, fn:(a,c,m)=> m * Math.cos(c) },
    { key:'ssb', short:'SSB-SC',  color:'#4de6c8', pulse:false, fn:(a,c,m)=> Math.cos(c + a) },
    { key:'fm',  short:'FM',      color:'#00ee88', pulse:false, fn:(a,c,m)=> Math.cos(c + 3.0*Math.sin(a)) },
    { key:'pm',  short:'PM',      color:'#cc77ff', pulse:false, fn:(a,c,m)=> Math.cos(c + 1.4*m) },
    { key:'pam', short:'PAM',     color:'#ffcc33', pulse:true,  duty:()=> 0.28, height:(m)=> m },
    { key:'pwm', short:'PWM',     color:'#ff5fa2', pulse:true,  duty:(m)=> 0.5 + 0.38*m, height:()=> 1 },
  ];

  const carrierRatio = 9;    // fc = 9 * fm  (visual units)
  const pulseRatio   = 7;    // 7 pulses per message cycle — satisfies Nyquist (>2fm) same as the real sim
  const cyclesShown  = 2.4;  // message cycles across the canvas width

  let idx = 0;
  let switchAt = performance.now();
  const HOLD = 2600, FADE = 380;

  function resize(){
    const r = cvs.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    cvs.width  = Math.max(1, Math.round(r.width  * dpr));
    cvs.height = Math.max(1, Math.round(r.height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener('resize', resize);
  resize();

  function drawGrid(W, H){
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(200,216,232,0.05)';
    for (let y = H/4; y < H; y += H/4) { ctx.beginPath(); ctx.moveTo(0,y); ctx.lineTo(W,y); ctx.stroke(); }
    ctx.strokeStyle = 'rgba(200,216,232,0.09)';
    ctx.beginPath(); ctx.moveTo(0, H/2); ctx.lineTo(W, H/2); ctx.stroke();
  }

  function frame(now){
    const r = cvs.getBoundingClientRect();
    const W = r.width, H = r.height;
    if (W < 2 || H < 2) { requestAnimationFrame(frame); return; }
    ctx.clearRect(0, 0, W, H);
    drawGrid(W, H);

    if (!reduceMotion && now - switchAt > HOLD) {
      idx = (idx + 1) % schemes.length;
      switchAt = now;
    }
    const s = schemes[idx];
    const fadeT = reduceMotion ? 1 : Math.min(1, (now - switchAt) / FADE);
    const lineAlpha = 0.4 + 0.6 * fadeT;

    if (labelEl && labelEl.textContent !== s.short) {
      labelEl.textContent = s.short;
      labelEl.style.color = s.color;
    }

    const scrollT = reduceMotion ? 0 : (now / 1000) * 0.55;
    const pad = 14, mid = H * 0.55, amp = Math.min(H * 0.34, 70);
    const N = Math.max(2, Math.floor(W));

    ctx.beginPath();
    for (let px = 0; px < N; px++) {
      const tau   = (px / N) * cyclesShown + scrollT;
      const angle = TAU * tau;
      const m     = Math.sin(angle);
      let v;
      if (s.pulse) {
        const pp   = ((tau * pulseRatio) % 1 + 1) % 1;
        const duty = s.duty(m);
        v = pp < duty ? s.height(m) : (s.key === 'pwm' ? -1 : 0);
      } else {
        const carrierPhase = angle * carrierRatio;
        v = s.fn(angle, carrierPhase, m);
      }
      const y = mid - v * amp;
      px === 0 ? ctx.moveTo(px, y) : ctx.lineTo(px, y);
    }
    ctx.strokeStyle = s.color;
    ctx.globalAlpha = lineAlpha;
    ctx.lineWidth = 1.8;
    ctx.shadowColor = s.color;
    ctx.shadowBlur = 9;
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;

    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();

})();


;

/* ═══ auth ═══ */
/* ══ auth.js — student login / register UI. Talks to server.js (/api/*) ══ */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id), gate = $('authGate');
  if (!gate) return;
  const LAST = 'acs_last_id';
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ── backend: class server if one is running, otherwise this browser's own storage ── */
  const FOOT_SERVER = 'Your account is stored on the class server. Passwords are saved only as a salted hash.';
  async function api(path, body) {
    if (location.protocol !== 'file:') {
      try {
        const r = await fetch('/api/' + path, { method: body ? 'POST' : 'GET', credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
        if (r.status !== 404 && r.status !== 405 && r.status !== 501) {
          const j = await r.json().catch(() => ({}));
          gate.querySelector('.foot').textContent = FOOT_SERVER;
          return r.ok ? j : { error: j.error || 'Something went wrong.', field: j.field };
        }
      } catch (e) { /* no server — use this device */ }
    }
    return local[path](body || {});
  }

  const LS_USERS = 'acs_students_v1', LS_SESS = 'acs_session_v1', lfails = {};
  const lsUsers = () => { try { return JSON.parse(localStorage.getItem(LS_USERS) || '{}'); } catch (e) { return {}; } };
  const lsSave = (u) => { try { localStorage.setItem(LS_USERS, JSON.stringify(u)); return true; } catch (e) { return false; } };
  const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  const salt16 = () => hex(crypto.getRandomValues(new Uint8Array(16)));
  const nid = (s) => String(s || '').trim().toUpperCase();
  const pubU = (u) => ({ id: u.id, name: u.name, semester: u.semester, department: u.department, section: u.section });
  async function hashPw(pw, salt) {
    if (window.crypto && crypto.subtle) {
      const enc = new TextEncoder(), key = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
      return 'p:' + hex(new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: enc.encode(salt), iterations: 100000, hash: 'SHA-256' }, key, 256)));
    }
    let h = 5381; const s = salt + ':' + pw; for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return 's:' + h.toString(16);
  }
  const local = {
    async register(b) {
      const id = nid(b.id), email = String(b.email || '').trim().toLowerCase(), pw = String(b.pw || ''), users = lsUsers();
      if (!/^[A-Z0-9_-]{4,20}$/.test(id)) return { error: 'Use 4–20 letters or digits, no spaces.', field: 'id' };
      if (String(b.name || '').trim().length < 2) return { error: 'Enter your full name.', field: 'name' };
      if (pw.length < 6) return { error: 'At least 6 characters.', field: 'pw' };
      if (!/^\S+@\S+\.\S+$/.test(email)) return { error: 'Enter a valid email address.', field: 'email' };
      if (!/^[1-8]$/.test(String(b.sem))) return { error: 'Choose your semester.', field: 'sem' };
      if (users[id]) return { error: 'This Student ID is already registered — log in instead.', field: 'id' };
      const salt = salt16();
      users[id] = { id, name: String(b.name).trim(), semester: String(b.sem), department: String(b.dept || 'ETE').trim().slice(0, 30),
        section: String(b.sec || '').trim().slice(0, 20), email, phone: String(b.phone || '').trim().slice(0, 20),
        salt, hash: await hashPw(pw, salt), createdAt: new Date().toISOString(), lastLogin: null };
      return lsSave(users) ? { ok: true } : { error: 'Your browser is blocking local storage, so the account could not be saved.' };
    },
    async login(b) {
      const id = nid(b.id), f = lfails[id] || (lfails[id] = { n: 0, until: 0 });
      if (Date.now() < f.until) return { error: 'Too many attempts. Wait ' + Math.ceil((f.until - Date.now()) / 1000) + ' s and try again.' };
      const users = lsUsers(), u = users[id];
      if (!u || (await hashPw(String(b.pw || ''), u.salt)) !== u.hash) {
        if (++f.n >= 5) { f.n = 0; f.until = Date.now() + 30000; }
        return { error: 'Student ID or password is wrong. No account yet? Choose Create an account.', field: 'pw' };
      }
      f.n = 0; u.lastLogin = new Date().toISOString(); lsSave(users);
      try { sessionStorage.removeItem(LS_SESS); localStorage.removeItem(LS_SESS); (b.remember ? localStorage : sessionStorage).setItem(LS_SESS, id); } catch (e) {}
      return { user: pubU(u) };
    },
    async reset(b) {
      const users = lsUsers(), u = users[nid(b.id)];
      if (!u || u.email !== String(b.email || '').trim().toLowerCase()) return { error: 'No account matches that ID and email.', field: 'email' };
      if (String(b.pw || '').length < 6) return { error: 'At least 6 characters.', field: 'pw' };
      u.salt = salt16(); u.hash = await hashPw(String(b.pw), u.salt); lsSave(users); return { ok: true };
    },
    async logout() { try { sessionStorage.removeItem(LS_SESS); localStorage.removeItem(LS_SESS); } catch (e) {} return { ok: true }; },
    async me() {
      let id = ''; try { id = sessionStorage.getItem(LS_SESS) || localStorage.getItem(LS_SESS) || ''; } catch (e) {}
      const u = id && lsUsers()[id]; return { user: u ? pubU(u) : null };
    },
  };

  /* ── views ── */
  const sections = gate.querySelectorAll('[data-view]');
  function go(name) {
    sections.forEach((s) => { s.hidden = s.dataset.view !== name; });
    gate.querySelectorAll('.form-err').forEach((e) => { e.className = 'form-err'; e.textContent = ''; });
    if (name === 'reg1') step(1);
    if (name === 'login') { const last = localStorage.getItem(LAST); if (last && !$('lId').value) $('lId').value = last; }
    const sec = gate.querySelector('[data-view="' + name + '"]');
    const first = sec.querySelector('input:not([type=checkbox])'); if (first) setTimeout(() => first.focus(), 40);
  }
  gate.addEventListener('click', (e) => { const b = e.target.closest('[data-go]'); if (b) go(b.dataset.go); });

  /* ── validation ── */
  const V = {
    id: (v) => /^[A-Za-z0-9_-]{4,20}$/.test(v.trim()) || 'Use 4–20 letters or digits, no spaces.',
    name: (v) => v.trim().length >= 2 || 'Enter your full name.',
    email: (v) => /^\S+@\S+\.\S+$/.test(v.trim()) || 'Enter a valid email address.',
    pw: (v) => v.length >= 6 || 'At least 6 characters.',
    pw2: (v, f) => v === f.elements.pw.value || 'Passwords do not match.',
    req: (v) => !!v.trim() || 'This field is required.',
  };
  function flag(input, text) {
    const f = input.closest('.fld'); if (!f) return;
    f.classList.toggle('bad', !!text); const p = f.querySelector('.err'); if (p) p.textContent = text || '';
    input.setAttribute('aria-invalid', text ? 'true' : 'false');
  }
  function check(input) {
    const r = V[input.dataset.v](input.value, input.form); flag(input, r === true ? '' : r); return r === true;
  }
  gate.querySelectorAll('[data-v]').forEach((i) => {
    i.addEventListener('blur', () => { if (i.value || i.closest('.fld').classList.contains('bad')) check(i); });
    i.addEventListener('input', () => { if (i.closest('.fld').classList.contains('bad')) check(i); });
  });
  const allOk = (scope) => [...scope.querySelectorAll('[data-v]')].map(check).every(Boolean);
  const focusBad = (scope) => { const b = scope.querySelector('.fld.bad input'); if (b) b.focus(); };

  /* ── password helpers: show/hide, caps-lock hint, strength ── */
  gate.querySelectorAll('.pw-toggle').forEach((b) => b.addEventListener('click', () => {
    const i = b.parentElement.querySelector('input'), show = i.type === 'password';
    i.type = show ? 'text' : 'password'; b.textContent = show ? 'Hide' : 'Show';
    b.setAttribute('aria-pressed', show); b.setAttribute('aria-label', show ? 'Hide password' : 'Show password'); i.focus();
  }));
  gate.querySelectorAll('input[type=password], .pw input').forEach((i) => {
    const caps = i.closest('.fld').querySelector('.caps');
    const t = (e) => { if (caps && e.getModifierState) caps.hidden = !e.getModifierState('CapsLock'); };
    i.addEventListener('keydown', t); i.addEventListener('keyup', t); i.addEventListener('blur', () => { if (caps) caps.hidden = true; });
  });
  const LABELS = ['', 'Weak', 'Okay', 'Good', 'Strong'];
  function strength(pw) {
    let s = 0; if (pw.length >= 6) s++; if (pw.length >= 10) s++;
    if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s++; if (/\d/.test(pw) && /[^A-Za-z0-9]|[A-Za-z]/.test(pw) && pw.length >= 8) s++;
    return pw ? Math.max(1, Math.min(4, s)) : 0;
  }
  gate.querySelectorAll('.meter').forEach((m) => {
    m.closest('.fld').querySelector('input').addEventListener('input', (e) => {
      const s = strength(e.target.value); m.dataset.s = s; m.querySelector('span').textContent = LABELS[s];
    });
  });

  /* ── form plumbing ── */
  const busy = (btn, on) => btn.classList.toggle('busy', on);
  function formErr(form, text, ok) {
    const e = form.querySelector('.form-err:not([hidden])') || form.closest('section').querySelector('.form-err');
    const box = [...form.querySelectorAll('.form-err')].find((x) => x.offsetParent) || e;
    box.textContent = text; box.className = 'form-err show' + (ok ? ' ok' : '');
    if (!ok && !reduce) { const c = form.closest('section'); c.classList.remove('shake'); void c.offsetWidth; c.classList.add('shake'); }
  }
  function serverError(form, r) {
    const inp = r.field && form.elements[r.field];
    if (inp && inp.closest('.fld') && r.field !== 'sem') { if (form.id === 'regForm') regShow(r.field === 'id' || r.field === 'pw' || r.field === 'name' ? 1 : 2); flag(inp, r.error); inp.focus(); }
    else formErr(form, r.error);
  }
  const data = (form) => Object.fromEntries(new FormData(form).entries());

  /* ── login ── */
  $('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.target, btn = f.querySelector('.btn');
    if (!allOk(f)) return focusBad(f);
    busy(btn, true); const d = data(f);
    const r = await api('login', { id: d.id, pw: d.pw, remember: !!d.remember }); busy(btn, false);
    if (r.error) { f.elements.pw.value = ''; return serverError(f, r); }
    localStorage.setItem(LAST, d.id.trim().toUpperCase()); f.reset(); enter(r.user);
  });

  /* ── register (2 steps) ── */
  const reg = $('regForm'), steps = gate.querySelectorAll('.steps i'), sub = gate.querySelector('[data-view="reg1"] .sub');
  function regShow(n) {
    reg.querySelectorAll('[data-step]').forEach((s) => { s.hidden = +s.dataset.step !== n; });
    steps.forEach((s, i) => s.classList.toggle('on', i < n));
    sub.textContent = n === 1 ? 'Step 1 of 2 — who you are' : 'Step 2 of 2 — your class details';
    gate.querySelector('.steps').setAttribute('aria-label', 'Step ' + n + ' of 2');
    const first = reg.querySelector('[data-step="' + n + '"] input:not([type=radio])'); if (first) first.focus();
  }
  const step = (n) => regShow(n);
  $('toStep2').addEventListener('click', () => { const s1 = reg.querySelector('[data-step="1"]'); allOk(s1) ? regShow(2) : focusBad(s1); });
  $('backStep1').addEventListener('click', () => regShow(1));
  reg.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !reg.querySelector('[data-step="1"]').hidden) { e.preventDefault(); $('toStep2').click(); } });
  reg.addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.target, s2 = f.querySelector('[data-step="2"]'), btn = s2.querySelector('[type=submit]'), d = data(f);
    const semOk = !!d.sem; flag(f.querySelector('.chips input'), semOk ? '' : 'Choose your semester.');
    if (!allOk(s2) || !semOk) return;
    busy(btn, true); const r = await api('register', d); busy(btn, false);
    if (r.error) return serverError(f, r);
    go('login'); $('lId').value = d.id.trim().toUpperCase(); f.reset(); gate.querySelectorAll('.meter').forEach((m) => { m.dataset.s = 0; m.querySelector('span').textContent = ''; });
    formErr($('loginForm'), 'Account created. Log in with your ID and password.', true); $('lPw').focus();
  });

  /* ── reset password ── */
  $('resetForm').addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.target, btn = f.querySelector('.btn');
    if (!allOk(f)) return focusBad(f);
    busy(btn, true); const d = data(f); const r = await api('reset', d); busy(btn, false);
    if (r.error) return serverError(f, r);
    go('login'); $('lId').value = d.id.trim().toUpperCase(); f.reset();
    formErr($('loginForm'), 'Password changed. Log in with the new password.', true); $('lPw').focus();
  });

  /* ── enter / leave the app ── */
  function enter(u) {
    $('authUserName').textContent = u.name; $('authUserMeta').textContent = 'ID ' + u.id + ' · Semester ' + u.semester;
    $('authUser').hidden = false; window.currentStudent = u;
    const fb = $('fbStudentId'); if (fb && !fb.value) fb.value = u.id;
    document.body.classList.remove('auth-locked'); gate.classList.add('leaving');
    setTimeout(() => { gate.hidden = true; gate.classList.remove('leaving'); window.dispatchEvent(new Event('resize')); }, reduce ? 0 : 350);
  }
  $('authLogout').addEventListener('click', async () => {
    await api('logout', {}); window.currentStudent = null; $('authUser').hidden = true;
    document.body.classList.add('auth-locked'); gate.hidden = false; go('login');
  });

  /* ── oscilloscope: carrier cycles through AM → FM → PM → DSB-SC ── */
  (function scope() {
    const cv = $('authScope'), ctx = cv.getContext('2d'), tag = $('scopeLabel'), TAU = Math.PI * 2;
    const S = [
      ['AM', '#ff5555', (x, t) => (1 + .6 * Math.sin(TAU * 2 * x - t)) / 1.6 * Math.sin(TAU * 26 * x - t * 6)],
      ['FM', '#00ee88', (x, t) => Math.sin(TAU * 26 * x - t * 6 - 2.6 * Math.cos(TAU * 2 * x - t))],
      ['PM', '#cc77ff', (x, t) => Math.sin(TAU * 26 * x - t * 6 + 1.5 * Math.sin(TAU * 2 * x - t))],
      ['DSB-SC', '#ff9d5c', (x, t) => Math.sin(TAU * 2 * x - t) * Math.sin(TAU * 26 * x - t * 6)],
    ];
    let w = 0, h = 0, idx = 0, t0 = performance.now(), swap = t0;
    function size() { const d = devicePixelRatio || 1; w = cv.clientWidth; h = cv.clientHeight; cv.width = w * d; cv.height = h * d; ctx.setTransform(d, 0, 0, d, 0, 0); }
    function frame(now) {
      if (gate.hidden) return requestAnimationFrame(frame);
      if (now - swap > 4500) { idx = (idx + 1) % S.length; swap = now; tag.textContent = S[idx][0]; tag.style.color = S[idx][1]; }
      const fade = Math.min(1, (now - swap) / 500), t = (now - t0) / 1000 * 1.2, mid = h * .42, amp = Math.min(h * .2, 90);
      ctx.clearRect(0, 0, w, h);
      ctx.beginPath(); ctx.setLineDash([5, 6]); ctx.strokeStyle = 'rgba(41,184,232,.45)'; ctx.lineWidth = 1.2;
      for (let p = 0; p <= w; p += 3) { const y = mid - Math.sin(TAU * 2 * p / w - t) * amp * 1.15; p ? ctx.lineTo(p, y) : ctx.moveTo(p, y); } ctx.stroke(); ctx.setLineDash([]);
      ctx.beginPath(); ctx.strokeStyle = S[idx][1]; ctx.globalAlpha = fade; ctx.lineWidth = 1.8; ctx.shadowColor = S[idx][1]; ctx.shadowBlur = 9;
      for (let p = 0; p <= w; p += 2) { const y = mid - S[idx][2](p / w, t) * amp * 1.15; p ? ctx.lineTo(p, y) : ctx.moveTo(p, y); }
      ctx.stroke(); ctx.shadowBlur = 0; ctx.globalAlpha = 1;
      if (!reduce) requestAnimationFrame(frame);
    }
    size(); window.addEventListener('resize', size); tag.style.color = S[0][1]; requestAnimationFrame(frame);
  })();

  /* ── start: resume session or show the login ── */
  go('login');
  api('me').then((r) => { gate.classList.remove('checking'); if (r.user) { gate.hidden = true; enter(r.user); } });
  if (gate.classList.contains('checking')) setTimeout(() => gate.classList.remove('checking'), 1200);
})();


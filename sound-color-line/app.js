/* 聲音 × 色彩 × 線條｜互動美術實驗室 — 純本機、零外部依賴 */
(function () {
'use strict';
const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

/* ---------------- 音訊引擎 ---------------- */
const Audio = {
  ctx: null, master: null, analyser: null, limiter: null, muted: false, vol: 0.7,
  init() {
    if (this.ctx) { if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {}); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.limiter = this.ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -10; this.limiter.knee.value = 20; this.limiter.ratio.value = 6;
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 2048; this.analyser.smoothingTimeConstant = 0.75;
    this.master.connect(this.limiter);
    this.limiter.connect(this.analyser);
    this.analyser.connect(this.ctx.destination);
    this.applyVol();
    // 輕微空間感
    try {
      const len = Math.floor(this.ctx.sampleRate * 1.6);
      const ir = this.ctx.createBuffer(2, len, this.ctx.sampleRate);
      for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3); }
      this.verb = this.ctx.createConvolver(); this.verb.buffer = ir;
      this.verbGain = this.ctx.createGain(); this.verbGain.gain.value = 0.22;
      this.master.connect(this.verb); this.verb.connect(this.verbGain); this.verbGain.connect(this.limiter);
    } catch (e) {}
    this.ctx.resume().catch(() => {});
  },
  applyVol() { if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : this.vol, this.ctx.currentTime, 0.02); },
  now() { return this.ctx ? this.ctx.currentTime : 0; }
};
['pointerdown', 'touchstart', 'keydown'].forEach(ev => window.addEventListener(ev, () => Audio.init(), { passive: true }));

/* ---------------- 色彩與音階 ---------------- */
function rgb2hsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d > 0) {
    if (mx === r) h = ((g - b) / d) % 6; else if (mx === g) h = (b - r) / d + 2; else h = (r - g) / d + 4;
    h *= 60; if (h < 0) h += 360;
  }
  return { h, s: mx === 0 ? 0 : d / mx, v: mx };
}
function hsv2rgb(h, s, v) {
  h = ((h % 360) + 360) % 360;
  const c = v * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = v - c;
  let r = 0, g = 0, b = 0;
  if (h < 60) { r = c; g = x; } else if (h < 120) { r = x; g = c; } else if (h < 180) { g = c; b = x; }
  else if (h < 240) { g = x; b = c; } else if (h < 300) { r = x; b = c; } else { r = c; b = x; }
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}
const rgba = (c, a) => 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')';
function colorName(h, s, v) {
  if (v < 0.12) return '黑色系';
  if (s < 0.14) return v > 0.85 ? '白色系' : '灰色系';
  if (h < 15 || h >= 345) return '紅色系';
  if (h < 45) return '橙色系';
  if (h < 70) return '黃色系';
  if (h < 160) return '綠色系';
  if (h < 200) return '青色系';
  if (h < 255) return '藍色系';
  if (h < 290) return '紫色系';
  return '紫紅色系';
}
// 音色家族：依色相
function timbreOf(h, s) {
  if (s < 0.14) return { id: 'soft', name: '柔和灰調音' };
  if (h < 45 || h >= 345) return { id: 'brass', name: '明亮合成・銅管感' };
  if (h < 160) return { id: 'bell', name: '清脆木琴・鐘聲' };
  if (h < 260) return { id: 'ep', name: '溫潤電鋼琴・弦樂' };
  return { id: 'dream', name: '夢幻共鳴音' };
}
const SCALES = { penta: [0, 2, 4, 7, 9], major: [0, 2, 4, 5, 7, 9, 11], whole: [0, 2, 4, 6, 8, 10] };
const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
let scaleKey = 'penta';
// y: 0 上方（高音）～ 1 下方（低音）
function pitchAt(y, octaves) {
  const sc = SCALES[scaleKey];
  const total = sc.length * (octaves || 3);
  const idx = clamp(Math.round((1 - y) * (total - 1)), 0, total - 1);
  const midi = 48 + 12 * Math.floor(idx / sc.length) + sc[idx % sc.length];
  return { midi, freq: 440 * Math.pow(2, (midi - 69) / 12), name: NOTE_NAMES[midi % 12] + (Math.floor(midi / 12) - 1) };
}

/* ---------------- 合成音色 ---------------- */
function envGain(t, attack, peak, dur, release) {
  const g = Audio.ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
  g.gain.setTargetAtTime(0.0001, t + Math.max(attack, dur), release / 3);
  return g;
}
// 一次性音符（打擊點音、和弦）
function pluck(freq, timbre, sat, vel, dur) {
  if (!Audio.ctx) return;
  const ctx = Audio.ctx, t = ctx.currentTime;
  dur = dur || 0.5; vel = clamp(vel, 0.02, 1);
  const out = ctx.createGain(); out.connect(Audio.master);
  const filt = ctx.createBiquadFilter(); filt.type = 'lowpass';
  filt.frequency.value = 600 + sat * 5000 + vel * 1500; filt.connect(out);
  const mk = (type, f, gain, detune) => { const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; if (detune) o.detune.value = detune; const gg = ctx.createGain(); gg.gain.value = gain; o.connect(gg); gg.connect(filt); o.start(t); return o; };
  let oscs = [], release = 0.4, attack = 0.005;
  if (timbre === 'brass') { oscs = [mk('sawtooth', freq, 0.5), mk('square', freq, 0.18, 6)]; release = 0.35; attack = 0.02; }
  else if (timbre === 'bell') { oscs = [mk('sine', freq, 0.7), mk('sine', freq * 3.01, 0.18 * sat + 0.05), mk('sine', freq * 5.4, 0.06 * sat)]; release = 0.6; }
  else if (timbre === 'ep') { oscs = [mk('triangle', freq, 0.7), mk('sine', freq * 2, 0.12 + 0.2 * sat)]; release = 0.7; attack = 0.01; }
  else if (timbre === 'dream') { oscs = [mk('sine', freq, 0.6, -7), mk('sine', freq, 0.6, 7), mk('sine', freq * 2.0, 0.1 * sat)]; release = 1.2; attack = 0.06; }
  else { oscs = [mk('triangle', freq, 0.6), mk('sine', freq * 2, 0.05)]; release = 0.5; }
  const g = envGain(t, attack, vel * 0.35, dur, release); filt.disconnect(); filt.connect(g); g.connect(Audio.master);
  oscs.forEach(o => o.stop(t + dur + release + 0.1));
}
// 持續音（描摹時）
class Voice {
  constructor() { this.on = false; }
  start() {
    if (!Audio.ctx || this.on) return;
    const ctx = Audio.ctx;
    this.g = ctx.createGain(); this.g.gain.value = 0.0001;
    this.f = ctx.createBiquadFilter(); this.f.type = 'lowpass'; this.f.frequency.value = 2000;
    this.o1 = ctx.createOscillator(); this.o2 = ctx.createOscillator();
    this.m1 = ctx.createGain(); this.m2 = ctx.createGain();
    this.o1.connect(this.m1); this.o2.connect(this.m2); this.m1.connect(this.f); this.m2.connect(this.f);
    this.f.connect(this.g); this.g.connect(Audio.master);
    this.o1.start(); this.o2.start(); this.on = true; this.timbre = '';
  }
  setTimbre(tb) {
    if (!this.on || this.timbre === tb) return;
    this.timbre = tb;
    const o1 = this.o1, o2 = this.o2;
    o2.detune.value = 0; o2.frequency.setTargetAtTime(o1.frequency.value, Audio.now(), 0.01);
    if (tb === 'brass') { o1.type = 'sawtooth'; o2.type = 'square'; this.m1.gain.value = 0.5; this.m2.gain.value = 0.2; o2.detune.value = 7; }
    else if (tb === 'bell') { o1.type = 'sine'; o2.type = 'sine'; this.m1.gain.value = 0.7; this.m2.gain.value = 0.15; }
    else if (tb === 'ep') { o1.type = 'triangle'; o2.type = 'sine'; this.m1.gain.value = 0.7; this.m2.gain.value = 0.12; }
    else if (tb === 'dream') { o1.type = 'sine'; o2.type = 'sine'; this.m1.gain.value = 0.5; this.m2.gain.value = 0.5; o2.detune.value = 9; o1.detune.value = -9; }
    else { o1.type = 'triangle'; o2.type = 'sine'; this.m1.gain.value = 0.6; this.m2.gain.value = 0.05; }
  }
  update(freq, level, sat, tb) {
    if (!this.on) this.start();
    if (!this.on) return;
    const t = Audio.now();
    this.setTimbre(tb);
    this.o1.frequency.setTargetAtTime(freq, t, 0.03);
    const ratio = tb === 'bell' ? 3.01 : 2;
    this.o2.frequency.setTargetAtTime(freq * ratio, t, 0.03);
    this.f.frequency.setTargetAtTime(500 + sat * 4500 + level * 2000, t, 0.05);
    this.g.gain.setTargetAtTime(clamp(level, 0, 1) * 0.22, t, 0.04);
  }
  stop() { if (this.on) this.g.gain.setTargetAtTime(0.0001, Audio.now(), 0.08); }
}
const drawVoice = new Voice();
function tick(vel) { // 節奏脈動
  if (!Audio.ctx) return;
  const ctx = Audio.ctx, t = ctx.currentTime;
  const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(180, t); o.frequency.exponentialRampToValueAtTime(60, t + 0.12);
  const g = ctx.createGain(); g.gain.setValueAtTime(clamp(vel, 0.02, 1) * 0.5, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
  o.connect(g); g.connect(Audio.master); o.start(t); o.stop(t + 0.2);
}

/* ---------------- 畫布 ---------------- */
const stage = $('#stage'), bg = $('#bg'), ink = $('#ink'), fx = $('#fx'), video = $('#video');
const bgx = bg.getContext('2d'), inkx = ink.getContext('2d'), fxx = fx.getContext('2d');
let W = 0, H = 0, DPR = 1;
function resize() {
  const r = stage.getBoundingClientRect();
  const nw = Math.max(1, Math.round(r.width)), nh = Math.max(1, Math.round(r.height));
  if (nw === W && nh === H) return;
  const oldW = W, oldH = H;
  // 保留筆跡
  const keepInk = document.createElement('canvas'); keepInk.width = ink.width; keepInk.height = ink.height; keepInk.getContext('2d').drawImage(ink, 0, 0);
  const keepArt = art ? artCanvasCopy() : null;
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  W = nw; H = nh;
  [bg, ink, fx].forEach(c => { c.width = Math.round(W * DPR); c.height = Math.round(H * DPR); c.getContext('2d').setTransform(DPR, 0, 0, DPR, 0, 0); });
  if (oldW) {
    inkx.drawImage(keepInk, 0, 0, keepInk.width, keepInk.height, 0, 0, W, H);
    if (keepArt && mode === 4) { inkx.clearRect(0, 0, W, H); inkx.drawImage(keepArt, 0, 0, keepArt.width, keepArt.height, 0, 0, W, H); }
  }
  redrawBg();
}
function artCanvasCopy() { const c = document.createElement('canvas'); c.width = ink.width; c.height = ink.height; c.getContext('2d').drawImage(ink, 0, 0); return c; }
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', () => setTimeout(resize, 200));

/* ---------------- 儀表板 ---------------- */
const dash = { sw: $('#swatch'), color: $('#colorName'), timbre: $('#timbreName'), note: $('#noteName'), energy: $('#energyBar'), label: $('#energyLabel') };
let dashColor = [120, 120, 140];
function setDash(rgb, hsv, timbreName, note, energy) {
  if (rgb) { dashColor = rgb; dash.sw.style.background = rgba(rgb, 1); dash.sw.style.boxShadow = '0 0 12px ' + rgba(rgb, .6); dash.color.textContent = colorName(hsv.h, hsv.s, hsv.v); }
  if (timbreName != null) dash.timbre.textContent = timbreName;
  if (note != null) dash.note.textContent = note;
  if (energy != null) dash.energy.style.width = Math.round(clamp(energy, 0, 1) * 100) + '%';
}
const wave = $('#wave'), wavx = wave.getContext('2d');
function drawWave() {
  const w = wave.width, h = wave.height;
  wavx.clearRect(0, 0, w, h);
  wavx.strokeStyle = 'rgba(255,255,255,.12)'; wavx.beginPath(); wavx.moveTo(0, h / 2); wavx.lineTo(w, h / 2); wavx.stroke();
  if (Audio.analyser) {
    const n = Audio.analyser.fftSize, buf = new Uint8Array(n);
    Audio.analyser.getByteTimeDomainData(buf);
    wavx.strokeStyle = rgba(dashColor, .95); wavx.lineWidth = 1.6; wavx.beginPath();
    for (let i = 0; i < n; i += 4) { const x = i / n * w, y = buf[i] / 255 * h; if (i === 0) wavx.moveTo(x, y); else wavx.lineTo(x, y); }
    wavx.stroke();
  }
  requestAnimationFrame(drawWave);
}

/* ---------------- 粒子光暈 ---------------- */
let particles = [];
function spark(x, y, color, n, size) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, sp = 0.4 + Math.random() * 1.8;
    particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 1, color, size: (size || 3) * (0.5 + Math.random()) });
  }
  if (particles.length > 400) particles.splice(0, particles.length - 400);
}
function drawParticles(dt) {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.x += p.vx; p.y += p.vy; p.life -= dt * 1.4;
    if (p.life <= 0) { particles.splice(i, 1); continue; }
    fxx.fillStyle = rgba(p.color, p.life * 0.8);
    fxx.beginPath(); fxx.arc(p.x, p.y, p.size * p.life, 0, Math.PI * 2); fxx.fill();
  }
}

/* ---------------- 底圖（模式一） ---------------- */
let bgSource = null;     // 目前底圖 canvas（原始解析度）
let bgKind = 'kandinsky';
let bgOpacity = 1;
let sampleCache = {};
let uploadedImg = null;
function makeSample(kind) {
  if (MASTERPIECES[kind]) return renderMasterpiece(kind);
  const c = document.createElement('canvas'); c.width = 1280; c.height = 720;
  const g = c.getContext('2d');
  if (kind === 'blank') {
    g.fillStyle = '#f4f0e6'; g.fillRect(0, 0, 1280, 720);
    g.strokeStyle = 'rgba(0,0,0,.05)'; g.lineWidth = 1;
    for (let x = 0; x < 1280; x += 40) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 720); g.stroke(); }
    for (let y = 0; y < 720; y += 40) { g.beginPath(); g.moveTo(0, y); g.lineTo(1280, y); g.stroke(); }
    return c;
  }
  if (kind === 'kandinsky') {
    g.fillStyle = '#efe6cf'; g.fillRect(0, 0, 1280, 720);
    const circle = (x, y, r, col) => { g.fillStyle = col; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); };
    circle(330, 330, 210, 'rgba(40,70,160,.85)');
    circle(330, 330, 150, 'rgba(230,190,40,.9)');
    circle(330, 330, 90, 'rgba(200,50,50,.92)');
    circle(330, 330, 36, '#1b1b22');
    circle(900, 200, 120, 'rgba(230,120,40,.85)');
    circle(980, 520, 90, 'rgba(60,150,110,.8)');
    circle(640, 560, 50, 'rgba(140,60,160,.85)');
    circle(1120, 120, 40, '#d33');
    g.strokeStyle = '#1d1d24'; g.lineCap = 'round';
    g.lineWidth = 10; g.beginPath(); g.moveTo(520, 80); g.lineTo(1180, 640); g.stroke();
    g.lineWidth = 6; g.beginPath(); g.moveTo(80, 640); g.lineTo(760, 120); g.stroke();
    g.lineWidth = 4; g.beginPath(); g.moveTo(600, 680); g.lineTo(1240, 300); g.stroke();
    g.lineWidth = 14; g.beginPath(); g.moveTo(700, 40); g.lineTo(700, 300); g.stroke();
    // 棋盤
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { g.fillStyle = (i + j) % 2 ? '#222' : '#f6f1e4'; g.fillRect(1050 + i * 24, 560 + j * 24, 24, 24); }
    // 三角
    g.fillStyle = 'rgba(40,40,48,.9)'; g.beginPath(); g.moveTo(820, 640); g.lineTo(900, 420); g.lineTo(980, 640); g.closePath(); g.fill();
    g.strokeStyle = '#1d1d24'; g.lineWidth = 3;
    for (let i = 0; i < 7; i++) { g.beginPath(); g.moveTo(60 + i * 30, 60); g.lineTo(40 + i * 30, 160); g.stroke(); }
    return c;
  }
  // flow 流動色塊
  const grd = g.createLinearGradient(0, 0, 1280, 720);
  grd.addColorStop(0, '#1b2a6b'); grd.addColorStop(0.5, '#5b2a86'); grd.addColorStop(1, '#c2456a');
  g.fillStyle = grd; g.fillRect(0, 0, 1280, 720);
  const blob = (x, y, r, col) => { const rg = g.createRadialGradient(x, y, 0, x, y, r); rg.addColorStop(0, col); rg.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = rg; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); };
  blob(250, 200, 300, 'rgba(255,170,60,.85)');
  blob(1000, 500, 340, 'rgba(60,210,200,.8)');
  blob(700, 150, 220, 'rgba(255,90,120,.7)');
  blob(520, 600, 260, 'rgba(120,230,110,.6)');
  g.lineCap = 'round';
  const waveLine = (y0, amp, col, lw, ph) => { g.strokeStyle = col; g.lineWidth = lw; g.beginPath(); for (let x = 0; x <= 1280; x += 8) { const y = y0 + Math.sin(x / 140 + ph) * amp + Math.sin(x / 53 + ph * 2) * amp * 0.25; if (x === 0) g.moveTo(x, y); else g.lineTo(x, y); } g.stroke(); };
  waveLine(360, 120, 'rgba(255,240,200,.9)', 14, 0);
  waveLine(420, 150, 'rgba(20,20,40,.7)', 8, 1.7);
  waveLine(300, 90, 'rgba(255,255,255,.55)', 5, 3.1);
  return c;
}
// 底圖以 cover 方式鋪滿
let bgRect = { x: 0, y: 0, w: 1, h: 1 };
function redrawBg() {
  bgx.clearRect(0, 0, W, H);
  if (mode !== 1 || snapMode) { return; }
  if (!bgSource) return;
  const sw = bgSource.width, sh = bgSource.height;
  const s = Math.max(W / sw, H / sh);
  const w = sw * s, h = sh * s, x = (W - w) / 2, y = (H - h) / 2;
  bgRect = { x, y, w, h };
  bgx.fillStyle = '#05060a'; bgx.fillRect(0, 0, W, H);
  bgx.globalAlpha = bgOpacity; bgx.drawImage(bgSource, x, y, w, h); bgx.globalAlpha = 1;
}
function setBg(kind, source) {
  bgKind = kind;
  if (source) bgSource = source;
  else { if (!sampleCache[kind]) sampleCache[kind] = makeSample(kind); bgSource = sampleCache[kind]; }
  $$('.sample').forEach(b => b.classList.toggle('active', b.dataset.sample === kind));
  $('#paletteGroup').hidden = kind !== 'blank';
  redrawBg();
}
// 取樣畫面座標 (x,y) 的顏色
const sampler = document.createElement('canvas'); sampler.width = 1; sampler.height = 1;
const smx = sampler.getContext('2d', { willReadFrequently: true });
function sampleBg(x, y) {
  if (!bgSource) return [200, 200, 200];
  const sx = (x - bgRect.x) / bgRect.w * bgSource.width, sy = (y - bgRect.y) / bgRect.h * bgSource.height;
  try { smx.drawImage(bgSource, sx - 2, sy - 2, 4, 4, 0, 0, 1, 1); const d = smx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2]]; } catch (e) { return [200, 200, 200]; }
}
let brushColor = [220, 60, 60];
const PALETTE = [[220, 50, 50], [240, 130, 40], [240, 210, 50], [80, 180, 80], [40, 180, 190], [50, 90, 210], [140, 70, 200], [220, 80, 170], [30, 30, 35], [250, 250, 250]];
function buildPalette() {
  const box = $('#palette'); box.innerHTML = '';
  PALETTE.forEach((c, i) => {
    const b = document.createElement('button'); b.className = 'psw' + (i === 0 ? ' active' : ''); b.style.background = rgba(c, 1); b.title = colorName(...Object.values(rgb2hsv(c[0], c[1], c[2])));
    b.addEventListener('click', () => { brushColor = c; $$('.psw').forEach(p => p.classList.remove('active')); b.classList.add('active'); });
    box.appendChild(b);
  });
}

/* ---------------- 筆觸紀錄（模式一） ---------------- */
let strokes = [];
let brushScale = 1;      // [{pts:[{x,y,t,w,color}], color}]
let curStroke = null;
let replaying = false, replayStop = false;

function drawSeg(ctx, a, b, color, w, glow) {
  ctx.save();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  if (glow) { ctx.shadowColor = rgba(color, .9); ctx.shadowBlur = w * 2.2; }
  ctx.strokeStyle = rgba(color, glow ? .95 : .9); ctx.lineWidth = w;
  ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  if (glow) { ctx.shadowBlur = 0; ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = Math.max(1, w * 0.3); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
  ctx.restore();
}
function redrawStrokes(list) {
  inkx.clearRect(0, 0, W, H);
  list.forEach(s => { for (let i = 1; i < s.pts.length; i++) { const a = s.pts[i - 1], b = s.pts[i]; drawSeg(inkx, { x: a.x * W, y: a.y * H }, { x: b.x * W, y: b.y * H }, b.color, b.w, true); } if (s.pts.length === 1) { const p = s.pts[0]; inkx.fillStyle = rgba(p.color, .95); inkx.beginPath(); inkx.arc(p.x * W, p.y * H, p.w / 2, 0, Math.PI * 2); inkx.fill(); } });
}

/* 模式一：指標描摹 */
let ptr = null;
function stagePos(e) { const r = stage.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
function strokeColorAt(x, y) { return bgKind === 'blank' ? brushColor : sampleBg(x, y); }
function beginStroke(e) {
  if (mode !== 1 || replaying || snapMode) return;
  Audio.init();
  ink.setPointerCapture && ink.setPointerCapture(e.pointerId);
  const p = stagePos(e), t = performance.now();
  const col = strokeColorAt(p.x, p.y);
  ptr = { x: p.x, y: p.y, t, speed: 0, id: e.pointerId };
  curStroke = { pts: [{ x: p.x / W, y: p.y / H, t: 0, w: 8 * brushScale, color: col }] };
  strokes.push(curStroke);
  t0Stroke = t;
  inkx.fillStyle = rgba(col, .95); inkx.beginPath(); inkx.arc(p.x, p.y, 4 * brushScale, 0, Math.PI * 2); inkx.fill();
  soundAt(p.x, p.y, col, 0.2, true);
}
let t0Stroke = 0;
function moveStroke(e) {
  if (!ptr || e.pointerId !== ptr.id || mode !== 1) return;
  const p = stagePos(e), t = performance.now();
  const dt = Math.max(1, t - ptr.t);
  const dx = p.x - ptr.x, dy = p.y - ptr.y, dist = Math.hypot(dx, dy);
  if (dist < 1.5) return;
  const sp = dist / dt * 1000; // px/s
  ptr.speed = lerp(ptr.speed, sp, 0.35);
  const sn = clamp(ptr.speed / 1400, 0, 1);
  const w = lerp(16, 3.5, sn) * brushScale;
  const col = strokeColorAt(p.x, p.y);
  // 轉折偵測
  const ang = Math.atan2(dy, dx);
  let turn = false;
  if (ptr.ang != null) { let d = Math.abs(ang - ptr.ang); if (d > Math.PI) d = 2 * Math.PI - d; if (d > 0.9 && t - (ptr.lastTurn || 0) > 160) { turn = true; ptr.lastTurn = t; } }
  ptr.ang = ang;
  drawSeg(inkx, ptr, p, col, w, true);
  curStroke.pts.push({ x: p.x / W, y: p.y / H, t: t - t0Stroke, w, color: col });
  if (sn > 0.35 || turn) spark(p.x, p.y, col, turn ? 6 : 2, w * 0.6);
  soundAt(p.x, p.y, col, 0.25 + sn * 0.75, turn);
  ptr.x = p.x; ptr.y = p.y; ptr.t = t;
}
function endStroke(e) {
  if (!ptr || (e && e.pointerId !== ptr.id)) return;
  ptr = null; curStroke = null; drawVoice.stop();
  dash.energy.style.width = '0%';
}
function soundAt(x, y, col, level, accent) {
  const hsv = rgb2hsv(col[0], col[1], col[2]);
  const tb = timbreOf(hsv.h, hsv.s);
  const pch = pitchAt(y / H, 3);
  drawVoice.update(pch.freq, level * (0.55 + 0.45 * hsv.v), hsv.s, tb.id);
  if (accent) pluck(pch.freq * 2, tb.id, hsv.s, level * 0.6, 0.12);
  setDash(col, hsv, tb.name, pch.name, level);
}
ink.addEventListener('pointerdown', beginStroke);
ink.addEventListener('pointermove', moveStroke);
['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => ink.addEventListener(ev, endStroke));

async function replay() {
  if (replaying) { replayStop = true; return; }
  if (!strokes.length) { tip('還沒有筆觸，先在畫上描一描吧！'); return; }
  Audio.init();
  replaying = true; replayStop = false;
  const btn = $('#replayBtn'); btn.textContent = '■ 停止重播';
  inkx.clearRect(0, 0, W, H);
  for (const s of strokes) {
    if (replayStop) break;
    const pts = s.pts;
    if (pts.length === 1) { const p = pts[0]; inkx.fillStyle = rgba(p.color, .95); inkx.beginPath(); inkx.arc(p.x * W, p.y * H, p.w / 2, 0, Math.PI * 2); inkx.fill(); soundAt(p.x * W, p.y * H, p.color, .5, true); await wait(180); drawVoice.stop(); continue; }
    let prevT = 0;
    for (let i = 1; i < pts.length; i++) {
      if (replayStop || mode !== 1) break;
      const a = pts[i - 1], b = pts[i];
      const gap = Math.min(120, b.t - prevT); prevT = b.t;
      if (gap > 4) await wait(gap);
      const A = { x: a.x * W, y: a.y * H }, B = { x: b.x * W, y: b.y * H };
      drawSeg(inkx, A, B, b.color, b.w, true);
      const d = Math.hypot(B.x - A.x, B.y - A.y), sp = d / Math.max(8, b.t - a.t) * 1000;
      soundAt(B.x, B.y, b.color, 0.25 + clamp(sp / 1400, 0, 1) * 0.75, false);
      fxx.clearRect(0, 0, W, H); drawCursor(B.x, B.y, b.color);
    }
    drawVoice.stop();
    await wait(160);
  }
  drawVoice.stop(); fxx.clearRect(0, 0, W, H);
  if (replayStop) redrawStrokes(strokes);
  replaying = false; btn.textContent = '▶ 重播我的筆觸';
}
const wait = (ms) => new Promise(r => setTimeout(r, ms));
function drawCursor(x, y, col) {
  fxx.save(); fxx.strokeStyle = 'rgba(255,255,255,.9)'; fxx.lineWidth = 2; fxx.shadowColor = rgba(col, 1); fxx.shadowBlur = 16;
  fxx.beginPath(); fxx.arc(x, y, 12, 0, Math.PI * 2); fxx.stroke(); fxx.restore();
}

/* ---------------- 鏡頭 ---------------- */
const Cam = {
  stream: null, facing: 'user', starting: false,
  async start(audio) {
    if (this.stream && !audio) return true;
    this.stop();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showMsg('這個瀏覽器無法使用鏡頭。\n請改用 Chrome、Edge 或 Safari，並確認網址是 https 開頭。\n模式一「畫上描摹」不需要鏡頭，仍可正常使用。');
      return false;
    }
    this.starting = true;
    showMsg('正在開啟鏡頭…\n如果瀏覽器跳出權限視窗，請按「允許」。');
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: this.facing }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      video.srcObject = this.stream;
      video.setAttribute('playsinline', ''); video.muted = true;
      await video.play().catch(() => {});
      video.style.display = 'block';
      hideMsg();
      this.starting = false;
      return true;
    } catch (err) {
      this.starting = false;
      const n = err && err.name;
      let m = '無法開啟鏡頭。';
      if (n === 'NotAllowedError' || n === 'SecurityError') m = '鏡頭權限被拒絕了。\n請點網址列旁的鎖頭（或設定）允許使用相機，然後再按一次「開啟鏡頭」。';
      else if (n === 'NotFoundError' || n === 'OverconstrainedError') m = '找不到可用的鏡頭。\n請確認裝置有攝影機，或改用模式一「畫上描摹」。';
      else if (n === 'NotReadableError') m = '鏡頭正被其他程式使用中。\n請關閉其他使用鏡頭的程式後再試一次。';
      showMsg(m + '\n模式一「畫上描摹」不需要鏡頭，仍可正常使用。');
      return false;
    }
  },
  stop() {
    if (this.stream) { this.stream.getTracks().forEach(t => t.stop()); this.stream = null; }
    video.srcObject = null; video.style.display = 'none';
  },
  flip() { this.facing = this.facing === 'user' ? 'environment' : 'user'; }
};
function showMsg(t) { const m = $('#overlayMsg'); m.textContent = t; m.hidden = false; }
function hideMsg() { $('#overlayMsg').hidden = true; }

// 將鏡頭畫面以 cover + 鏡像畫到指定 context
function drawVideoCover(ctx, mirror, cw, ch, target) {
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vw || !vh) return null;
  const s = Math.max(cw / vw, ch / vh);
  const w = vw * s, h = vh * s, x = (cw - w) / 2, y = (ch - h) / 2;
  ctx.save();
  if (mirror) { ctx.translate(cw, 0); ctx.scale(-1, 1); }
  ctx.drawImage(target || video, x, y, w, h);
  ctx.restore();
  return { x, y, w, h };
}

/* ---------------- 模式二：空中描摹 ---------------- */
const PW = 160, PH = 120;
const proc = document.createElement('canvas'); proc.width = PW; proc.height = PH;
const prx = proc.getContext('2d', { willReadFrequently: true });
let prevGray = null;
const air = { method: 'motion', mirror: true, sens: 55, sx: null, sy: null, lastSeen: 0, drawing: false, last: null, strokeCol: [255, 200, 90], hueHist: null };
function processAir(now) {
  if (!video.videoWidth) return;
  prx.save();
  if (air.mirror) { prx.translate(PW, 0); prx.scale(-1, 1); }
  prx.drawImage(video, 0, 0, PW, PH);
  prx.restore();
  const d = prx.getImageData(0, 0, PW, PH).data;
  const n = PW * PH;
  const gray = new Float32Array(n);
  for (let i = 0; i < n; i++) gray[i] = d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114;
  let cx = 0, cy = 0, cnt = 0, cr = 0, cg = 0, cb = 0;
  if (prevGray) {
    const thr = lerp(48, 10, air.sens / 100);
    const satMin = lerp(0.6, 0.3, air.sens / 100);
    for (let i = 0; i < n; i++) {
      const diff = Math.abs(gray[i] - prevGray[i]);
      if (diff < thr) continue;
      const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2];
      let wgt = diff;
      if (air.method === 'color') {
        const hsv = rgb2hsv(r, g, b);
        if (hsv.s < satMin || hsv.v < 0.25) continue;
        wgt = diff * hsv.s;
      }
      const x = i % PW, y = (i / PW) | 0;
      cx += x * wgt; cy += y * wgt; cnt += wgt; cr += r * wgt; cg += g * wgt; cb += b * wgt;
    }
  }
  prevGray = gray;
  const minCount = air.method === 'color' ? 60 : 250;
  if (cnt > minCount) {
    const px = cx / cnt / PW * W, py = cy / cnt / PH * H;
    // EMA 平滑
    if (air.sx == null || now - air.lastSeen > 500) { air.sx = px; air.sy = py; air.last = null; }
    else { air.sx = lerp(air.sx, px, 0.38); air.sy = lerp(air.sy, py, 0.38); }
    air.lastSeen = now;
    let col;
    if (air.method === 'color') col = [cr / cnt, cg / cnt, cb / cnt].map(v => Math.round(clamp(v * 1.15, 0, 255)));
    else { const hsv = rgb2hsv(cr / cnt, cg / cnt, cb / cnt); col = hsv.s > 0.35 ? hsv2rgb(hsv.h, 0.85, 1) : hsv2rgb((now / 40) % 360, 0.8, 1); }
    airStep(air.sx, air.sy, col, now);
  } else if (now - air.lastSeen > 220) {
    if (air.drawing) { air.drawing = false; air.last = null; drawVoice.stop(); dash.energy.style.width = '0%'; }
  }
}
function airStep(x, y, col, now) {
  if (air.last) {
    const dist = Math.hypot(x - air.last.x, y - air.last.y);
    if (dist > 1.2) {
      const dt = Math.max(8, now - air.last.t);
      const sp = dist / dt * 1000, sn = clamp(sp / 900, 0, 1);
      const w = lerp(14, 4, sn);
      drawSeg(inkx, air.last, { x, y }, col, w, true);
      if (sn > 0.3) spark(x, y, col, 2, w * 0.5);
      soundAt(x, y, col, 0.25 + sn * 0.75, false);
      air.last = { x, y, t: now };
    }
  } else {
    air.last = { x, y, t: now };
    pluck(pitchAt(y / H, 3).freq, timbreOf(...hueSat(col)).id, 0.7, 0.5, 0.2);
  }
  air.drawing = true;
  fxx.save(); fxx.strokeStyle = rgba(col, .9); fxx.lineWidth = 2; fxx.shadowColor = rgba(col, 1); fxx.shadowBlur = 18;
  fxx.beginPath(); fxx.arc(x, y, 16, 0, Math.PI * 2); fxx.stroke(); fxx.restore();
}
function hueSat(c) { const h = rgb2hsv(c[0], c[1], c[2]); return [h.h, h.s]; }

/* ================= 模式二升級：手勢開合 → 筆刷大小；停留 → 水彩暈開 ================= */
const AirPlus = {
  engine: 'hand',          // 'hand' | 'motion' | 'color'（使用者選擇）
  mp: null, mpState: 'idle', // idle | loading | ready | failed
  lastVideoTime: -1, lastDetect: 0,
  // 筆刷狀態
  x: null, y: null, seen: 0, present: false,
  open: 0.5, size: 30, sizeTarget: 30,
  anchorX: 0, anchorY: 0, dwell: 0, lastT: 0, lastBloom: 0,
  col: [255, 200, 120], lm: null, opennessRaw: 0.5,
  bg: null, bgSize: 0
};
const MP_VER = '0.10.14';
async function loadHandModel() {
  if (AirPlus.mpState === 'loading' || AirPlus.mpState === 'ready') return;
  AirPlus.mpState = 'loading'; setAirStatus('正在載入手勢模型…');
  const timeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
  try {
    const vision = await timeout(import('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@' + MP_VER + '/vision_bundle.mjs'), 15000);
    const files = await timeout(vision.FilesetResolver.forVisionTasks('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@' + MP_VER + '/wasm'), 15000);
    const opts = (delegate) => ({ baseOptions: { modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task', delegate }, runningMode: 'VIDEO', numHands: 1 });
    let lm;
    try { lm = await timeout(vision.HandLandmarker.createFromOptions(files, opts('GPU')), 20000); }
    catch (e) { lm = await timeout(vision.HandLandmarker.createFromOptions(files, opts('CPU')), 20000); }
    AirPlus.mp = lm; AirPlus.mpState = 'ready';
    setAirStatus(AirPlus.engine === 'hand' ? '手勢模型已就緒' : '手勢模型已就緒（目前使用本機追蹤）');
  } catch (e) {
    AirPlus.mpState = 'failed';
    if (AirPlus.engine === 'hand') { air.method = 'motion'; }
    setAirStatus('使用本機追蹤模式（手勢模型無法載入）');
  }
  updateTrackButtons();
}
function setAirStatus(t) { const el = $('#airStatus'); if (el) el.textContent = t; }
function updateTrackButtons() {
  $$('.track').forEach(x => x.classList.toggle('active', x.dataset.track === AirPlus.engine));
}
function handActive() { return AirPlus.engine === 'hand' && AirPlus.mpState === 'ready' && AirPlus.mp; }

// 將鏡頭正規化座標轉成舞台座標（cover 裁切 + 鏡像）
function videoToStage(nx, ny) {
  const vw = video.videoWidth, vh = video.videoHeight;
  const s = Math.max(W / vw, H / vh), w = vw * s, h = vh * s;
  let x = (W - w) / 2 + nx * w; const y = (H - h) / 2 + ny * h;
  if (air.mirror) x = W - x;
  return { x, y };
}
function detectHand(now) {
  if (!video.videoWidth || video.readyState < 2) return null;
  if (now - AirPlus.lastDetect < 30) return undefined; // 沿用上次結果
  AirPlus.lastDetect = now;
  let res;
  try { res = AirPlus.mp.detectForVideo(video, now); } catch (e) { return null; }
  if (!res || !res.landmarks || !res.landmarks.length) return null;
  return res.landmarks[0];
}
let lastHandLm = null;
function processHand(now) {
  const lm = detectHand(now);
  if (lm === undefined) { if (lastHandLm) useHand(lastHandLm, now); return; }
  lastHandLm = lm;
  if (!lm) {
    if (AirPlus.present && now - AirPlus.seen > 250) airLost();
    return;
  }
  useHand(lm, now);
}
function useHand(lm, now) {
  const vw = video.videoWidth, vh = video.videoHeight;
  const P = (i) => ({ x: lm[i].x * vw, y: lm[i].y * vh });
  const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const wrist = P(0), palm = P(9);
  const base = Math.max(1, d(wrist, palm));
  const pc = { x: (P(0).x + P(5).x + P(9).x + P(13).x + P(17).x) / 5, y: (P(0).y + P(5).y + P(9).y + P(13).y + P(17).y) / 5 };
  const tips = [4, 8, 12, 16, 20];
  let avg = 0; tips.forEach(i => avg += d(P(i), pc)); avg /= tips.length;
  const ratio = avg / base; // 握拳約 0.9～1.1，張開約 1.8～2.2
  const open = clamp((ratio - 0.95) / (1.95 - 0.95), 0, 1);
  AirPlus.opennessRaw = ratio;
  // 筆刷位置：掌心與食指尖混合
  const bx = pc.x * 0.6 + P(8).x * 0.4, by = pc.y * 0.6 + P(8).y * 0.4;
  const st = videoToStage(bx / vw, by / vh);
  AirPlus.lm = lm;
  // 顏色：沿用畫面中手部位置的顏色，偏灰時用暖金色
  let col = [255, 200, 120];
  try { prx.drawImage(video, lm[9].x * vw - 3, lm[9].y * vh - 3, 6, 6, 0, 0, 1, 1); const c = prx.getImageData(0, 0, 1, 1).data; const hsv = rgb2hsv(c[0], c[1], c[2]); col = hsv.s > 0.35 ? hsv2rgb(hsv.h, 0.85, 1) : [255, 200, 120]; } catch (e) {}
  brushInput(st.x, st.y, open, col, now, true);
}

// 本機備援：背景相減法，靜止的手或色物也能持續偵測
function processLocalPlus(now) {
  if (!video.videoWidth) return;
  prx.save();
  if (air.mirror) { prx.translate(PW, 0); prx.scale(-1, 1); }
  prx.drawImage(video, 0, 0, PW, PH);
  prx.restore();
  const d = prx.getImageData(0, 0, PW, PH).data, n = PW * PH;
  if (!AirPlus.bg || AirPlus.bg.length !== n) { AirPlus.bg = new Float32Array(n * 3); for (let i = 0; i < n; i++) { AirPlus.bg[i * 3] = d[i * 4]; AirPlus.bg[i * 3 + 1] = d[i * 4 + 1]; AirPlus.bg[i * 3 + 2] = d[i * 4 + 2]; } return; }
  const thr = lerp(70, 22, air.sens / 100);
  const satMin = lerp(0.55, 0.28, air.sens / 100);
  const mask = new Uint8Array(n);
  let cnt = 0;
  for (let i = 0; i < n; i++) {
    const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2];
    const diff = Math.abs(r - AirPlus.bg[i * 3]) + Math.abs(g - AirPlus.bg[i * 3 + 1]) + Math.abs(b - AirPlus.bg[i * 3 + 2]);
    let fg = diff > thr;
    if (fg && air.method === 'color') { const hsv = rgb2hsv(r, g, b); if (hsv.s < satMin || hsv.v < 0.22) fg = false; }
    mask[i] = fg ? 1 : 0; if (fg) cnt++;
    // 背景緩慢更新；前景處更新更慢，讓停留的手不會太快被吃掉
    const a = fg ? 0.002 : 0.03;
    AirPlus.bg[i * 3] += (r - AirPlus.bg[i * 3]) * a; AirPlus.bg[i * 3 + 1] += (g - AirPlus.bg[i * 3 + 1]) * a; AirPlus.bg[i * 3 + 2] += (b - AirPlus.bg[i * 3 + 2]) * a;
  }
  if (cnt > n * 0.6) { // 光線大變或鏡頭移動：重設背景
    for (let i = 0; i < n; i++) { AirPlus.bg[i * 3] = d[i * 4]; AirPlus.bg[i * 3 + 1] = d[i * 4 + 1]; AirPlus.bg[i * 3 + 2] = d[i * 4 + 2]; }
    return;
  }
  if (cnt < 40) { if (AirPlus.present && now - AirPlus.seen > 300) airLost(); return; }
  // 取最大連通區塊
  const seen = new Uint8Array(n); let best = null; const stack = [];
  for (let i = 0; i < n; i++) {
    if (!mask[i] || seen[i]) continue;
    let c = 0, sx = 0, sy = 0, minx = PW, maxx = 0, miny = PH, maxy = 0, cr = 0, cg = 0, cb = 0;
    stack.length = 0; stack.push(i); seen[i] = 1;
    while (stack.length) {
      const j = stack.pop(), x = j % PW, y = (j / PW) | 0;
      c++; sx += x; sy += y; if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y;
      cr += d[j * 4]; cg += d[j * 4 + 1]; cb += d[j * 4 + 2];
      if (x > 0 && mask[j - 1] && !seen[j - 1]) { seen[j - 1] = 1; stack.push(j - 1); }
      if (x < PW - 1 && mask[j + 1] && !seen[j + 1]) { seen[j + 1] = 1; stack.push(j + 1); }
      if (y > 0 && mask[j - PW] && !seen[j - PW]) { seen[j - PW] = 1; stack.push(j - PW); }
      if (y < PH - 1 && mask[j + PW] && !seen[j + PW]) { seen[j + PW] = 1; stack.push(j + PW); }
    }
    if (c >= 40 && (!best || c > best.c)) best = { c, x: sx / c, y: sy / c, w: maxx - minx + 1, h: maxy - miny + 1, r: cr / c, g: cg / c, b: cb / c };
  }
  if (!best) { if (AirPlus.present && now - AirPlus.seen > 300) airLost(); return; }
  const px = best.x / PW * W, py = best.y / PH * H;
  // 以區塊大小估算開合：等效直徑相對畫面高度
  const sizeRatio = Math.sqrt(best.c) / PH; // 約 0.08（小）～0.45（大）
  const open = clamp((sizeRatio - 0.08) / (0.40 - 0.08), 0, 1);
  let col;
  if (air.method === 'color') col = [best.r, best.g, best.b].map(v => Math.round(clamp(v * 1.15, 0, 255)));
  else { const hsv = rgb2hsv(best.r, best.g, best.b); col = hsv.s > 0.35 ? hsv2rgb(hsv.h, 0.85, 1) : [255, 200, 120]; }
  AirPlus.lm = null;
  brushInput(px, py, open, col, now, false);
}
function airLost() {
  AirPlus.present = false; AirPlus.x = null; AirPlus.dwell = 0; AirPlus.lm = null; lastHandLm = null;
  drawVoice.stop(); dash.energy.style.width = '0%';
  updateAirInfo();
}

// 共用筆刷邏輯：位置平滑、停留計時、清晰線條或水彩暈開
function brushInput(px, py, open, col, now, precise) {
  const dt = AirPlus.lastT ? Math.min(0.1, (now - AirPlus.lastT) / 1000) : 0.033;
  AirPlus.lastT = now;
  if (!AirPlus.present || AirPlus.x == null || now - AirPlus.seen > 500) {
    AirPlus.x = px; AirPlus.y = py; AirPlus.anchorX = px; AirPlus.anchorY = py; AirPlus.dwell = 0; AirPlus.prevX = px; AirPlus.prevY = py;
    AirPlus.present = true; AirPlus.open = open;
    pluck(pitchAt(py / H, 3).freq, timbreOf(...hueSat(col)).id, 0.7, 0.4, 0.2);
  }
  AirPlus.seen = now;
  const a = precise ? 0.45 : 0.35;
  AirPlus.x = lerp(AirPlus.x, px, a); AirPlus.y = lerp(AirPlus.y, py, a);
  AirPlus.open = lerp(AirPlus.open, open, 0.25);
  AirPlus.col = col;
  const scale = Math.max(0.7, Math.min(W, H) / 600);
  AirPlus.size = lerp(4, 68, AirPlus.open) * scale;
  const x = AirPlus.x, y = AirPlus.y;
  // 停留判斷：以錨點為中心，移動超過門檻就視為移動中
  const tol = 18;
  // 以約 0.3 秒前的位置比較，慢慢移動也算「移動中」，不會被誤判為停留
  AirPlus.hist = AirPlus.hist || [];
  if (!AirPlus.hist.length || now - AirPlus.seen > 500) AirPlus.hist = [];
  AirPlus.hist.push({ x, y, t: now });
  while (AirPlus.hist.length > 1 && now - AirPlus.hist[0].t > 320) AirPlus.hist.shift();
  const ref = AirPlus.hist[0];
  const fromAnchor = Math.hypot(x - ref.x, y - ref.y);
  const moved = Math.hypot(x - AirPlus.prevX, y - AirPlus.prevY);
  if (fromAnchor > tol) {
    // 移動中：清晰線條
    AirPlus.dwell = 0;
    if (moved > 0.8) drawSeg(inkx, { x: AirPlus.prevX, y: AirPlus.prevY }, { x, y }, col, AirPlus.size * (0.55 + 0.45 * 1), false);
    AirPlus.anchorX = x; AirPlus.anchorY = y;
    AirPlus.clarity = 1;
  } else {
    AirPlus.dwell += dt;
    const dwelled = Math.max(0, AirPlus.dwell - 0.35);
    AirPlus.clarity = clamp(1 - dwelled / (3.5 - 0.35), 0.12, 1);
    if (AirPlus.dwell > 0.35 && now - AirPlus.lastBloom > 80) {
      AirPlus.lastBloom = now;
      watercolorBloom(x, y, AirPlus.size, col, dwelled);
    } else if (AirPlus.dwell <= 0.35 && moved > 1.5) {
      drawSeg(inkx, { x: AirPlus.prevX, y: AirPlus.prevY }, { x, y }, col, AirPlus.size, false);
    }
  }
  AirPlus.prevX = x; AirPlus.prevY = y;
  airSound(x, y, col, AirPlus.clarity, moved);
  drawBrushCursor(x, y, col);
  updateAirInfo();
}
// 水彩／水墨暈染：多層低透明度徑向漸層 + 有機邊緣，source-over
function watercolorBloom(x, y, size, col, dwelled) {
  const spread = clamp(dwelled / (3.5 - 0.35), 0, 1);
  const R = size * (0.7 + spread * 1.8) + 6;
  inkx.save();
  inkx.globalCompositeOperation = 'source-over';
  for (let k = 0; k < 3; k++) {
    const ox = (Math.random() - 0.5) * R * 0.35, oy = (Math.random() - 0.5) * R * 0.35;
    const rr = R * (0.55 + Math.random() * 0.5);
    const g = inkx.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, rr);
    const al = 0.05 + Math.random() * 0.06;
    g.addColorStop(0, rgba(col, al + 0.03));
    g.addColorStop(0.65, rgba(col, al * 0.6));
    g.addColorStop(1, rgba(col, 0));
    inkx.fillStyle = g; inkx.beginPath(); inkx.arc(x + ox, y + oy, rr, 0, Math.PI * 2); inkx.fill();
  }
  // 水漬邊緣：外圈不規則的深淺
  if (spread > 0.25) {
    inkx.strokeStyle = rgba(col, 0.05 + spread * 0.05); inkx.lineWidth = 1.5 + spread * 2;
    inkx.beginPath();
    const N = 26;
    for (let i = 0; i <= N; i++) { const an = i / N * Math.PI * 2; const rr = R * (0.9 + Math.sin(an * 3 + x * 0.01) * 0.06 + (Math.random() - 0.5) * 0.08); const px = x + Math.cos(an) * rr, py = y + Math.sin(an) * rr; i ? inkx.lineTo(px, py) : inkx.moveTo(px, py); }
    inkx.stroke();
  }
  // 中心保持一點濃度
  const c = inkx.createRadialGradient(x, y, 0, x, y, size * 0.5 + 2);
  c.addColorStop(0, rgba(col, 0.06)); c.addColorStop(1, rgba(col, 0));
  inkx.fillStyle = c; inkx.beginPath(); inkx.arc(x, y, size * 0.5 + 2, 0, Math.PI * 2); inkx.fill();
  inkx.restore();
}
function airSound(x, y, col, clarity, moved) {
  const hsv = rgb2hsv(col[0], col[1], col[2]);
  const tb = timbreOf(hsv.h, hsv.s);
  const pch = pitchAt(y / H, 3);
  // 清晰時明亮俐落；暈開時柔和、低通、延音
  const sat = hsv.s * (0.35 + 0.65 * clarity);
  drawVoice.update(pch.freq, 0.35 + 0.3 * clarity, sat, clarity < 0.6 ? 'dream' : tb.id);
  setDash(col, hsv, clarity < 0.6 ? '溫潤柔和延音' : tb.name, pch.name, clamp(moved / 25, 0.1, 1));
}
function drawBrushCursor(x, y, col) {
  const r = Math.max(3, AirPlus.size / 2);
  const clarity = AirPlus.clarity == null ? 1 : AirPlus.clarity;
  fxx.save();
  // 暈開程度：外圈柔光
  if (clarity < 0.98) {
    const g = fxx.createRadialGradient(x, y, r * 0.6, x, y, r * (1.4 + (1 - clarity) * 2));
    g.addColorStop(0, rgba(col, 0.25 * (1 - clarity) + 0.05)); g.addColorStop(1, rgba(col, 0));
    fxx.fillStyle = g; fxx.beginPath(); fxx.arc(x, y, r * (1.4 + (1 - clarity) * 2), 0, Math.PI * 2); fxx.fill();
  }
  fxx.strokeStyle = rgba([255, 255, 255], 0.35 + clarity * 0.6); fxx.lineWidth = 1 + clarity * 1.5;
  fxx.shadowColor = rgba(col, 1); fxx.shadowBlur = 6 + (1 - clarity) * 18;
  fxx.beginPath(); fxx.arc(x, y, r, 0, Math.PI * 2); fxx.stroke();
  fxx.shadowBlur = 0;
  fxx.fillStyle = rgba(col, 0.9); fxx.beginPath(); fxx.arc(x, y, 3, 0, Math.PI * 2); fxx.fill();
  // 手部關節線
  if (AirPlus.lm && handActive()) {
    const lm = AirPlus.lm, vw = video.videoWidth, vh = video.videoHeight;
    const bones = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]];
    fxx.strokeStyle = 'rgba(255,255,255,.45)'; fxx.lineWidth = 1.5;
    bones.forEach(([a, b]) => { const p = videoToStage(lm[a].x, lm[a].y), q = videoToStage(lm[b].x, lm[b].y); fxx.beginPath(); fxx.moveTo(p.x, p.y); fxx.lineTo(q.x, q.y); fxx.stroke(); });
    fxx.fillStyle = rgba(col, .8);
    for (let i = 0; i < 21; i++) { const p = videoToStage(lm[i].x, lm[i].y); fxx.beginPath(); fxx.arc(p.x, p.y, 2.5, 0, Math.PI * 2); fxx.fill(); }
  }
  fxx.restore();
}
let lastInfoT = 0;
function updateAirInfo() {
  const el = $('#airInfo'); if (!el) return;
  if (!AirPlus.present) { el.textContent = '尚未偵測到手：把手舉到鏡頭前'; return; }
  const clarity = AirPlus.clarity == null ? 1 : AirPlus.clarity;
  const state = AirPlus.dwell > 0.35 ? '暈開 ' + AirPlus.dwell.toFixed(1) + ' 秒' : '清晰';
  el.textContent = '開合度 ' + Math.round(AirPlus.open * 100) + '%｜筆刷 ' + Math.round(AirPlus.size) + ' px｜' + state + (clarity < 1 ? '（清晰度 ' + Math.round(clarity * 100) + '%）' : '');
}
function processAirPlus(now) {
  if (handActive()) processHand(now); else processLocalPlus(now);
}

/* ---------------- 模式三：鏡頭聽畫 ---------------- */
const scan = { x: 0, playing: true, speed: 35, frozen: null, mirror: true, lastNote: 0, lastTick: 0, cols: 3 };
const SZ = 96;
const scanC = document.createElement('canvas'); scanC.width = SZ; scanC.height = SZ;
const scx = scanC.getContext('2d', { willReadFrequently: true });
function captureFrame() {
  // 將目前鏡頭畫面（含鏡像）畫成一張與舞台同比例的凍結圖
  const c = document.createElement('canvas'); c.width = Math.round(W); c.height = Math.round(H);
  const g = c.getContext('2d');
  drawVideoCover(g, scan.mirror, c.width, c.height);
  return c;
}
function scanStep(now) {
  const src = scan.frozen || video;
  if (!scan.frozen && !video.videoWidth) return;
  if (scan.playing) {
    const v = lerp(0.04, 0.45, scan.speed / 100); // 每秒掃描比例
    scan.x += v / 60;
    if (scan.x > 1) scan.x -= 1;
  }
  // 取樣掃描線附近的直條
  const sw = src.videoWidth || src.width, sh = src.videoHeight || src.height;
  if (!sw) return;
  // 對應 cover 裁切
  const s = Math.max(SZ / sw, SZ / sh);
  scx.save();
  if (!scan.frozen && scan.mirror) { scx.translate(SZ, 0); scx.scale(-1, 1); }
  scx.drawImage(src, (SZ - sw * s) / 2, (SZ - sh * s) / 2, sw * s, sh * s);
  scx.restore();
  let img;
  try { img = scx.getImageData(0, 0, SZ, SZ).data; } catch (e) { return; }
  const col = Math.floor(scan.x * (SZ - 1));
  const x0 = clamp(col - 1, 0, SZ - 1), x1 = clamp(col + 1, 0, SZ - 1);
  const zones = [];
  const zh = SZ / scan.cols;
  let edgeSum = 0, edgeN = 0;
  for (let z = 0; z < scan.cols; z++) {
    let r = 0, g = 0, b = 0, n = 0, hx = 0, hy = 0, satSum = 0, lum = 0;
    for (let y = Math.floor(z * zh); y < Math.floor((z + 1) * zh); y++) {
      for (let x = x0; x <= x1; x++) {
        const i = (y * SZ + x) * 4;
        const R = img[i], G = img[i + 1], B = img[i + 2];
        r += R; g += G; b += B; n++;
        const hsv = rgb2hsv(R, G, B);
        hx += Math.cos(hsv.h * Math.PI / 180) * hsv.s; hy += Math.sin(hsv.h * Math.PI / 180) * hsv.s; satSum += hsv.s;
        lum += hsv.v;
        if (x + 1 < SZ && y + 1 < SZ) {
          const ir = (y * SZ + x + 1) * 4, id = ((y + 1) * SZ + x) * 4;
          const l0 = R * .3 + G * .59 + B * .11;
          const lr = img[ir] * .3 + img[ir + 1] * .59 + img[ir + 2] * .11;
          const ld = img[id] * .3 + img[id + 1] * .59 + img[id + 2] * .11;
          edgeSum += Math.abs(l0 - lr) + Math.abs(l0 - ld); edgeN++;
        }
      }
    }
    let hue = Math.atan2(hy, hx) * 180 / Math.PI; if (hue < 0) hue += 360;
    zones.push({ rgb: [Math.round(r / n), Math.round(g / n), Math.round(b / n)], h: hue, s: satSum / n, v: lum / n, satVec: Math.hypot(hx, hy) / n });
  }
  const density = clamp(edgeSum / Math.max(1, edgeN) / 45, 0, 1);
  scan.lastZones = zones; scan.density = density;
  // 發聲
  if (scan.playing && Audio.ctx) {
    const interval = lerp(420, 90, density);
    if (now - scan.lastNote > interval) {
      scan.lastNote = now;
      zones.forEach((zz, i) => {
        const yc = (i + 0.5) / scan.cols;
        const pch = pitchAt(yc, 2);
        const tb = timbreOf(zz.h, zz.s);
        const vel = (0.12 + zz.v * 0.5) * (0.55 + density * 0.45);
        pluck(pch.freq, tb.id, zz.s, vel, lerp(0.6, 0.18, density));
      });
    }
    if (density > 0.22 && now - scan.lastTick > lerp(500, 110, density)) { scan.lastTick = now; tick(density); }
  }
  // 儀表板：取中段
  const mid = zones[1] || zones[0];
  const tb = timbreOf(mid.h, mid.s);
  setDash(mid.rgb, { h: mid.h, s: mid.s, v: mid.v }, tb.name, pitchAt(0.5, 2).name, density);
}
function drawScanOverlay() {
  if (scan.frozen) { bgx.clearRect(0, 0, W, H); bgx.drawImage(scan.frozen, 0, 0, W, H); }
  const x = scan.x * W;
  const zones = scan.lastZones || [];
  const density = scan.density || 0;
  fxx.save();
  // 掃描線經過的區段以主色高亮
  const zh = H / scan.cols;
  zones.forEach((zz, i) => {
    fxx.fillStyle = rgba(zz.rgb, 0.18 + density * 0.25);
    fxx.fillRect(x - 26, i * zh, 52, zh);
    fxx.strokeStyle = rgba(hsv2rgb(zz.h, 0.8, 1), 0.35 + density * 0.6);
    fxx.lineWidth = 1 + density * 4;
    fxx.strokeRect(x - 26, i * zh + 2, 52, zh - 4);
  });
  const grd = fxx.createLinearGradient(x - 30, 0, x + 30, 0);
  grd.addColorStop(0, 'rgba(255,255,255,0)'); grd.addColorStop(0.5, 'rgba(255,255,255,.95)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
  fxx.fillStyle = grd; fxx.fillRect(x - 30, 0, 60, H);
  fxx.fillStyle = '#fff'; fxx.shadowColor = '#9fe8ff'; fxx.shadowBlur = 20; fxx.fillRect(x - 1.5, 0, 3, H);
  fxx.restore();
  if (scan.frozen) {
    fxx.save(); fxx.font = '13px sans-serif'; fxx.fillStyle = 'rgba(255,255,255,.9)';
    fxx.fillText('❄ 定格中：掃描線會反覆演奏這幅畫', 12, H - 14); fxx.restore();
  }
}

/* ================= 西洋名畫：完整構圖（模式一底圖）與漸進作畫（模式四） ================= */
const MASTERPIECES = {
  kandinsky: { title: '構成第八號', artist: '康丁斯基', year: '1923', school: '抽象／幾何音樂感', bg: '#efe6cf', swatches: ['#efe6cf', '#2b4aa0', '#e6be28', '#c83232', '#e67828', '#3c966e', '#1d1d24'],
    reason: '節奏明快、層次多，呼應康丁斯基《構成第八號》跳躍的幾何圓形與交叉線條' },
  starry: { title: '星夜', artist: '梵谷', year: '1889', school: '後印象派／流動旋轉', bg: '#1b2f6b', swatches: ['#1b2f6b', '#2f55a4', '#6f9bd8', '#f2d24b', '#f6ea9a', '#1d3b2a', '#0f1a3a'],
    reason: '中頻旋律流動且帶有起伏張力，呼應梵谷《星夜》旋轉的星空筆觸' },
  mondrian: { title: '百老匯爵士樂', artist: '蒙德里安', year: '1943', school: '新造型主義／明快節拍', bg: '#f3efe4', swatches: ['#f3efe4', '#f2cf2f', '#d62828', '#1f4fa8', '#9a9a9a', '#ffffff', '#2b2b2b'],
    reason: '規律明快的拍點與清脆高頻，呼應蒙德里安《百老匯爵士樂》彩色格子的跳躍節奏' },
  monet: { title: '睡蓮', artist: '莫內', year: '1906', school: '印象派／柔和空靈', bg: '#3f7f86', swatches: ['#3f7f86', '#5aa0a0', '#7fb08a', '#2f5f6e', '#f3d6e0', '#f6ecc0', '#b9a7d8'],
    reason: '節奏舒緩、音色柔和，呼應莫內《睡蓮》平靜水面與柔和的倒影筆觸' },
  munch: { title: '吶喊', artist: '孟克', year: '1893', school: '表現主義／強烈張力', bg: '#2a3f6b', swatches: ['#2a3f6b', '#e0602a', '#f2b134', '#c8372d', '#3b5a8f', '#6b4a2b', '#e8d9b0'],
    reason: '動態起伏強烈、能量張力大，呼應孟克《吶喊》翻湧扭曲的橘紅天空線條' },
  klimt: { title: '吻', artist: '克林姆', year: '1908', school: '分離派／華麗溫暖', bg: '#b8862f', swatches: ['#b8862f', '#e2b94a', '#f1d98a', '#2b2b2b', '#d8d2c4', '#8c3b6e', '#3f7a4a'],
    reason: '中頻溫暖、泛音層次豐富，呼應克林姆《吻》華麗的金色裝飾與繽紛紋樣' }
};
const MASTER_ORDER = ['kandinsky', 'starry', 'mondrian', 'monet', 'munch', 'klimt'];
function mulberry32(a) { return function () { let t = a += 0x6D2B79F5; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

// 每個元素：{p: 出現進度 0~1, band: 'low'|'mid'|'high', d: fn}
function buildPlan(key) {
  const rnd = mulberry32(MASTER_ORDER.indexOf(key) * 977 + 13);
  const E = [];
  const add = (p, band, d) => E.push({ p: clamp(p, 0, 1), band, d });
  const C = {
    circ(g, x, y, r, col, a) { g.globalAlpha = a == null ? 1 : a; g.fillStyle = col; g.beginPath(); g.arc(x, y, Math.max(0.5, r), 0, 7); g.fill(); g.globalAlpha = 1; },
    ring(g, x, y, r, col, lw, a) { g.globalAlpha = a == null ? 1 : a; g.strokeStyle = col; g.lineWidth = lw; g.beginPath(); g.arc(x, y, Math.max(0.5, r), 0, 7); g.stroke(); g.globalAlpha = 1; },
    line(g, x1, y1, x2, y2, col, lw, a) { g.globalAlpha = a == null ? 1 : a; g.strokeStyle = col; g.lineWidth = lw; g.lineCap = 'round'; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); g.globalAlpha = 1; },
    rect(g, x, y, w, h, col, a) { g.globalAlpha = a == null ? 1 : a; g.fillStyle = col; g.fillRect(x, y, w, h); g.globalAlpha = 1; },
    poly(g, pts, col, a) { g.globalAlpha = a == null ? 1 : a; g.fillStyle = col; g.beginPath(); pts.forEach((p, i) => i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])); g.closePath(); g.fill(); g.globalAlpha = 1; },
    ell(g, x, y, rx, ry, rot, col, a) { g.globalAlpha = a == null ? 1 : a; g.fillStyle = col; g.beginPath(); g.ellipse(x, y, Math.max(0.5, rx), Math.max(0.5, ry), rot, 0, 7); g.fill(); g.globalAlpha = 1; },
    // 有筆觸感的短筆畫（略帶弧度）
    brush(g, x, y, len, ang, col, lw, a, curve) {
      g.globalAlpha = a == null ? 1 : a; g.strokeStyle = col; g.lineWidth = lw; g.lineCap = 'round';
      const dx = Math.cos(ang) * len / 2, dy = Math.sin(ang) * len / 2, c = curve || 0;
      g.beginPath(); g.moveTo(x - dx, y - dy); g.quadraticCurveTo(x - Math.sin(ang) * c, y + Math.cos(ang) * c, x + dx, y + dy); g.stroke(); g.globalAlpha = 1;
    }
  };
  let base;
  const S = (w, h) => Math.min(w, h);

  if (key === 'kandinsky') {
    base = (g, w, h) => { C.rect(g, 0, 0, w, h, '#efe6cf'); };
    const s = 1;
    // 低頻：彩色圓盤（由大到小、有層次）
    const discs = [
      [0.25, 0.46, 0.30, '#2b4aa0', 0.88], [0.25, 0.46, 0.215, '#e6be28', 0.92], [0.25, 0.46, 0.13, '#c83232', 0.94], [0.25, 0.46, 0.052, '#1b1b22', 1],
      [0.70, 0.28, 0.17, '#e67828', 0.88], [0.70, 0.28, 0.10, '#f2d98a', 0.8],
      [0.765, 0.72, 0.125, '#3c966e', 0.85], [0.50, 0.78, 0.07, '#8c3ca0', 0.88], [0.875, 0.17, 0.055, '#d33a3a', 0.95],
      [0.56, 0.17, 0.035, '#2b4aa0', 0.9], [0.40, 0.88, 0.03, '#e67828', 0.9], [0.90, 0.50, 0.028, '#3c966e', 0.9]
    ];
    discs.forEach((d, i) => add(0.04 + i * 0.04, 'low', (g, w, h) => C.circ(g, d[0] * w, d[1] * h, d[2] * S(w, h), d[3], d[4])));
    // 中頻：交叉黑線、三角形
    const lines = [[0.40, 0.11, 0.92, 0.89, 0.014], [0.06, 0.89, 0.60, 0.17, 0.008], [0.47, 0.95, 0.97, 0.42, 0.006], [0.55, 0.05, 0.55, 0.42, 0.018], [0.12, 0.25, 0.36, 0.06, 0.005], [0.62, 0.62, 0.95, 0.70, 0.005]];
    lines.forEach((l, i) => add(0.25 + i * 0.08, 'mid', (g, w, h) => C.line(g, l[0] * w, l[1] * h, l[2] * w, l[3] * h, '#1d1d24', Math.max(1.5, l[4] * S(w, h)))));
    add(0.55, 'mid', (g, w, h) => { const u = S(w, h); C.poly(g, [[0.64 * w, 0.89 * h], [0.705 * w, 0.58 * h], [0.765 * w, 0.89 * h]], '#2a2a32', 0.92); });
    add(0.66, 'mid', (g, w, h) => { C.poly(g, [[0.08 * w, 0.55 * h], [0.16 * w, 0.42 * h], [0.17 * w, 0.60 * h]], '#e6be28', 0.9); });
    add(0.72, 'mid', (g, w, h) => { g.strokeStyle = '#1d1d24'; g.lineWidth = Math.max(1, 0.004 * S(w, h)); for (let i = 0; i < 7; i++) { g.beginPath(); g.moveTo((0.05 + i * 0.023) * w, 0.08 * h); g.lineTo((0.035 + i * 0.023) * w, 0.22 * h); g.stroke(); } });
    // 高頻：棋盤格與彩色點
    add(0.6, 'high', (g, w, h) => { const u = 0.033 * S(w, h); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) C.rect(g, 0.82 * w + i * u, 0.78 * h + j * u, u, u, (i + j) % 2 ? '#222' : '#f6f1e4'); });
    const dots = ['#c83232', '#e6be28', '#2b4aa0', '#3c966e', '#8c3ca0', '#e67828'];
    for (let i = 0; i < 26; i++) { const x = 0.05 + rnd() * 0.9, y = 0.05 + rnd() * 0.9, r = 0.006 + rnd() * 0.012, col = dots[i % dots.length]; add(0.5 + rnd() * 0.48, 'high', (g, w, h) => C.circ(g, x * w, y * h, r * S(w, h), col, 0.95)); }
  }

  else if (key === 'starry') {
    base = (g, w, h) => {
      const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#16295e'); gr.addColorStop(0.7, '#24407f'); gr.addColorStop(1, '#1b2f5a');
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
    };
    // 低頻：遠山與村莊
    add(0.03, 'low', (g, w, h) => { g.fillStyle = '#2c4a86'; g.beginPath(); g.moveTo(0, 0.78 * h); for (let x = 0; x <= w; x += w / 24) g.lineTo(x, (0.74 + Math.sin(x / w * 9) * 0.03 + Math.sin(x / w * 21) * 0.012) * h); g.lineTo(w, h); g.lineTo(0, h); g.fill(); });
    add(0.08, 'low', (g, w, h) => { C.rect(g, 0, 0.84 * h, w, 0.16 * h, '#1d3260'); });
    for (let i = 0; i < 9; i++) { const x = 0.36 + i * 0.065, bw = 0.035 + rnd() * 0.02, bh = 0.05 + rnd() * 0.06; add(0.12 + i * 0.02, 'low', (g, w, h) => { C.rect(g, x * w, 0.86 * h - bh * h, bw * w, bh * h, '#263f70'); C.poly(g, [[x * w - 2, 0.86 * h - bh * h], [(x + bw / 2) * w, 0.86 * h - (bh + 0.035) * h], [(x + bw) * w + 2, 0.86 * h - bh * h]], '#1a2a52'); if (i % 3 === 0) C.rect(g, (x + bw * 0.35) * w, 0.86 * h - bh * h * 0.6, bw * w * 0.3, bh * h * 0.3, '#e8c95a', 0.8); }); }
    add(0.22, 'low', (g, w, h) => { C.rect(g, 0.47 * w, 0.70 * h, 0.018 * w, 0.16 * h, '#22355f'); C.poly(g, [[0.465 * w, 0.70 * h], [0.479 * w, 0.62 * h], [0.493 * w, 0.70 * h]], '#22355f'); });
    // 前景柏樹剪影
    add(0.1, 'low', (g, w, h) => {
      g.fillStyle = '#14281f'; g.beginPath(); g.moveTo(0.08 * w, h);
      g.bezierCurveTo(0.10 * w, 0.70 * h, 0.06 * w, 0.45 * h, 0.15 * w, 0.22 * h);
      g.bezierCurveTo(0.19 * w, 0.40 * h, 0.16 * w, 0.52 * h, 0.21 * w, 0.66 * h);
      g.bezierCurveTo(0.24 * w, 0.80 * h, 0.22 * w, 0.92 * h, 0.24 * w, h); g.closePath(); g.fill();
      g.strokeStyle = '#2f5a3a'; g.lineWidth = Math.max(1, 0.004 * S(w, h));
      for (let i = 0; i < 6; i++) { g.beginPath(); g.moveTo((0.12 + i * 0.012) * w, (0.95 - i * 0.02) * h); g.quadraticCurveTo((0.15 + i * 0.01) * w, (0.7 - i * 0.07) * h, (0.13 + i * 0.008) * w, (0.45 - i * 0.04) * h); g.stroke(); }
    });
    // 中頻：旋轉流場短筆觸
    const vortices = [[0.45, 0.36, 1], [0.70, 0.30, -0.8], [0.30, 0.30, 0.5]];
    const blues = ['#3a63b0', '#5b86c9', '#7fa6dc', '#2c4f99', '#9dbdea', '#4a74bd'];
    const N = 520;
    for (let i = 0; i < N; i++) {
      const x = rnd(), y = 0.03 + rnd() * 0.68;
      let vx = 0.9, vy = 0;
      vortices.forEach(v => { const dx = (x - v[0]) * 1.6, dy = y - v[1], d2 = dx * dx + dy * dy + 0.01; vx += -dy / d2 * 0.05 * v[2]; vy += dx / d2 * 0.05 * v[2]; });
      vx += Math.sin(y * 12) * 0.3;
      const ang = Math.atan2(vy, vx);
      // 避開柏樹
      if (x < 0.25 && y > 0.25 && x > 0.06) continue;
      const col = blues[Math.floor(rnd() * blues.length)], len = 0.025 + rnd() * 0.035, lw = 0.006 + rnd() * 0.006;
      const p = 0.08 + (i / N) * 0.88;
      add(p, 'mid', (g, w, h) => C.brush(g, x * w, y * h, len * w, ang, col, Math.max(1.2, lw * S(w, h)), 0.9, len * w * 0.18));
    }
    // 大漩渦的黃色描邊
    for (let i = 0; i < 40; i++) { const a = i / 40 * Math.PI * 4.2, r = 0.03 + i / 40 * 0.13; const x = 0.45 + Math.cos(a) * r * 1.3, y = 0.36 + Math.sin(a) * r; add(0.3 + i / 40 * 0.6, 'mid', (g, w, h) => C.brush(g, x * w, y * h, 0.03 * w, a + Math.PI / 2, i % 3 ? '#d9c46a' : '#f2e29a', Math.max(1.2, 0.006 * S(w, h)), 0.85, 4)); }
    // 高頻：星月與光環
    add(0.2, 'high', (g, w, h) => { const u = S(w, h); C.circ(g, 0.88 * w, 0.16 * h, 0.085 * u, '#f6e59a', 0.35); C.circ(g, 0.88 * w, 0.16 * h, 0.06 * u, '#f4d64e'); C.circ(g, 0.905 * w, 0.145 * h, 0.05 * u, '#1d3470'); });
    const stars = [[0.30, 0.12], [0.56, 0.10], [0.66, 0.18], [0.40, 0.20], [0.76, 0.52], [0.60, 0.55], [0.92, 0.60], [0.50, 0.62], [0.34, 0.50], [0.22, 0.08], [0.84, 0.40]];
    stars.forEach((st, i) => {
      add(0.15 + i * 0.07, 'high', (g, w, h) => {
        const u = S(w, h), x = st[0] * w, y = st[1] * h;
        for (let k = 3; k >= 1; k--) C.ring(g, x, y, (0.012 + k * 0.011) * u, k % 2 ? '#f2d24b' : '#f6ea9a', Math.max(1, 0.004 * u), 0.55);
        C.circ(g, x, y, 0.012 * u, '#fbe98a');
      });
    });
  }

  else if (key === 'mondrian') {
    base = (g, w, h) => { C.rect(g, 0, 0, w, h, '#f3efe4'); };
    // 低頻：明黃色格線
    const vx = [0.08, 0.17, 0.29, 0.38, 0.52, 0.63, 0.71, 0.84, 0.93];
    const hy = [0.10, 0.21, 0.33, 0.42, 0.55, 0.66, 0.78, 0.89];
    vx.forEach((x, i) => add(0.02 + i * 0.035, 'low', (g, w, h) => C.rect(g, x * w - 0.009 * w, 0, 0.018 * w, h, '#f2cf2f')));
    hy.forEach((y, i) => add(0.05 + i * 0.04, 'low', (g, w, h) => C.rect(g, 0, y * h - 0.012 * h, w, 0.024 * h, '#f2cf2f')));
    // 中頻：在節拍上跳出的彩色方塊
    const cols = vx.concat([0]).map((x, i, a) => x); const xs = [0].concat(vx).concat([1]), ys = [0].concat(hy).concat([1]);
    const blocks = ['#d62828', '#1f4fa8', '#9a9a9a', '#ffffff', '#2b2b2b', '#f7f3e8'];
    for (let i = 0; i < xs.length - 1; i++) for (let j = 0; j < ys.length - 1; j++) {
      if (rnd() > 0.42) continue;
      const x0 = xs[i], x1 = xs[i + 1], y0 = ys[j], y1 = ys[j + 1];
      const col = blocks[Math.floor(rnd() * blocks.length)];
      add(0.2 + rnd() * 0.78, 'mid', (g, w, h) => { const pad = 0.011; C.rect(g, (x0 + pad) * w, (y0 + pad * 1.3) * h, (x1 - x0 - pad * 2) * w, (y1 - y0 - pad * 2.6) * h, col); });
    }
    // 高頻：小色塊
    const small = ['#d62828', '#1f4fa8', '#f2cf2f', '#9a9a9a'];
    for (let i = 0; i < 34; i++) {
      const x = xs[Math.floor(rnd() * xs.length)], y = ys[Math.floor(rnd() * ys.length)];
      const col = small[Math.floor(rnd() * small.length)], sz = 0.018 + rnd() * 0.012;
      add(0.3 + rnd() * 0.68, 'high', (g, w, h) => C.rect(g, x * w - sz * w / 2, y * h - sz * h / 2, sz * w, sz * h * 1.3, col));
    }
  }

  else if (key === 'monet') {
    base = (g, w, h) => { const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, '#3b7a86'); gr.addColorStop(0.5, '#4b8f8c'); gr.addColorStop(1, '#356a7a'); g.fillStyle = gr; g.fillRect(0, 0, w, h); };
    // 低頻：水平倒影筆觸
    const refl = ['#5aa0a0', '#6fae9a', '#2f5f6e', '#88b7a4', '#477f95', '#a6c4a0', '#b9a7d8'];
    for (let i = 0; i < 150; i++) {
      const x = rnd(), y = rnd(), len = 0.05 + rnd() * 0.16, col = refl[Math.floor(rnd() * refl.length)], lw = 0.008 + rnd() * 0.014;
      add(0.02 + (i / 150) * 0.55, 'low', (g, w, h) => C.brush(g, x * w, y * h, len * w, (rnd0(i) - 0.5) * 0.12, col, Math.max(1.5, lw * S(w, h)), 0.55));
    }
    // 中頻：橢圓浮萍葉片與水紋
    const pads = ['#3f7a4a', '#5b8f4e', '#2f6648', '#6f9a55', '#4a7a62', '#7a8e4a'];
    for (let i = 0; i < 46; i++) {
      const x = rnd(), y = 0.08 + rnd() * 0.88, rx = 0.035 + rnd() * 0.05, ry = rx * (0.32 + rnd() * 0.12), rot = (rnd() - 0.5) * 0.5, col = pads[Math.floor(rnd() * pads.length)];
      add(0.15 + (i / 46) * 0.8, 'mid', (g, w, h) => { C.ell(g, x * w, y * h, rx * w, ry * w, rot, col, 0.92); C.ell(g, x * w - rx * w * 0.2, y * h - ry * w * 0.25, rx * w * 0.5, ry * w * 0.35, rot, '#8fb36a', 0.25); });
    }
    for (let i = 0; i < 40; i++) { const x = rnd(), y = rnd(), len = 0.03 + rnd() * 0.06; add(0.3 + rnd() * 0.68, 'mid', (g, w, h) => C.brush(g, x * w, y * h, len * w, 0, '#cfe3d8', Math.max(1, 0.004 * S(w, h)), 0.45)); }
    // 高頻：睡蓮花
    const flowers = ['#f3d6e0', '#f8e8ee', '#f6ecc0', '#f1c6d6', '#fbf6ea'];
    for (let i = 0; i < 16; i++) {
      const x = 0.04 + rnd() * 0.92, y = 0.08 + rnd() * 0.86, r = 0.014 + rnd() * 0.014, col = flowers[i % flowers.length];
      add(0.35 + (i / 16) * 0.63, 'high', (g, w, h) => {
        const u = w;
        for (let k = 0; k < 7; k++) { const a = k / 7 * Math.PI * 2; C.ell(g, x * w + Math.cos(a) * r * u * 0.7, y * h + Math.sin(a) * r * u * 0.45, r * u * 0.6, r * u * 0.28, a, col, 0.95); }
        C.circ(g, x * w, y * h, r * u * 0.3, '#f0c94a');
      });
    }
  }

  else if (key === 'munch') {
    base = (g, w, h) => { C.rect(g, 0, 0, w, h, '#2f4a7a'); C.rect(g, 0, 0.55 * h, w, 0.45 * h, '#243a63'); };
    // 低頻：峽灣與陸地
    add(0.03, 'low', (g, w, h) => { C.poly(g, [[0, 0.58 * h], [0.42 * w, 0.52 * h], [0.62 * w, 0.60 * h], [0.40 * w, h], [0, h]], '#1f3458'); });
    add(0.06, 'low', (g, w, h) => { C.poly(g, [[0.55 * w, h], [0.78 * w, 0.50 * h], [w, 0.46 * h], [w, h]], '#5a3f28'); C.poly(g, [[0.70 * w, h], [0.84 * w, 0.56 * h], [w, 0.55 * h], [w, h]], '#3f4a36', 0.7); });
    // 斜向木橋透視線
    add(0.1, 'low', (g, w, h) => { C.poly(g, [[0.0 * w, h], [0.30 * w, h], [0.86 * w, 0.50 * h], [0.76 * w, 0.49 * h]], '#8a6a3e'); });
    for (let i = 0; i < 7; i++) { const t = i / 7; add(0.12 + i * 0.02, 'low', (g, w, h) => C.line(g, lerp(0.02, 0.77, t) * w, lerp(0.98, 0.50, t) * h, lerp(0.30, 0.86, t) * w, lerp(1.0, 0.505, t) * h, '#4a3520', Math.max(1, 0.004 * S(w, h)), 0.8)); }
    add(0.14, 'mid', (g, w, h) => { C.line(g, 0.0, 0.92 * h, 0.80 * w, 0.47 * h, '#d8c08a', Math.max(1.5, 0.006 * S(w, h)), 0.8); C.line(g, 0.30 * w, h, 0.88 * w, 0.50 * h, '#d8c08a', Math.max(1.5, 0.006 * S(w, h)), 0.8); });
    // 橋上兩個行人
    [[0.62, 0.62], [0.68, 0.60]].forEach((f, i) => add(0.3 + i * 0.05, 'mid', (g, w, h) => { const u = S(w, h); C.rect(g, f[0] * w, f[1] * h, 0.018 * u, 0.09 * u, '#1a1a22'); C.circ(g, f[0] * w + 0.009 * u, f[1] * h - 0.008 * u, 0.011 * u, '#1a1a22'); }));
    // 前景吶喊人物
    add(0.35, 'mid', (g, w, h) => {
      const u = S(w, h), x = 0.40 * w;
      C.poly(g, [[x - 0.10 * u, h], [x - 0.07 * u, 0.70 * h], [x + 0.07 * u, 0.70 * h], [x + 0.11 * u, h]], '#1d2438');
      g.fillStyle = '#e8d9b0'; g.beginPath(); g.ellipse(x, 0.60 * h, 0.045 * u, 0.075 * u, 0, 0, 7); g.fill();
      C.ell(g, x, 0.625 * h, 0.012 * u, 0.022 * u, 0, '#3a2a22');
      C.circ(g, x - 0.02 * u, 0.585 * h, 0.006 * u, '#2a2a2a'); C.circ(g, x + 0.02 * u, 0.585 * h, 0.006 * u, '#2a2a2a');
      C.ell(g, x - 0.065 * u, 0.64 * h, 0.018 * u, 0.04 * u, 0.2, '#e8d9b0'); C.ell(g, x + 0.065 * u, 0.64 * h, 0.018 * u, 0.04 * u, -0.2, '#e8d9b0');
    });
    // 中高頻：翻湧的天空波浪長線
    const sky = ['#e0602a', '#f2b134', '#c8372d', '#f0d27a', '#3b5a8f', '#e8853a', '#2a3f6b', '#f6e2a0'];
    for (let i = 0; i < 120; i++) {
      const y0 = 0.02 + rnd() * 0.48, col = sky[Math.floor(rnd() * sky.length)], lw = 0.008 + rnd() * 0.012, ph = rnd() * 6, amp = 0.02 + rnd() * 0.05, band = i % 3 === 0 ? 'high' : 'mid';
      add(0.12 + (i / 120) * 0.86, band, (g, w, h) => {
        g.strokeStyle = col; g.lineWidth = Math.max(1.5, lw * S(w, h)); g.lineCap = 'round'; g.globalAlpha = 0.9;
        g.beginPath();
        for (let x = -0.02; x <= 1.02; x += 0.02) { const y = y0 + Math.sin(x * 7 + ph) * amp + Math.sin(x * 17 + ph * 2) * amp * 0.3 - x * 0.06; const px = x * w, py = y * h + Math.sin(x * 4) * 0.02 * h; x < 0 ? g.moveTo(px, py) : g.lineTo(px, py); }
        g.stroke(); g.globalAlpha = 1;
      });
    }
  }

  else if (key === 'klimt') {
    base = (g, w, h) => { const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, '#c6973a'); gr.addColorStop(1, '#a8772a'); g.fillStyle = gr; g.fillRect(0, 0, w, h); };
    // 低頻：金箔色塊
    const golds = ['#e2b94a', '#f1d98a', '#d4a63e', '#f6e6a8', '#b98a30'];
    for (let i = 0; i < 70; i++) { const x = rnd(), y = rnd(), ww = 0.03 + rnd() * 0.08, hh = 0.02 + rnd() * 0.06, col = golds[Math.floor(rnd() * golds.length)]; add(0.02 + (i / 70) * 0.5, 'low', (g, w, h) => C.rect(g, x * w, y * h, ww * w, hh * h, col, 0.45)); }
    // 花圃地面
    add(0.12, 'low', (g, w, h) => { C.ell(g, 0.5 * w, 1.02 * h, 0.62 * w, 0.20 * h, 0, '#3f6a3a'); });
    // 相擁的人形外輪廓（金色斗篷）
    add(0.18, 'low', (g, w, h) => {
      g.fillStyle = '#d9ad45'; g.beginPath(); g.moveTo(0.36 * w, h); g.bezierCurveTo(0.33 * w, 0.55 * h, 0.36 * w, 0.18 * h, 0.50 * w, 0.15 * h); g.bezierCurveTo(0.66 * w, 0.17 * h, 0.68 * w, 0.55 * h, 0.66 * w, h); g.closePath(); g.fill();
      g.strokeStyle = '#f3dc8a'; g.lineWidth = Math.max(1.5, 0.006 * S(w, h)); g.stroke();
    });
    // 中頻：矩形裝飾方塊（男方斗篷）與螺旋（女方）
    const deco = ['#2b2b2b', '#d8d2c4', '#8c3b6e', '#f1d98a', '#3b3b3b', '#e8e2d2'];
    for (let i = 0; i < 60; i++) {
      const x = 0.37 + rnd() * 0.13, y = 0.24 + rnd() * 0.72, ww = 0.012 + rnd() * 0.022, hh = ww * (0.8 + rnd()), col = deco[Math.floor(rnd() * deco.length)];
      add(0.25 + (i / 60) * 0.7, 'mid', (g, w, h) => { C.rect(g, x * w, y * h, ww * w, hh * w, col, 0.95); });
    }
    for (let i = 0; i < 26; i++) {
      const x = 0.51 + rnd() * 0.13, y = 0.30 + rnd() * 0.66, r = 0.012 + rnd() * 0.02, col = i % 3 ? '#f3dc8a' : '#8c3b6e';
      add(0.28 + (i / 26) * 0.68, 'mid', (g, w, h) => {
        g.strokeStyle = col; g.lineWidth = Math.max(1, 0.004 * S(w, h)); g.beginPath();
        for (let a = 0; a < Math.PI * 4; a += 0.3) { const rr = r * S(w, h) * a / (Math.PI * 4); const px = x * w + Math.cos(a) * rr, py = y * h + Math.sin(a) * rr; a === 0 ? g.moveTo(px, py) : g.lineTo(px, py); }
        g.stroke();
      });
    }
    // 頭部
    add(0.4, 'mid', (g, w, h) => { const u = S(w, h); C.circ(g, 0.47 * w, 0.24 * h, 0.055 * u, '#e9c9a0'); C.circ(g, 0.535 * w, 0.27 * h, 0.05 * u, '#efd3ad'); C.ell(g, 0.47 * w, 0.19 * h, 0.07 * u, 0.035 * u, 0, '#3a2a1a'); C.ell(g, 0.57 * w, 0.25 * h, 0.03 * u, 0.08 * u, 0.3, '#7a3a22'); for (let k = 0; k < 6; k++) C.circ(g, (0.55 + k * 0.008) * w, (0.20 + (k % 2) * 0.015) * h, 0.008 * u, k % 2 ? '#d6457a' : '#f3dc8a'); });
    // 高頻：花草與馬賽克色點
    const fl = ['#d6457a', '#f3dc8a', '#5a8fd6', '#f4f0e0', '#c8443a', '#8c5cc4', '#f0a23a'];
    for (let i = 0; i < 90; i++) {
      const x = rnd(), y = 0.86 + rnd() * 0.13, r = 0.005 + rnd() * 0.008, col = fl[Math.floor(rnd() * fl.length)];
      add(0.4 + rnd() * 0.58, 'high', (g, w, h) => { C.circ(g, x * w, y * h, r * S(w, h) * 1.4, col, 0.95); });
    }
    for (let i = 0; i < 40; i++) { const x = rnd() < 0.5 ? rnd() * 0.32 : 0.68 + rnd() * 0.32, y = rnd(), col = golds[i % golds.length]; add(0.45 + rnd() * 0.53, 'high', (g, w, h) => C.circ(g, x * w, y * h, 0.004 * S(w, h), '#f8eab0', 0.8)); }
  }
  E.sort((a, b) => a.p - b.p);
  return { base, elems: E };
}
function rnd0(i) { const x = Math.sin(i * 12.9898) * 43758.5453; return x - Math.floor(x); }

const planCache = {};
function getPlan(key) { if (!planCache[key]) planCache[key] = buildPlan(key); return planCache[key]; }
// 完整名畫（模式一底圖用）
function renderMasterpiece(key) {
  const c = document.createElement('canvas'); c.width = 1280; c.height = 720;
  const g = c.getContext('2d');
  const plan = getPlan(key);
  g.save(); g.beginPath(); g.rect(0, 0, 1280, 720); g.clip();
  plan.base(g, 1280, 720);
  plan.elems.forEach(e => e.d(g, 1280, 720));
  g.restore();
  return c;
}

/* ---------------- 模式四：聽音作畫 ---------------- */
let art = false; // 是否處於模式四畫布
const audioEl = $('#audioEl');
let mediaSrc = null, micStream = null, micSrc = null, demo = null;
let artStyle = 'kandinsky';
let soundActive = false, soundKind = ''; // 'file' | 'mic' | 'demo'
const feat = { low: 0, mid: 0, high: 0, rms: 0, bright: 0.5, onsets: [], lastOnset: 0, prevLow: 0, dynMin: 1, dynMax: 0, centroid: 0, silenceT: 0 };
const freqBuf = () => new Uint8Array(Audio.analyser.frequencyBinCount);
const timeBuf = () => new Uint8Array(Audio.analyser.fftSize);
let fBuf = null, tBuf = null;
function bandEnergy(buf, f1, f2) {
  const nyq = Audio.ctx.sampleRate / 2, n = buf.length;
  const i1 = Math.floor(f1 / nyq * n), i2 = Math.min(n - 1, Math.ceil(f2 / nyq * n));
  let s = 0; for (let i = i1; i <= i2; i++) s += buf[i];
  return s / Math.max(1, i2 - i1 + 1) / 255;
}
function analyzeSound(now) {
  if (!Audio.analyser) return;
  if (!fBuf) { fBuf = freqBuf(); tBuf = timeBuf(); }
  Audio.analyser.getByteFrequencyData(fBuf);
  Audio.analyser.getByteTimeDomainData(tBuf);
  const low = bandEnergy(fBuf, 20, 250), mid = bandEnergy(fBuf, 250, 2000), high = bandEnergy(fBuf, 2000, 9000);
  let sum = 0; for (let i = 0; i < tBuf.length; i++) { const v = (tBuf[i] - 128) / 128; sum += v * v; }
  const rms = Math.sqrt(sum / tBuf.length);
  feat.low = lerp(feat.low, low, 0.5); feat.mid = lerp(feat.mid, mid, 0.5); feat.high = lerp(feat.high, high, 0.5);
  feat.rms = lerp(feat.rms, rms, 0.5);
  const tot = low + mid + high + 1e-6;
  feat.bright = lerp(feat.bright, (mid * 0.5 + high) / tot, 0.08);
  // 節拍（onset）：低頻能量突升
  if (low - feat.prevLow > 0.07 && low > 0.18 && now - feat.lastOnset > 180) { feat.onsets.push(now); feat.lastOnset = now; feat.beat = true; } else feat.beat = false;
  feat.prevLow = low;
  feat.onsets = feat.onsets.filter(t => now - t < 8000);
  if (rms > 0.015) { feat.dynMin = Math.min(feat.dynMin + 0.0005, rms); feat.dynMax = Math.max(feat.dynMax - 0.0005, rms); feat.silenceT = 0; } else feat.silenceT += 1;
}
function styleFeatures() {
  const span = 8;
  const dens = feat.onsets.length / span; // 每秒節拍數
  const dyn = clamp((feat.dynMax - feat.dynMin) / Math.max(0.05, feat.dynMax), 0, 1);
  const tot = feat.low + feat.mid + feat.high + 1e-6;
  const bands = { low: feat.low / tot, mid: feat.mid / tot, high: feat.high / tot };
  let dom = '中頻旋律'; if (bands.low >= bands.mid && bands.low >= bands.high) dom = '低頻鼓點／貝斯'; else if (bands.high > bands.mid) dom = '高頻泛音';
  let label, hue;
  const loud = feat.rms;
  if (dens > 2.2 && loud > 0.12) { label = '澎湃動感'; hue = 10; }
  else if (dens > 1.4 && feat.bright > 0.45) { label = '輕快明朗'; hue = 50; }
  else if (feat.bright < 0.38) { label = '深沉抒情'; hue = 225; }
  else if (dens < 1.0) { label = '空靈夢幻'; hue = 280; }
  else { label = '柔和流動'; hue = 170; }
  const tempo = dens > 2.2 ? '快速' : dens > 1.2 ? '中速' : dens > 0.3 ? '慢速' : '自由／平緩';
  return { dens, dyn, bands, dom, label, hue, tempo, bpm: Math.round(dens * 60) };
}
let lastStyleUI = 0;
function updateStyleDash(now) {
  if (now - lastStyleUI < 400) return; lastStyleUI = now;
  const s = styleFeatures();
  const active = soundActive && feat.silenceT < 60;
  $('#styleMain').textContent = active ? s.label : '等待聲音…';
  $('#styleTempo').textContent = active ? '節奏：' + s.tempo + (s.dens > 0.3 ? '（約 ' + s.bpm + ' 拍/分）' : '') : '';
  $('#styleDom').textContent = active ? '主導：' + s.dom : '';
  $('#styleDyn').textContent = active ? '動態：' + (s.dyn > 0.6 ? '起伏大' : s.dyn > 0.3 ? '中等' : '平穩') : '';
  setDash(null, null, active ? s.label : '—', '—', clamp(feat.rms * 4, 0, 1));
  const c = hsv2rgb(s.hue, 0.7, 1); dash.sw.style.background = rgba(c, 1); dashColor = c;
  dash.color.textContent = active ? colorName(s.hue, 0.7, 1) : '—';
}
// 畫布累積繪製
/* ---------------- 模式四：音樂配對名畫 → 漸進作畫 ---------------- */
const art4 = {
  key: null,            // 目前作畫的名畫
  choice: 'auto',       // 'auto' 或名畫 key
  locked: false,        // 自動配對是否已鎖定
  listenT: 0,           // 已聆聽秒數
  prog: 0,              // 構圖進度 0~1
  idx: 0,               // 下一個待畫元素
  liveT: 0,             // 麥克風／示範旋律累積時間
  lastDraw: 0,
  drawnCount: 0,
  queue: [],            // 待畫（含淡入）
  matchInfo: null
};
function artBase() {
  const key = art4.key;
  inkx.save(); inkx.globalCompositeOperation = 'source-over';
  if (key) getPlan(key).base(inkx, W, H); else { inkx.fillStyle = '#0d0f17'; inkx.fillRect(0, 0, W, H); }
  inkx.restore();
}
function initArtCanvas() { artBase(); }
function resetArt(keepKey) {
  art4.prog = 0; art4.idx = 0; art4.liveT = 0; art4.drawnCount = 0; art4.queue = []; art4.lastDraw = 0;
  if (!keepKey) { art4.key = art4.choice === 'auto' ? null : art4.choice; art4.locked = art4.choice !== 'auto'; art4.listenT = 0; }
  artBase();
  updateMatchCard();
}
function chooseArt(key, why) {
  art4.key = key; art4.locked = true;
  art4.matchInfo = why || 'manual';
  artBase(); art4.idx = 0; art4.drawnCount = 0;
  updateMatchCard();
}
function matchPainting() {
  const s = styleFeatures();
  const b = feat.bright, d = s.dens, y = s.dyn;
  const sc = {
    munch: y * 1.6 + clamp(feat.rms * 2, 0, 1) * 0.6 + (d > 2 ? 0.3 : 0),
    mondrian: clamp(d / 2.5, 0, 1) * 1.1 + s.bands.high * 1.4 + b * 0.6 + (1 - y) * 0.2,
    kandinsky: clamp(d / 2, 0, 1) * 0.8 + s.bands.mid * 0.8 + b * 0.6 + 0.2,
    starry: s.bands.mid * 1.5 + y * 0.8 + (d > 0.6 && d < 2.4 ? 0.4 : 0),
    monet: (1 - clamp(d / 2.5, 0, 1)) * 1.1 + (1 - y) * 0.9 + b * 0.3,
    klimt: s.bands.mid * 0.9 + s.bands.high * 0.5 + (1 - Math.abs(d - 1.3) / 2) * 0.5 + 0.25
  };
  let best = 'starry'; MASTER_ORDER.forEach(k => { if (sc[k] > sc[best]) best = k; });
  return best;
}
function artProgress() {
  if (soundKind === 'file' && audioEl.duration) {
    if (seg.active || (seg.end > seg.start && seg.end - seg.start < audioEl.duration - 0.5)) return clamp((audioEl.currentTime - seg.start) / Math.max(1, seg.end - seg.start), 0, 1);
    return clamp(audioEl.currentTime / audioEl.duration, 0, 1);
  }
  return clamp(art4.liveT / 75, 0, 1);
}
function paintSound(now, dt) {
  // 自動配對：聆聽約 1.8 秒後鎖定
  if (soundActive && feat.rms > 0.01) {
    if (soundKind !== 'file') art4.liveT += dt;
    if (art4.choice === 'auto' && !art4.locked) {
      art4.listenT += dt;
      if (art4.listenT >= 1.8) { chooseArt(matchPainting(), 'auto'); tip('已配對：' + MASTERPIECES[art4.key].artist + '《' + MASTERPIECES[art4.key].title + '》', 3000); }
    }
  }
  if (!art4.key) return;
  const target = artProgress();
  if (target > art4.prog) art4.prog = target;
  const plan = getPlan(art4.key);
  // 落筆節流：每 90～140ms 落一筆（一筆可含數個小元素，讓構圖跟上進度）
  if (now - art4.lastDraw >= 100) {
    art4.lastDraw = now;
    let n = 0;
    const speaking = (soundActive && feat.rms > 0.008) || art4.prog > 0.01;
    while (art4.idx < plan.elems.length && plan.elems[art4.idx].p <= art4.prog + 0.005 && n < 40) {
      const el = plan.elems[art4.idx];
      // 對應頻段有能量時優先落筆；能量低時也會慢慢跟上進度
      const bandE = el.band === 'low' ? feat.low : el.band === 'mid' ? feat.mid : feat.high;
      if (!speaking && art4.drawnCount > 0) break;
      if (bandE < 0.05 && n > 0 && plan.elems[art4.idx].p > art4.prog - 0.03) break;
      art4.queue.push({ el, a: 0 }); art4.idx++; art4.drawnCount++; n++;
    }
    // 完成後，節拍時加上少量細節點綴（總量有上限，不會糊掉）
    if (art4.idx >= plan.elems.length && speaking && feat.beat && art4.accent < 30) {
      art4.accent = (art4.accent || 0) + 1;
    }
  }
  // 淡入繪製（正常疊色 source-over）
  if (art4.queue.length) {
    inkx.save(); inkx.globalCompositeOperation = 'source-over';
    for (let i = art4.queue.length - 1; i >= 0; i--) {
      const q = art4.queue[i];
      q.a = Math.min(1, q.a + dt * 4);
      inkx.globalAlpha = 1;
      // 以暫存透明度繪製：元素內部自帶 alpha，這裡用整體 alpha 疊加需重繪底層，改採直接繪製
      q.el.d(inkx, W, H);
      art4.queue.splice(i, 1);
    }
    inkx.restore();
  }
}
let lastCardUI = 0;
function updateMatchCard() {
  const m = art4.key ? MASTERPIECES[art4.key] : null;
  const s = styleFeatures();
  $('#mpTitle').textContent = m ? m.artist + '《' + m.title + '》' : (art4.choice === 'auto' ? '播放音樂後自動配對…' : '');
  $('#mpMeta').textContent = m ? m.year + '｜' + m.school + (art4.choice === 'auto' ? '｜依音樂自動配對' : '｜手動指定') : '';
  $('#mpStyle').textContent = m ? '音樂屬性：' + s.label + '・節奏' + s.tempo + '・主導' + s.dom + '・動態' + (s.dyn > 0.6 ? '起伏大' : s.dyn > 0.3 ? '中等' : '平穩') : '';
  $('#mpReason').textContent = m ? '為什麼像這幅畫：' + m.reason : '播放音樂約 2 秒後，會依節奏、頻段與動態配對一幅西洋名畫，並照它的構圖慢慢畫出來。';
  const sw = $('#mpSwatches'); sw.innerHTML = '';
  if (m) m.swatches.forEach(c => { const i = document.createElement('i'); i.style.background = c; sw.appendChild(i); });
  $$('.mp').forEach(b => b.classList.toggle('active', b.dataset.mp === art4.choice));
}

/* 音樂來源 */
function fmt(t) { if (!isFinite(t) || t < 0) t = 0; const m = Math.floor(t / 60), s = Math.floor(t % 60); return m + ':' + String(s).padStart(2, '0'); }
let seg = { start: 0, end: 0, active: false };
function ensureMediaSrc() {
  Audio.init();
  if (!mediaSrc && Audio.ctx) { try { mediaSrc = Audio.ctx.createMediaElementSource(audioEl); mediaSrc.connect(Audio.master); } catch (e) {} }
}
function stopMic() { if (micStream) { micStream.getTracks().forEach(t => t.stop()); micStream = null; } if (micSrc) { try { micSrc.disconnect(); } catch (e) {} micSrc = null; } }
function stopDemo() { if (demo) { demo.stop(); demo = null; } }
function stopAllSound() {
  audioEl.pause(); stopMic(); stopDemo();
  soundActive = false; soundKind = '';
  $('#liveRow').hidden = true;
  updatePlayBtn();
}
function updatePlayBtn() { $('#playBtn').textContent = audioEl.paused ? '▶ 播放' : '⏸ 暫停'; }

$('#fileAudio').addEventListener('change', (e) => {
  const f = e.target.files && e.target.files[0]; if (!f) return;
  stopAllSound(); ensureMediaSrc();
  if (audioEl.src && audioEl.src.startsWith('blob:')) URL.revokeObjectURL(audioEl.src);
  audioEl.src = URL.createObjectURL(f);
  $('#audioName').textContent = f.name;
  if (mode === 4) { art4.choice = art4.choice; resetArt(false); }
  $('#player').hidden = false;
  audioEl.onloadedmetadata = () => {
    seg.start = 0; seg.end = audioEl.duration || 0; seg.active = false;
    $('#segStart').value = 0; $('#segEnd').value = 1000;
    $('#durTime').textContent = fmt(audioEl.duration);
    updateSegInfo();
  };
  audioEl.onerror = () => { tip('這個音樂檔無法播放，請改用 MP3、WAV 或 M4A 格式。'); };
  e.target.value = '';
});
$('#playBtn').addEventListener('click', () => {
  ensureMediaSrc(); stopMic(); stopDemo(); $('#liveRow').hidden = true;
  if (audioEl.paused) { seg.active = false; if (audioEl.currentTime >= (audioEl.duration || 0) - 0.05) audioEl.currentTime = 0; audioEl.play().then(() => { soundActive = true; soundKind = 'file'; }).catch(() => tip('無法播放，請再點一次。')); }
  else { audioEl.pause(); soundActive = false; }
  updatePlayBtn();
});
$('#seek').addEventListener('input', () => { if (audioEl.duration) audioEl.currentTime = $('#seek').value / 1000 * audioEl.duration; });
audioEl.addEventListener('play', updatePlayBtn);
audioEl.addEventListener('pause', () => { updatePlayBtn(); if (soundKind === 'file') soundActive = false; });
audioEl.addEventListener('ended', () => { soundActive = false; seg.active = false; updatePlayBtn(); tip('播放結束，畫作完成！可以下載 PNG。', 3000); });
function updateSegInfo() {
  const len = Math.max(0, seg.end - seg.start);
  $('#segInfo').textContent = fmt(seg.start) + ' ～ ' + fmt(seg.end) + '（長度 ' + fmt(len) + '）';
}
$('#segStart').addEventListener('input', () => {
  const d = audioEl.duration || 0; seg.start = $('#segStart').value / 1000 * d;
  if (seg.start > seg.end - 0.5) { seg.start = Math.max(0, seg.end - 0.5); $('#segStart').value = d ? seg.start / d * 1000 : 0; }
  updateSegInfo();
});
$('#segEnd').addEventListener('input', () => {
  const d = audioEl.duration || 0; seg.end = $('#segEnd').value / 1000 * d;
  if (seg.end < seg.start + 0.5) { seg.end = Math.min(d, seg.start + 0.5); $('#segEnd').value = d ? seg.end / d * 1000 : 1000; }
  updateSegInfo();
});
$('#segPlayBtn').addEventListener('click', () => {
  if (!audioEl.src) return;
  ensureMediaSrc(); stopMic(); stopDemo(); $('#liveRow').hidden = true;
  seg.active = true; audioEl.currentTime = seg.start;
  audioEl.play().then(() => { soundActive = true; soundKind = 'file'; }).catch(() => tip('無法播放，請再點一次。'));
  updatePlayBtn();
});
function checkSegment() {
  if (soundKind !== 'file' || audioEl.paused) return;
  if (seg.active && audioEl.currentTime >= seg.end) {
    audioEl.pause(); seg.active = false; soundActive = false; updatePlayBtn();
    tip('片段播放完畢，畫作完成！可以下載 PNG。', 3500);
  }
  if (audioEl.duration) { $('#seek').value = audioEl.currentTime / audioEl.duration * 1000; $('#curTime').textContent = fmt(audioEl.currentTime); }
}
$('#micBtn').addEventListener('click', async () => {
  Audio.init(); stopAllSound();
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { tip('這個瀏覽器無法使用麥克風，請改用上傳音樂或示範旋律。', 4000); return; }
  try {
    micStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true } });
    micSrc = Audio.ctx.createMediaStreamSource(micStream);
    const mute = Audio.ctx.createGain(); mute.gain.value = 0; // 不從喇叭播出麥克風，避免回授，但仍進入分析
    const an = Audio.ctx.createAnalyser(); an.fftSize = 2048; an.smoothingTimeConstant = 0.75;
    micSrc.connect(an); an.connect(mute); mute.connect(Audio.ctx.destination);
    micAnalyser = an;
    soundActive = true; soundKind = 'mic';
    $('#liveRow').hidden = false; $('#liveInfo').textContent = '🎤 麥克風開啟中：拍手、哼唱或說話，聲音就會畫成圖。';
  } catch (err) {
    tip('無法使用麥克風（權限被拒或找不到麥克風）。可以改用「上傳音樂」或「內建示範旋律」。', 5000);
  }
});
let micAnalyser = null;
$('#demoBtn').addEventListener('click', () => {
  Audio.init(); if (!Audio.ctx) return;
  stopAllSound();
  demo = startDemo();
  soundActive = true; soundKind = 'demo';
  $('#liveRow').hidden = false; $('#liveInfo').textContent = '♪ 內建示範旋律播放中：低音鼓點、五聲旋律與高音亮點。';
});
$('#liveStopBtn').addEventListener('click', () => { stopAllSound(); tip('已停止，畫作保留在畫布上。', 2500); });

// 內建示範旋律：排程器
function startDemo() {
  const ctx = Audio.ctx;
  const out = ctx.createGain(); out.gain.value = 0.9; out.connect(Audio.master);
  const bus = ctx.createAnalyser(); bus.fftSize = 2048; bus.smoothingTimeConstant = 0.75;
  out.connect(bus);
  const mel = [60, 64, 67, 69, 72, 69, 67, 64, 62, 65, 69, 72, 74, 72, 69, 65];
  let step = 0, next = ctx.currentTime + 0.1, timer = null, stopped = false;
  const f = (m) => 440 * Math.pow(2, (m - 69) / 12);
  function note(freq, t, dur, type, vol, dest) {
    const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(dest || out); o.start(t); o.stop(t + dur + 0.05);
  }
  function drum(t, vol) { const o = ctx.createOscillator(); o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(45, t + 0.25); const g = ctx.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35); o.connect(g); g.connect(out); o.start(t); o.stop(t + 0.4); }
  function hat(t) { const len = Math.floor(ctx.sampleRate * 0.06); const b = ctx.createBuffer(1, len, ctx.sampleRate); const d = b.getChannelData(0); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len); const s = ctx.createBufferSource(); s.buffer = b; const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 6000; const g = ctx.createGain(); g.gain.value = 0.18; s.connect(hp); hp.connect(g); g.connect(out); s.start(t); }
  const beat = 60 / 104 / 2; // 八分音符
  function sched() {
    if (stopped) return;
    while (next < ctx.currentTime + 0.2) {
      const bar = Math.floor(step / 16) % 4;
      if (step % 4 === 0) drum(next, bar === 3 ? 1.0 : 0.8);
      if (step % 2 === 1) hat(next);
      if (bar !== 3 || step % 2 === 0) note(f(mel[step % 16] + (bar === 2 ? 5 : 0)), next, beat * 1.6, 'triangle', 0.22);
      if (step % 8 === 0) note(f(mel[0] - 24), next, beat * 6, 'sine', 0.35);
      if (step % 4 === 2 && bar >= 1) note(f(mel[(step * 3) % 16] + 24), next, 0.5, 'sine', 0.08);
      step++; next += beat;
    }
    timer = setTimeout(sched, 50);
  }
  sched();
  return { analyser: bus, stop() { stopped = true; clearTimeout(timer); setTimeout(() => { try { out.disconnect(); } catch (e) {} }, 800); } };
}

// 模式四分析來源切換：麥克風／示範旋律使用各自的分析節點
const mainAnalyser = () => Audio.analyser;
function pickAnalyser() {
  if (soundKind === 'mic' && micAnalyser) return micAnalyser;
  if (soundKind === 'demo' && demo && demo.analyser) return demo.analyser;
  return Audio.analyser;
}

$('#dlBtn').addEventListener('click', () => {
  const c = document.createElement('canvas'); c.width = ink.width; c.height = ink.height;
  const g = c.getContext('2d'); g.fillStyle = '#07080d'; g.fillRect(0, 0, c.width, c.height); g.drawImage(ink, 0, 0);
  c.toBlob((b) => {
    if (!b) { tip('下載失敗，請再試一次。'); return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(b);
    const d = new Date(); a.download = '聲音畫作_' + d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0') + '_' + String(d.getHours()).padStart(2, '0') + String(d.getMinutes()).padStart(2, '0') + '.png';
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }, 'image/png');
});
$('#clearArt').addEventListener('click', () => { resetArt(true); tip('已清除畫布，會從目前的音樂進度重新畫起。'); art4.prog = artProgress(); });
$$('.mp').forEach(b => b.addEventListener('click', () => {
  const k = b.dataset.mp; art4.choice = k;
  if (k === 'auto') { art4.locked = false; art4.listenT = 0; art4.key = null; artBase(); art4.idx = 0; updateMatchCard(); tip('已切換為依音樂自動配對，播放約 2 秒後會鎖定名畫。', 3000); }
  else { chooseArt(k, 'manual'); tip('已指定：' + MASTERPIECES[k].artist + '《' + MASTERPIECES[k].title + '》', 2500); }
}));
$('#rematchBtn').addEventListener('click', () => {
  art4.choice = 'auto'; art4.locked = false; art4.listenT = 0; art4.key = null; art4.idx = 0; artBase(); updateMatchCard();
  tip('重新配對：請播放音樂，約 2 秒後會鎖定最契合的名畫。', 3000);
});
$('#sendToM1').addEventListener('click', () => {
  const c = document.createElement('canvas'); c.width = ink.width; c.height = ink.height;
  const g = c.getContext('2d'); g.drawImage(ink, 0, 0);
  const name = art4.key ? MASTERPIECES[art4.key].title : '聲音畫作';
  setMode(1); strokes = []; inkx.clearRect(0, 0, W, H);
  setBg('upload', c);
  tip('已把模式四的作品（' + name + '）載入為底圖，沿著線條與色塊描一描吧！', 4000);
});
$('#brushSize').addEventListener('input', (e) => { brushScale = e.target.value / 100; $('#brushSizeVal').textContent = e.target.value + '%'; });

/* ---------------- 模式切換 ---------------- */
let mode = 1, snapMode = false;
const tips = { 1: '模式一｜畫上描摹：用手指或滑鼠沿著畫上的線條與色塊描一描', 2: '模式二｜空中描摹：張開手＝大筆刷、合攏＝細筆刷；移動畫清晰線條，停住不動會暈開', 3: '模式三｜鏡頭聽畫：把畫舉到鏡頭前，讓掃描線演奏', 4: '模式四｜聽音作畫：讓音樂或你的聲音累積成一幅畫' };
function tip(msg, ms) { const el = $('#modeTip'); el.textContent = msg; clearTimeout(tip.t); tip.t = setTimeout(() => { el.textContent = tips[mode]; }, ms || 2500); }

function setMode(m) {
  if (replaying) replayStop = true;
  endStroke();
  drawVoice.stop();
  mode = m;
  document.body.className = 'mode' + m;
  $$('.mode-btn').forEach(b => b.classList.toggle('active', +b.dataset.mode === m));
  $$('.panel').forEach(p => { p.hidden = +p.dataset.panel !== m; });
  stage.classList.toggle('drawable', m === 1);
  $('#modeTip').textContent = tips[m];
  hideMsg();
  snapMode = false; $('#takePhotoBtn').hidden = true; $('#cancelPhotoBtn').hidden = true;
  particles = [];
  inkx.clearRect(0, 0, W, H);
  bgx.clearRect(0, 0, W, H);
  prevGray = null; air.sx = null; air.last = null;
  AirPlus.present = false; AirPlus.x = null; AirPlus.lm = null; lastHandLm = null; AirPlus.bg = null;
  if (m !== 2 && m !== 3) Cam.stop();
  if (m !== 4) stopAllSound();
  art = m === 4;
  dash.label.textContent = m === 3 ? '線條密度' : m === 4 ? '聲音能量' : '線條能量';
  setDash(null, null, '—', '—', 0); dash.color.textContent = '—';
  if (m === 1) { redrawStrokes(strokes); redrawBg(); }
  if (m === 2 || m === 3) { Cam.start().then(ok => { if (ok && m === 3) scan.x = 0; }); }
  if (m === 3) { video.style.transform = scan.mirror ? 'scaleX(-1)' : ''; }
  if (m === 2) { video.style.transform = air.mirror ? 'scaleX(-1)' : ''; }
  if (m === 2) { loadHandModel(); updateTrackButtons(); updateAirInfo(); }
  if (m === 4) { resetArt(true); art4.prog = artProgress(); }
}
$$('.mode-btn').forEach(b => b.addEventListener('click', () => { Audio.init(); setMode(+b.dataset.mode); }));

/* ---------------- 模式一控制 ---------------- */
$$('.sample').forEach(b => b.addEventListener('click', () => { uploadedImg = null; setBg(b.dataset.sample); }));
$('#fileImg').addEventListener('change', (e) => {
  const f = e.target.files && e.target.files[0]; if (!f) return;
  const url = URL.createObjectURL(f);
  const img = new Image();
  img.onload = () => {
    const c = document.createElement('canvas'); const s = Math.min(1, 1800 / Math.max(img.width, img.height));
    c.width = Math.round(img.width * s); c.height = Math.round(img.height * s); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    URL.revokeObjectURL(url); setBg('upload', c); tip('已載入你的畫作，沿著線條描一描吧！');
  };
  img.onerror = () => { URL.revokeObjectURL(url); tip('這張圖片無法讀取，請換一張 JPG 或 PNG。'); };
  img.src = url; e.target.value = '';
});
$('#snapBtn').addEventListener('click', async () => {
  const ok = await Cam.start(); if (!ok) return;
  snapMode = true; video.style.transform = 'scaleX(-1)';
  bgx.clearRect(0, 0, W, H);
  $('#takePhotoBtn').hidden = false; $('#cancelPhotoBtn').hidden = false;
  tip('把畫作對準鏡頭，再按「拍下這一張」', 4000);
});
$('#takePhotoBtn').addEventListener('click', () => {
  if (!video.videoWidth) { tip('鏡頭還沒準備好，請稍等一下。'); return; }
  const c = document.createElement('canvas'); c.width = Math.round(W * 1.5); c.height = Math.round(H * 1.5);
  drawVideoCover(c.getContext('2d'), true, c.width, c.height);
  snapMode = false; Cam.stop();
  $('#takePhotoBtn').hidden = true; $('#cancelPhotoBtn').hidden = true;
  setBg('upload', c); tip('拍好了！沿著畫上的線條描一描吧！');
});
$('#cancelPhotoBtn').addEventListener('click', () => { snapMode = false; Cam.stop(); $('#takePhotoBtn').hidden = true; $('#cancelPhotoBtn').hidden = true; redrawBg(); });
$('#replayBtn').addEventListener('click', replay);
$('#clearInk1').addEventListener('click', () => { if (replaying) replayStop = true; strokes = []; inkx.clearRect(0, 0, W, H); });
$('#bgOpacity').addEventListener('input', (e) => { bgOpacity = e.target.value / 100; redrawBg(); });

/* ---------------- 模式二控制 ---------------- */
$$('.track').forEach(b => b.addEventListener('click', () => {
  AirPlus.engine = b.dataset.track; if (b.dataset.track !== 'hand') air.method = b.dataset.track;
  AirPlus.present = false; AirPlus.x = null; AirPlus.bg = null; lastHandLm = null;
  updateTrackButtons();
  if (b.dataset.track === 'hand') { if (AirPlus.mpState === 'idle') loadHandModel(); else if (AirPlus.mpState === 'failed') setAirStatus('使用本機追蹤模式（手勢模型無法載入）'); else if (AirPlus.mpState === 'ready') setAirStatus('手勢模型已就緒'); else setAirStatus('正在載入手勢模型…'); }
  else setAirStatus(AirPlus.mpState === 'ready' ? '使用本機追蹤模式（手勢模型已就緒，可切回）' : '使用本機追蹤模式');
  $('#hint2').textContent = AirPlus.engine === 'hand' ? '把手舉到鏡頭前：五指張開＝大筆刷，手指合攏或握拳＝細筆刷；手移動畫出清晰線條，停著不動越久，顏色越像水彩一樣往外暈開。' : air.method === 'color' ? '拿紅、藍、黃等鮮豔的色紙或色筆在鏡頭前移動，螢幕線條顏色與音色會跟著手中的顏色變化！' : '對著鏡頭揮手，或移動手中的物品，空中就會留下發光線條並發出聲音。';
}));
$('#camStart2').addEventListener('click', () => Cam.start());
$('#flipCam2').addEventListener('click', async () => { Cam.flip(); Cam.stop(); await Cam.start(); video.style.transform = air.mirror ? 'scaleX(-1)' : ''; prevGray = null; });
$('#mirror2').addEventListener('click', () => { air.mirror = !air.mirror; $('#mirror2').textContent = '鏡像翻轉：' + (air.mirror ? '開' : '關'); $('#mirror2').setAttribute('aria-pressed', air.mirror); video.style.transform = air.mirror ? 'scaleX(-1)' : ''; prevGray = null; });
$('#sens2').addEventListener('input', (e) => { air.sens = +e.target.value; });
$('#clearInk2').addEventListener('click', () => { inkx.clearRect(0, 0, W, H); });

/* ---------------- 模式三控制 ---------------- */
$('#camStart3').addEventListener('click', () => Cam.start());
$('#flipCam3').addEventListener('click', async () => { Cam.flip(); Cam.stop(); await Cam.start(); video.style.transform = scan.mirror ? 'scaleX(-1)' : ''; });
$('#mirror3').addEventListener('click', () => { scan.mirror = !scan.mirror; $('#mirror3').textContent = '鏡像翻轉：' + (scan.mirror ? '開' : '關'); $('#mirror3').setAttribute('aria-pressed', scan.mirror); video.style.transform = scan.mirror ? 'scaleX(-1)' : ''; if (scan.frozen) scan.frozen = captureFrame(); });
$('#freezeBtn').addEventListener('click', () => {
  if (scan.frozen) { scan.frozen = null; video.style.display = Cam.stream ? 'block' : 'none'; $('#freezeBtn').textContent = '❄ 定格仔細聽'; $('#freezeBtn').classList.remove('active'); bgx.clearRect(0, 0, W, H); return; }
  if (!video.videoWidth) { tip('請先開啟鏡頭。'); return; }
  scan.frozen = captureFrame(); video.style.display = 'none';
  $('#freezeBtn').textContent = '▶ 回到即時鏡頭'; $('#freezeBtn').classList.add('active');
});
$('#scanPlayBtn').addEventListener('click', () => { scan.playing = !scan.playing; $('#scanPlayBtn').textContent = scan.playing ? '⏸ 暫停掃描' : '▶ 繼續掃描'; });
$('#scanSpeed').addEventListener('input', (e) => { scan.speed = +e.target.value; });

/* ---------------- 全域控制 ---------------- */
$('#scaleSel').addEventListener('change', (e) => { scaleKey = e.target.value; });
$('#vol').addEventListener('input', (e) => { Audio.vol = e.target.value / 100; Audio.applyVol(); });
$('#muteBtn').addEventListener('click', () => { Audio.muted = !Audio.muted; $('#muteBtn').textContent = Audio.muted ? '🔇' : '🔊'; Audio.applyVol(); });
$('#helpBtn').addEventListener('click', () => { $('#helpModal').hidden = false; });
$('#helpClose').addEventListener('click', () => { $('#helpModal').hidden = true; });
$('#helpModal').addEventListener('click', (e) => { if (e.target.id === 'helpModal') $('#helpModal').hidden = true; });
document.addEventListener('visibilitychange', () => { if (document.hidden) drawVoice.stop(); });

/* ---------------- 主迴圈 ---------------- */
let lastFrame = performance.now(), lastAir = 0;
function loop(now) {
  const dt = Math.min(0.1, (now - lastFrame) / 1000); lastFrame = now;
  fxx.clearRect(0, 0, W, H);
  if (mode === 2 && Cam.stream) {
    if (now - lastAir > 30) { lastAir = now; try { processAirPlus(now); } catch (e) { console.warn(e); } }
  }
  if (mode === 3 && (Cam.stream || scan.frozen)) {
    if (!snapMode) { bgx.clearRect(0, 0, W, H); }
    try { scanStep(now); drawScanOverlay(); } catch (e) {}
  }
  if (mode === 4) {
    Audio.analyser = pickAnalyser() || mainAnalyser();
    try { analyzeSound(now); paintSound(now, dt); checkSegment(); updateStyleDash(now); } catch (e) {}
  } else if (Audio.ctx && Audio.analyser !== mainAnalyserSaved && mainAnalyserSaved) Audio.analyser = mainAnalyserSaved;
  if (Audio.ctx && !mainAnalyserSaved) mainAnalyserSaved = Audio.analyser;
  drawParticles(dt);
  requestAnimationFrame(loop);
}
let mainAnalyserSaved = null;

/* ---------------- 啟動 ---------------- */
buildPalette();
resize();
setBg('kandinsky');
setMode(1);
requestAnimationFrame(drawWave);
requestAnimationFrame(loop);
window.__scl = { get mode() { return mode; }, strokes, feat, scan, setMode, art4, get bgKind() { return bgKind; }, get brushScale() { return brushScale; }, AirPlus, brushInput, watercolorBloom, handActive };
})();

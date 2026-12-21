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
let strokes = [];      // [{pts:[{x,y,t,w,color}], color}]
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
  curStroke = { pts: [{ x: p.x / W, y: p.y / H, t: 0, w: 8, color: col }] };
  strokes.push(curStroke);
  t0Stroke = t;
  inkx.fillStyle = rgba(col, .95); inkx.beginPath(); inkx.arc(p.x, p.y, 4, 0, Math.PI * 2); inkx.fill();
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
  const w = lerp(16, 3.5, sn);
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
  setDash(null, null, active ? s.label : '—', active ? s.tempo : '—', clamp(feat.rms * 4, 0, 1));
  const c = hsv2rgb(s.hue, 0.7, 1); dash.sw.style.background = rgba(c, 1); dashColor = c;
  dash.color.textContent = active ? colorName(s.hue, 0.7, 1) : '—';
}
// 畫布累積繪製
const artState = { t: 0, fx: 0.5, fy: 0.5, px: null, py: null, hueShift: 0 };
function initArtCanvas() {
  inkx.fillStyle = '#07080d'; inkx.fillRect(0, 0, W, H);
}
function paintSound(now, dt) {
  if (!soundActive) return;
  const e = clamp(feat.rms * 3.2, 0, 1);
  if (e < 0.03) return;
  const s = styleFeatures();
  artState.t += dt * (0.3 + s.dens * 0.25);
  const t = artState.t;
  // 流動位置（李薩如曲線）
  const nx = 0.5 + 0.42 * Math.sin(t * 0.9) * Math.cos(t * 0.37);
  const ny = 0.5 + 0.4 * Math.sin(t * 0.63 + 1.3);
  const x = nx * W, y = ny * H;
  const baseHue = s.hue;
  const hue = baseHue + (feat.high - feat.low) * 120 + Math.sin(t * 0.5) * 25;
  const col = hsv2rgb(hue, 0.55 + feat.mid * 0.45, 0.75 + feat.high * 0.25);
  inkx.save();
  inkx.globalCompositeOperation = 'lighter';
  if (artStyle === 'kandinsky') {
    if (feat.beat || feat.low > 0.45) { // 低頻：大圓與塊面
      const r = 20 + feat.low * Math.min(W, H) * 0.28;
      inkx.strokeStyle = rgba(hsv2rgb(baseHue + 20, .8, 1), .35 + feat.low * .4); inkx.lineWidth = 2 + feat.low * 8;
      inkx.beginPath(); inkx.arc(x, y, r, 0, Math.PI * 2); inkx.stroke();
      inkx.fillStyle = rgba(hsv2rgb(baseHue - 30, .7, .9), .06 + feat.low * .12); inkx.beginPath(); inkx.arc(x, y, r * 0.7, 0, Math.PI * 2); inkx.fill();
    }
    if (feat.mid > 0.12) { // 中頻：直線與三角
      const len = 30 + feat.mid * Math.min(W, H) * 0.5, a = t * 1.7;
      inkx.strokeStyle = rgba(col, .25 + feat.mid * .5); inkx.lineWidth = 1.5 + feat.mid * 4;
      inkx.beginPath(); inkx.moveTo(x - Math.cos(a) * len / 2, y - Math.sin(a) * len / 2); inkx.lineTo(x + Math.cos(a) * len / 2, y + Math.sin(a) * len / 2); inkx.stroke();
      if (feat.mid > 0.35) { const r = 12 + feat.mid * 50; inkx.fillStyle = rgba(hsv2rgb(hue + 60, .8, 1), .12); inkx.beginPath(); for (let k = 0; k < 3; k++) { const aa = a + k * Math.PI * 2 / 3; const px = x + Math.cos(aa) * r, py = y + Math.sin(aa) * r; k ? inkx.lineTo(px, py) : inkx.moveTo(px, py); } inkx.closePath(); inkx.fill(); }
    }
    if (feat.high > 0.08) { const n = Math.floor(feat.high * 10); for (let i = 0; i < n; i++) { inkx.fillStyle = rgba([255, 250, 220], .3 + feat.high * .5); inkx.beginPath(); inkx.arc(Math.random() * W, Math.random() * H, 1 + Math.random() * 3, 0, Math.PI * 2); inkx.fill(); } }
  } else if (artStyle === 'flow') {
    if (artState.px != null) {
      inkx.strokeStyle = rgba(col, .18 + e * .5); inkx.lineWidth = 2 + feat.low * 22; inkx.lineCap = 'round';
      inkx.shadowColor = rgba(col, .8); inkx.shadowBlur = 10;
      inkx.beginPath(); inkx.moveTo(artState.px, artState.py);
      inkx.quadraticCurveTo((artState.px + x) / 2 + Math.sin(t * 3) * 20, (artState.py + y) / 2 + Math.cos(t * 2.3) * 20, x, y); inkx.stroke();
      // 平行伴線
      inkx.shadowBlur = 0; inkx.strokeStyle = rgba(hsv2rgb(hue + 40, .7, 1), .12 + feat.mid * .3); inkx.lineWidth = 1 + feat.mid * 4;
      const off = 10 + feat.mid * 30; inkx.beginPath(); inkx.moveTo(artState.px + off, artState.py - off); inkx.lineTo(x + off, y - off); inkx.stroke();
    }
    if (feat.beat) { inkx.fillStyle = rgba(hsv2rgb(baseHue, .8, 1), .18); inkx.beginPath(); inkx.arc(x, y, 16 + feat.low * 70, 0, Math.PI * 2); inkx.fill(); }
    if (feat.high > 0.1) spark(x, y, [255, 250, 230], Math.floor(feat.high * 4), 3);
  } else { // light 光影筆觸
    const r = 12 + e * Math.min(W, H) * 0.18 + feat.low * 60;
    const rg = inkx.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, rgba(col, .10 + e * .22)); rg.addColorStop(1, rgba(col, 0));
    inkx.fillStyle = rg; inkx.beginPath(); inkx.arc(x, y, r, 0, Math.PI * 2); inkx.fill();
    if (feat.beat) { const x2 = Math.random() * W, y2 = Math.random() * H; const c2 = hsv2rgb(baseHue + 180, .6, 1); const g2 = inkx.createRadialGradient(x2, y2, 0, x2, y2, 40 + feat.low * 120); g2.addColorStop(0, rgba(c2, .25)); g2.addColorStop(1, rgba(c2, 0)); inkx.fillStyle = g2; inkx.fillRect(x2 - 200, y2 - 200, 400, 400); }
    if (artState.px != null && feat.mid > 0.1) { inkx.strokeStyle = rgba([255, 255, 255], .05 + feat.mid * .2); inkx.lineWidth = 1 + feat.high * 3; inkx.beginPath(); inkx.moveTo(artState.px, artState.py); inkx.lineTo(x, y); inkx.stroke(); }
    if (feat.high > 0.12) { for (let i = 0; i < 3; i++) { inkx.fillStyle = rgba([255, 255, 240], .35); const px = x + (Math.random() - .5) * r * 2, py = y + (Math.random() - .5) * r * 2; inkx.fillRect(px, py, 1.5, 1.5 + feat.high * 8); } }
  }
  inkx.restore();
  artState.px = x; artState.py = y;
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
$('#clearArt').addEventListener('click', () => { initArtCanvas(); artState.px = null; });
$$('.style').forEach(b => b.addEventListener('click', () => { artStyle = b.dataset.style; $$('.style').forEach(x => x.classList.toggle('active', x === b)); }));

/* ---------------- 模式切換 ---------------- */
let mode = 1, snapMode = false;
const tips = { 1: '模式一｜畫上描摹：用手指或滑鼠沿著畫上的線條與色塊描一描', 2: '模式二｜空中描摹：對著鏡頭揮手或拿色物在空中畫畫', 3: '模式三｜鏡頭聽畫：把畫舉到鏡頭前，讓掃描線演奏', 4: '模式四｜聽音作畫：讓音樂或你的聲音累積成一幅畫' };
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
  if (m !== 2 && m !== 3) Cam.stop();
  if (m !== 4) stopAllSound();
  art = m === 4;
  dash.label.textContent = m === 3 ? '線條密度' : m === 4 ? '聲音能量' : '線條能量';
  setDash(null, null, '—', '—', 0); dash.color.textContent = '—';
  if (m === 1) { redrawStrokes(strokes); redrawBg(); }
  if (m === 2 || m === 3) { Cam.start().then(ok => { if (ok && m === 3) scan.x = 0; }); }
  if (m === 3) { video.style.transform = scan.mirror ? 'scaleX(-1)' : ''; }
  if (m === 2) { video.style.transform = air.mirror ? 'scaleX(-1)' : ''; }
  if (m === 4) { initArtCanvas(); artState.px = null; }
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
  air.method = b.dataset.track; $$('.track').forEach(x => x.classList.toggle('active', x === b));
  $('#hint2').textContent = air.method === 'color' ? '拿紅、藍、黃等鮮豔的色紙或色筆在鏡頭前移動，螢幕線條顏色與音色會跟著手中的顏色變化！' : '對著鏡頭揮手，或移動手中的物品，空中就會留下發光線條並發出聲音。';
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
    if (now - lastAir > 30) { lastAir = now; try { processAir(now); } catch (e) {} }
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
window.__scl = { get mode() { return mode; }, strokes, feat, scan, setMode };
})();

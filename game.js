// Koi Gates: a sliding exit puzzle. Swipe a koi; it swims straight to the pond edge and leaves
// only if nothing blocks it AND the gate it reaches has its colour. Long koi move only along their body.
// All art is drawn in code on a canvas. Sound comes from recorded CC0 files in ./audio (see ../AUDIO.md).
(function () {
  'use strict';

  // ---------- constants ----------
  const PAL = {
    paper: '#efe3c6', paperDeep: '#e2d1a8', ink: '#221e1a', inkSoft: 'rgba(34,30,26,0.55)',
    water: '#17605a', waterDeep: '#0e403c', waterLight: '#2a7f74', foam: 'rgba(251,244,226,0.55)',
    verm: '#d9482c', gold: '#e6a83a', cream: '#f6eedb', black: '#2b2723', moss: '#5f7d3c', seal: '#c23a22'
  };
  const KOI = [ // colour index -> body, accent, symbol
    { body: PAL.verm, accent: '#f6eedb', patch: '#a8301c', sym: 'circle' },
    { body: PAL.gold, accent: '#fff3c9', patch: '#b97b1c', sym: 'diamond' },
    { body: PAL.cream, accent: '#ffffff', patch: '#d9482c', sym: 'wave' },
    { body: PAL.black, accent: '#e6a83a', patch: '#4a443d', sym: 'triangle' }
  ];
  const DIRS = [[-1, 0], [0, 1], [1, 0], [0, -1]]; // up, right, down, left (dr, dc)
  const ROCK = -2, EMPTY = -1;

  // ---------- rng ----------
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];

  // ---------- level parameters ----------
  function params(n) {
    const golden = n >= 10 && n % 5 === 0 && n % 10 !== 0 ? true : (n >= 10 && n % 10 === 5);
    const N = n <= 3 ? 4 : n <= 7 ? 5 : n <= 17 ? 6 : 7;
    const colors = n <= 3 ? 1 : n <= 9 ? 2 : n <= 24 ? 3 : 4;
    return {
      n, N, golden, colors,
      fill: n === 1 ? 0.2 : n === 2 ? 0.32 : golden ? 0.5 : Math.min(0.42 + n * 0.012, 0.78),
      longMax: n < 6 ? 1 : n < 11 ? 2 : 3,
      longProb: n < 6 ? 0 : golden ? 0.15 : 0.35,
      rocks: n < 13 || golden ? 0 : 1 + (n % 3),
      depth: golden ? 1 : Math.min(2 + Math.floor(n / 3), 9),
      maxCount: n === 1 ? 3 : n === 2 ? 5 : n === 3 ? 6 : 99
    };
  }

  // gates: per side array of colour index (0..colors-1), sides: 0 top(by col),1 right(by row),2 bottom(by col),3 left(by row)
  function makeGates(P, rng) {
    const g = [[], [], [], []];
    const pal = [0, 1, 2, 3].slice(0, P.colors);
    for (let s = 0; s < 4; s++) {
      const split = P.colors === 1 ? P.N : 1 + Math.floor(rng() * (P.N - 1));
      const a = pick(rng, pal);
      let b = pick(rng, pal);
      if (P.colors > 1 && b === a) b = pal[(pal.indexOf(a) + 1) % pal.length];
      for (let i = 0; i < P.N; i++) g[s].push(i < split ? a : b);
    }
    // every colour must appear on at least two sides
    for (const c of pal) {
      let sides = 0;
      for (let s = 0; s < 4; s++) if (g[s].includes(c)) sides++;
      let guard = 0;
      while (sides < 2 && guard++ < 10) {
        const s = Math.floor(rng() * 4);
        if (g[s].includes(c)) continue;
        const half = Math.floor(P.N / 2);
        const fromStart = rng() < 0.5;
        for (let i = 0; i < P.N; i++) if (fromStart ? i < half : i >= half) g[s][i] = c;
        sides++;
      }
    }
    return g;
  }

  function pieceCells(p) {
    const out = [];
    for (let k = 0; k < p.len; k++) out.push(p.axis === 'v' ? [p.r + k, p.c] : [p.r, p.c + k]);
    return out;
  }
  function allowedDirs(p) { return p.len === 1 ? [0, 1, 2, 3] : p.axis === 'h' ? [1, 3] : [0, 2]; }

  // result of moving piece p in dir d on occupancy grid occ: {ok, blocker, gap, wall}
  function probe(occ, N, gates, p, d) {
    const cells = pieceCells(p);
    // leading cell
    let lead = cells[0];
    for (const c of cells) {
      if (d === 0 && c[0] < lead[0]) lead = c;
      if (d === 2 && c[0] > lead[0]) lead = c;
      if (d === 1 && c[1] > lead[1]) lead = c;
      if (d === 3 && c[1] < lead[1]) lead = c;
    }
    const [dr, dc] = DIRS[d];
    let r = lead[0] + dr, c = lead[1] + dc, gap = 0;
    while (r >= 0 && r < N && c >= 0 && c < N) {
      const v = occ[r * N + c];
      if (v !== EMPTY && v !== p.id) return { ok: false, blocker: v, gap, wall: false };
      gap++; r += dr; c += dc;
    }
    const lane = (d === 0 || d === 2) ? lead[1] : lead[0];
    const gateColor = gates[d][lane];
    return { ok: gateColor === p.color, blocker: null, gap, wall: gateColor !== p.color, lane };
  }
  function validMoves(occ, N, gates, p) {
    const res = [];
    for (const d of allowedDirs(p)) if (probe(occ, N, gates, p, d).ok) res.push(d);
    return res;
  }

  function depthOf(board) {
    const N = board.N, occ = board.occ.slice();
    let alive = board.pieces.slice(), rounds = 0;
    while (alive.length) {
      const free = alive.filter(p => validMoves(occ, N, board.gates, p).length);
      if (!free.length) return 99; // should never happen
      for (const p of free) for (const [r, c] of pieceCells(p)) occ[r * N + c] = EMPTY;
      alive = alive.filter(p => !free.includes(p));
      rounds++;
    }
    return rounds;
  }

  function buildBoard(P, rng) {
    const N = P.N, occ = new Array(N * N).fill(EMPTY);
    const gates = makeGates(P, rng);
    for (let i = 0; i < P.rocks; i++) {
      const r = 1 + Math.floor(rng() * (N - 2)), c = 1 + Math.floor(rng() * (N - 2));
      occ[r * N + c] = ROCK;
    }
    const pieces = [];
    let filled = 0, tries = 0;
    const target = Math.round(P.fill * N * N);
    while (filled < target && pieces.length < P.maxCount && tries++ < 600) {
      let best = null, bestScore = -1;
      for (let k = 0; k < 18; k++) {
        const len = rng() < P.longProb ? 2 + Math.floor(rng() * (P.longMax - 1)) : 1;
        const axis = len === 1 ? null : (rng() < 0.5 ? 'h' : 'v');
        const r = Math.floor(rng() * (axis === 'v' ? N - len + 1 : N));
        const c = Math.floor(rng() * (axis === 'h' ? N - len + 1 : N));
        const cand = { id: pieces.length, r, c, len, axis, color: 0 };
        const cells = pieceCells(cand);
        if (cells.some(([a, b]) => occ[a * N + b] !== EMPTY)) continue;
        // colours this piece could have: gate colours of clear directions
        const opts = [];
        for (const d of allowedDirs(cand)) {
          for (let col = 0; col < P.colors; col++) {
            cand.color = col;
            if (probe(occ, N, gates, cand, d).ok) opts.push(col);
          }
        }
        if (!opts.length) continue;
        cand.color = pick(rng, opts);
        // score: how many existing pieces lose all their valid moves if this one is placed
        const occ2 = occ.slice();
        for (const [a, b] of cells) occ2[a * N + b] = cand.id;
        let blocks = 0, hits = 0;
        for (const q of pieces) {
          const before = validMoves(occ, N, gates, q).length, after = validMoves(occ2, N, gates, q).length;
          if (before && !after) blocks++;
          if (after < before) hits++;
        }
        const score = (P.golden ? 0 : blocks * 3 + hits) + rng() * 1.5 + (len > 1 ? 0.5 : 0);
        if (score > bestScore) { bestScore = score; best = cand; }
      }
      if (!best) continue;
      pieces.push(best);
      for (const [a, b] of pieceCells(best)) occ[a * N + b] = best.id;
      filled += best.len;
    }
    return { N, occ, gates, pieces, golden: P.golden, colors: P.colors, rocks: P.rocks };
  }

  const levelCache = new Map();
  function generateLevel(n) {
    if (levelCache.has(n)) return levelCache.get(n);
    const P = params(n);
    let best = null, bestScore = -1e9;
    const attempts = n <= 3 ? 4 : 10;
    for (let a = 0; a < attempts; a++) {
      const rng = mulberry32((n * 2654435761 + a * 97531) >>> 0);
      const b = buildBoard(P, rng);
      if (!b.pieces.length) continue;
      const d = depthOf(b);
      if (d >= 99) continue;
      const usedColors = new Set(b.pieces.map(p => p.color)).size;
      const score = -Math.abs(d - P.depth) * 6 + b.pieces.length * 0.4 + usedColors * 2;
      if (score > bestScore) { bestScore = score; best = b; best.depth = d; }
    }
    levelCache.set(n, best);
    return best;
  }

  // ---------- state ----------
  const S = {
    lang: 'en', t: window.KOI_I18N.en, device: 'desktop', rtl: false,
    save: { level: 1, stars: {}, muted: false, tut: {} },
    level: 1, board: null, pieces: [], occ: [], lives: 3, livesOn: false, mistakes: 0, cleared: 0, total: 0,
    screen: 'loading', panel: null, attemptAdUsed: false, hint: null, banner: null,
    anims: [], ripples: [], shake: 0, time: 0, paused: false, adOpen: false, hidden: false,
    platformAudio: true, rewardedSupported: false, interstitialSupported: false,
    drag: null, hover: null, buttons: [], completeAt: 0, noteIdx: 0, lastSuccess: -9,
    lastAdLevel: 0
  };
  const tr = (k, vars) => {
    let s = (S.t[k] || window.KOI_I18N.en[k] || k);
    if (vars) for (const v in vars) s = s.replace('{' + v + '}', vars[v]);
    return s;
  };

  // ---------- canvas / layout ----------
  const cv = document.getElementById('game');
  const ctx = cv.getContext('2d');
  let W = 0, H = 0, DPR = 1, L = {};
  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2.5);
    W = window.innerWidth; H = window.innerHeight;
    cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
    cv.style.width = W + 'px'; cv.style.height = H + 'px';
    layout();
  }
  function layout() {
    const m = Math.max(8, Math.min(W, H) * 0.03);
    const bar = Math.max(52, Math.min(92, Math.min(W, H) * 0.13));
    // portrait-style: bars top and bottom
    const pPond = Math.min(W - 2 * m, H - 2 * bar - 2 * m);
    // landscape-style: panels left and right
    const side = bar * 1.7;
    const lPond = Math.min(H - 2 * m, W - 2 * side - 2 * m);
    const land = lPond > pPond;
    const pond = Math.max(120, land ? lPond : pPond);
    L = { m, bar, side, land, pond, px: (W - pond) / 2, py: land ? (H - pond) / 2 : bar + m + (H - 2 * bar - 2 * m - pond) / 2 };
    sceneCache.clear();
  }

  function geom() {
    const N = S.board ? S.board.N : 5;
    const band = L.pond * 0.07;
    const inner = L.pond - band * 2;
    const cs = inner / N;
    return { N, band, cs, x0: L.px + band, y0: L.py + band, inner };
  }

  // ---------- paper grain ----------
  const grain = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 180;
    const g = c.getContext('2d'), img = g.createImageData(180, 180), rng = mulberry32(7);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = 200 + rng() * 55;
      img.data[i] = v; img.data[i + 1] = v * 0.96; img.data[i + 2] = v * 0.86; img.data[i + 3] = rng() < 0.5 ? 18 : 0;
    }
    g.putImageData(img, 0, 0);
    return c;
  })();

  // ---------- postcard scenes (revealed under the water) ----------
  const sceneCache = new Map();
  function sceneCanvas(idx, size) {
    const key = idx + ':' + Math.round(size);
    if (sceneCache.has(key)) return sceneCache.get(key);
    const c = document.createElement('canvas'); c.width = c.height = Math.max(32, Math.round(size));
    const g = c.getContext('2d'), s = c.width, rng = mulberry32(1000 + idx * 31);
    const v = idx % 6;
    const skies = [['#f6d9a4', '#f0b779'], ['#f3e4c2', '#d9c49a'], ['#2d4a5c', '#7d8f8c'], ['#f4cfa7', '#e48c62'], ['#e9eadf', '#b9c9c0'], ['#f1d6b8', '#c96d4b']];
    const sky = g.createLinearGradient(0, 0, 0, s);
    sky.addColorStop(0, skies[v][0]); sky.addColorStop(1, skies[v][1]);
    g.fillStyle = sky; g.fillRect(0, 0, s, s);
    // sun or moon
    g.fillStyle = v === 2 ? '#f4ecd2' : PAL.verm;
    g.beginPath(); g.arc(s * (0.25 + rng() * 0.5), s * (0.2 + rng() * 0.1), s * 0.09, 0, 7); g.fill();
    // mountain layers
    const layers = [['#9fb3a8', 0.55], ['#5f7f78', 0.66], ['#2f4f4b', 0.78]];
    if (v === 2) { layers[0][0] = '#53697a'; layers[1][0] = '#3a4e5d'; layers[2][0] = '#1f2d36'; }
    for (const [col, base] of layers) {
      g.fillStyle = col; g.beginPath(); g.moveTo(0, s);
      let x = 0; g.lineTo(0, s * base);
      while (x < s) {
        const w = s * (0.12 + rng() * 0.2), h = s * (0.08 + rng() * 0.16);
        g.quadraticCurveTo(x + w / 2, s * base - h, x + w, s * base + (rng() - 0.5) * s * 0.04); x += w;
      }
      g.lineTo(s, s); g.closePath(); g.fill();
    }
    // feature
    g.strokeStyle = PAL.ink; g.lineWidth = Math.max(1, s * 0.006);
    if (v === 0 || v === 3) { // arched bridge
      g.strokeStyle = PAL.verm; g.lineWidth = s * 0.022;
      g.beginPath(); g.ellipse(s * 0.5, s * 0.86, s * 0.26, s * 0.12, 0, Math.PI, 0); g.stroke();
      g.lineWidth = s * 0.01;
      for (let i = -2; i <= 2; i++) { g.beginPath(); g.moveTo(s * 0.5 + i * s * 0.1, s * 0.86 - Math.sqrt(Math.max(0, 1 - (i * 0.1 / 0.26) ** 2)) * s * 0.12); g.lineTo(s * 0.5 + i * s * 0.1, s * 0.8 - Math.sqrt(Math.max(0, 1 - (i * 0.1 / 0.26) ** 2)) * s * 0.12); g.stroke(); }
    }
    if (v === 1 || v === 4) { // pine trees
      for (let i = 0; i < 4; i++) {
        const x = s * (0.1 + rng() * 0.8), y = s * (0.72 + rng() * 0.14), h = s * (0.12 + rng() * 0.1);
        g.fillStyle = '#2c4a33';
        for (let k = 0; k < 3; k++) { g.beginPath(); g.moveTo(x, y - h + k * h * 0.28); g.lineTo(x - h * 0.32, y - h * 0.45 + k * h * 0.3); g.lineTo(x + h * 0.32, y - h * 0.45 + k * h * 0.3); g.fill(); }
      }
    }
    if (v === 2 || v === 5) { // birds
      g.strokeStyle = PAL.ink; g.lineWidth = Math.max(1, s * 0.008);
      for (let i = 0; i < 5; i++) {
        const x = s * (0.2 + rng() * 0.6), y = s * (0.15 + rng() * 0.25), w = s * 0.03;
        g.beginPath(); g.moveTo(x - w, y); g.quadraticCurveTo(x - w / 2, y - w * 0.6, x, y); g.quadraticCurveTo(x + w / 2, y - w * 0.6, x + w, y); g.stroke();
      }
    }
    // water at the foot of the card
    g.fillStyle = 'rgba(23,96,90,0.55)'; g.fillRect(0, s * 0.9, s, s * 0.1);
    // paper grain
    g.globalAlpha = 0.8; g.fillStyle = g.createPattern(grain, 'repeat'); g.fillRect(0, 0, s, s); g.globalAlpha = 1;
    sceneCache.set(key, c);
    return c;
  }

  // ---------- drawing helpers ----------
  function roundRect(x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function symbol(kind, x, y, r, fill, stroke) {
    ctx.save(); ctx.translate(x, y); ctx.beginPath();
    if (kind === 'circle') ctx.arc(0, 0, r, 0, 7);
    else if (kind === 'diamond') { ctx.moveTo(0, -r * 1.15); ctx.lineTo(r, 0); ctx.lineTo(0, r * 1.15); ctx.lineTo(-r, 0); ctx.closePath(); }
    else if (kind === 'triangle') { ctx.moveTo(0, -r * 1.1); ctx.lineTo(r * 1.05, r * 0.8); ctx.lineTo(-r * 1.05, r * 0.8); ctx.closePath(); }
    else { // wave
      ctx.moveTo(-r * 1.1, r * 0.2); ctx.quadraticCurveTo(-r * 0.55, -r * 0.7, 0, r * 0.2); ctx.quadraticCurveTo(r * 0.55, r * 1.1, r * 1.1, r * 0.2);
      ctx.lineWidth = r * 0.55; ctx.strokeStyle = stroke; ctx.lineCap = 'round'; ctx.stroke(); ctx.restore(); return;
    }
    ctx.fillStyle = fill; ctx.fill(); if (stroke) { ctx.lineWidth = Math.max(1, r * 0.25); ctx.strokeStyle = stroke; ctx.stroke(); }
    ctx.restore();
  }

  // draw a koi along an axis from tail point (tx,ty) to head point (hx,hy)
  function drawKoi(tx, ty, hx, hy, w, colorIdx, seed, startled, sway) {
    const k = KOI[colorIdx], len = Math.hypot(hx - tx, hy - ty);
    if (len < 1) return;
    const ang = Math.atan2(hy - ty, hx - tx);
    const rng = mulberry32(seed * 977 + 13);
    const j = () => 1 + (rng() - 0.5) * 0.06;
    ctx.save(); ctx.translate(tx, ty); ctx.rotate(ang);
    // top view: rounded head, body tapering to a thin waist, long flowing tail
    const Lp = len, hw = w / 2, lw = Math.max(1.3, w * 0.07);
    const sw = Math.sin(sway) * hw * 0.35;
    // tail (two flowing lobes)
    ctx.beginPath();
    ctx.moveTo(Lp * 0.3, -hw * 0.12);
    ctx.bezierCurveTo(Lp * 0.18, -hw * 0.2, Lp * 0.06, -hw * 0.75 * j() + sw, 0, -hw * 0.62 + sw);
    ctx.quadraticCurveTo(Lp * 0.1, sw * 0.4, 0, hw * 0.62 + sw);
    ctx.bezierCurveTo(Lp * 0.06, hw * 0.75 * j() + sw, Lp * 0.18, hw * 0.2, Lp * 0.3, hw * 0.12);
    ctx.closePath();
    ctx.fillStyle = k.body; ctx.globalAlpha = 0.78; ctx.fill(); ctx.globalAlpha = 1;
    ctx.lineWidth = lw; ctx.strokeStyle = PAL.ink; ctx.lineJoin = 'round'; ctx.stroke();
    // pectoral fins
    for (const sgn of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(Lp * 0.7, sgn * hw * 0.7);
      ctx.quadraticCurveTo(Lp * 0.62, sgn * hw * 1.45, Lp * 0.5, sgn * hw * 1.2);
      ctx.quadraticCurveTo(Lp * 0.56, sgn * hw * 0.9, Lp * 0.6, sgn * hw * 0.68);
      ctx.closePath();
      ctx.fillStyle = k.body; ctx.globalAlpha = 0.75; ctx.fill(); ctx.globalAlpha = 1; ctx.lineWidth = lw * 0.8; ctx.stroke();
    }
    // body (kept as a Path2D so the outline is stroked on the body, not on the last sub-path)
    const body = new Path2D();
    body.moveTo(Lp * 0.26, 0);
    body.bezierCurveTo(Lp * 0.36, -hw * 0.32 * j(), Lp * 0.5, -hw * 0.95 * j(), Lp * 0.74, -hw * 0.92 * j());
    body.bezierCurveTo(Lp * 0.92, -hw * 0.86, Lp * 1.0, -hw * 0.45, Lp, 0);
    body.bezierCurveTo(Lp * 1.0, hw * 0.45, Lp * 0.92, hw * 0.86, Lp * 0.74, hw * 0.92 * j());
    body.bezierCurveTo(Lp * 0.5, hw * 0.95 * j(), Lp * 0.36, hw * 0.32 * j(), Lp * 0.26, 0);
    body.closePath();
    ctx.fillStyle = k.body; ctx.fill(body);
    ctx.save(); ctx.clip(body);
    // patches (seeded, so every koi is a little different)
    ctx.fillStyle = k.patch; ctx.globalAlpha = 0.6;
    const np = 2 + Math.floor(rng() * 2);
    for (let i = 0; i < np; i++) {
      ctx.beginPath(); ctx.ellipse(Lp * (0.4 + rng() * 0.4), (rng() - 0.5) * hw * 0.9, hw * (0.25 + rng() * 0.3), hw * (0.2 + rng() * 0.25), rng() * 3, 0, 7); ctx.fill();
    }
    // spine highlight
    ctx.globalAlpha = 0.45; ctx.strokeStyle = k.accent; ctx.lineWidth = hw * 0.16; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(Lp * 0.42, 0); ctx.lineTo(Lp * 0.86, 0); ctx.stroke();
    ctx.globalAlpha = 1; ctx.restore();
    ctx.lineWidth = lw; ctx.strokeStyle = PAL.ink; ctx.stroke(body);
    // small colour mark near the waist (helps colour-blind players)
    symbol(k.sym, Lp * 0.42, 0, hw * 0.17, colorIdx === 3 ? PAL.gold : 'rgba(34,30,26,0.75)', null);
    // eyes on both sides of the head
    const er = startled ? hw * 0.2 : hw * 0.1;
    for (const sgn of [-1, 1]) {
      ctx.beginPath(); ctx.arc(Lp * 0.9, sgn * hw * 0.5, er, 0, 7);
      ctx.fillStyle = startled ? '#fff' : (colorIdx === 3 ? PAL.gold : PAL.ink); ctx.fill();
      if (startled) { ctx.lineWidth = lw * 0.7; ctx.strokeStyle = PAL.ink; ctx.stroke(); ctx.beginPath(); ctx.arc(Lp * 0.92, sgn * hw * 0.5, er * 0.45, 0, 7); ctx.fillStyle = PAL.ink; ctx.fill(); }
    }
    ctx.restore();
  }

  function drawRock(x, y, s, seed) {
    const rng = mulberry32(seed);
    ctx.beginPath();
    const n = 9;
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2, rr = s * (0.36 + rng() * 0.08);
      const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr * 0.85;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = '#7d7a6e'; ctx.fill(); ctx.lineWidth = Math.max(1.4, s * 0.05); ctx.strokeStyle = PAL.ink; ctx.stroke();
    ctx.beginPath(); ctx.ellipse(x - s * 0.1, y - s * 0.12, s * 0.14, s * 0.07, -0.4, 0, 7); ctx.fillStyle = 'rgba(255,255,255,0.25)'; ctx.fill();
  }

  function drawLotus(x, y, r, open) {
    const petals = 6;
    for (let i = 0; i < petals; i++) {
      const a = -Math.PI / 2 + (i - (petals - 1) / 2) * (open ? 0.42 : 0.16);
      ctx.save(); ctx.translate(x, y + r * 0.35); ctx.rotate(a + Math.PI / 2);
      ctx.beginPath(); ctx.ellipse(-r * 0.55, 0, r * 0.6, r * (open ? 0.26 : 0.2), 0, 0, 7);
      ctx.fillStyle = open ? '#f0a3a0' : '#9c8f86'; ctx.fill(); ctx.lineWidth = Math.max(1, r * 0.09); ctx.strokeStyle = PAL.ink; ctx.stroke();
      ctx.restore();
    }
    ctx.beginPath(); ctx.ellipse(x, y + r * 0.42, r * 0.75, r * 0.16, 0, 0, 7); ctx.fillStyle = PAL.moss; ctx.fill(); ctx.lineWidth = Math.max(1, r * 0.09); ctx.strokeStyle = PAL.ink; ctx.stroke();
  }

  function text(str, x, y, size, color, align, weight) {
    ctx.font = (weight || '700') + ' ' + Math.round(size) + 'px KoiSerif, Georgia, serif';
    ctx.fillStyle = color; ctx.textAlign = align || 'center'; ctx.textBaseline = 'middle';
    ctx.direction = S.rtl ? 'rtl' : 'ltr';
    ctx.fillText(str, x, y);
  }
  function wrapText(str, x, y, maxW, size, color, lineH) {
    ctx.font = '700 ' + Math.round(size) + 'px KoiSerif, Georgia, serif';
    const words = str.split(' '), lines = []; let cur = '';
    for (const w of words) { const t = cur ? cur + ' ' + w : w; if (ctx.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t; }
    if (cur) lines.push(cur);
    lines.forEach((l, i) => text(l, x, y + (i - (lines.length - 1) / 2) * lineH, size, color));
    return lines.length;
  }

  function iconButton(id, x, y, r, draw, enabled) {
    if (enabled === false) return;
    ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fillStyle = PAL.cream; ctx.fill();
    ctx.lineWidth = Math.max(1.5, r * 0.08); ctx.strokeStyle = PAL.ink; ctx.stroke();
    ctx.save(); ctx.translate(x, y); ctx.strokeStyle = PAL.ink; ctx.fillStyle = PAL.ink; ctx.lineWidth = Math.max(1.6, r * 0.1); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    draw(r * 0.55); ctx.restore();
    S.buttons.push({ id, x: x - r, y: y - r, w: r * 2, h: r * 2 });
  }
  const ICON = {
    sound(r) { ctx.beginPath(); ctx.moveTo(-r * 0.9, -r * 0.3); ctx.lineTo(-r * 0.4, -r * 0.3); ctx.lineTo(r * 0.15, -r * 0.8); ctx.lineTo(r * 0.15, r * 0.8); ctx.lineTo(-r * 0.4, r * 0.3); ctx.lineTo(-r * 0.9, r * 0.3); ctx.closePath(); ctx.fill();
      if (S.save.muted) { ctx.beginPath(); ctx.moveTo(r * 0.45, -r * 0.4); ctx.lineTo(r * 1.05, r * 0.4); ctx.moveTo(r * 1.05, -r * 0.4); ctx.lineTo(r * 0.45, r * 0.4); ctx.stroke(); }
      else { ctx.beginPath(); ctx.arc(r * 0.2, 0, r * 0.55, -0.8, 0.8); ctx.stroke(); ctx.beginPath(); ctx.arc(r * 0.2, 0, r * 0.95, -0.8, 0.8); ctx.stroke(); } },
    restart(r) { ctx.beginPath(); ctx.arc(0, 0, r * 0.8, -0.3, Math.PI * 1.55); ctx.stroke(); ctx.beginPath(); ctx.moveTo(r * 0.85, -r * 0.75); ctx.lineTo(r * 0.8, -r * 0.18); ctx.lineTo(r * 0.25, -r * 0.3); ctx.stroke(); },
    hint(r) { ctx.beginPath(); ctx.arc(-r * 0.15, -r * 0.15, r * 0.6, 0, 7); ctx.stroke(); ctx.beginPath(); ctx.moveTo(r * 0.3, r * 0.3); ctx.lineTo(r * 0.95, r * 0.95); ctx.stroke(); },
    album(r) { ctx.strokeRect(-r * 0.85, -r * 0.65, r * 1.7, r * 1.3); ctx.beginPath(); ctx.moveTo(-r * 0.85, r * 0.3); ctx.lineTo(-r * 0.25, -r * 0.15); ctx.lineTo(r * 0.2, r * 0.25); ctx.lineTo(r * 0.5, 0); ctx.lineTo(r * 0.85, r * 0.3); ctx.stroke(); ctx.beginPath(); ctx.arc(r * 0.4, -r * 0.3, r * 0.14, 0, 7); ctx.fill(); }
  };

  function textButton(id, label, x, y, w, h, primary) {
    roundRect(x - w / 2, y - h / 2, w, h, h * 0.22);
    ctx.fillStyle = primary ? PAL.verm : PAL.cream; ctx.fill(); ctx.lineWidth = Math.max(2, h * 0.05); ctx.strokeStyle = PAL.ink; ctx.stroke();
    ctx.font = '700 ' + Math.round(h * 0.36) + 'px KoiSerif, Georgia, serif';
    let size = h * 0.36; while (ctx.measureText(label).width > w * 0.86 && size > 9) { size -= 1; ctx.font = '700 ' + Math.round(size) + 'px KoiSerif, Georgia, serif'; }
    text(label, x, y + 1, size, primary ? PAL.cream : PAL.ink);
    S.buttons.push({ id, x: x - w / 2, y: y - h / 2, w, h });
  }

  // ---------- piece geometry for rendering ----------
  function cellCenter(r, c) { const g = geom(); return [g.x0 + (c + 0.5) * g.cs, g.y0 + (r + 0.5) * g.cs]; }
  function pieceEnds(p) {
    // returns tail point and head point in px, head toward p.face
    const g = geom(), cells = pieceCells(p);
    const a = cellCenter(cells[0][0], cells[0][1]), b = cellCenter(cells[cells.length - 1][0], cells[cells.length - 1][1]);
    const [dr, dc] = DIRS[p.face];
    const ext = g.cs * 0.44;
    let head, tail;
    if (p.len === 1) { head = [a[0] + dc * ext, a[1] + dr * ext]; tail = [a[0] - dc * ext, a[1] - dr * ext]; }
    else {
      const forward = (p.face === 1 || p.face === 2); // head at the last cell
      const hc = forward ? b : a, tc = forward ? a : b;
      head = [hc[0] + dc * ext, hc[1] + dr * ext]; tail = [tc[0] - dc * ext, tc[1] - dr * ext];
    }
    return { tail, head };
  }

  // ---------- game flow ----------
  function startLevel(n) {
    S.level = n; S.board = generateLevel(n);
    S.pieces = S.board.pieces.map(p => Object.assign({}, p, { alive: true, face: allowedDirs(p)[Math.floor(mulberry32(p.id * 13 + n)() * allowedDirs(p).length)], seed: n * 100 + p.id, startle: -9, anim: null }));
    S.occ = S.board.occ.slice();
    S.total = S.pieces.length; S.cleared = 0;
    S.livesOn = n >= 3; S.lives = 3; S.mistakes = 0;
    S.attemptAdUsed = false; S.hint = null; S.panel = null; S.screen = 'play'; S.anims = []; S.noteIdx = 0;
    const tut = S.save.tut;
    S.banner = null;
    if (n === 1 && !tut.swipe) S.banner = { key: S.device === 'desktop' ? 'tutDrag' : 'tutSwipe', id: 'swipe' };
    else if (n === 3 && !tut.lotus) S.banner = { key: 'tutLotus', id: 'lotus' };
    else if (S.board.colors > 1 && !tut.color) S.banner = { key: 'tutColor', id: 'color' };
    else if (S.pieces.some(p => p.len > 1) && !tut.long) S.banner = { key: 'tutLong', id: 'long' };
    else if (S.board.rocks > 0 && !tut.rock) S.banner = { key: 'tutRock', id: 'rock' };
    sendAnalytics('level_started', { level: n });
  }

  function tryMove(p, d) {
    if (!allowedDirs(p).includes(d)) { p.anim = { type: 'wiggle', t0: S.time, dur: 0.3 }; return; }
    p.face = d;
    const res = probe(S.occ, S.board.N, S.board.gates, p, d);
    const g = geom();
    if (res.ok) {
      for (const [r, c] of pieceCells(p)) S.occ[r * S.board.N + c] = EMPTY;
      p.anim = { type: 'exit', t0: S.time, dist: (res.gap + p.len + 1.2) * g.cs, dur: 0.18 + (res.gap + p.len) * 0.055 };
      S.cleared++;
      if (S.time - S.lastSuccess < 1.6) S.noteIdx = Math.min(S.noteIdx + 1, 7); else S.noteIdx = 0;
      S.lastSuccess = S.time;
      Audio.play('swim', 1); Audio.play('note', Math.pow(2, [0, 2, 4, 7, 9, 12, 14, 16][S.noteIdx] / 12));
      if (S.banner && S.banner.id !== 'lotus') { S.save.tut[S.banner.id] = true; S.banner = null; persist(); }
      if (S.hint && S.hint.id === p.id) S.hint = null;
      if (S.cleared === S.total) S.completeAt = S.time + 0.55 + p.anim.dur * 0.6;
    } else {
      const dist = Math.max(0.12, res.gap) * g.cs + (res.wall ? g.band * 0.3 : g.cs * 0.12);
      p.anim = { type: 'bump', t0: S.time, dist, dur: 0.36 };
      if (res.blocker !== null && res.blocker >= 0) { const b = S.pieces.find(q => q.id === res.blocker); if (b) b.startle = S.time; }
      S.shake = S.time;
      S.mistakes++;
      Audio.play('bonk', 1);
      if (S.banner && S.banner.id === 'lotus') { S.save.tut.lotus = true; S.banner = null; persist(); }
      if (S.livesOn) {
        S.lives--;
        if (S.lives <= 0) { S.screen = 'fail'; S.panel = 'fail'; sendAnalytics('level_failed', { level: S.level }); }
      }
    }
  }

  function completeLevel() {
    S.screen = 'complete'; S.panel = 'complete';
    const stars = 3 - Math.min(2, S.mistakes);
    const prev = S.save.stars[S.level] || 0;
    S.save.stars[S.level] = Math.max(prev, stars);
    S.save.level = Math.max(S.save.level, S.level + 1);
    S.completeStars = stars; S.completeT = S.time;
    // score: 100 per seal, +50 for a perfect pond; best result per level counts toward the total
    const pts = 100 * stars + (S.mistakes === 0 ? 50 : 0);
    S.save.pts = S.save.pts || {};
    S.save.pts[S.level] = Math.max(S.save.pts[S.level] || 0, pts);
    S.completePts = pts; S.completePerfect = S.mistakes === 0;
    if (S.level % 10 === 0) {
      // the tenth piece finishes a postcard: full reveal with a "pond mind" rating from this card's seals
      const idx = S.level / 10 - 1; let seals = 0;
      for (let l = idx * 10 + 1; l <= idx * 10 + 10; l++) seals += S.save.stars[l] || 0;
      S.cardIdx = idx; S.cardSeals = seals;
      S.cardRank = seals >= 29 ? 0 : seals >= 25 ? 1 : seals >= 20 ? 2 : 3;
      S.panel = S.donePanel = 'postcardDone';
      persist(); Audio.play('win', 1);
      [0, 4, 7, 12].forEach((st, i) => setTimeout(() => Audio.play('note', Math.pow(2, st / 12)), 900 + i * 170));
      sendAnalytics('postcard_completed', { postcard: idx + 1, seals, rank: S.cardRank });
    } else {
      S.donePanel = 'complete';
      persist(); Audio.play('win', 1);
    }
    sendAnalytics('level_completed', { level: S.level, stars });
  }
  function totalScore() { let t = 0; for (const k in (S.save.pts || {})) t += S.save.pts[k]; return t; }

  function goNext() {
    const n = S.level + 1;
    showInterstitialThen(() => startLevel(n));
  }
  function retry() { showInterstitialThen(() => startLevel(S.level)); }

  // ---------- ads ----------
  let afterAd = null, rewardedGranted = false, rewardedKind = null;
  function showInterstitialThen(fn) {
    if (S.level >= 3 && S.interstitialSupported && window.bridge) {
      afterAd = fn;
      try { bridge.advertisement.showInterstitial('level_completed'); } catch (e) { afterAd = null; fn(); return; }
      // if the Bridge declines (minimum delay) it reports no state change; continue after a short wait
      setTimeout(() => { if (afterAd && !S.adOpen) { const f = afterAd; afterAd = null; f(); } }, 450);
    } else fn();
  }
  function showRewarded(kind) {
    if (!S.rewardedSupported || !window.bridge) { flash(tr('adFail')); return; }
    rewardedKind = kind; rewardedGranted = false;
    try { bridge.advertisement.showRewarded(kind); } catch (e) { flash(tr('adFail')); }
  }
  function onRewardedDone() {
    if (!rewardedGranted) { if (rewardedKind) flash(tr('adFail')); rewardedKind = null; return; }
    if (rewardedKind === 'hint') giveHint();
    if (rewardedKind === 'lotus') { S.lives = 1; S.attemptAdUsed = true; S.screen = 'play'; S.panel = null; }
    rewardedKind = null; rewardedGranted = false;
  }
  function giveHint() {
    for (const p of S.pieces) {
      if (!p.alive || p.anim) continue;
      const mv = validMoves(S.occ, S.board.N, S.board.gates, p);
      if (mv.length) { S.hint = { id: p.id, dir: mv[0], t0: S.time }; return; }
    }
  }
  let flashMsg = null;
  function flash(msg) { flashMsg = { msg, t0: S.time }; }

  // ---------- audio (recorded CC0 files; silent until they are present) ----------
  const Audio = (() => {
    // Ogg Vorbis where supported (smaller, gapless loop); MP3 elsewhere (older iOS Safari)
    const ext = (() => { try { return document.createElement('audio').canPlayType('audio/ogg; codecs="vorbis"') ? 'ogg' : 'mp3'; } catch (e) { return 'mp3'; } })();
    const files = {}; ['music', 'swim', 'note', 'bonk', 'win', 'click'].forEach(k => { files[k] = 'audio/' + k + '.' + ext; });
    let ac = null, master = null, buffers = {}, musicNode = null;
    function unlock() {
      if (!ac) {
        const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
        ac = new AC(); master = ac.createGain(); master.connect(ac.destination); apply();
        loadAll();
      }
      if (ac.state === 'suspended') ac.resume();
    }
    function loadAll() {
      for (const k in files) {
        fetch(files[k]).then(r => r.ok ? r.arrayBuffer() : null).then(b => b && ac.decodeAudioData(b)).then(buf => { if (buf) { buffers[k] = buf; if (k === 'music') startMusic(); } }).catch(() => {});
      }
    }
    function startMusic() {
      if (!buffers.music || musicNode) return;
      musicNode = ac.createBufferSource(); musicNode.buffer = buffers.music; musicNode.loop = true;
      const g = ac.createGain(); g.gain.value = 0.32; musicNode.connect(g); g.connect(master); musicNode.start();
    }
    function silent() { return S.save.muted || !S.platformAudio || S.paused || S.adOpen || S.hidden; }
    function apply() { if (master) master.gain.setTargetAtTime(silent() ? 0 : 1, ac.currentTime, 0.03); if (ac) { if (S.hidden || S.paused || S.adOpen) { if (ac.state === 'running') ac.suspend(); } else if (ac.state === 'suspended' && !silent()) ac.resume(); } }
    function play(name, rate) {
      if (!ac || !buffers[name] || silent()) return;
      const s = ac.createBufferSource(); s.buffer = buffers[name]; s.playbackRate.value = rate || 1;
      const g = ac.createGain(); g.gain.value = name === 'note' ? 0.5 : 0.8; s.connect(g); g.connect(master); s.start();
    }
    return { unlock, apply, play, loaded: () => Object.keys(buffers) };
  })();

  // ---------- persistence via the Bridge only (rule 3.2.1) ----------
  let saveTimer = null;
  function persist() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      if (window.bridge && bridge.storage) bridge.storage.set(['koi_save'], [JSON.stringify(S.save)]).catch(() => {});
    }, 300);
  }
  function sendAnalytics(name, data) {
    try { if (window.bridge && bridge.analytics && bridge.analytics.send) bridge.analytics.send(name, data); } catch (e) { /* optional */ }
  }

  // ---------- input ----------
  function pieceAt(x, y) {
    const g = geom();
    const c = Math.floor((x - g.x0) / g.cs), r = Math.floor((y - g.y0) / g.cs);
    if (r < 0 || c < 0 || r >= g.N || c >= g.N) return null;
    const id = S.occ[r * g.N + c];
    if (id < 0) return null;
    const p = S.pieces.find(q => q.id === id);
    return p && p.alive && !p.anim ? p : null;
  }
  function hitButton(x, y) { for (let i = S.buttons.length - 1; i >= 0; i--) { const b = S.buttons[i]; if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) return b.id; } return null; }

  cv.addEventListener('pointerdown', e => {
    e.preventDefault(); Audio.unlock();
    const x = e.clientX, y = e.clientY;
    S.ripples.push({ x, y, t0: S.time });
    const b = hitButton(x, y);
    if (b) { Audio.play('click', 1); onButton(b); return; }
    if (S.screen !== 'play' || S.panel) return;
    const p = pieceAt(x, y);
    if (p) { S.drag = { p, x0: x, y0: y, dir: null }; try { cv.setPointerCapture(e.pointerId); } catch (er) { /* ignore */ } }
  });
  cv.addEventListener('pointermove', e => {
    const x = e.clientX, y = e.clientY;
    if (S.drag) {
      const dx = x - S.drag.x0, dy = y - S.drag.y0;
      if (Math.hypot(dx, dy) > 10) S.drag.dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 3) : (dy > 0 ? 2 : 0);
      S.drag.dist = Math.hypot(dx, dy);
    } else if (e.pointerType === 'mouse') S.hover = (S.screen === 'play' && !S.panel) ? pieceAt(x, y) : null;
  });
  function endDrag(x, y) {
    const d = S.drag; S.drag = null;
    if (!d) return;
    if (x !== undefined) { // fast swipes can arrive with no pointermove in between
      const dx = x - d.x0, dy = y - d.y0;
      if (Math.hypot(dx, dy) > 10) { d.dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 3) : (dy > 0 ? 2 : 0); d.dist = Math.hypot(dx, dy); }
    }
    const g = geom();
    if (d.dir !== null && d.dist > Math.min(18, g.cs * 0.25)) tryMove(d.p, d.dir);
    else d.p.anim = { type: 'wiggle', t0: S.time, dur: 0.3 };
  }
  cv.addEventListener('pointerup', e => { e.preventDefault(); endDrag(e.clientX, e.clientY); });
  cv.addEventListener('pointercancel', () => { S.drag = null; });
  cv.addEventListener('contextmenu', e => e.preventDefault());

  function onButton(id) {
    if (id === 'mute') { S.save.muted = !S.save.muted; Audio.apply(); persist(); }
    else if (id === 'restart') { if (S.screen === 'play') startLevel(S.level); }
    else if (id === 'hint') { S.panel = 'hintAsk'; }
    else if (id === 'album') { S.panel = 'album'; }
    else if (id === 'close') { S.panel = S.screen === 'fail' ? 'fail' : S.screen === 'complete' ? (S.donePanel || 'complete') : null; }
    else if (id === 'hintYes') { S.panel = null; showRewarded('hint'); }
    else if (id === 'next') goNext();
    else if (id === 'retry') retry();
    else if (id === 'adLotus') showRewarded('lotus');
  }

  // ---------- rendering ----------
  function ease(t) { return t < 0 ? 0 : t > 1 ? 1 : t * t * (3 - 2 * t); }
  function draw() {
    const now = S.time;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    S.buttons = [];
    // paper
    ctx.fillStyle = PAL.paper; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = ctx.createPattern(grain, 'repeat'); ctx.fillRect(0, 0, W, H);
    if (!S.board) { drawLoading(); return; }
    const g = geom();
    let sx = 0, sy = 0;
    if (now - S.shake < 0.25) { const a = (1 - (now - S.shake) / 0.25) * 4; sx = Math.sin(now * 90) * a; sy = Math.cos(now * 70) * a; }
    ctx.save(); ctx.translate(sx, sy);
    drawPond(g, now);
    ctx.restore();
    drawHud(g, now);
    drawPanels(g, now);
    if (flashMsg && now - flashMsg.t0 < 2.2) {
      const a = Math.min(1, (2.2 - (now - flashMsg.t0)) * 2);
      ctx.globalAlpha = a; roundRect(W / 2 - Math.min(W * 0.42, 260), H * 0.5 - 26, Math.min(W * 0.84, 520), 52, 12); ctx.fillStyle = PAL.ink; ctx.fill();
      wrapText(flashMsg.msg, W / 2, H * 0.5, Math.min(W * 0.8, 500), 16, PAL.cream, 18); ctx.globalAlpha = 1;
    }
  }

  function drawLoading() {
    text('Koi Gates', W / 2, H / 2, Math.min(W, H) * 0.08, PAL.ink);
  }

  function drawPond(g, now) {
    const { x0, y0, cs, N, band, inner } = g;
    const px = L.px, py = L.py, ps = L.pond;
    // stone rim
    roundRect(px, py, ps, ps, band * 0.9); ctx.fillStyle = '#b9ad94'; ctx.fill();
    ctx.lineWidth = Math.max(2, band * 0.12); ctx.strokeStyle = PAL.ink; ctx.stroke();
    // gates on the rim
    const gates = S.board.gates;
    for (let s = 0; s < 4; s++) {
      for (let i = 0; i < N; i++) {
        const col = gates[s][i], k = KOI[col];
        let gx, gy, gw, gh;
        const inset = cs * 0.1;
        if (s === 0) { gx = x0 + i * cs + inset; gy = py + band * 0.12; gw = cs - inset * 2; gh = band * 0.76; }
        if (s === 2) { gx = x0 + i * cs + inset; gy = py + ps - band * 0.88; gw = cs - inset * 2; gh = band * 0.76; }
        if (s === 1) { gx = px + ps - band * 0.88; gy = y0 + i * cs + inset; gw = band * 0.76; gh = cs - inset * 2; }
        if (s === 3) { gx = px + band * 0.12; gy = y0 + i * cs + inset; gw = band * 0.76; gh = cs - inset * 2; }
        roundRect(gx, gy, gw, gh, Math.min(gw, gh) * 0.3); ctx.fillStyle = k.body; ctx.fill();
        ctx.lineWidth = Math.max(1.2, band * 0.07); ctx.strokeStyle = PAL.ink; ctx.stroke();
        symbol(k.sym, gx + gw / 2, gy + gh / 2, Math.min(gw, gh) * 0.2, col === 3 ? PAL.gold : PAL.ink, null);
      }
    }
    // water with postcard scene beneath
    ctx.save();
    roundRect(x0, y0, inner, inner, cs * 0.18); ctx.clip();
    ctx.drawImage(sceneCanvas(Math.floor((S.level - 1) / 10), inner), x0, y0, inner, inner);
    const reveal = S.total ? S.cleared / S.total : 0;
    const wg = ctx.createLinearGradient(x0, y0, x0 + inner, y0 + inner);
    wg.addColorStop(0, S.board.golden ? '#8a6a20' : PAL.waterLight); wg.addColorStop(1, S.board.golden ? '#5c4512' : PAL.waterDeep);
    ctx.globalAlpha = 0.93 - reveal * 0.55; ctx.fillStyle = wg; ctx.fillRect(x0, y0, inner, inner); ctx.globalAlpha = 1;
    // caustics
    ctx.globalAlpha = 0.08; ctx.strokeStyle = PAL.cream; ctx.lineWidth = Math.max(1, cs * 0.03);
    for (let i = 0; i < 7; i++) {
      ctx.beginPath();
      for (let x = 0; x <= inner; x += inner / 24) {
        const y = inner * (i + 0.5) / 7 + Math.sin(x / inner * 9 + now * 0.7 + i) * cs * 0.12;
        if (x === 0) ctx.moveTo(x0 + x, y0 + y); else ctx.lineTo(x0 + x, y0 + y);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    // lane dots
    ctx.fillStyle = 'rgba(251,244,226,0.13)';
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) { ctx.beginPath(); ctx.arc(x0 + (c + 0.5) * cs, y0 + (r + 0.5) * cs, cs * 0.035, 0, 7); ctx.fill(); }
    ctx.restore();
    ctx.lineWidth = Math.max(2, band * 0.1); ctx.strokeStyle = PAL.ink; roundRect(x0, y0, inner, inner, cs * 0.18); ctx.stroke();

    // rocks
    for (let i = 0; i < S.occ.length; i++) if (S.board.occ[i] === ROCK) { const [x, y] = cellCenter(Math.floor(i / N), i % N); drawRock(x, y, cs, i * 7 + S.level); }

    // ripples
    S.ripples = S.ripples.filter(r => now - r.t0 < 0.7);
    for (const rp of S.ripples) {
      const t = (now - rp.t0) / 0.7; ctx.globalAlpha = (1 - t) * 0.5; ctx.strokeStyle = PAL.cream; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(rp.x, rp.y, cs * 0.15 + t * cs * 0.55, 0, 7); ctx.stroke(); ctx.globalAlpha = 1;
    }

    // drag preview line
    if (S.drag && S.drag.dir !== null && allowedDirs(S.drag.p).includes(S.drag.dir)) drawPath(S.drag.p, S.drag.dir, PAL.cream);
    if (S.hover && !S.drag) {
      for (const d of allowedDirs(S.hover)) drawPath(S.hover, d, 'rgba(251,244,226,0.35)');
    }
    // hint
    if (S.hint) {
      const p = S.pieces.find(q => q.id === S.hint.id);
      if (p && p.alive) { drawPath(p, S.hint.dir, PAL.gold); }
    }

    // fish (clip exiting fish to the rim)
    ctx.save(); roundRect(px + band * 0.05, py + band * 0.05, ps - band * 0.1, ps - band * 0.1, band); ctx.clip();
    for (const p of S.pieces) {
      if (!p.alive) continue;
      let off = 0, wig = 0;
      if (p.anim) {
        const t = (now - p.anim.t0) / p.anim.dur;
        if (p.anim.type === 'exit') { off = p.anim.dist * Math.pow(Math.min(1, Math.max(0, t)), 1.6); if (t >= 1) { p.alive = false; p.anim = null; continue; } }
        else if (p.anim.type === 'bump') { off = p.anim.dist * Math.sin(Math.min(1, t) * Math.PI); if (t >= 1) p.anim = null; }
        else if (p.anim.type === 'wiggle') { wig = Math.sin(t * Math.PI * 4) * 0.12 * (1 - t); if (t >= 1) p.anim = null; }
      }
      const { tail, head } = pieceEnds(p);
      const [dr, dc] = DIRS[p.face];
      const ox = dc * off, oy = dr * off;
      const ang = wig;
      const mx = (tail[0] + head[0]) / 2, my = (tail[1] + head[1]) / 2;
      const rot = (pt) => [mx + (pt[0] - mx) * Math.cos(ang) - (pt[1] - my) * Math.sin(ang), my + (pt[0] - mx) * Math.sin(ang) + (pt[1] - my) * Math.cos(ang)];
      const T = rot(tail), Hh = rot(head);
      const glow = S.hint && S.hint.id === p.id;
      if (glow) { ctx.beginPath(); ctx.arc(mx, my, cs * 0.55 * Math.max(1, p.len * 0.8) + Math.sin(now * 6) * 3, 0, 7); ctx.fillStyle = 'rgba(230,168,58,0.3)'; ctx.fill(); }
      // wake chevron in front of the head
      if (!p.anim) {
        ctx.globalAlpha = 0.25; ctx.strokeStyle = PAL.cream; ctx.lineWidth = Math.max(1, cs * 0.03);
        const fx = Hh[0] + dc * cs * 0.06, fy = Hh[1] + dr * cs * 0.06;
        ctx.beginPath(); ctx.moveTo(fx - dc * cs * 0.12 - dr * cs * 0.1, fy - dr * cs * 0.12 + dc * cs * 0.1); ctx.lineTo(fx, fy); ctx.lineTo(fx - dc * cs * 0.12 + dr * cs * 0.1, fy - dr * cs * 0.12 - dc * cs * 0.1); ctx.stroke();
        ctx.globalAlpha = 1;
      }
      drawKoi(T[0] + ox, T[1] + oy, Hh[0] + ox, Hh[1] + oy, cs * 0.46, p.color, p.seed, now - p.startle < 0.6, now * 3 + p.id);
    }
    ctx.restore();

    // tutorial hand
    if (S.banner && S.banner.id === 'swipe') drawHand(now);
  }

  function drawPath(p, d, color) {
    const g = geom(), cells = pieceCells(p);
    let lead = cells[0];
    for (const c of cells) { if (d === 0 && c[0] < lead[0]) lead = c; if (d === 2 && c[0] > lead[0]) lead = c; if (d === 1 && c[1] > lead[1]) lead = c; if (d === 3 && c[1] < lead[1]) lead = c; }
    const [dr, dc] = DIRS[d];
    const [sx, sy] = cellCenter(lead[0], lead[1]);
    let ex = sx, ey = sy;
    if (d === 0) ey = g.y0 - g.band * 0.5; if (d === 2) ey = g.y0 + g.inner + g.band * 0.5;
    if (d === 1) ex = g.x0 + g.inner + g.band * 0.5; if (d === 3) ex = g.x0 - g.band * 0.5;
    ctx.save(); ctx.setLineDash([g.cs * 0.08, g.cs * 0.12]); ctx.lineDashOffset = -S.time * 30;
    ctx.strokeStyle = color; ctx.lineWidth = Math.max(2, g.cs * 0.05); ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(sx + dc * g.cs * 0.5, sy + dr * g.cs * 0.5); ctx.lineTo(ex, ey); ctx.stroke(); ctx.restore();
  }

  function drawHand(now) {
    const p = S.pieces.find(q => q.alive && !q.anim && validMoves(S.occ, S.board.N, S.board.gates, q).length);
    if (!p) return;
    const d = validMoves(S.occ, S.board.N, S.board.gates, p)[0];
    const g = geom(), [cx, cy] = cellCenter(p.r, p.c), [dr, dc] = DIRS[d];
    const t = (now % 1.6) / 1.6, m = ease(Math.min(1, t * 1.6)) * g.cs * 0.9;
    const x = cx + dc * m, y = cy + dr * m + g.cs * 0.15;
    ctx.globalAlpha = t > 0.85 ? (1 - t) / 0.15 : 1;
    ctx.save(); ctx.translate(x, y); const s = g.cs * 0.38;
    ctx.beginPath(); ctx.ellipse(0, s * 0.35, s * 0.42, s * 0.5, 0, 0, 7); ctx.fillStyle = PAL.cream; ctx.fill(); ctx.lineWidth = Math.max(1.5, s * 0.08); ctx.strokeStyle = PAL.ink; ctx.stroke();
    roundRect(-s * 0.14, -s * 0.55, s * 0.28, s * 0.8, s * 0.14); ctx.fill(); ctx.stroke();
    ctx.restore(); ctx.globalAlpha = 1;
  }

  function drawHud(g, now) {
    const r = Math.max(20, Math.min(30, L.bar * 0.32));
    let lx, ly, bx, by, vertical;
    if (L.land) { lx = L.px / 2; ly = H * 0.22; bx = W - (W - L.px - L.pond) / 2; by = H * 0.3; vertical = true; }
    else { lx = W / 2; ly = L.m + L.bar * 0.42; bx = W / 2; by = H - L.m - L.bar * 0.45; vertical = false; }
    // level title
    const title = S.board.golden ? tr('golden') + ' · ' + tr('level', { n: S.level }) : tr('level', { n: S.level });
    const fs = Math.max(16, Math.min(28, (L.land ? L.side : W) * (L.land ? 0.16 : 0.055)));
    if (L.land) wrapText(title, lx, ly, L.side * 0.9, fs, PAL.ink, fs * 1.2); else text(title, lx, ly - (S.livesOn ? fs * 0.45 : 0), fs, PAL.ink);
    // lotus lives
    if (S.livesOn) {
      const lr = Math.max(9, Math.min(15, fs * 0.55));
      for (let i = 0; i < 3; i++) {
        const x = L.land ? lx + (i - 1) * lr * 2.6 : lx + (i - 1) * lr * 2.6, y = L.land ? ly + fs * 2 : ly + fs * 0.75;
        drawLotus(x, y, lr, i < S.lives);
      }
    }
    // progress
    const prog = tr('postcard', { n: Math.floor((S.level - 1) / 10) + 1 }) + ' · ' + tr('pieces', { k: (S.level - 1) % 10 });
    if (L.land) text(prog, lx, ly + fs * 3.6, fs * 0.6, PAL.inkSoft, 'center', '400');
    // buttons
    const ids = [['mute', ICON.sound], ['restart', ICON.restart], ['album', ICON.album]];
    if (S.rewardedSupported) ids.splice(2, 0, ['hint', ICON.hint]);
    ids.forEach(([id, fn], i) => {
      const off = (i - (ids.length - 1) / 2) * r * 2.6;
      if (vertical) iconButton(id, bx, by + i * r * 2.6, r, fn); else iconButton(id, bx + off, by, r, fn);
    });
    // banner (tutorial)
    if (S.banner && !S.panel) {
      if (L.land && L.px > 150) {
        // in the left panel, under the level title
        const bw = L.px * 0.86, bh = Math.min(H * 0.3, 150), cx = L.px / 2, cy = H * 0.62;
        roundRect(cx - bw / 2, cy - bh / 2, bw, bh, 14); ctx.fillStyle = 'rgba(34,30,26,0.86)'; ctx.fill();
        wrapText(tr(S.banner.key), cx, cy, bw * 0.86, Math.min(18, bw * 0.09), PAL.cream, Math.min(22, bw * 0.11));
      } else {
        const bw = Math.min(W * 0.92, 560), bh = Math.max(40, Math.min(58, H * 0.07));
        const y2 = L.land ? L.py + L.pond - bh * 0.7 : Math.min(L.py + L.pond + (H - L.py - L.pond) * 0.25, by - r - bh * 0.6);
        roundRect(W / 2 - bw / 2, y2 - bh / 2, bw, bh, bh * 0.3); ctx.fillStyle = 'rgba(34,30,26,0.86)'; ctx.fill();
        wrapText(tr(S.banner.key), W / 2, y2, bw * 0.92, Math.min(19, bh * 0.36), PAL.cream, Math.min(21, bh * 0.4));
      }
    }
  }

  function panelBox(w, h) {
    ctx.fillStyle = 'rgba(20,18,15,0.45)'; ctx.fillRect(0, 0, W, H);
    const x = W / 2 - w / 2, y = H / 2 - h / 2;
    roundRect(x, y, w, h, 18); ctx.fillStyle = PAL.paper; ctx.fill(); ctx.fillStyle = ctx.createPattern(grain, 'repeat'); ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = PAL.ink; ctx.stroke();
    return { x, y };
  }
  function closeX(x, y, s) {
    S.buttons.push({ id: 'close', x: x - s, y: y - s, w: s * 2, h: s * 2 });
    ctx.strokeStyle = PAL.ink; ctx.lineWidth = 3; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(x - s * 0.45, y - s * 0.45); ctx.lineTo(x + s * 0.45, y + s * 0.45); ctx.moveTo(x + s * 0.45, y - s * 0.45); ctx.lineTo(x - s * 0.45, y + s * 0.45); ctx.stroke();
  }

  function drawPanels(g, now) {
    if (!S.panel) return;
    const w = Math.min(W * 0.9, 420), bh = Math.max(46, Math.min(60, H * 0.075));
    if (S.panel === 'complete') {
      const h = Math.min(H * 0.9, 420), { x, y } = panelBox(w, h);
      text(tr('cleared'), W / 2, y + h * 0.15, Math.min(30, w * 0.075), PAL.ink);
      for (let i = 0; i < 3; i++) {
        const tt = (now - S.completeT - i * 0.18) / 0.25;
        if (tt < 0) continue;
        const sc = tt < 1 ? 1.6 - 0.6 * tt : 1, sx = W / 2 + (i - 1) * w * 0.2, sy = y + h * 0.36;
        ctx.save(); ctx.translate(sx, sy); ctx.scale(sc, sc); ctx.rotate(-0.15 + i * 0.12);
        const on = i < S.completeStars, rr = w * 0.07;
        roundRect(-rr, -rr, rr * 2, rr * 2, rr * 0.3); ctx.fillStyle = on ? PAL.seal : 'rgba(34,30,26,0.12)'; ctx.fill();
        if (on) { ctx.strokeStyle = PAL.paper; ctx.lineWidth = 2; ctx.strokeRect(-rr * 0.65, -rr * 0.65, rr * 1.3, rr * 1.3); symbol('wave', 0, 0, rr * 0.42, null, PAL.paper); }
        ctx.restore();
      }
      // postcard piece
      const idx = Math.floor((S.level - 1) / 10), k = ((S.level - 1) % 10) + 1, ps = h * 0.24;
      drawPostcard(idx, k, W / 2 - ps * 0.8, y + h * 0.48, ps * 1.6, ps);
      text(tr('postcard', { n: idx + 1 }) + ' · ' + tr('pieces', { k }), W / 2, y + h * 0.48 + ps + 14, 14, PAL.inkSoft, 'center', '400');
      const sline = '+' + S.completePts + '  ·  ' + tr('total', { n: totalScore().toLocaleString() });
      text(sline, W / 2, y + h * 0.48 + ps + 38, 17, PAL.ink, 'center', '700');
      if (S.completePerfect) text(tr('perfect'), W / 2, y + h * 0.48 + ps + 60, 14, PAL.seal, 'center', '700');
      textButton('next', tr('next'), W / 2, y + h - bh * 0.75, w * 0.6, bh, true);
    } else if (S.panel === 'postcardDone') {
      // full-screen reveal: pieces fall into place, then the pond-mind seal stamps down
      const t = now - S.completeT;
      ctx.fillStyle = 'rgba(14,20,18,0.82)'; ctx.fillRect(0, 0, W, H);
      const cw = Math.min(W * 0.86, (H * 0.42) / 0.62, 560), chh = cw * 0.62;
      const cx = W / 2 - cw / 2, cy = Math.max(H * 0.17, H * 0.44 - chh * 0.62);
      const ts = Math.min(34, W * 0.075);
      const hy = cy - ts * 1.6;
      ctx.globalAlpha = Math.min(1, t / 0.4); text(tr('postcardDone'), W / 2, hy, ts, PAL.cream); ctx.globalAlpha = 1;
      const scenes = tr('scenes');
      text(scenes[S.cardIdx % 6], W / 2, hy + ts * 0.95, Math.min(18, W * 0.045), PAL.paperDeep, 'center', '400');
      // white postcard border with a slight tilt that settles
      const tilt = t < 1.4 ? (1 - t / 1.4) * -0.06 : 0;
      ctx.save(); ctx.translate(W / 2, cy + chh / 2); ctx.rotate(tilt); ctx.translate(-W / 2, -(cy + chh / 2));
      roundRect(cx - 10, cy - 10, cw + 20, chh + 20, 10); ctx.fillStyle = PAL.cream; ctx.fill();
      drawPostcard(S.cardIdx, Math.min(10, Math.max(9, Math.floor(9 + t / 0.35))), cx, cy, cw, chh);
      ctx.restore();
      // rank seal
      const st = (t - 1.1) / 0.3;
      if (st > 0) {
        const sc = st < 1 ? 2.2 - 1.2 * st : 1, r = Math.min(cw * 0.13, 56);
        ctx.save(); ctx.translate(cx + cw - r * 0.6, cy + chh - r * 0.5); ctx.scale(sc, sc); ctx.rotate(-0.18);
        ctx.globalAlpha = Math.min(1, st * 1.5);
        ctx.beginPath(); ctx.arc(0, 0, r, 0, 7); ctx.fillStyle = PAL.seal; ctx.fill();
        ctx.lineWidth = 2; ctx.strokeStyle = PAL.cream; ctx.beginPath(); ctx.arc(0, 0, r * 0.82, 0, 7); ctx.stroke();
        for (let i = 0; i < 3; i++) { const on = i < Math.max(1, 3 - S.cardRank); symbol('wave', (i - 1) * r * 0.42, -r * 0.18, r * 0.16, null, on ? PAL.cream : 'rgba(246,238,219,0.35)'); }
        ctx.restore();
      }
      const iy = cy + chh + 34;
      if (t > 1.3) {
        ctx.globalAlpha = Math.min(1, (t - 1.3) / 0.4);
        text(tr('pondMind'), W / 2, iy, 15, PAL.paperDeep, 'center', '400');
        text(tr('ranks')[S.cardRank], W / 2, iy + 28, Math.min(30, W * 0.07), PAL.gold);
        text(tr('seals', { k: S.cardSeals, n: 30 }) + '   ·   ' + tr('total', { n: totalScore().toLocaleString() }), W / 2, iy + 60, 16, PAL.cream, 'center', '400');
        ctx.globalAlpha = 1;
      }
      textButton('next', tr('cont'), W / 2, Math.min(H - bh * 0.9, iy + 60 + bh * 1.3), Math.min(W * 0.6, 280), bh, true);
    } else if (S.panel === 'fail') {
      const h = Math.min(H * 0.9, 330), { x, y } = panelBox(w, h);
      wrapText(tr('outOfLotus'), W / 2, y + h * 0.2, w * 0.85, Math.min(24, w * 0.06), PAL.ink, 28);
      for (let i = 0; i < 3; i++) drawLotus(W / 2 + (i - 1) * 40, y + h * 0.4, 14, false);
      let yy = y + h * 0.62;
      if (S.rewardedSupported && !S.attemptAdUsed) { textButton('adLotus', tr('adLotus'), W / 2, yy, w * 0.82, bh, true); yy += bh * 1.25; }
      textButton('retry', tr('retry'), W / 2, yy, w * 0.6, bh, !(S.rewardedSupported && !S.attemptAdUsed));
    } else if (S.panel === 'hintAsk') {
      const h = Math.min(H * 0.9, 260), { x, y } = panelBox(w, h);
      closeX(x + w - 26, y + 26, 18);
      wrapText(tr('adHint'), W / 2, y + h * 0.32, w * 0.8, Math.min(22, w * 0.055), PAL.ink, 26);
      textButton('hintYes', tr('yes'), W / 2, y + h * 0.72, w * 0.62, bh, true);
    } else if (S.panel === 'album') {
      const h = Math.min(H * 0.92, 560), { x, y } = panelBox(Math.min(W * 0.94, 560), h);
      const ww = Math.min(W * 0.94, 560);
      closeX(x + ww - 26, y + 26, 18);
      text(tr('postcards'), W / 2, y + 34, 24, PAL.ink);
      const done = S.save.level - 1; // levels completed
      const cols = 2, rows = 3, cw = (ww - 60) / cols, ch = (h - 90) / rows;
      for (let i = 0; i < cols * rows; i++) {
        const cx = x + 30 + (i % cols) * cw, cy = y + 64 + Math.floor(i / cols) * ch;
        const k = Math.max(0, Math.min(10, done - i * 10));
        const pw = cw * 0.9, ph = Math.min(ch * 0.72, pw * 0.62);
        drawPostcard(i, k, cx + (cw - pw) / 2, cy, pw, ph);
        text(tr('postcard', { n: i + 1 }) + (k ? ' · ' + tr('pieces', { k }) : ' · ' + tr('locked')), cx + cw / 2, cy + ph + 14, 13, PAL.inkSoft, 'center', '400');
      }
    }
  }

  function drawPostcard(idx, pieces, x, y, w, h) {
    const sc = sceneCanvas(idx, 256);
    ctx.save(); roundRect(x, y, w, h, 6); ctx.fillStyle = PAL.paperDeep; ctx.fill(); ctx.clip();
    const tw = w / 5, th = h / 2;
    for (let i = 0; i < pieces; i++) {
      const tx = (i % 5) * tw, ty = Math.floor(i / 5) * th;
      ctx.drawImage(sc, (tx / w) * 256, (ty / h) * 256, (tw / w) * 256, (th / h) * 256, x + tx, y + ty, tw + 0.5, th + 0.5);
    }
    ctx.restore();
    ctx.lineWidth = 2; ctx.strokeStyle = PAL.ink; roundRect(x, y, w, h, 6); ctx.stroke();
  }

  // ---------- loop ----------
  let last = performance.now();
  function frame(t) {
    const dt = Math.min(0.05, (t - last) / 1000); last = t;
    if (!S.paused && !S.adOpen) S.time += dt;
    if (S.screen === 'play' && S.completeAt && S.time >= S.completeAt && S.cleared === S.total) { S.completeAt = 0; completeLevel(); }
    draw();
    requestAnimationFrame(frame);
  }

  // ---------- boot: Bridge first, then the game (SDK required steps) ----------
  async function boot() {
    resize(); window.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', () => { S.hidden = document.hidden; Audio.apply(); });
    requestAnimationFrame(frame);
    if (!window.bridge) { console.warn('Bridge not loaded'); }
    try { if (window.bridge) await bridge.initialize(); } catch (e) { console.warn('bridge init failed', e); }
    const B = window.bridge;
    const prog = p => { try { B && B.setGameLoadingProgress && B.setGameLoadingProgress(p); } catch (e) { /* ignore */ } };
    prog(10);
    if (B) {
      const lang = (B.platform.language || 'en').slice(0, 2).toLowerCase();
      if (window.KOI_I18N[lang]) { S.lang = lang; S.t = window.KOI_I18N[lang]; S.rtl = lang === 'ar'; }
      S.device = (B.device && B.device.type) || 'desktop';
      S.platformAudio = B.platform.isAudioEnabled !== false;
      S.rewardedSupported = !!B.advertisement.isRewardedSupported;
      S.interstitialSupported = !!B.advertisement.isInterstitialSupported;
      B.platform.on(B.EVENT_NAME.AUDIO_STATE_CHANGED, on => { S.platformAudio = on; Audio.apply(); });
      B.platform.on(B.EVENT_NAME.PAUSE_STATE_CHANGED, p => { S.paused = p; Audio.apply(); });
      B.advertisement.on(B.EVENT_NAME.INTERSTITIAL_STATE_CHANGED, st => {
        if (st === 'opened') { S.adOpen = true; Audio.apply(); }
        if (st === 'closed' || st === 'failed') { S.adOpen = false; Audio.apply(); if (afterAd) { const f = afterAd; afterAd = null; f(); } }
      });
      B.advertisement.on(B.EVENT_NAME.REWARDED_STATE_CHANGED, st => {
        if (st === 'opened') { S.adOpen = true; Audio.apply(); }
        if (st === 'rewarded') rewardedGranted = true;
        if (st === 'closed' || st === 'failed') { S.adOpen = false; Audio.apply(); onRewardedDone(); }
      });
    }
    prog(30);
    try { await document.fonts.load('700 20px KoiSerif'); } catch (e) { /* fallback font */ }
    prog(60);
    try {
      if (B && B.storage) {
        const data = await B.storage.get(['koi_save']);
        const raw = data && data[0];
        if (raw) { const v = typeof raw === 'string' ? JSON.parse(raw) : raw; Object.assign(S.save, v); S.save.tut = S.save.tut || {}; S.save.stars = S.save.stars || {}; }
      }
    } catch (e) { /* new player */ }
    prog(90);
    startLevel(Math.max(1, S.save.level | 0));
    prog(100);
    requestAnimationFrame(() => { try { B && B.platform.sendMessage('game_ready'); } catch (e) { /* ignore */ } });
  }

  // debug hooks for automated tests (no effect on players)
  window.__koi = {
    S, generateLevel, params, depthOf,
    goto(n) { startLevel(n); },
    validMoves() { return S.pieces.filter(p => p.alive && !p.anim).map(p => ({ id: p.id, dirs: validMoves(S.occ, S.board.N, S.board.gates, p) })).filter(x => x.dirs.length); },
    move(id, d) { const p = S.pieces.find(q => q.id === id); if (p) tryMove(p, d); },
    solveOne() { const v = this.validMoves()[0]; if (v) this.move(v.id, v.dirs[0]); return !!v; },
    setRewarded(on) { S.rewardedSupported = on; },
    audioLoaded() { return Audio.loaded(); }
  };

  boot();
})();

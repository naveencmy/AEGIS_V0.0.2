import React, { useEffect, useRef } from 'react';

/*
  AsciiSentinel — AEGIS Sovereign Defense Grid
  Inspired by Louis Studios' character-cell DPR-sharp 2D canvas technique, completely
  reimagined for AEGIS-NTRO (no aquatic life): a glowing ASCII triangular shield core
  mirroring the AEGIS emblem, sweeping perimeter radar beam, 4 patrolling autonomous
  audit sentinel nodes with fading tile wakes, drifting encrypted packet streams,
  pointer firewall deflection, and click-triggered SHA-256 verification pulse rings.
*/

const CORE_GLYPHS = ['A', 'E', 'G', 'I', 'S', '#', '%', 'X', '0', '1', '=', '+'];
const HI_GLYPHS = ['@', '8', '#', '$'];
const PACKET_GLYPHS = ['--', '::', '0x', '>>', '<<', '=='];
const HEX_GLYPHS = ['0', '1', 'a', 'f', '7', '9', 'c', 'e', '4', 'b'];

function hash(a, b, c) {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function parseColor(c) {
  const s = c.trim();
  if (s[0] === '#') {
    const h = s.length <= 5 ? s.slice(1, 4).split('').map(x => x + x).join('') : s.slice(1, 7);
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  const m = s.match(/[\d.]+/g);
  return m && m.length >= 3 ? [+m[0], +m[1], +m[2]] : [200, 210, 225];
}

const rgbStr = (r, g, b, a = 1) =>
  a >= 1 ? `rgb(${r | 0},${g | 0},${b | 0})` : `rgba(${r | 0},${g | 0},${b | 0},${a.toFixed(3)})`;

function tone(base, b, hi) {
  const out = [0, 0, 0];
  const e = 1 / Math.pow(Math.max(0.08, Math.min(b, 1.6)), 0.7);
  for (let i = 0; i < 3; i++) out[i] = Math.min(255, 255 * Math.min(b, 1.2) * Math.pow(Math.max(0.001, base[i] / 255), e));
  if (b > 1.25) {
    const m = Math.min(1, (b - 1.25) / 0.55);
    for (let i = 0; i < 3; i++) out[i] += (hi[i] - out[i]) * m;
  }
  return out;
}

// Signed distance to an inverted equilateral triangle (tip pointing DOWN, flat base on TOP — matches AEGIS logo)
function triSDF(px, py, size) {
  const k = Math.sqrt(3);
  let x = Math.abs(px) - size;
  let y = py + size / k;
  if (x + k * y > 0) {
    const nx = (x - k * y) / 2;
    const ny = (-k * x - y) / 2;
    x = nx; y = ny;
  }
  x -= Math.max(-2 * size, Math.min(0, x));
  return -Math.hypot(x, y) * Math.sign(y);
}

// Distance to segment (for inner Y-facet lines of the AEGIS emblem)
function segDist(px, py, ax, ay, bx, by) {
  const pax = px - ax, pay = py - ay;
  const bax = bx - ax, bay = by - ay;
  const h = Math.max(0, Math.min(1, (pax * bax + pay * bay) / (bax * bax + bay * bay)));
  return Math.hypot(pax - bax * h, pay - bay * h);
}

export function AsciiSentinel({
  background = '#101010',
  gridColor = 'rgba(255, 255, 255, 0.032)',
  shieldColor = '#7ea6cc',
  nodeColors = ['#d99b52', '#5ea1d8', '#4f6cf0', '#5ec99a'],
  highlight = '#f2f7fc',
  packetColor = '#7b8794',
  alertColor = '#e87966',
  wakeColor = '#8a96a6',
  pulseColor = '#dbeafe',
  cellWidth = 11,
  cellHeight = 14.5,
  speed = 1,
  fps = 24,
  font = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  interactive = true,
  paused = false,
  shieldScale = 1,
  intensity = 1,
  fullPage = false,
  showShield = true,
  ariaLabel = 'Interactive ASCII sovereign network defense shield and patrolling audit nodes',
  className = '',
  style,
}) {
  const rootRef = useRef(null);
  const canvasRef = useRef(null);
  const live = useRef({});
  live.current = {
    background, gridColor, shieldColor, nodeColors, highlight, packetColor,
    alertColor, wakeColor, pulseColor, cellWidth, cellHeight, speed, fps,
    font, interactive, paused, shieldScale, intensity, fullPage, showShield,
  };

  useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    if (!root || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let W = 0, H = 0, dpr = 1, cols = 0, rows = 0;
    const WAKE_N = 14;
    let wakeRing = [];
    let wakeTick = [];
    let owner = new Int8Array(0);
    let lastKey = -1;

    // Drifting ambient telemetry & '+' crosshair nodes
    const packets = Array.from({ length: 52 }, (_, i) => ({
      yFrac: 0.06 + hash(i, 1, 9) * 0.88,
      xFrac: hash(i, 2, 7),
      dir: i % 3 === 0 ? -1 : 1,
      spd: 0.025 + hash(i, 3, 5) * 0.055,
      alert: i % 10 === 0,
      plus: i % 3 === 1,
      glyph: PACKET_GLYPHS[i % PACKET_GLYPHS.length],
    }));

    const resize = () => {
      const r = root.getBoundingClientRect();
      W = Math.max(1, r.width);
      H = Math.max(1, r.height);
      dpr = Math.min(2.5, window.devicePixelRatio || 1);
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      canvas.style.width = `${W}px`;
      canvas.style.height = `${H}px`;
      const L = live.current;
      cols = Math.ceil(W / L.cellWidth) + 1;
      rows = Math.ceil(H / L.cellHeight) + 1;
      owner = new Int8Array(cols * rows);
      wakeRing = Array.from({ length: WAKE_N }, () => new Int8Array(cols * rows));
      wakeTick = new Array(WAKE_N).fill(-1e9);
      lastKey = -1;
    };

    const ptr = { x: -1e4, y: -1e4, in: false };
    const pulses = []; // click-triggered SHA-256 verification rings
    let clock = 0, last = null, raf = 0, drawnTick = -1;
    let visible = true, onScreen = true;
    const reduced = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;

    // Compute sentinel drone positions at time `t`
    const getSentinels = (t, cx, cy, rad) => {
      if (live.current.fullPage) {
        // Wide organic Lissajous roaming paths covering the entire viewport corner-to-corner
        return [
          { x: cx + Math.sin(t * 0.27) * W * 0.44, y: cy + Math.sin(t * 0.41 + 0.6) * H * 0.40 },
          { x: cx + Math.cos(t * 0.23 + 1.4) * W * 0.46, y: cy + Math.sin(t * 0.34 + 2.2) * H * 0.42 },
          { x: cx + Math.sin(t * 0.31 + 3.1) * W * 0.42, y: cy + Math.cos(t * 0.26 + 0.9) * H * 0.44 },
          { x: cx + Math.cos(t * 0.19 + 4.3) * W * 0.45, y: cy + Math.cos(t * 0.37 + 1.9) * H * 0.38 },
        ];
      }
      return [0, 1, 2, 3].map(i => {
        const orbitRx = rad * (1.55 + (i % 2) * 0.62);
        const orbitRy = rad * (0.98 + ((i + 1) % 2) * 0.34);
        const spd = (i % 2 === 0 ? 1 : -1) * (0.42 + i * 0.08);
        const ang = t * spd + i * (Math.PI / 2);
        return {
          x: cx + Math.cos(ang) * orbitRx,
          y: cy + Math.sin(ang) * orbitRy,
          vx: -Math.sin(ang) * spd,
          vy: Math.cos(ang) * spd,
        };
      });
    };

    const rasterSentinels = (t, own, cx, cy, rad, cw, ch) => {
      own.fill(-1);
      const sentinels = getSentinels(t, cx, cy, rad);
      sentinels.forEach((s, i) => {
        const sc = Math.floor(s.x / cw);
        const sr = Math.floor(s.y / ch);
        // Diamond-shaped autonomous patrol node (3-cell wingspan)
        const offsets = [
          [0, 0], [-1, 0], [1, 0], [0, -1], [0, 1],
          [-2, 0], [2, 0],
        ];
        for (const [dc, dr] of offsets) {
          const c = sc + dc, r = sr + dr;
          if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
          own[r * cols + c] = i;
        }
      });
    };

    const draw = time => {
      const L = live.current;
      const cw = L.cellWidth, ch = L.cellHeight;
      const tick = Math.floor(time * L.fps + 1e-6);
      const cx = W * 0.5;
      const cy = H * 0.5;
      const baseRad = Math.min(W, H) * 0.28 * L.shieldScale;
      const sweepAngle = time * 0.95;

      // Update sentinel wake ring
      if (tick !== lastKey) {
        const fresh = lastKey < 0 || tick < lastKey || tick - lastKey > WAKE_N ? WAKE_N : tick - lastKey;
        for (let j = fresh; j >= 1; j--) {
          const kk = tick - j;
          const slot = ((kk % WAKE_N) + WAKE_N) % WAKE_N;
          if (wakeTick[slot] === kk) continue;
          rasterSentinels(kk / L.fps, wakeRing[slot], cx, cy, baseRad, cw, ch);
          wakeTick[slot] = kk;
        }
        lastKey = tick;
      }
      rasterSentinels(time, owner, cx, cy, baseRad, cw, ch);

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = L.background;
      ctx.fillRect(0, 0, W, H);

      // Faint grid lines
      ctx.fillStyle = L.gridColor;
      const lw = 1 / dpr;
      for (let c = 0; c <= cols; c++) {
        ctx.fillRect(Math.round(c * cw * dpr) / dpr, 0, lw, H);
      }
      for (let r = 0; r <= rows; r++) {
        ctx.fillRect(0, Math.round(r * ch * dpr) / dpr, W, lw);
      }

      const shRGB = parseColor(L.shieldColor);
      const hiRGB = parseColor(L.highlight);
      const pkRGB = parseColor(L.packetColor);
      const alRGB = parseColor(L.alertColor);
      const wkRGB = parseColor(L.wakeColor);
      const plRGB = parseColor(L.pulseColor);
      const nodeRGBs = L.nodeColors.map(parseColor);

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      // 1. Drifting packet telemetry & radar-illuminated ambient hex cells
      ctx.font = `500 ${Math.round(ch * 0.58)}px ${L.font}`;
      for (let i = 0; i < packets.length; i++) {
        const p = packets[i];
        let x = ((p.xFrac + time * p.spd * p.dir) % 1 + 1) % 1 * W;
        let y = p.yFrac * H;
        if (L.interactive && ptr.in) {
          const dx = x - ptr.x, dy = y - ptr.y;
          const d = Math.hypot(dx, dy);
          if (d < 120 && d > 1) {
            const push = (1 - d / 120) * 58;
            x += (dx / d) * push;
            y += (dy / d) * push;
          }
        }
        const c = Math.floor(x / cw), r = Math.floor(y / ch);
        if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
        if (owner[r * cols + c] >= 0) continue;

        const dCenter = Math.hypot(x - cx, y - cy);
        const insidePerimeter = L.showShield && dCenter < baseRad * 2.15;
        const alphaBase = (p.plus ? 0.56 : p.alert && !insidePerimeter ? 0.62 : 0.34) * L.intensity;
        const flick = 0.72 + 0.28 * hash(i, tick >> 1, 11);
        const rgb = p.alert && !insidePerimeter ? alRGB : p.plus ? shRGB : pkRGB;
        ctx.fillStyle = rgbStr(rgb[0], rgb[1], rgb[2], alphaBase * flick);
        ctx.fillText(p.plus ? '+' : p.glyph[0], c * cw + cw / 2, r * ch + ch / 2);
      }

      // 2. Click-triggered SHA-256 verification pulse rings
      for (let i = pulses.length - 1; i >= 0; i--) {
        const P = pulses[i];
        const age = time - P.t;
        if (age > 1.8 || age < 0) { pulses.splice(i, 1); continue; }
        const pRad = age * Math.max(W, H) * 0.42;
        const fade = Math.max(0, 1 - age / 1.8);
        const c0 = Math.max(0, Math.floor((P.x - pRad - cw) / cw));
        const c1 = Math.min(cols - 1, Math.ceil((P.x + pRad + cw) / cw));
        const r0 = Math.max(0, Math.floor((P.y - pRad - ch) / ch));
        const r1 = Math.min(rows - 1, Math.ceil((P.y + pRad + ch) / ch));
        for (let r = r0; r <= r1; r++) {
          const qy = (r + 0.5) * ch;
          for (let c = c0; c <= c1; c++) {
            const qx = (c + 0.5) * cw;
            const d = Math.hypot(qx - P.x, qy - P.y);
            if (Math.abs(d - pRad) < cw * 1.45) {
              const g = HEX_GLYPHS[Math.floor(hash(c, r, tick) * HEX_GLYPHS.length)];
              ctx.fillStyle = rgbStr(plRGB[0], plRGB[1], plRGB[2], fade * 0.85 * L.intensity);
              ctx.fillRect(c * cw + 1, r * ch + 1.5, cw - 2, ch - 3);
              ctx.fillStyle = L.background;
              ctx.fillText(g, qx, qy + 0.5);
            }
          }
        }
      }

      // 3. Sentinel wakes (fading tiles then dots)
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const idx = r * cols + c;
          if (owner[idx] >= 0) continue;
          let age = 0, who = -1;
          for (let j = 1; j <= WAKE_N; j++) {
            const slot = (((tick - j) % WAKE_N) + WAKE_N) % WAKE_N;
            if (wakeTick[slot] !== tick - j) break;
            const o = wakeRing[slot][idx];
            if (o >= 0) { age = j; who = o; break; }
          }
          if (who < 0) continue;
          const x = c * cw, y = r * ch;
          if (age <= 2) {
            const nr = nodeRGBs[who % nodeRGBs.length];
            ctx.fillStyle = rgbStr(nr[0], nr[1], nr[2], 0.34 * (1 - (age - 1) / 2) * L.intensity);
            ctx.fillRect(x + 1, y + 1, cw - 1, ch - 1);
          } else {
            if (hash(c, r, tick) < 0.16) continue;
            const a = 0.52 * (1 - (age - 2) / (WAKE_N - 1)) * L.intensity;
            ctx.fillStyle = rgbStr(wkRGB[0], wkRGB[1], wkRGB[2], a);
            ctx.fillRect(x + cw / 2 - 1, y + ch / 2 - 1, 2, 2);
          }
        }
      }

      // 4. Radar rings + AEGIS triangular shield core (ASCII tiles) — optional so Command Center stays clean
      const outerRing = baseRad * 1.55;
      const innerRing = baseRad * 1.04;
      if (L.showShield) {
      const triSize = baseRad * 0.68;
      const breath = 1 + Math.sin(time * 1.4) * 0.03;
      const tSz = triSize * breath;

      ctx.font = `600 ${Math.round(ch * 0.64)}px ${L.font}`;
      const sc0 = Math.max(0, Math.floor((cx - outerRing - cw) / cw));
      const sc1 = Math.min(cols - 1, Math.ceil((cx + outerRing + cw) / cw));
      const sr0 = Math.max(0, Math.floor((cy - outerRing - ch) / ch));
      const sr1 = Math.min(rows - 1, Math.ceil((cy + outerRing + ch) / ch));

      for (let r = sr0; r <= sr1; r++) {
        const qy = (r + 0.5) * ch;
        for (let c = sc0; c <= sc1; c++) {
          const qx = (c + 0.5) * cw;
          const dx = qx - cx, dy = qy - cy;
          const dist = Math.hypot(dx, dy);
          const ang = Math.atan2(dy, dx);
          // Sweep beam angle delta
          let dAng = ((sweepAngle - ang) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
          const inBeam = dAng < 0.72;

          // AEGIS emblem inverted triangle SDF
          const sdTri = triSDF(dx, dy, tSz);
          const onOuterEdge = Math.abs(sdTri) < cw * 0.9;
          const insideTri = sdTri < 0;

          // Inner geometric Y-facets matching the uploaded AEGIS emblem (flat edge top, tip down)
          const topY = -tSz / Math.sqrt(3);
          const botY = tSz * 2 / Math.sqrt(3);
          const onFacet = insideTri && (
            segDist(dx, dy, 0, topY, 0, botY) < cw * 0.48 ||
            segDist(dx, dy, -tSz * 0.9, topY * 0.92, 0, 0) < cw * 0.5 ||
            segDist(dx, dy, tSz * 0.9, topY * 0.92, 0, 0) < cw * 0.5
          );

          // Concentric dashed radar rings
          const onRing =
            (Math.abs(dist - innerRing) < cw * 0.48 && hash(c, r, 3) > 0.32) ||
            (Math.abs(dist - outerRing) < cw * 0.48 && hash(c, r, 5) > 0.45);

          if (onOuterEdge || onFacet || insideTri) {
            const q = hash(c * 5, r * 3, tick >> 1);
            let b = onOuterEdge ? 0.98 + q * 0.32 : onFacet ? 1.15 + q * 0.3 : 0.24 + q * 0.26;
            if (inBeam) b += 0.28 * (1 - dAng / 0.72);
            if (L.interactive && ptr.in) {
              const pd = Math.hypot(qx - ptr.x, qy - ptr.y);
              if (pd < 110) b += (1 - pd / 110) * 0.55;
            }
            const isHi = (onOuterEdge || onFacet) && hash(c, r, tick >> 1) < 0.18;
            if (isHi) b = 1.48;
            b *= L.intensity;

            const rim = tone(shRGB, b, hiRGB);
            const face = tone(shRGB, b * 0.86, hiRGB);
            const tileAlpha = onOuterEdge || onFacet ? Math.min(0.95, 0.72 * L.intensity) : Math.min(0.45, 0.28 * L.intensity);
            ctx.fillStyle = rgbStr(rim[0], rim[1], rim[2], tileAlpha);
            ctx.fillRect(c * cw + 0.5, r * ch + 1, cw - 1, ch - 2);
            ctx.fillStyle = rgbStr(face[0], face[1], face[2], tileAlpha * 0.92);
            ctx.fillRect(c * cw + 1.5, r * ch + 2, cw - 3, ch - 4);

            const gs = hash(c * 13, r * 7, (tick / 3) | 0);
            const ch0 = isHi
              ? HI_GLYPHS[Math.floor(gs * HI_GLYPHS.length)]
              : CORE_GLYPHS[Math.floor(gs * CORE_GLYPHS.length)];
            const ink = b > 0.7 ? tone(shRGB, 0.22, hiRGB) : tone(shRGB, 1.35, hiRGB);
            ctx.fillStyle = rgbStr(ink[0], ink[1], ink[2], onOuterEdge || onFacet ? 0.92 : 0.65 * L.intensity);
            ctx.fillText(ch0, qx, qy + 0.5);
          } else if (onRing) {
            const a = (inBeam ? 0.52 : 0.16) * L.intensity;
            ctx.fillStyle = rgbStr(shRGB[0], shRGB[1], shRGB[2], a);
            ctx.fillText(inBeam ? '+' : '·', qx, qy + 0.5);
          } else if (inBeam && dist < outerRing && dist > innerRing * 0.85 && hash(c, r, tick >> 2) > 0.92) {
            const a = 0.2 * (1 - dAng / 0.72) * L.intensity;
            ctx.fillStyle = rgbStr(shRGB[0], shRGB[1], shRGB[2], a);
            ctx.fillText(':', qx, qy + 0.5);
          }
        }
      }
      }

      // 5. Patrolling autonomous audit sentinel nodes (glowing character tiles)
      ctx.font = `600 ${Math.round(ch * 0.68)}px ${L.font}`;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const f = owner[r * cols + c];
          if (f < 0) continue;
          const base = nodeRGBs[f % nodeRGBs.length];
          const q = hash(c * 3 + f, r, tick >> 1);
          const b = (0.78 + q * 0.58) * L.intensity;
          const isHi = hash(c, r, tick >> 1) < 0.22;
          const rim = tone(base, isHi ? 1.5 : b, hiRGB);
          const face = tone(base, (isHi ? 1.35 : b) * 0.88, hiRGB);
          const x = c * cw, y = r * ch;
          ctx.fillStyle = rgbStr(rim[0], rim[1], rim[2], Math.min(1, 0.92 * L.intensity));
          ctx.fillRect(x + 0.5, y + 1, cw - 1, ch - 2);
          ctx.fillStyle = rgbStr(face[0], face[1], face[2], Math.min(1, 0.9 * L.intensity));
          ctx.fillRect(x + 1.5, y + 2, cw - 3, ch - 4);
          const ink = tone(base, 0.22, hiRGB);
          ctx.fillStyle = rgbStr(ink[0], ink[1], ink[2]);
          const ch0 = isHi ? '@' : ['X', 'A', 'S', '%', '8', '0', '1'][Math.floor(hash(c, r, tick >> 2) * 7)];
          ctx.fillText(ch0, x + cw / 2, y + ch / 2 + 0.5);
        }
      }
    };

    const schedule = () => {
      if (raf || !visible || !onScreen || (reduced && reduced.matches)) return;
      raf = requestAnimationFrame(frame);
    };

    const frame = now => {
      raf = 0;
      const L = live.current;
      if (last === null) last = now;
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      if (!L.paused) clock += dt * L.speed;
      const tick = Math.floor(clock * L.fps + 1e-6);
      if (tick !== drawnTick || ptr.in || pulses.length) {
        drawnTick = tick;
        draw(clock);
      }
      schedule();
    };

    resize();
    if (reduced && reduced.matches) {
      clock = 2.0;
      draw(clock);
    } else {
      draw(clock);
      schedule();
    }

    const ro = new ResizeObserver(() => { resize(); drawnTick = -1; draw(clock); });
    ro.observe(root);
    const io = new IntersectionObserver(e => {
      onScreen = e[0] ? e[0].isIntersecting : true;
      last = null;
      schedule();
    });
    io.observe(root);
    const onVis = () => { visible = document.visibilityState !== 'hidden'; last = null; schedule(); };
    document.addEventListener('visibilitychange', onVis);

    const local = e => {
      const r = root.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const onMove = e => {
      const p = local(e);
      ptr.x = p.x; ptr.y = p.y; ptr.in = true;
    };
    const onLeave = () => { ptr.in = false; };
    const onDown = e => {
      if (!live.current.interactive) return;
      const p = local(e);
      pulses.push({ x: p.x, y: p.y, t: clock });
      if (pulses.length > 4) pulses.shift();
      if (reduced && reduced.matches) draw(clock);
    };
    const eventTarget = live.current.fullPage ? window : root;
    eventTarget.addEventListener('pointermove', onMove, { passive: true });
    eventTarget.addEventListener('pointerleave', onLeave);
    eventTarget.addEventListener('pointerdown', onDown);

    return () => {
      if (raf) cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      document.removeEventListener('visibilitychange', onVis);
      eventTarget.removeEventListener('pointermove', onMove);
      eventTarget.removeEventListener('pointerleave', onLeave);
      eventTarget.removeEventListener('pointerdown', onDown);
    };
  }, []);

  return (
    <div
      ref={rootRef}
      className={className}
      role="img"
      aria-label={ariaLabel}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        overflow: 'hidden',
        background,
        touchAction: 'pan-y',
        ...style,
      }}
    >
      <canvas ref={canvasRef} style={{ position: 'absolute', inset: 0, display: 'block' }} />
    </div>
  );
}

export default AsciiSentinel;

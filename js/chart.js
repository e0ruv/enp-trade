/* =========================================================
   enp trade · 캔버스 차트
   캔들 + EMA20/50/200 + 볼린저 밴드 + 참고 진입/손절/목표선
   하단 RSI · 거래량 스트립, 크로스헤어 툴팁
   ========================================================= */
(function (global) {
  'use strict';

  const C = {
    up: '#10b981',
    upDim: 'rgba(16,185,129,.55)',
    down: '#f43f5e',
    downDim: 'rgba(244,63,94,.55)',
    grid: 'rgba(255,255,255,.045)',
    gridStrong: 'rgba(255,255,255,.085)',
    text: '#5f6b7d',
    textBright: '#cbd5e1',
    ema20: '#60a5fa',
    ema50: '#f59e0b',
    ema200: '#a78bfa',
    bb: 'rgba(56,189,248,.55)',
    bbFill: 'rgba(56,189,248,.055)',
    rsi: '#c4b5fd',
    entry: 'rgba(226,232,240,.85)',
    sl: 'rgba(244,63,94,.9)',
    tp: 'rgba(16,185,129,.9)',
    cross: 'rgba(203,213,225,.45)'
  };

  const S = {
    canvas: null, ctx: null, wrap: null, tip: null,
    candles: [], series: null, analysis: null,
    hover: -1, W: 0, H: 0, dpr: 1, tf: '15m',
    priceFmt: null
  };
  const PAD = { l: 6, r: 58, t: 8, b: 8 };
  const PANEL = { rsi: 52, vol: 32, gap: 8, timeAxis: 16 };

  function init(canvas, wrap, tip) {
    S.canvas = canvas;
    S.wrap = wrap;
    S.tip = tip;
    S.ctx = canvas.getContext('2d');

    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerdown', onMove);
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('pointercancel', onLeave);
    // 터치에서는 pointerleave가 바로 따라오므로 잠시 유지 후 직접 닫는다
    canvas.addEventListener('touchend', () => setTimeout(() => { if (S.hover >= 0) { S.hover = -1; hideTip(); draw(); } }, 2600));
  }

  function setData(candles, series, analysis, tf, priceFmt) {
    S.candles = candles || [];
    S.series = series;
    S.analysis = analysis;
    S.tf = tf || S.tf;
    S.priceFmt = priceFmt || S.priceFmt;
    S.hover = -1;
    hideTip();
    resize();
  }

  function resize() {
    if (!S.canvas) return;
    const rect = S.wrap.getBoundingClientRect();
    const w = Math.max(220, Math.round(rect.width));
    const h = Math.max(200, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    if (S.W === w && S.H === h && S.dpr === dpr) { draw(); return; }
    S.W = w; S.H = h; S.dpr = dpr;
    S.canvas.width = Math.round(w * dpr);
    S.canvas.height = Math.round(h * dpr);
    S.canvas.style.width = w + 'px';
    S.canvas.style.height = h + 'px';
    S.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw();
  }

  function fmtPrice(v) {
    if (v == null || !isFinite(v)) return '—';
    if (S.priceFmt) return S.priceFmt(v);
    return v.toFixed(2);
  }
  function fmtCompact(v) {
    if (v == null || !isFinite(v)) return '—';
    const abs = Math.abs(v);
    if (abs >= 1e9) return (v / 1e9).toFixed(2) + 'B';
    if (abs >= 1e6) return (v / 1e6).toFixed(2) + 'M';
    if (abs >= 1e3) return (v / 1e3).toFixed(1) + 'K';
    return v.toFixed(2);
  }
  function fmtTime(t) {
    const d = new Date(t);
    const p = (n) => String(n).padStart(2, '0');
    if (S.tf === '1d' || S.tf === '4h') return `${p(d.getMonth() + 1)}.${p(d.getDate())}`;
    return `${p(d.getHours())}:${p(d.getMinutes())}`;
  }
  function fmtFull(t) {
    const d = new Date(t);
    const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  function layout() {
    const plotW = S.W - PAD.l - PAD.r;
    const volBottom = S.H - PAD.b;
    const volTop = volBottom - PANEL.vol;
    const rsiTop = volTop - PANEL.gap - PANEL.rsi;
    const panelTop = rsiTop;
    const priceBottom = panelTop - PANEL.timeAxis;
    const priceTop = PAD.t;
    const priceH = Math.max(80, priceBottom - priceTop);
    return { plotW, priceTop, priceBottom, priceH, panelTop, volTop, timeY: priceBottom + 4 };
  }

  function draw() {
    const ctx = S.ctx;
    if (!ctx || !S.W) return;
    ctx.clearRect(0, 0, S.W, S.H);
    if (!S.candles.length || !S.series) return;

    const L = layout();
    const total = S.candles.length;
    const cw0 = 5.4;
    const n = Math.max(28, Math.min(total, Math.floor(L.plotW / cw0)));
    const start = total - n;
    const cw = L.plotW / n;

    // ----- visible range -----
    let min = Infinity, max = -Infinity;
    for (let i = start; i < total; i++) {
      const c = S.candles[i];
      if (c.l < min) min = c.l;
      if (c.h > max) max = c.h;
    }
    const bbU = S.series.bb.upper, bbL = S.series.bb.lower;
    for (let i = start; i < total; i++) {
      if (bbU[i] != null && bbU[i] > max) max = bbU[i];
      if (bbL[i] != null && bbL[i] < min) min = bbL[i];
    }
    const a = S.analysis;
    if (a && a.scenario) {
      // 진입/손절/목표는 범위가 과도하게 늘지 않도록 8% 이내만 스케일 반영
      const span0 = max - min || max * 0.01;
      [a.scenario.entryAlt, a.scenario.sl, a.scenario.tp1].forEach(v => {
        if (v == null) return;
        if (Math.abs(v - ((max + min) / 2)) < span0 * 1.15) {
          if (v > max) max = v;
          if (v < min) min = v;
        }
      });
    }
    const padPct = (max - min) * 0.08 || max * 0.002;
    min -= padPct; max += padPct;
    S.lastLayout = { n, start, cw, min, max, W: S.W, H: S.H };

    const yOf = (p) => L.priceTop + ((max - p) / (max - min)) * L.priceH;
    const xOf = (i) => PAD.l + (i - start + 0.5) * cw;

    // ----- y grid + labels -----
    const rows = 5;
    ctx.font = '10px "SF Pro Text", -apple-system, system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    for (let k = 0; k <= rows; k++) {
      const p = min + ((max - min) * k) / rows;
      const y = Math.round(yOf(p)) + 0.5;
      ctx.strokeStyle = C.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(PAD.l, y);
      ctx.lineTo(S.W - PAD.r, y);
      ctx.stroke();
      ctx.fillStyle = C.text;
      ctx.fillText(fmtPrice(p), S.W - PAD.r + 6, y);
    }

    // ----- 볼린저 밴드 -----
    ctx.save();
    ctx.beginPath();
    let started = false;
    for (let i = start; i < total; i++) {
      const v = bbU[i];
      if (v == null) continue;
      const x = xOf(i), y = yOf(v);
      if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
    }
    for (let i = total - 1; i >= start; i--) {
      const v = bbL[i];
      if (v == null) continue;
      ctx.lineTo(xOf(i), yOf(v));
    }
    ctx.closePath();
    ctx.fillStyle = C.bbFill;
    ctx.fill();
    ctx.restore();

    // 밴드 상/하단 라인
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(56,189,248,.34)';
    ctx.setLineDash([2, 3]);
    [bbU, bbL].forEach(arr => {
      ctx.beginPath();
      let st = false;
      for (let i = start; i < total; i++) {
        if (arr[i] == null) continue;
        const x = xOf(i), y = yOf(arr[i]);
        if (!st) { ctx.moveTo(x, y); st = true; } else ctx.lineTo(x, y);
      }
      ctx.stroke();
    });
    ctx.setLineDash([]);

    // ----- 캔들 -----
    const bodyW = Math.max(1.2, Math.min(cw * 0.62, 9));
    for (let i = start; i < total; i++) {
      const c = S.candles[i];
      const up = c.c >= c.o;
      const col = up ? C.up : C.down;
      const x = xOf(i);
      const yH = yOf(c.h), yL = yOf(c.l);
      const yO = yOf(c.o), yC = yOf(c.c);
      const isLast = i === total - 1 && a && a.forming;

      ctx.strokeStyle = up ? C.upDim : C.downDim;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(x) + 0.5, yH);
      ctx.lineTo(Math.round(x) + 0.5, yL);
      ctx.stroke();

      const top = Math.min(yO, yC);
      const bh = Math.max(1, Math.abs(yC - yO));
      ctx.fillStyle = col;
      ctx.globalAlpha = isLast ? 0.72 : 1;
      ctx.fillRect(x - bodyW / 2, top, bodyW, bh);
      ctx.globalAlpha = 1;
    }

    // ----- EMA -----
    const emaDefs = [
      { arr: S.series.ema20, color: C.ema20, w: 1.3 },
      { arr: S.series.ema50, color: C.ema50, w: 1.3 },
      { arr: S.series.ema200, color: C.ema200, w: 1.4 }
    ];
    emaDefs.forEach(d => {
      ctx.beginPath();
      let st = false;
      for (let i = start; i < total; i++) {
        const v = d.arr[i];
        if (v == null) continue;
        const x = xOf(i), y = yOf(v);
        if (!st) { ctx.moveTo(x, y); st = true; } else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = d.color;
      ctx.lineWidth = d.w;
      ctx.globalAlpha = 0.9;
      ctx.stroke();
      ctx.globalAlpha = 1;
    });

    // ----- 현재가 라인 -----
    if (a) {
      const y = yOf(a.price);
      if (y > L.priceTop && y < L.priceBottom) {
        ctx.strokeStyle = 'rgba(226,232,240,.28)';
        ctx.setLineDash([1, 2]);
        ctx.beginPath();
        ctx.moveTo(PAD.l, y);
        ctx.lineTo(S.W - PAD.r, y);
        ctx.stroke();
        ctx.setLineDash([]);
        // price tag
        const label = fmtPrice(a.price);
        ctx.font = '600 10px "SF Pro Text", -apple-system, system-ui, sans-serif';
        const tw = ctx.measureText(label).width;
        ctx.fillStyle = 'rgba(226,232,240,.92)';
        roundRect(ctx, S.W - PAD.r + 2, y - 7.5, tw + 8, 15, 4);
        ctx.fill();
        ctx.fillStyle = '#0b1018';
        ctx.textAlign = 'left';
        ctx.fillText(label, S.W - PAD.r + 6, y + 0.5);
      }
    }

    // ----- 시나리오 라인 -----
    if (a && a.scenario) {
      const sc = a.scenario;
      const lines = [];
      if (sc.mode === 'long' || sc.mode === 'short') {
        lines.push({ v: sc.entryAlt, color: 'rgba(147,197,253,.75)', label: '눌림', dash: [3, 4] });
        lines.push({ v: sc.sl, color: C.sl, label: 'SL', dash: [5, 4] });
        lines.push({ v: sc.tp1, color: C.tp, label: 'TP1', dash: [5, 4] });
        if (sc.tp2) lines.push({ v: sc.tp2, color: 'rgba(16,185,129,.55)', label: 'TP2', dash: [2, 5] });
      } else {
        lines.push({ v: sc.upTrig, color: 'rgba(147,197,253,.8)', label: '▲돌파', dash: [4, 4] });
        lines.push({ v: sc.downTrig, color: 'rgba(253,164,175,.8)', label: '▼이탈', dash: [4, 4] });
      }
      ctx.font = '700 9px "SF Pro Text", -apple-system, system-ui, sans-serif';
      ctx.textBaseline = 'middle';
      lines.forEach(l => {
        if (l.v == null) return;
        const rawY = yOf(l.v);
        const clamped = Math.max(L.priceTop + 2, Math.min(L.priceBottom - 2, rawY));
        const outOfView = Math.abs(rawY - clamped) > 0.5;
        ctx.strokeStyle = l.color;
        ctx.lineWidth = 1;
        ctx.setLineDash(l.dash);
        ctx.beginPath();
        ctx.moveTo(PAD.l, clamped);
        ctx.lineTo(S.W - PAD.r, clamped);
        ctx.stroke();
        ctx.setLineDash([]);
        const txt = l.label;
        const tw = ctx.measureText(txt).width;
        const bx = S.W - PAD.r - tw - 12;
        ctx.fillStyle = 'rgba(10,15,23,.82)';
        roundRect(ctx, bx, clamped - 6.5, tw + 9, 13, 3);
        ctx.fill();
        ctx.fillStyle = l.color;
        ctx.textAlign = 'left';
        ctx.fillText(txt, bx + 4.5, clamped + 0.5);
        if (outOfView) {
          ctx.fillStyle = l.color;
          ctx.beginPath();
          const cy = rawY < clamped ? clamped - 1 : clamped + 1;
          ctx.moveTo(S.W - PAD.r - 2, cy);
          ctx.lineTo(S.W - PAD.r - 7, cy - 3);
          ctx.lineTo(S.W - PAD.r - 7, cy + 3);
          ctx.closePath();
          ctx.fill();
        }
      });
    }

    // ----- 시간축 -----
    const ticks = 4;
    ctx.fillStyle = C.text;
    ctx.font = '9.5px "SF Pro Text", -apple-system, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let k = 0; k <= ticks; k++) {
      const idx = Math.round(start + ((n - 1) * k) / ticks);
      if (idx < 0 || idx >= total) continue;
      const x = xOf(idx);
      if (x < PAD.l + 14 || x > S.W - PAD.r - 14) continue;
      ctx.fillText(fmtTime(S.candles[idx].t), x, L.timeY);
    }

    // ================= 하단 패널 =================
    drawRsi(L.panelTop, L.plotW, cw, start, n);
    drawVolume(L.volTop, L.plotW, cw, start, n);
    drawPanelLabels(L);

    // ----- 크로스헤어 -----
    if (S.hover >= start && S.hover < total) drawCrosshair(L, xOf(S.hover), yOf, start, n, cw);
  }

  function drawPanelLabels(L) {
    const ctx = S.ctx;
    ctx.font = '8.5px "SF Pro Text", -apple-system, system-ui, sans-serif';
    ctx.fillStyle = 'rgba(95,107,125,.85)';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('RSI 14', PAD.l + 3, L.panelTop + 2);
    ctx.fillText('VOL', PAD.l + 3, L.volTop + 1);
  }

  function drawRsi(top, plotW, cw, start, n) {
    const ctx = S.ctx;
    const h = PANEL.rsi;
    const arr = S.series.rsi14;
    const y = (v) => top + h - (v / 100) * h;

    ctx.fillStyle = 'rgba(255,255,255,.018)';
    ctx.fillRect(PAD.l, top, plotW, h);

    // 30/70 존
    ctx.fillStyle = 'rgba(244,63,94,.05)';
    ctx.fillRect(PAD.l, y(100), plotW, y(70) - y(100));
    ctx.fillStyle = 'rgba(16,185,129,.05)';
    ctx.fillRect(PAD.l, y(30), plotW, y(0) - y(30));

    ctx.strokeStyle = 'rgba(255,255,255,.08)';
    ctx.setLineDash([2, 3]);
    [30, 70].forEach(lv => {
      ctx.beginPath();
      ctx.moveTo(PAD.l, y(lv));
      ctx.lineTo(PAD.l + plotW, y(lv));
      ctx.stroke();
    });
    ctx.setLineDash([]);
    // 50
    ctx.strokeStyle = 'rgba(255,255,255,.045)';
    ctx.beginPath();
    ctx.moveTo(PAD.l, y(50));
    ctx.lineTo(PAD.l + plotW, y(50));
    ctx.stroke();

    ctx.beginPath();
    let st = false;
    for (let i = start; i < start + n; i++) {
      const v = arr[i];
      if (v == null) continue;
      const x = PAD.l + (i - start + 0.5) * cw;
      if (!st) { ctx.moveTo(x, y(v)); st = true; } else ctx.lineTo(x, y(v));
    }
    ctx.strokeStyle = C.rsi;
    ctx.lineWidth = 1.2;
    ctx.globalAlpha = 0.9;
    ctx.stroke();
    ctx.globalAlpha = 1;

    // 마지막 값 라벨
    const lv = arr[start + n - 1];
    if (lv != null) {
      ctx.font = '700 9px "SF Pro Text", -apple-system, system-ui, sans-serif';
      ctx.fillStyle = lv >= 70 ? C.down : lv <= 30 ? C.up : '#c4b5fd';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(lv.toFixed(1), PAD.l + plotW + 6, y(lv));
    }
  }

  function drawVolume(top, plotW, cw, start, n) {
    const ctx = S.ctx;
    const h = PANEL.vol;
    ctx.fillStyle = 'rgba(255,255,255,.014)';
    ctx.fillRect(PAD.l, top, plotW, h);
    let vmax = 0;
    for (let i = start; i < start + n; i++) if (S.candles[i] && S.candles[i].v > vmax) vmax = S.candles[i].v;
    if (!vmax) return;
    const bodyW = Math.max(1.2, Math.min(cw * 0.62, 9));
    for (let i = start; i < start + n; i++) {
      const c = S.candles[i];
      if (!c) continue;
      const x = PAD.l + (i - start + 0.5) * cw;
      const bh = Math.max(0.6, (c.v / vmax) * (h - 4));
      ctx.fillStyle = c.c >= c.o ? 'rgba(16,185,129,.45)' : 'rgba(244,63,94,.42)';
      ctx.fillRect(x - bodyW / 2, top + h - bh, bodyW, bh);
    }
    // 20봉 평균
    const volSma = [];
    for (let i = start; i < start + n; i++) {
      let s = 0, k = 0;
      for (let j = i - 19; j <= i; j++) { if (S.candles[j]) { s += S.candles[j].v; k++; } }
      volSma.push(k ? s / k : null);
    }
    ctx.beginPath();
    let st = false;
    volSma.forEach((v, k) => {
      if (v == null) return;
      const x = PAD.l + (k + 0.5) * cw;
      const yy = top + h - (v / vmax) * (h - 4);
      if (!st) { ctx.moveTo(x, yy); st = true; } else ctx.lineTo(x, yy);
    });
    ctx.strokeStyle = 'rgba(245,158,11,.6)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  function drawCrosshair(L, x, yOf, start, n, cw) {
    const ctx = S.ctx;
    const c = S.candles[S.hover];
    if (!c) return;
    ctx.save();
    ctx.strokeStyle = C.cross;
    ctx.setLineDash([3, 3]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(Math.round(x) + 0.5, L.priceTop);
    ctx.lineTo(Math.round(x) + 0.5, S.H - PAD.b);
    ctx.stroke();
    ctx.setLineDash([]);
    // 종가 기준 수평선
    const y = yOf(c.c);
    if (y > L.priceTop && y < L.priceBottom) {
      ctx.strokeStyle = 'rgba(203,213,225,.35)';
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(PAD.l, y);
      ctx.lineTo(S.W - PAD.r, y);
      ctx.stroke();
      ctx.setLineDash([]);
      const label = fmtPrice(c.c);
      ctx.font = '600 10px "SF Pro Text", -apple-system, system-ui, sans-serif';
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = 'rgba(30,41,59,.95)';
      roundRect(ctx, S.W - PAD.r + 2, y - 7.5, tw + 8, 15, 4);
      ctx.fill();
      ctx.fillStyle = C.textBright;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, S.W - PAD.r + 6, y + 0.5);
    }
    ctx.restore();
    showTip(c, x);
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  /* ---------- 툴팁 ---------- */
  function showTip(c, x) {
    const tip = S.tip;
    if (!tip) return;
    const i = S.hover;
    const s = S.series;
    const prev = i > 0 ? S.candles[i - 1].c : c.o;
    const chg = prev ? ((c.c - prev) / prev) * 100 : 0;
    const up = c.c >= c.o;
    const e20 = s.ema20[i], e50 = s.ema50[i], e200 = s.ema200[i];
    const r = s.rsi14[i], mh = s.macd.histogram[i];
    const vr = (() => {
      let sum = 0, k = 0;
      for (let j = i - 20; j < i; j++) { if (S.candles[j]) { sum += S.candles[j].v; k++; } }
      return k && sum > 0 ? c.v / (sum / k) : null;
    })();

    tip.innerHTML =
      `<div class="tip-time">${fmtFull(c.t)} · ${S.tf}</div>` +
      `<div class="tip-row"><span>시가</span><b>${fmtPrice(c.o)}</b></div>` +
      `<div class="tip-row"><span>고가</span><b>${fmtPrice(c.h)}</b></div>` +
      `<div class="tip-row"><span>저가</span><b>${fmtPrice(c.l)}</b></div>` +
      `<div class="tip-row"><span>종가</span><b style="color:${up ? '#6ee7b7' : '#fda4af'}">${fmtPrice(c.c)}</b></div>` +
      `<div class="tip-row"><span>변동</span><b style="color:${chg >= 0 ? '#6ee7b7' : '#fda4af'}">${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%</b></div>` +
      `<div class="tip-row"><span>거래량</span><b>${fmtCompact(c.v)}${vr ? ` (${vr.toFixed(2)}×)` : ''}</b></div>` +
      `<div class="tip-sep"></div>` +
      `<div class="tip-row"><span>EMA20</span><b style="color:#60a5fa">${fmtPrice(e20)}</b></div>` +
      `<div class="tip-row"><span>EMA50</span><b style="color:#f59e0b">${fmtPrice(e50)}</b></div>` +
      `<div class="tip-row"><span>EMA200</span><b style="color:#a78bfa">${fmtPrice(e200)}</b></div>` +
      `<div class="tip-row"><span>RSI14</span><b>${r != null ? r.toFixed(1) : '—'}</b></div>` +
      `<div class="tip-row"><span>MACD hist</span><b style="color:${mh >= 0 ? '#6ee7b7' : '#fda4af'}">${mh != null ? mh.toPrecision(3) : '—'}</b></div>`;

    tip.hidden = false;
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let left = x + 14;
    if (left + tw > S.W - 6) left = x - tw - 14;
    left = Math.max(6, left);
    let top = 8;
    if (top + th > S.H - 6) top = Math.max(6, S.H - th - 6);
    tip.style.left = left + 'px';
    tip.style.top = top + 'px';
  }
  function hideTip() { if (S.tip) S.tip.hidden = true; }

  function onMove(e) {
    if (!S.candles.length) return;
    const rect = S.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const L = layout();
    if (x < PAD.l || x > S.W - PAD.r) { if (S.hover >= 0) { S.hover = -1; hideTip(); draw(); } return; }
    const total = S.candles.length;
    const n = Math.max(28, Math.min(total, Math.floor(L.plotW / 5.4)));
    const start = total - n;
    const cw = L.plotW / n;
    let idx = Math.floor((x - PAD.l) / cw) + start;
    idx = Math.max(start, Math.min(total - 1, idx));
    if (idx !== S.hover) { S.hover = idx; draw(); }
    else { showTip(S.candles[idx], x); }
  }
  function onLeave(e) {
    if (e && e.pointerType === 'touch') return;
    if (S.hover !== -1) { S.hover = -1; hideTip(); draw(); }
  }

  global.Chart = { init, setData, resize, draw, debug: () => S.lastLayout, get hover() { return S.hover; } };
})(window);

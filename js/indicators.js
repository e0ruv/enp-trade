/* =========================================================
   enp trade · 지표 엔진
   의존성 없음 · 모든 계산은 배열 기반, index 정렬 보장
   candle = { t, o, h, l, c, v, closeTime }
   ========================================================= */
(function (global) {
  'use strict';

  /* ---------- 기본 유틸 ---------- */
  function lastValid(arr) {
    for (let i = arr.length - 1; i >= 0; i--) if (arr[i] != null && isFinite(arr[i])) return arr[i];
    return null;
  }
  function at(arr, i) {
    if (i < 0 || i >= arr.length) return null;
    const v = arr[i];
    return v != null && isFinite(v) ? v : null;
  }

  /* ---------- 이동평균 ---------- */
  function sma(values, period, idx) {
    const end = idx == null ? values.length : idx;
    if (end < period) return null;
    let s = 0;
    for (let i = end - period; i < end; i++) s += values[i];
    return s / period;
  }

  function emaSeries(values, period) {
    const out = new Array(values.length).fill(null);
    if (values.length < period) return out;
    let sum = 0;
    for (let i = 0; i < period; i++) sum += values[i];
    let prev = sum / period;
    out[period - 1] = prev;
    const k = 2 / (period + 1);
    for (let i = period; i < values.length; i++) {
      prev = values[i] * k + prev * (1 - k);
      out[i] = prev;
    }
    return out;
  }

  /* ---------- RSI (Wilder) ---------- */
  function rsiSeries(closes, period) {
    period = period || 14;
    const out = new Array(closes.length).fill(null);
    if (closes.length <= period) return out;
    let gain = 0, loss = 0;
    for (let i = 1; i <= period; i++) {
      const d = closes[i] - closes[i - 1];
      if (d >= 0) gain += d; else loss -= d;
    }
    let ag = gain / period, al = loss / period;
    out[period] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
    for (let i = period + 1; i < closes.length; i++) {
      const d = closes[i] - closes[i - 1];
      ag = (ag * (period - 1) + (d > 0 ? d : 0)) / period;
      al = (al * (period - 1) + (d < 0 ? -d : 0)) / period;
      out[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
    }
    return out;
  }

  /* ---------- MACD ---------- */
  function macdSeries(closes, fast, slow, sig) {
    fast = fast || 12; slow = slow || 26; sig = sig || 9;
    const ef = emaSeries(closes, fast);
    const es = emaSeries(closes, slow);
    const line = closes.map((_, i) => (ef[i] != null && es[i] != null ? ef[i] - es[i] : null));
    // signal: EMA9 of the defined portion of line
    const first = line.findIndex(v => v != null);
    const signal = new Array(closes.length).fill(null);
    const histogram = new Array(closes.length).fill(null);
    if (first === -1) return { line, signal, histogram };
    const compact = line.slice(first);
    const esig = emaSeries(compact, sig);
    for (let i = 0; i < compact.length; i++) {
      const idx = first + i;
      if (esig[i] != null) {
        signal[idx] = esig[i];
        histogram[idx] = line[idx] - esig[i];
      }
    }
    return { line, signal, histogram };
  }

  /* ---------- 볼린저 밴드 ---------- */
  function bollingerSeries(closes, period, mult) {
    period = period || 20; mult = mult || 2;
    const upper = new Array(closes.length).fill(null);
    const middle = new Array(closes.length).fill(null);
    const lower = new Array(closes.length).fill(null);
    const bandwidth = new Array(closes.length).fill(null);
    const percentB = new Array(closes.length).fill(null);
    for (let i = period - 1; i < closes.length; i++) {
      const slice = closes.slice(i - period + 1, i + 1);
      const mean = slice.reduce((a, b) => a + b, 0) / period;
      let varSum = 0;
      for (const v of slice) varSum += (v - mean) * (v - mean);
      const sd = Math.sqrt(varSum / period);
      middle[i] = mean;
      upper[i] = mean + mult * sd;
      lower[i] = mean - mult * sd;
      const width = upper[i] - lower[i];
      bandwidth[i] = mean === 0 ? null : (width / mean) * 100;
      percentB[i] = width === 0 ? 0.5 : (closes[i] - lower[i]) / width;
    }
    return { upper, middle, lower, bandwidth, percentB };
  }

  /* ---------- ATR (Wilder) ---------- */
  function atrSeries(candles, period) {
    period = period || 14;
    const out = new Array(candles.length).fill(null);
    if (candles.length <= period) return out;
    const tr = [];
    for (let i = 0; i < candles.length; i++) {
      const c = candles[i];
      if (i === 0) tr.push(c.h - c.l);
      else {
        const p = candles[i - 1];
        tr.push(Math.max(c.h - c.l, Math.abs(c.h - p.c), Math.abs(c.l - p.c)));
      }
    }
    let sum = 0;
    for (let i = 0; i < period; i++) sum += tr[i];
    let prev = sum / period;
    out[period - 1] = prev;
    for (let i = period; i < candles.length; i++) {
      prev = (prev * (period - 1) + tr[i]) / period;
      out[i] = prev;
    }
    return out;
  }

  /* ---------- 스윙 고점/저점 (프랙탈) ---------- */
  function pivotLevels(candles, opts) {
    opts = opts || {};
    const k = opts.k || 3;
    const lookback = opts.lookback || 90;
    const start = Math.max(k, candles.length - lookback);
    const highs = [], lows = [];
    for (let i = start; i < candles.length - k; i++) {
      let isH = true, isL = true;
      for (let j = 1; j <= k; j++) {
        if (candles[i].h <= candles[i - j].h || candles[i].h < candles[i + j].h) isH = false;
        if (candles[i].l >= candles[i - j].l || candles[i].l > candles[i + j].l) isL = false;
        if (!isH && !isL) break;
      }
      if (isH) highs.push({ price: candles[i].h, t: candles[i].t, i });
      if (isL) lows.push({ price: candles[i].l, t: candles[i].t, i });
    }
    return { highs, lows };
  }

  function nearestLevels(candles, price, atrV) {
    const { highs, lows } = pivotLevels(candles, { k: 3, lookback: 110 });
    const buf = (atrV || price * 0.002) * 0.18;
    let resistance = null, support = null;
    // 가장 가까운 위 저항 (가격보다 최소 buf 이상 위)
    for (let i = highs.length - 1; i >= 0; i--) {
      if (highs[i].price > price + buf) {
        if (resistance == null || highs[i].price < resistance.price) resistance = highs[i];
      }
    }
    for (let i = lows.length - 1; i >= 0; i--) {
      if (lows[i].price < price - buf) {
        if (support == null || lows[i].price > support.price) support = lows[i];
      }
    }
    // 프랙탈이 부족하면 최근 구간 고저로 대체
    const recent = candles.slice(-Math.min(60, candles.length));
    const winHigh = Math.max(...recent.map(c => c.h));
    const winLow = Math.min(...recent.map(c => c.l));
    if (!resistance) resistance = { price: Math.max(winHigh, price), fallback: true };
    if (!support) support = { price: Math.min(winLow, price), fallback: true };
    return { resistance, support, swingHigh: highs, swingLow: lows };
  }

  /* ---------- 거래량 비율 ---------- */
  function volumeRatio(candles, idx, period) {
    period = period || 20;
    if (idx - period < 0) return null;
    let s = 0;
    for (let i = idx - period; i < idx; i++) s += candles[i].v;
    const avg = s / period;
    return avg > 0 ? candles[idx].v / avg : null;
  }

  /* ---------- 통계 헬퍼 ---------- */
  function percentileRank(series, value, lookback) {
    const vals = series.filter(v => v != null && isFinite(v)).slice(-(lookback || 100));
    if (!vals.length || value == null) return 0.5;
    let below = 0;
    for (const v of vals) if (v <= value) below++;
    return below / vals.length;
  }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  /* =========================================================
     분석: 지표 + 가중 컨플루언스 스코어 + 시나리오
     ========================================================= */
  const TIMEFRAME_MINUTES = { '5m': 5, '15m': 15, '1h': 60, '4h': 240, '1d': 1440 };
  const HTF_MAP = { '5m': '15m', '15m': '1h', '1h': '4h', '4h': '1d', '1d': '1w' };
  const TF_LABEL = { '5m': '5분', '15m': '15분', '1h': '1시간', '4h': '4시간', '1d': '1일', '1w': '1주' };

  function computeSeries(candles) {
    const closes = candles.map(c => c.c);
    const ema20 = emaSeries(closes, 20);
    const ema50 = emaSeries(closes, 50);
    const ema200 = emaSeries(closes, 200);
    const rsi14 = rsiSeries(closes, 14);
    const macd = macdSeries(closes, 12, 26, 9);
    const bb = bollingerSeries(closes, 20, 2);
    const atr14 = atrSeries(candles, 14);
    return { closes, ema20, ema50, ema200, rsi14, macd, bb, atr14 };
  }

  /**
   * 지표 스냅샷 (지정 인덱스, 기본: 마지막 마감봉)
   */
  function snapshot(candles, series, idx) {
    const i = idx == null ? candles.length - 1 : idx;
    const c = candles[i];
    const prevClose = i > 0 ? candles[i - 1].c : c.o;
    return {
      i,
      t: c.t,
      o: c.o, h: c.h, l: c.l, c: c.c, v: c.v,
      changePct: prevClose ? ((c.c - prevClose) / prevClose) * 100 : 0,
      ema20: at(series.ema20, i),
      ema50: at(series.ema50, i),
      ema200: at(series.ema200, i),
      rsi: at(series.rsi14, i),
      macd: at(series.macd.line, i),
      macdSignal: at(series.macd.signal, i),
      macdHist: at(series.macd.histogram, i),
      macdHistPrev: at(series.macd.histogram, i - 1),
      bbUpper: at(series.bb.upper, i),
      bbMiddle: at(series.bb.middle, i),
      bbLower: at(series.bb.lower, i),
      bbWidth: at(series.bb.bandwidth, i),
      percentB: at(series.bb.percentB, i),
      atr: at(series.atr14, i),
      volRatio: volumeRatio(candles, i, 20)
    };
  }

  /* ------- 가중치 정의 ------- */
  const WEIGHTS = {
    trend: 0.26,
    mtf: 0.18,
    rsi: 0.16,
    macd: 0.16,
    bb: 0.12,
    volume: 0.12
  };

  function analyze(opts) {
    const candles = opts.candles;
    const htfCandles = opts.htfCandles || [];
    const timeframe = opts.timeframe || '15m';
    const livePrice = opts.price != null ? opts.price : candles[candles.length - 1].c;

    if (!candles || candles.length < 60) throw new Error('데이터가 부족합니다');

    const series = computeSeries(candles);
    const htfSeries = htfCandles && htfCandles.length > 60 ? computeSeries(htfCandles) : null;

    // 마지막 봉이 아직 형성 중이면, 스코어는 직전 마감봉 기준 + 현재가로 보정
    const lastCandle = candles[candles.length - 1];
    const forming = lastCandle.closeTime && lastCandle.closeTime > Date.now();
    const scoreIdx = forming ? candles.length - 2 : candles.length - 1;
    const s = snapshot(candles, series, scoreIdx);
    const price = livePrice;

    /* ---- 1) 추세 (EMA 20/50/200) ---- */
    const trendConds = [];
    if (s.ema20 != null) trendConds.push({ on: price > s.ema20, label: '가격>EMA20' });
    if (s.ema50 != null) trendConds.push({ on: price > s.ema50, label: '가격>EMA50' });
    if (s.ema200 != null) trendConds.push({ on: price > s.ema200, label: '가격>EMA200' });
    if (s.ema20 != null && s.ema50 != null) trendConds.push({ on: s.ema20 > s.ema50, label: 'EMA20>50' });
    if (s.ema50 != null && s.ema200 != null) trendConds.push({ on: s.ema50 > s.ema200, label: 'EMA50>200' });
    const bullN = trendConds.filter(c => c.on).length;
    const totalN = trendConds.length || 1;
    const trendScore = ((bullN - (totalN - bullN)) / totalN);
    const perfectUp = s.ema20 != null && s.ema50 != null && s.ema200 != null && price > s.ema20 && s.ema20 > s.ema50 && s.ema50 > s.ema200;
    const perfectDown = s.ema20 != null && s.ema50 != null && s.ema200 != null && price < s.ema20 && s.ema20 < s.ema50 && s.ema50 < s.ema200;
    let trendText;
    if (perfectUp) trendText = '완전 정배열 (가격>20>50>200)';
    else if (perfectDown) trendText = '완전 역배열 (가격<20<50<200)';
    else if (bullN >= 4) trendText = `상승 우위 (${bullN}/${totalN} 조건 충족)`;
    else if (bullN <= 1) trendText = `하락 우위 (${totalN - bullN}/${totalN} 조건 충족)`;
    else trendText = `추세 혼조 (${bullN}/${totalN} 상방)`;

    const distEma20 = s.ema20 ? ((price - s.ema20) / s.ema20) * 100 : null;

    /* ---- 2) 상위 타임프레임 (MTF) ---- */
    let mtfScore = 0, mtfText = '상위 TF 데이터 없음', mtfDetail = '', mtfTf = HTF_MAP[timeframe] || '1h';
    if (htfSeries) {
      const hs = snapshot(htfCandles, htfSeries, htfCandles.length - (htfCandles[htfCandles.length - 1].closeTime > Date.now() ? 2 : 1));
      const parts = [];
      if (hs.ema50 != null) parts.push({ w: 0.35, v: hs.c > hs.ema50 ? 1 : -1 });
      if (hs.ema50 != null && hs.ema200 != null) parts.push({ w: 0.35, v: hs.ema50 > hs.ema200 ? 1 : -1 });
      if (hs.macdHist != null) parts.push({ w: 0.3, v: hs.macdHist > 0 ? 1 : -1 });
      const wsum = parts.reduce((a, p) => a + p.w, 0) || 1;
      mtfScore = parts.reduce((a, p) => a + p.w * p.v, 0) / wsum;
      const upStack = hs.ema50 != null && hs.ema200 != null && hs.c > hs.ema50 && hs.ema50 > hs.ema200;
      const downStack = hs.ema50 != null && hs.ema200 != null && hs.c < hs.ema50 && hs.ema50 < hs.ema200;
      mtfText = upStack ? `${TF_LABEL[mtfTf]} 상승 정배열`
        : downStack ? `${TF_LABEL[mtfTf]} 하락 역배열`
        : mtfScore > 0.2 ? `${TF_LABEL[mtfTf]} 상승 우위`
        : mtfScore < -0.2 ? `${TF_LABEL[mtfTf]} 하락 우위`
        : `${TF_LABEL[mtfTf]} 혼조`;
      mtfDetail = `${TF_LABEL[mtfTf]} · 가격 ${hs.ema50 != null ? (hs.c > hs.ema50 ? '>' : '<') + 'EMA50' : '—'} · MACD ${hs.macdHist > 0 ? '+' : '−'}`;
      mtfScore = clamp(mtfScore, -1, 1);
    }

    /* ---- 3) 모멘텀 RSI ---- */
    const r = s.rsi;
    let rsiScore = 0, rsiText = 'RSI 계산 불가';
    if (r != null) {
      if (r < 25) { rsiScore = 0.7; rsiText = `과매도 ${r.toFixed(1)} · 반등 여지`; }
      else if (r < 32) { rsiScore = 0.35; rsiText = `과매도권 ${r.toFixed(1)}`; }
      else if (r < 45) { rsiScore = -0.55; rsiText = `약세 ${r.toFixed(1)}`; }
      else if (r < 52) { rsiScore = -0.15; rsiText = `중립 하단 ${r.toFixed(1)}`; }
      else if (r < 60) { rsiScore = 0.35; rsiText = `중립 상단 ${r.toFixed(1)}`; }
      else if (r < 70) { rsiScore = 0.75; rsiText = `강세 ${r.toFixed(1)}`; }
      else if (r < 78) { rsiScore = 0.3; rsiText = `강세·과열 ${r.toFixed(1)}`; }
      else { rsiScore = -0.35; rsiText = `과열 ${r.toFixed(1)} · 조정 주의`; }
      const rPrev = at(series.rsi14, scoreIdx - 3);
      if (rPrev != null) {
        const slope = r - rPrev;
        rsiScore = clamp(rsiScore + clamp(slope * 0.045, -0.18, 0.18), -1, 1);
        if (Math.abs(slope) > 0.8) rsiText += slope > 0 ? ' · 상승 중' : ' · 하락 중';
      }
    }

    /* ---- 4) MACD ---- */
    let macdScore = 0, macdText = 'MACD 계산 불가';
    if (s.macdHist != null) {
      let cross = 0;
      for (let j = 0; j < 3; j++) {
        const h0 = at(series.macd.histogram, scoreIdx - j);
        const h1 = at(series.macd.histogram, scoreIdx - j - 1);
        if (h0 == null || h1 == null) break;
        if (h0 > 0 && h1 <= 0) { cross = 1; break; }
        if (h0 < 0 && h1 >= 0) { cross = -1; break; }
      }
      const rising = s.macdHist > (s.macdHistPrev != null ? s.macdHistPrev : s.macdHist);
      macdScore = (s.macdHist > 0 ? 0.45 : -0.45) + (rising ? 0.25 : -0.25) + cross * 0.35;
      macdScore = clamp(macdScore, -1, 1);
      if (cross === 1) macdText = '상향 크로스 (3봉 내)';
      else if (cross === -1) macdText = '하향 크로스 (3봉 내)';
      else {
        const trendWord = s.macdHist > 0 ? (rising ? '확대' : '축소') : (rising ? '축소(반등)' : '확대(하락)');
        macdText = `${s.macdHist > 0 ? '양전' : '음전'} · 히스토그램 ${trendWord}`;
      }
    }

    /* ---- 5) 볼린저 밴드 ---- */
    let bbScore = 0, bbText = '밴드 계산 불가', squeeze = false;
    if (s.percentB != null) {
      const pb = s.percentB;
      if (pb > 1) bbScore = 0.7;
      else if (pb > 0.75) bbScore = 0.6;
      else if (pb > 0.5) bbScore = 0.3;
      else if (pb > 0.25) bbScore = -0.3;
      else if (pb >= 0) bbScore = -0.6;
      else bbScore = -0.7;
      const bwRank = percentileRank(series.bb.bandwidth, s.bbWidth, 100);
      squeeze = bwRank <= 0.2;
      if (squeeze) {
        bbScore *= 0.55; // 스퀴즈 구간은 방향 확신 낮음
        bbText = `스퀴즈 (밴드폭 하위 ${Math.round(bwRank * 100)}%) · 돌파 대기`;
      } else {
        bbText = `밴드 ${pb > 0.75 ? '상단' : pb < 0.25 ? '하단' : '중단'} · %B ${pb.toFixed(2)}`;
      }
      if (s.bbWidth != null) bbText += ` · 폭 ${s.bbWidth.toFixed(2)}%`;
    }

    /* ---- 6) 거래량 확인 ---- */
    let volScore = 0, volText = '거래량 데이터 부족';
    const vr = s.volRatio;
    if (vr != null) {
      const dir = s.c >= s.o ? 1 : -1;
      if (vr >= 1.8) volScore = dir * 0.9;
      else if (vr >= 1.3) volScore = dir * 0.7;
      else if (vr >= 1.05) volScore = dir * 0.45;
      else if (vr <= 0.7) volScore = -dir * 0.3;
      else volScore = dir * 0.1;
      volScore = clamp(volScore, -1, 1);
      volText = `평균 대비 ${vr.toFixed(2)}배 · ${dir > 0 ? '양봉' : '음봉'}`;
    }

    /* ---- 종합 ---- */
    const factors = [
      { key: 'trend', label: '추세 (EMA 20/50/200)', weight: WEIGHTS.trend, score: clamp(trendScore, -1, 1), text: trendText, desc: distEma20 != null ? `현재가 EMA20 대비 ${distEma20 >= 0 ? '+' : ''}${distEma20.toFixed(2)}%` : '' },
      { key: 'mtf', label: '상위 TF 정렬', weight: WEIGHTS.mtf, score: mtfScore, text: mtfText, desc: mtfDetail },
      { key: 'rsi', label: '모멘텀 RSI(14)', weight: WEIGHTS.rsi, score: clamp(rsiScore, -1, 1), text: rsiText, desc: r != null ? `RSI ${r.toFixed(1)} · ${r >= 50 ? '중심선 위' : '중심선 아래'}` : '' },
      { key: 'macd', label: 'MACD (12,26,9)', weight: WEIGHTS.macd, score: macdScore, text: macdText, desc: s.macdHist != null ? `히스토그램 ${s.macdHist >= 0 ? '+' : ''}${s.macdHist.toPrecision(3)}` : '' },
      { key: 'bb', label: '볼린저 밴드 (20,2)', weight: WEIGHTS.bb, score: clamp(bbScore, -1, 1), text: bbText, desc: squeeze ? '변동성 수축 — 방향성 베팅 자제' : '밴드 내 위치로 단기 과열/침체 판단' },
      { key: 'volume', label: '거래량 확인', weight: WEIGHTS.volume, score: clamp(volScore, -1, 1), text: volText, desc: '현재봉 거래량 ÷ 20봉 평균' }
    ];

    const total = factors.reduce((a, f) => a + f.weight * f.score, 0); // -1 .. 1
    const longScore = Math.round(clamp(50 + 50 * total, 0, 100));
    const shortScore = 100 - longScore;

    // 지표 충돌 감지: 강한 상방/하방 요인이 동시에 존재하고 순점수가 약하면 관망
    const strongUp = factors.filter(f => f.score >= 0.45).length;
    const strongDown = factors.filter(f => f.score <= -0.45).length;
    const conflicting = strongUp > 0 && strongDown > 0 && Math.abs(total) < 0.22;

    let status, tone;
    if (conflicting) { status = '관망 (지표 충돌)'; tone = 'neutral'; }
    else if (longScore >= 72) { status = '강력 롱 우위'; tone = 'long'; }
    else if (longScore >= 58) { status = '롱 우위'; tone = 'long'; }
    else if (longScore > 42) { status = '관망 (지표 충돌)'; tone = 'neutral'; }
    else if (longScore > 28) { status = '숏 우위'; tone = 'short'; }
    else { status = '강력 숏 우위'; tone = 'short'; }

    /* ---- 지지/저항 ---- */
    const levels = nearestLevels(candles, price, s.atr);
    const atrV = s.atr != null ? s.atr : price * 0.005;
    const atrPct = (atrV / price) * 100;

    /* ---- 시나리오 ---- */
    const dir = tone === 'long' ? 'long' : tone === 'short' ? 'short' : 'neutral';
    const scenario = buildScenario({ dir, price, atr: atrV, support: levels.support.price, resistance: levels.resistance.price, ema20: s.ema20, longScore });

    return {
      timeframe,
      mtfTf,
      forming,
      price,
      snapshot: s,
      series,
      factors,
      total,
      longScore,
      shortScore,
      status,
      tone,
      conflicting,
      strongUp,
      strongDown,
      levels: {
        support: levels.support.price,
        resistance: levels.resistance.price,
        supportFallback: !!levels.support.fallback,
        resistanceFallback: !!levels.resistance.fallback
      },
      atr: atrV,
      atrPct,
      squeeze,
      scenario,
      mtfScore,
      htf: htfSeries ? snapshot(htfCandles, htfSeries, htfCandles.length - (htfCandles[htfCandles.length - 1].closeTime > Date.now() ? 2 : 1)) : null
    };
  }

  /* ------- 시나리오 빌더 ------- */
  function buildScenario(o) {
    const { dir, price, atr, support, resistance, longScore } = o;
    const A = atr || price * 0.005;

    function longPlan() {
      // 진입: 현재가, 눌림 진입은 EMA20/지지 중 가까운 값
      const pullCandidates = [];
      if (support && support < price - A * 0.3) pullCandidates.push(support);
      if (o.ema20 && o.ema20 < price - A * 0.2 && o.ema20 > support * 0.995) pullCandidates.push(o.ema20);
      let entryAlt = pullCandidates.length ? Math.max(...pullCandidates) : price - A * 0.6;
      entryAlt = Math.min(entryAlt, price - A * 0.15);
      entryAlt = Math.max(entryAlt, price - A * 1.2);

      let sl = price - A * 1.6;
      if (support && support < price - A * 0.5) sl = Math.max(sl, support - A * 0.35);
      sl = Math.min(sl, price - A * 0.7);
      const risk = price - sl;

      let tp1 = price + risk * 1.8;
      let tpNote1 = 'ATR 기준';
      if (resistance && resistance > price + risk * 0.9) { tp1 = resistance; tpNote1 = '최근 저항선'; }
      const rr1 = (tp1 - price) / risk;
      let tp2 = price + risk * 3.2;
      let tpNote2 = 'ATR 기준';
      if (resistance && resistance > tp1 + A * 0.2) { tp2 = Math.max(price + risk * 3.2, resistance + (resistance - support) * 0.35); tpNote2 = '저항 돌파 후 확장'; }
      const rr2 = (tp2 - price) / risk;

      return {
        mode: 'long', entry: price, entryAlt,
        sl, tp1, tp2, rr1, rr2,
        rows: [
          { label: '진입 (현재가)', note: '즉시 진입 기준', value: price, tone: 'entry' },
          { label: '분할 진입 (눌림)', note: '지지·EMA20 재터치 시', value: entryAlt, tone: 'trigger' },
          { label: '손절 (SL)', note: `ATR×1.6 · 지지 하단 (손절폭 ${(((price - sl) / price) * 100).toFixed(2)}%)`, value: sl, tone: 'sl' },
          { label: '목표 1 (TP1)', note: `${tpNote1} · R:R 1:${rr1.toFixed(1)}`, value: tp1, tone: 'tp' },
          { label: '목표 2 (TP2)', note: `${tpNote2} · R:R 1:${rr2.toFixed(1)}`, value: tp2, tone: 'tp' }
        ]
      };
    }

    function shortPlan() {
      const pullCandidates = [];
      if (resistance && resistance > price + A * 0.3) pullCandidates.push(resistance);
      if (o.ema20 && o.ema20 > price + A * 0.2 && o.ema20 < resistance * 1.005) pullCandidates.push(o.ema20);
      let entryAlt = pullCandidates.length ? Math.min(...pullCandidates) : price + A * 0.6;
      entryAlt = Math.max(entryAlt, price + A * 0.15);
      entryAlt = Math.min(entryAlt, price + A * 1.2);

      let sl = price + A * 1.6;
      if (resistance && resistance > price + A * 0.5) sl = Math.min(sl, resistance + A * 0.35);
      sl = Math.max(sl, price + A * 0.7);
      const risk = sl - price;

      let tp1 = price - risk * 1.8;
      let tpNote1 = 'ATR 기준';
      if (support && support < price - risk * 0.9) { tp1 = support; tpNote1 = '최근 지지선'; }
      const rr1 = (price - tp1) / risk;
      let tp2 = price - risk * 3.2;
      let tpNote2 = 'ATR 기준';
      if (support && support < tp1 - A * 0.2) { tp2 = Math.min(price - risk * 3.2, support - (resistance - support) * 0.35); tpNote2 = '지지 이탈 후 확장'; }
      const rr2 = (price - tp2) / risk;

      return {
        mode: 'short', entry: price, entryAlt,
        sl, tp1, tp2, rr1, rr2,
        rows: [
          { label: '진입 (현재가)', note: '즉시 진입 기준', value: price, tone: 'entry' },
          { label: '분할 진입 (반등)', note: '저항·EMA20 재터치 시', value: entryAlt, tone: 'trigger' },
          { label: '손절 (SL)', note: `ATR×1.6 · 저항 상단 (손절폭 ${(((sl - price) / price) * 100).toFixed(2)}%)`, value: sl, tone: 'sl' },
          { label: '목표 1 (TP1)', note: `${tpNote1} · R:R 1:${rr1.toFixed(1)}`, value: tp1, tone: 'tp' },
          { label: '목표 2 (TP2)', note: `${tpNote2} · R:R 1:${rr2.toFixed(1)}`, value: tp2, tone: 'tp' }
        ]
      };
    }

    function neutralPlan() {
      const upTrig = resistance + A * 0.25;
      const downTrig = support - A * 0.25;
      const upSl = upTrig - A * 1.5;
      const downSl = downTrig + A * 1.5;
      const upTp = upTrig + (upTrig - upSl) * 2;
      const downTp = downTrig - (downSl - downTrig) * 2;
      return {
        mode: 'neutral', entry: upTrig, entryAlt: downTrig,
        sl: upSl, tp1: upTp, tp2: downTp, rr1: 2, rr2: 2,
        upTrig, downTrig, upSl, downSl, upTp, downTp,
        rows: [
          { label: '롱 돌파 트리거', note: '저항 + ATR×0.25 상향 돌파 시', value: upTrig, tone: 'trigger' },
          { label: '롱 손절', note: 'ATR×1.5 (돌파 실패 기준)', value: upSl, tone: 'sl' },
          { label: '숏 이탈 트리거', note: '지지 − ATR×0.25 하향 이탈 시', value: downTrig, tone: 'trigger' },
          { label: '숏 손절', note: 'ATR×1.5 (이탈 실패 기준)', value: downSl, tone: 'sl' },
          { label: '참고 목표', note: '돌파 방향 R:R 1:2 기준', value: upTp, tone: 'tp' }
        ]
      };
    }

    let plan;
    if (dir === 'long') plan = longPlan();
    else if (dir === 'short') plan = shortPlan();
    else plan = neutralPlan();
    plan.dir = dir;
    plan.longScore = longScore;
    return plan;
  }

  global.IND = {
    sma, emaSeries, rsiSeries, macdSeries, bollingerSeries, atrSeries,
    volumeRatio, pivotLevels, nearestLevels, computeSeries, snapshot,
    analyze, WEIGHTS, HTF_MAP, TF_LABEL, clamp
  };
})(window);

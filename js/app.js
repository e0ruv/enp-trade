/* =========================================================
   enp trade · 앱 로직
   Binance 실시간 데이터 → 지표 엔진 → 화면 렌더링
   ========================================================= */
(function () {
  'use strict';

  const API_HOSTS = [
    'https://data-api.binance.vision',
    'https://api.binance.com',
    'https://api1.binance.com'
  ];
  const TF_LIST = ['5m', '15m', '1h', '4h', '1d'];
  const REFRESH_MS = 30000;
  const LS = { symbol: 'enptrade.symbol', tf: 'enptrade.tf', seed: 'enptrade.seed', risk: 'enptrade.risk', lev: 'enptrade.lev', fx: 'enptrade.fx', cur: 'enptrade.cur', split: 'enptrade.split' };

  const state = {
    symbol: 'BTCUSDT',
    tf: '15m',
    candles: [],
    htfCandles: [],
    series: null,
    analysis: null,
    ticker: null,
    lastFetch: 0,
    loading: false,
    seedCur: 'KRW',
    split: 1,
    token: 0,
    nextAt: 0
  };

  const $ = (id) => document.getElementById(id);

  /* ---------------- 포맷 ---------------- */
  function decimals(v) {
    const a = Math.abs(v);
    if (a >= 100) return 2;
    if (a >= 10) return 3;
    if (a >= 0.1) return 4;
    if (a >= 0.01) return 5;
    if (a >= 0.001) return 6;
    return 8;
  }
  function fmtPrice(v, d) {
    if (v == null || !isFinite(v)) return '—';
    const n = d == null ? decimals(v) : d;
    return v.toLocaleString('en-US', { minimumFractionDigits: n, maximumFractionDigits: n });
  }
  function fmtPct(v, digits) {
    if (v == null || !isFinite(v)) return '—';
    return (v >= 0 ? '+' : '') + v.toFixed(digits == null ? 2 : digits) + '%';
  }
  function fmtCompactUSD(v) {
    if (v == null || !isFinite(v)) return '—';
    const a = Math.abs(v);
    if (a >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (v / 1e6).toFixed(2) + 'M';
    if (a >= 1e3) return '$' + (v / 1e3).toFixed(1) + 'K';
    return '$' + v.toFixed(2);
  }
  function fmtKRW(v) {
    if (v == null || !isFinite(v)) return '—';
    const a = Math.abs(v);
    if (a >= 1e8) return '₩' + (v / 1e8).toFixed(2) + '억';
    if (a >= 1e4) return '₩' + Math.round(v).toLocaleString('ko-KR');
    return '₩' + Math.round(v).toLocaleString('ko-KR');
  }
  function baseAsset(sym) { return sym.replace(/USDT$/, ''); }
  function timeHM(ts) {
    const d = new Date(ts);
    const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getHours())}:${p(d.getMinutes())}`;
  }
  function fmtSeedVal(v) {
    if (v == null || !isFinite(v)) return '—';
    return state.seedCur === 'KRW' ? fmtKRW(v) : '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function renderSeedNote(total, unit) {
    const el = $('seedNote');
    if (!el) return;
    if ((state.split || 1) > 1) {
      el.innerHTML = `<b>1목숨 기준 ${fmtSeedVal(unit)}</b> · 총 시드 ${fmtSeedVal(total)}의 1/${state.split}로 계산`;
      el.classList.add('is-split');
    } else {
      el.textContent = `전액 기준 · 시드 ${fmtSeedVal(total)} 전액으로 계산`;
      el.classList.remove('is-split');
    }
  }

  /* ---------------- API ---------------- */
  async function api(path) {
    let lastErr = null;
    for (const host of API_HOSTS) {
      try {
        const res = await fetch(host + path, { cache: 'no-store' });
        if (!res.ok) {
          const body = await res.text().catch(() => '');
          throw new Error('HTTP ' + res.status + (body ? ' ' + body.slice(0, 80) : ''));
        }
        return await res.json();
      } catch (e) {
        lastErr = e;
      }
    }
    throw lastErr || new Error('network error');
  }

  function normalizeKlines(raw) {
    return raw.map(k => ({
      t: k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5], closeTime: k[6]
    }));
  }

  async function fetchKlines(symbol, interval, limit) {
    return normalizeKlines(await api(`/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit || 400}`));
  }
  async function fetchTicker(symbol) {
    return api(`/api/v3/ticker/24hr?symbol=${symbol}`);
  }

  // 전체 USDT 심볼 목록 (검색 검증용, 첫 검색 때 한 번만)
  let symbolSet = null;
  async function loadSymbolSet() {
    if (symbolSet) return symbolSet;
    const arr = await api('/api/v3/ticker/price');
    symbolSet = new Set((arr || []).map(x => x.symbol));
    return symbolSet;
  }

  /* ---------------- 로딩 ---------------- */
  async function load(opts) {
    opts = opts || {};
    const myToken = ++state.token;
    if (!opts.silent) {
      setConn('loading', '불러오는 중');
      $('chartLoading').hidden = false;
    }
    $('refreshBtn').classList.add('spin');
    try {
      const htf = IND.HTF_MAP[state.tf] || '1h';
      const [klines, htfKlines, ticker] = await Promise.all([
        fetchKlines(state.symbol, state.tf, 400),
        fetchKlines(state.symbol, htf, 300).catch(() => []),
        fetchTicker(state.symbol)
      ]);
      if (myToken !== state.token) return;

      state.candles = klines;
      state.htfCandles = htfKlines;
      state.ticker = ticker;
      state.lastFetch = Date.now();
      state.nextAt = Date.now() + REFRESH_MS;

      const price = +ticker.lastPrice;
      state.series = IND.computeSeries(klines);
      state.analysis = IND.analyze({
        candles: klines,
        htfCandles: htfKlines,
        timeframe: state.tf,
        price: price
      });

      renderAll();
      setConn('live', '실시간');
      $('chartLoading').hidden = true;
      hideToast();
      persist();
      updateDocTitle();
      maybeScan();
    } catch (err) {
      if (myToken !== state.token) return;
      console.error('[load]', err);
      setConn('error', '연결 실패');
      if (!state.candles.length) {
        $('chartLoading').innerHTML = '<span style="color:#fda4af">데이터를 불러오지 못했습니다 · 잠시 후 새로고침</span>';
        $('chartLoading').hidden = false;
      }
      toast('시세를 불러오지 못했습니다. 네트워크를 확인해 주세요.');
    } finally {
      if (myToken === state.token) $('refreshBtn').classList.remove('spin');
    }
  }

  function setConn(stateName, text) {
    const el = $('conn');
    el.dataset.state = stateName;
    $('connText').textContent = text;
  }

  let toastTimer = null;
  function toast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.hidden = false;
    requestAnimationFrame(() => el.classList.add('show'));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, 5000);
  }
  function hideToast() {
    const el = $('toast');
    el.classList.remove('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 250);
  }

  function updateDocTitle() {
    if (!state.analysis) return;
    const a = state.analysis;
    document.title = `${baseAsset(state.symbol)} ${fmtPrice(a.price)} · ${a.status}`;
  }

  /* ---------------- 렌더 ---------------- */
  function renderAll() {
    const a = state.analysis;
    const t = state.ticker;
    if (!a || !t) return;

    const sym = state.symbol;
    const base = baseAsset(sym);
    $('symLabel').textContent = `${base}/USDT`;
    $('tfBadge').textContent = IND.TF_LABEL[state.tf];
    $('indTf').textContent = `${IND.TF_LABEL[state.tf]} 기준`;
    $('footSymbol').textContent = `${base}USDT · ${state.tf}`;

    // ---- 가격 ----
    const price = a.price;
    $('lastPrice').textContent = fmtPrice(price);
    const chg = +t.priceChangePercent;
    const chgEl = $('chgPct');
    chgEl.textContent = fmtPct(chg);
    chgEl.className = 'chg tnum ' + (chg > 0.05 ? 'up' : chg < -0.05 ? 'down' : 'flat');
    $('priceSub').textContent = `24h 변동 ${fmtPct(chg)} · 전일 종가 ${fmtPrice(+t.prevClosePrice)}`;
    $('h24').textContent = fmtPrice(+t.highPrice);
    $('l24').textContent = fmtPrice(+t.lowPrice);
    $('q24').textContent = fmtCompactUSD(+t.quoteVolume);

    // ---- 신호 ----
    const vp = $('verdict');
    vp.textContent = a.status;
    vp.dataset.tone = a.tone;
    $('longVal').textContent = a.longScore;
    $('shortVal').textContent = a.shortScore;
    $('meterMarker').style.left = a.longScore + '%';

    const upN = a.factors.filter(f => f.score >= 0.35).length;
    const downN = a.factors.filter(f => f.score <= -0.35).length;
    if (a.conflicting) $('verdictNote').textContent = `강한 상방 ${a.strongUp} · 하방 ${a.strongDown} 요인 충돌 — 성급한 진입 금지`;
    else if (a.tone === 'neutral') $('verdictNote').textContent = `상방 ${upN} · 하방 ${downN} 요인 · 우위 불분명`;
    else $('verdictNote').textContent = `상방 ${upN} · 하방 ${downN} 요인 · 가중 합산 ${a.total >= 0 ? '+' : ''}${(a.total * 100).toFixed(0)}`;

    $('mtfChip').textContent = 'MTF ' + IND.TF_LABEL[a.mtfTf] + ' · ' + (a.mtfScore > 0.25 ? '상승' : a.mtfScore < -0.25 ? '하락' : '혼조');

    renderFactors(a.factors);

    // ---- 시나리오 ----
    renderScenario(a);

    // ---- 지표 ----
    renderIndicators(a);

    // ---- 계산기 ----
    updateCalc();

    // ---- 스캐너 선택 상태 ----
    syncScanActive();

    // ---- 차트 ----
    Chart.setData(state.candles, state.series, a, state.tf, (v) => fmtPrice(v));

    // ---- 갱신 시각 ----
    const d = new Date(state.lastFetch);
    const p2 = (n) => String(n).padStart(2, '0');
    $('lastUpdated').textContent = `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
    updateCountdown();
  }

  function renderFactors(factors) {
    const wrap = $('factors');
    wrap.innerHTML = factors.map(f => {
      const pct = Math.abs(f.score) * 50;
      const left = f.score >= 0 ? 50 : 50 - pct;
      const cls = f.score > 0.12 ? 'pos' : f.score < -0.12 ? 'neg' : 'zero';
      const arrow = f.score > 0.12 ? '▲' : f.score < -0.12 ? '▼' : '·';
      const valText = `${arrow} ${f.score > 0 ? '+' : ''}${f.score.toFixed(2)}`;
      return `<div class="factor">
        <div class="factor-top">
          <span class="factor-name">${f.label}</span>
          <span class="factor-weight">${Math.round(f.weight * 100)}%</span>
        </div>
        <div class="factor-val ${cls}">${valText}</div>
        <div class="factor-bar"><i class="${f.score < 0 ? 'neg' : ''}" style="left:${left}%;width:${pct}%"></i></div>
        <div class="factor-desc">${f.text}${f.desc ? ' · ' + f.desc : ''}</div>
      </div>`;
    }).join('');
  }

  function renderScenario(a) {
    const sc = a.scenario;
    const levels = $('levels');
    levels.innerHTML = sc.rows.map(r => `
      <div class="level">
        <div class="level-left">
          <span class="level-label">${r.label}</span>
          <span class="level-note">${r.note}</span>
        </div>
        <span class="level-val ${r.tone}">${fmtPrice(r.value)}</span>
      </div>`).join('');

    if (sc.mode === 'neutral') {
      $('rrBadge').textContent = '관망 · 돌파 대기';
      $('scenarioNote').textContent = '방향 우위가 불분명합니다. 지지·저항 돌파를 확인한 뒤 진입하는 편이 안전합니다. (ATR 기반)';
    } else {
      $('rrBadge').textContent = `R:R 1 : ${sc.rr1.toFixed(1)}`;
      $('scenarioNote').textContent = sc.mode === 'long'
        ? 'ATR 변동성 기반 손절, 최근 스윙 저항을 목표로 계산한 롱 시나리오입니다.'
        : 'ATR 변동성 기반 손절, 최근 스윙 지지를 목표로 계산한 숏 시나리오입니다.';
    }
    $('resistance').textContent = fmtPrice(a.levels.resistance) + (a.levels.resistanceFallback ? ' *' : '');
    $('support').textContent = fmtPrice(a.levels.support) + (a.levels.supportFallback ? ' *' : '');
  }

  function renderIndicators(a) {
    const s = a.snapshot;
    const price = a.price;
    const grid = $('indGrid');
    const tag = (cond, posText, negText, midText) => {
      if (cond == null) return `<span class="ind-tag mid">${midText || '—'}</span>`;
      return cond ? `<span class="ind-tag pos">${posText}</span>` : `<span class="ind-tag neg">${negText}</span>`;
    };
    const emaTile = (name, v) => {
      const above = v != null ? price > v : null;
      const dist = v ? ((price - v) / v) * 100 : null;
      return `<div class="ind">
        <div class="ind-top"><span class="ind-name">${name}</span>${tag(above, '가격 위', '가격 아래', '—')}</div>
        <div class="ind-val">${fmtPrice(v)}</div>
        <div class="ind-sub">${dist != null ? (dist >= 0 ? '+' : '') + dist.toFixed(2) + '% 이격' : '—'}</div>
      </div>`;
    };

    const rsiCls = s.rsi == null ? 'mid' : s.rsi >= 70 ? 'neg' : s.rsi <= 30 ? 'pos' : s.rsi >= 50 ? 'pos' : 'neg';
    const rsiTagText = s.rsi == null ? '—' : s.rsi >= 70 ? '과열' : s.rsi <= 30 ? '과매도' : s.rsi >= 50 ? '강세' : '약세';
    const macdPos = s.macdHist == null ? null : s.macdHist > 0;

    grid.innerHTML = [
      emaTile('EMA 20', s.ema20),
      emaTile('EMA 50', s.ema50),
      emaTile('EMA 200', s.ema200),
      `<div class="ind">
        <div class="ind-top"><span class="ind-name">RSI (14)</span><span class="ind-tag ${rsiCls}">${rsiTagText}</span></div>
        <div class="ind-val">${s.rsi != null ? s.rsi.toFixed(1) : '—'}</div>
        <div class="ind-sub">중심선 50 기준</div>
      </div>`,
      `<div class="ind">
        <div class="ind-top"><span class="ind-name">MACD (12,26,9)</span>${tag(macdPos, '양전', '음전', '—')}</div>
        <div class="ind-val">${s.macdHist != null ? (s.macdHist >= 0 ? '+' : '') + s.macdHist.toPrecision(3) : '—'}</div>
        <div class="ind-sub">line ${s.macd != null ? s.macd.toPrecision(3) : '—'} / sig ${s.macdSignal != null ? s.macdSignal.toPrecision(3) : '—'}</div>
      </div>`,
      `<div class="ind wide">
        <div class="ind-top"><span class="ind-name">볼린저 밴드 (20, 2)</span>
          <span class="ind-tag ${a.squeeze ? 'mid' : s.percentB > 0.5 ? 'pos' : 'neg'}">${a.squeeze ? '스퀴즈' : '%B ' + (s.percentB != null ? s.percentB.toFixed(2) : '—')}</span></div>
        <div class="ind-triplet">
          <div><span>상단</span><b>${fmtPrice(s.bbUpper)}</b></div>
          <div><span>중심</span><b>${fmtPrice(s.bbMiddle)}</b></div>
          <div><span>하단</span><b>${fmtPrice(s.bbLower)}</b></div>
        </div>
        <div class="ind-sub">밴드폭 ${s.bbWidth != null ? s.bbWidth.toFixed(2) + '%' : '—'} · 변동성 ${a.squeeze ? '수축' : '정상'}</div>
      </div>`,
      `<div class="ind">
        <div class="ind-top"><span class="ind-name">ATR (14)</span><span class="ind-tag mid">변동성</span></div>
        <div class="ind-val">${fmtPrice(a.atr)}</div>
        <div class="ind-sub">가격 대비 ${a.atrPct.toFixed(2)}% · 손절 기준</div>
      </div>`,
      `<div class="ind">
        <div class="ind-top"><span class="ind-name">거래량 비율</span>${tag(s.volRatio == null ? null : s.volRatio >= 1, '증가', '감소', '—')}</div>
        <div class="ind-val">${s.volRatio != null ? s.volRatio.toFixed(2) + '×' : '—'}</div>
        <div class="ind-sub">현재봉 ÷ 20봉 평균</div>
      </div>`
    ].join('');
  }

  /* ---------------- 계산기 ---------------- */
  function readNum(el, fallback) {
    const v = parseFloat(String(el.value).replace(/,/g, ''));
    return isFinite(v) ? v : fallback;
  }

  function updateCalc() {
    const seedRaw = readNum($('seedInput'), state.seedCur === 'KRW' ? 100000 : 70);
    const risk = readNum($('riskInput'), 1);
    const lev = Math.max(1, readNum($('levInput'), 5));
    const fx = Math.max(1, readNum($('fxInput'), 1400));
    const seedTotal = state.seedCur === 'KRW' ? seedRaw : seedRaw * fx;
    const seed = seedTotal / (state.split || 1); // 5분할이면 1목숨 금액
    const dispTotal = state.seedCur === 'KRW' ? seedTotal : seedRaw; // 표시용(현재 통화)
    renderSeedNote(dispTotal, dispTotal / (state.split || 1));

    const a = state.analysis;
    if (!a) return;
    const sc = a.scenario;
    let entry, sl, rr1, dirLabel;
    if (sc.mode === 'long') { entry = sc.entry; sl = sc.sl; rr1 = sc.rr1; dirLabel = '롱 기준'; }
    else if (sc.mode === 'short') { entry = sc.entry; sl = sc.sl; rr1 = sc.rr1; dirLabel = '숏 기준'; }
    else { entry = sc.upTrig; sl = sc.upSl; rr1 = 2; dirLabel = '롱 돌파 기준'; }
    $('calcDir').textContent = dirLabel;

    const stopPct = Math.abs(entry - sl) / entry; // 0..1
    const riskKRW = seed * (risk / 100);
    const notionalKRW = stopPct > 0 ? riskKRW / stopPct : 0;
    const marginKRW = notionalKRW / lev;
    const qty = entry > 0 && fx > 0 ? notionalKRW / (entry * fx) : 0;
    const profitKRW = riskKRW * rr1;

    $('outNotional').textContent = fmtKRW(notionalKRW);
    $('outMargin').textContent = fmtKRW(marginKRW);
    $('outQty').textContent = qty > 0 ? qty.toLocaleString('en-US', { maximumFractionDigits: qty < 1 ? 6 : qty < 100 ? 4 : 2 }) + ' ' + baseAsset(state.symbol) : '—';
    $('outLoss').textContent = '-' + fmtKRW(riskKRW);
    $('outProfit').textContent = '+' + fmtKRW(profitKRW);
    $('outStop').textContent = (stopPct * 100).toFixed(2) + '%';

    const warns = [];
    if (marginKRW > seed) warns.push((state.split > 1 ? '필요 증거금이 1목숨 금액을 넘습니다.' : '필요 증거금이 시드를 넘습니다.') + ' 레버리지를 올리거나 리스크 %를 낮추세요.');
    if (stopPct * 100 < 0.4) warns.push('손절폭이 0.4% 미만으로 매우 좁습니다. 짧은 꼬리에 손절될 수 있습니다.');
    if (lev >= 20) warns.push('20배 이상 고배율은 작은 변동에도 청산 위험이 큽니다.');
    const warnEl = $('calcWarn');
    if (warns.length) { warnEl.textContent = warns.join(' '); warnEl.hidden = false; }
    else warnEl.hidden = true;
  }

  /* ---------------- 시드 분할 프리셋 ---------------- */
  function renderSplit() {
    document.querySelectorAll('#splitToggle button').forEach(b => {
      const on = +b.dataset.split === (state.split || 1);
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  function setSplit(n) {
    state.split = n === 5 ? 5 : 1;
    renderSplit();
    updateCalc();
    persist();
  }

  /* ---------------- 멀티코인 고확률 스캐너 ---------------- */
  const SCAN_COINS = ['BTC', 'ETH', 'SOL', 'TRX', 'XRP', 'DOGE', 'BNB', 'ADA', 'AVAX', 'LINK', 'SUI', 'PEPE', 'TON', 'ARB', 'NEAR', 'OP'];
  const SCAN_BATCH = 4;
  const SCAN_LONG_MIN = 68;
  const SCAN_SHORT_MAX = 32;
  const SCAN_TOP = 5;

  const scanner = { tf: null, token: 0, running: false, ranAt: 0, rows: [], timer: null };

  function scanSort(a, b) {
    if (b.strength !== a.strength) return b.strength - a.strength;
    return (b.rr || 0) - (a.rr || 0);
  }

  function scanVerdictText(r) {
    if (r.dir === 'long') return r.longScore >= 72 ? '강력 롱 우위' : '롱 우위';
    if (r.dir === 'short') return r.longScore <= 28 ? '강력 숏 우위' : '숏 우위';
    return '관망';
  }

  async function scanCoin(base, tf) {
    const symbol = base + 'USDT';
    const htfTf = IND.HTF_MAP[tf] || '1h';
    const [k, hk] = await Promise.all([
      fetchKlines(symbol, tf, 300),
      fetchKlines(symbol, htfTf, 200).catch(() => [])
    ]);
    if (!k || k.length < 60) throw new Error('데이터 부족');
    const a = IND.analyze({ candles: k, htfCandles: hk, timeframe: tf, price: k[k.length - 1].c });
    const mtfF = a.factors.find(f => f.key === 'mtf');
    const qualified = a.conflicting ? null : a.longScore >= SCAN_LONG_MIN ? 'long' : a.longScore <= SCAN_SHORT_MAX ? 'short' : null;
    const rr = a.scenario && (a.scenario.mode === 'long' || a.scenario.mode === 'short') ? a.scenario.rr1 : null;
    return {
      symbol, base,
      price: a.price,
      longScore: a.longScore,
      dir: qualified,
      tone: a.tone,
      conflicting: a.conflicting,
      mtf: mtfF ? mtfF.text : '',
      rr: rr != null && isFinite(rr) ? rr : null,
      strength: Math.abs(a.longScore - 50)
    };
  }

  function scanProgress(done, total) {
    const pct = total ? Math.round((done / total) * 100) : 0;
    $('scanProgressText').textContent = `스캔 중 ${done}/${total}...`;
    $('scanBarFill').style.width = pct + '%';
  }

  function scanRowHTML(r, i) {
    const tone = r.dir || 'neutral';
    const score = r.dir === 'short' ? 100 - r.longScore : r.longScore;
    const rrText = r.rr != null ? 'R:R 1:' + r.rr.toFixed(1) : 'R:R —';
    const verdict = scanVerdictText(r);
    return `<button type="button" class="scan-row" data-symbol="${r.symbol}" data-tone="${tone}" aria-label="${r.base} ${verdict} 스코어 ${score} 상세 분석 보기">
      <span class="scan-rank">${i + 1}</span>
      <span class="scan-sym"><b>${r.base}</b><i>${fmtPrice(r.price)}</i></span>
      <span class="scan-badges">
        <span class="scan-verdict" data-tone="${tone}">${verdict}</span>
        <span class="scan-mtf">${r.mtf}</span>
      </span>
      <span class="scan-score" data-tone="${tone}">${score}</span>
      <span class="scan-rr">${rrText}</span>
    </button>`;
  }

  function syncScanActive() {
    document.querySelectorAll('#scanList .scan-row').forEach(row => {
      row.classList.toggle('is-current', row.dataset.symbol === state.symbol);
    });
  }

  function renderScanner(rows, tf) {
    const list = $('scanList');
    const empty = $('scanEmpty');
    if (!rows.length) {
      list.innerHTML = '';
      empty.hidden = false;
      empty.textContent = '스캔에 실패했습니다 · 잠시 후 다시 시도해 주세요.';
      $('scanSummary').textContent = '스캔 실패';
      return;
    }
    const qualified = rows.filter(r => r.dir).sort(scanSort);
    const pass = qualified.length > 0;
    const shown = (pass ? qualified : rows.slice().sort(scanSort)).slice(0, pass ? SCAN_TOP : 3);
    const longN = qualified.filter(r => r.dir === 'long').length;
    const shortN = qualified.length - longN;

    empty.hidden = pass;
    if (!pass) empty.textContent = '지금은 전 종목 애매/관망 — 억지 진입 비추. 아래는 50점에 가장 가까운 상위 3종목입니다.';

    list.innerHTML = shown.map((r, i) => scanRowHTML(r, i)).join('');
    $('scanSummary').textContent = pass ? `롱 ${longN} · 숏 ${shortN}` : '적합 없음';
    const htfLabel = IND.TF_LABEL[IND.HTF_MAP[tf]] || '상위 봉';
    const extra = pass && qualified.length > shown.length ? ` · 외 ${qualified.length - shown.length}종목 충족` : '';
    $('scanNote').textContent = `${SCAN_COINS.length}종목 × ${IND.TF_LABEL[tf]}·${htfLabel} 동시 점검 · 기준 롱 ${SCAN_LONG_MIN}+ / 숏 ${SCAN_SHORT_MAX}- · ${timeHM(scanner.ranAt)} 스캔${extra}`;
    syncScanActive();
  }

  async function runScanner() {
    const tf = state.tf;
    const myToken = ++scanner.token;
    scanner.running = true;
    scanner.tf = tf;
    $('scanBtn').classList.add('spin');
    $('scanProgress').hidden = false;
    $('scanEmpty').hidden = true;
    $('scanSummary').textContent = '스캔 중';
    scanProgress(0, SCAN_COINS.length);
    if (!scanner.rows.length) {
      $('scanList').innerHTML = Array.from({ length: 3 }, () => '<div class="scan-skel"></div>').join('');
    }

    const out = [];
    let done = 0;
    try {
      for (let i = 0; i < SCAN_COINS.length; i += SCAN_BATCH) {
        const batch = SCAN_COINS.slice(i, i + SCAN_BATCH);
        const res = await Promise.all(batch.map(base => scanCoin(base, tf).catch(() => null)));
        if (myToken !== scanner.token) return;
        for (const r of res) if (r) out.push(r);
        done += batch.length;
        scanProgress(done, SCAN_COINS.length);
      }
    } catch (e) {
      console.error('[scan]', e);
    } finally {
      if (myToken === scanner.token) {
        scanner.running = false;
        scanner.ranAt = Date.now();
        $('scanBtn').classList.remove('spin');
        $('scanProgress').hidden = true;
      }
    }
    if (myToken !== scanner.token) return;
    scanner.rows = out;
    renderScanner(out, tf);
  }

  function maybeScan() {
    if (scanner.running || scanner.tf === state.tf) return;
    clearTimeout(scanner.timer);
    scanner.timer = setTimeout(() => {
      if (!scanner.running && scanner.tf !== state.tf) runScanner();
    }, 350);
  }

  function scrollToAnalyzer() {
    const target = window.matchMedia('(min-width:1000px)').matches
      ? document.querySelector('.chart-card')
      : $('signalCard');
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function pickFromScan(symbol) {
    const changed = state.symbol !== symbol;
    if (changed) setSymbol(symbol);
    syncScanActive();
    scrollToAnalyzer();
    if (changed) toast(`${baseAsset(symbol)} 분석으로 전환 · 차트·시나리오·계산기 갱신`);
  }

  /* ---------------- 갱신 카운트다운 ---------------- */
  function updateCountdown() {
    if (!state.nextAt) return;
    const left = Math.max(0, Math.round((state.nextAt - Date.now()) / 1000));
    $('nextRefresh').textContent = `${left}초 후 자동 갱신`;
  }

  /* ---------------- 상호작용 ---------------- */
  function setSymbol(sym, opts) {
    sym = sym.toUpperCase();
    if (!/USDT$/.test(sym)) sym += 'USDT';
    state.symbol = sym;
    // pill 상태
    const pills = $('pills');
    let matched = false;
    pills.querySelectorAll('.pill').forEach(p => {
      const on = p.dataset.symbol === sym;
      p.classList.toggle('is-active', on);
      p.setAttribute('aria-selected', on ? 'true' : 'false');
      if (on) matched = true;
    });
    const custom = pills.querySelector('.pill.custom');
    if (!matched) {
      const el = custom || document.createElement('button');
      el.className = 'pill custom is-active';
      el.dataset.symbol = sym;
      el.textContent = baseAsset(sym);
      el.setAttribute('role', 'tab');
      el.setAttribute('aria-selected', 'true');
      if (!custom) pills.appendChild(el);
      matched = true;
    } else if (custom && custom.dataset.symbol !== sym) {
      custom.remove();
    }
    $('symbolInput').value = '';
    $('searchError').hidden = true;
    load();
  }

  function setTf(tf) {
    if (!TF_LIST.includes(tf)) return;
    state.tf = tf;
    document.querySelectorAll('#timeframes button').forEach(b => {
      const on = b.dataset.tf === tf;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    load();
  }

  function persist() {
    try {
      localStorage.setItem(LS.symbol, state.symbol);
      localStorage.setItem(LS.tf, state.tf);
      localStorage.setItem(LS.seed, $('seedInput').value);
      localStorage.setItem(LS.risk, $('riskInput').value);
      localStorage.setItem(LS.lev, $('levInput').value);
      localStorage.setItem(LS.fx, $('fxInput').value);
      localStorage.setItem(LS.cur, state.seedCur);
      localStorage.setItem(LS.split, String(state.split || 1));
    } catch (e) { /* 저장 불가 환경 무시 */ }
  }

  function restore() {
    try {
      const sym = localStorage.getItem(LS.symbol);
      const tf = localStorage.getItem(LS.tf);
      if (sym) state.symbol = sym;
      if (tf && TF_LIST.includes(tf)) state.tf = tf;
      const seed = localStorage.getItem(LS.seed); if (seed) $('seedInput').value = seed;
      const risk = localStorage.getItem(LS.risk); if (risk) $('riskInput').value = risk;
      const lev = localStorage.getItem(LS.lev); if (lev) $('levInput').value = lev;
      const fx = localStorage.getItem(LS.fx); if (fx) $('fxInput').value = fx;
      const cur = localStorage.getItem(LS.cur); if (cur === 'USD' || cur === 'KRW') state.seedCur = cur;
      const split = localStorage.getItem(LS.split); if (split === '5') state.split = 5;
    } catch (e) { /* noop */ }
  }

  async function fetchFx() {
    // 환율은 참고용. 실패해도 기본값 유지
    try {
      const res = await fetch('https://open.er-api.com/v6/latest/USD', { cache: 'no-store' });
      if (!res.ok) return;
      const j = await res.json();
      const krw = j && j.rates && j.rates.KRW;
      if (krw && krw > 500 && krw < 3000) {
        if (!localStorage.getItem(LS.fx)) {
          $('fxInput').value = Math.round(krw);
          updateCalc();
        }
      }
    } catch (e) { /* noop */ }
  }

  function bind() {
    $('refreshBtn').addEventListener('click', () => load());

    $('pills').addEventListener('click', (e) => {
      const p = e.target.closest('.pill');
      if (p && p.dataset.symbol) setSymbol(p.dataset.symbol);
    });

    $('timeframes').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-tf]');
      if (b) setTf(b.dataset.tf);
    });

    $('searchForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const raw = $('symbolInput').value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!raw) return;
      const sym = /USDT$/.test(raw) ? raw : raw + 'USDT';
      const errEl = $('searchError');
      errEl.hidden = true;
      errEl.textContent = `'${raw}' 심볼을 찾을 수 없습니다. USDT 마켓 기준으로 입력해 주세요. (예: AVAX, LINK, PEPE)`;
      let exists = false;
      try {
        const set = await loadSymbolSet();
        exists = set.has(sym);
      } catch (err) {
        // 목록을 못 받아오면 직접 조회로 확인
        try {
          const t = await fetchTicker(sym);
          exists = !!(t && t.lastPrice);
        } catch (e2) { exists = false; }
      }
      if (!exists) { errEl.hidden = false; return; }
      setSymbol(sym);
    });

    $('curToggle').addEventListener('click', () => {
      const fx = Math.max(1, readNum($('fxInput'), 1400));
      const cur = readNum($('seedInput'), 0);
      if (state.seedCur === 'KRW') {
        state.seedCur = 'USD';
        $('seedInput').value = (cur / fx).toFixed(2);
      } else {
        state.seedCur = 'KRW';
        $('seedInput').value = Math.round(cur * fx).toLocaleString('en-US');
      }
      $('curToggle').textContent = state.seedCur;
      updateCalc();
      persist();
    });

    $('splitToggle').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-split]');
      if (b) setSplit(+b.dataset.split);
    });

    $('scanBtn').addEventListener('click', () => runScanner());
    $('scanList').addEventListener('click', (e) => {
      const row = e.target.closest('.scan-row');
      if (row && row.dataset.symbol) pickFromScan(row.dataset.symbol);
    });

    ['seedInput', 'riskInput', 'levInput', 'fxInput'].forEach(id => {
      $(id).addEventListener('input', () => {
        if (id === 'seedInput' && state.seedCur === 'KRW') {
          const digits = $('seedInput').value.replace(/[^\d]/g, '');
          $('seedInput').value = digits ? Number(digits).toLocaleString('en-US') : '';
        }
        updateCalc();
        persist();
      });
    });

    let rt = null;
    const onResize = () => {
      clearTimeout(rt);
      rt = setTimeout(() => Chart.resize(), 120);
    };
    window.addEventListener('resize', onResize);
    if (window.ResizeObserver) {
      new ResizeObserver(onResize).observe($('chartWrap'));
    }

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && Date.now() - state.lastFetch > REFRESH_MS) load({ silent: true });
    });
  }

  /* ---------------- 시작 ---------------- */
  function boot() {
    restore();
    // pill/TF 초기 상태 복원
    const pills = $('pills');
    let matched = false;
    pills.querySelectorAll('.pill').forEach(p => {
      const on = p.dataset.symbol === state.symbol;
      p.classList.toggle('is-active', on);
      p.setAttribute('aria-selected', on ? 'true' : 'false');
      if (on) matched = true;
    });
    if (!matched) {
      const el = document.createElement('button');
      el.className = 'pill custom is-active';
      el.dataset.symbol = state.symbol;
      el.textContent = baseAsset(state.symbol);
      el.setAttribute('role', 'tab');
      pills.appendChild(el);
    }
    document.querySelectorAll('#timeframes button').forEach(b => {
      const on = b.dataset.tf === state.tf;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    $('curToggle').textContent = state.seedCur;
    renderSplit();

    Chart.init($('chart'), $('chartWrap'), $('chartTip'));
    bind();
    fetchFx();
    load();

    setInterval(() => load({ silent: true }), REFRESH_MS);
    setInterval(updateCountdown, 1000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();

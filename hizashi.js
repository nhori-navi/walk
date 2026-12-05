// 版52：日差しを考えた道選び（日陰を選ぶ／日なたを選ぶ）
// ・道の好みの「☀ 日差し」（#sunMode：0 気にしない／1 日陰を選ぶ／2 日なたを選ぶ）と出発の時刻（#sunT：今・30分後・1時間後・2時間後）
// ・建物と木は OpenStreetMap。約1km四方（0.01°）のマスごとに Overpass で取り、端末に保存（'sb:' ＋マス、60日、120マスまで）
//   建物の高さ：height → building:levels×3m → 種類から見当（戸建て7m・マンション12m など）。木：林・森の中、並木・1本の木のまわり（高さ8〜10m）
// ・日陰の判定：その点から太陽の方向へ2.5mずつ進み、建物や木の高さが「進んだ距離×太陽の高さの tan」より高ければ日陰（目の高さ1.5mを引く）
// ・道の網の線（edge）ごとに12mおきに調べて e.sf（日なたの割合）を付け、astar で 日陰を選ぶ＝×(1＋0.6×日なた)・日なたを選ぶ＝×(1＋0.6×日陰)
// ・太陽が8°未満（夜・朝夕）なら考えない。範囲が広すぎる（30マス超）・建物のデータが取れないときも考えない（カードに理由）
// ・ルートの上に、避けたいほうの区間を色で重ねる（日陰を選ぶ＝オレンジ、日なたを選ぶ＝青みの灰色）。カードに日なた・日陰の割合
(function () {
  const $id = id => document.getElementById(id);
  const SUN_LOW = 8, SUN_F = 0.6, ST = 0.01, ST_MAX = 30, ST_KEEP = 120, ST_LIFE = 60 * 864e5, EYE = 1.5, STEP = 2.5, SAMP = 12;

  // ---------- 太陽の位置（高さ・方位）。base.js の sunAlt と同じ式に方位を足したもの ----------
  function sunPos(lng, lat, t) {
    const R = Math.PI / 180, d = (t - 946728000000) / 864e5;
    const g = (357.529 + 0.98560028 * d) * R, q = 280.459 + 0.98564736 * d;
    const L = (q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * R, e = (23.439 - 0.00000036 * d) * R;
    const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)), dec = Math.asin(Math.sin(e) * Math.sin(L));
    const ha = (280.46061837 + 360.98564736629 * d + lng) * R - ra, la = lat * R;
    const alt = Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(ha));
    let az = Math.atan2(-Math.sin(ha), Math.cos(la) * Math.tan(dec) - Math.sin(la) * Math.cos(ha)); // 北から時計回り
    if (az < 0) az += 2 * Math.PI;
    return {alt: alt / R, az};
  }
  window.sunPos = sunPos;
  const sunMode = () => Number(($id('sunMode') || {}).value) || 0;
  const sunTime = () => Date.now() + (Number(($id('sunT') || {}).value) || 0) * 60000;
  const hm = t => { const d = new Date(t); return d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0'); };

  // ---------- 建物と木のデータ（マスごと） ----------
  let sMeta = loadJSON('walk_sun_meta', '{}');
  const saveMeta = () => lsSet('walk_sun_meta', JSON.stringify(sMeta));
  const sKey = (x, y) => x + '_' + y, sBB = k => { const [x, y] = k.split('_').map(Number); return {w: x * ST, s: y * ST, e: (x + 1) * ST, n: (y + 1) * ST}; };
  const sMem = new Map();
  function bHeight(t) {
    const h = parseFloat(String(t.height || '').replace(/[^\d.]/g, ''));
    if (h > 0) return Math.min(h, 150);
    const lv = parseFloat(t['building:levels']);
    if (lv > 0) return Math.min(lv * 3 + 1, 150);
    const b = t.building;
    if (/^(house|detached|semidetached_house|terrace|bungalow|farm)$/.test(b)) return 7;
    if (/^(apartments|dormitory|school|university|college|hospital|hotel|office|commercial|public|civic|government)$/.test(b)) return 12;
    if (/^(retail|supermarket|industrial|warehouse|kindergarten|train_station|transportation)$/.test(b)) return 8;
    if (/^(garage|garages|shed|carport|roof|hut|kiosk|toilets|service)$/.test(b)) return 3;
    return 6;
  }
  // Overpass の答えを小さな形に：b＝[高さ, [経度,緯度,…]]、w＝林の多角形、r＝並木の線、t＝1本の木 [経度,緯度]
  function pack(els) {
    const o = {b: [], w: [], r: [], t: []};
    const flat = g => { const a = []; g.forEach(p => a.push(+p.lon.toFixed(6), +p.lat.toFixed(6))); return a; };
    els.forEach(e => {
      const t = e.tags || {};
      if (e.type === 'node' && t.natural === 'tree') o.t.push([+e.lon.toFixed(6), +e.lat.toFixed(6)]);
      else if (e.type === 'way' && e.geometry && e.geometry.length >= 2) {
        if (t.building && t.building !== 'no' && e.geometry.length >= 4) o.b.push([bHeight(t), flat(e.geometry)]);
        else if (t.natural === 'tree_row') o.r.push(flat(e.geometry));
        else if ((t.natural === 'wood' || t.landuse === 'forest') && e.geometry.length >= 4) o.w.push(flat(e.geometry));
      }
    });
    return o;
  }
  async function getS(k, onNew) {
    const now = Date.now(), m = sMeta[k];
    if (sMem.has(k)) return sMem.get(k);
    if (m && now - m[0] < ST_LIFE) { try { const v = await cacheGet('sb:' + k); if (v) { m[1] = now; sMem.set(k, v); return v; } } catch (e) {} }
    const box = bboxStr(sBB(k));
    const els = await ovpQueue(`[out:json][timeout:40];(way["building"](${box});way["natural"~"^(wood|tree_row)$"](${box});way["landuse"="forest"](${box});node["natural"="tree"](${box}););out tags geom qt;`, OVP_LIMIT);
    const v = pack(els);
    if (onNew) onNew();
    sMem.set(k, v);
    try {
      await cachePut('sb:' + k, v); sMeta[k] = [now, now];
      const old = Object.keys(sMeta).filter(x => x !== k && now - sMeta[x][0] >= ST_LIFE)
        .concat(Object.keys(sMeta).sort((a, b) => sMeta[b][1] - sMeta[a][1]).slice(ST_KEEP));
      [...new Set(old)].forEach(x => { delete sMeta[x]; sMem.delete(x); cacheDel('sb:' + x).catch(() => {}); });
      saveMeta();
    } catch (e) {}
    return v;
  }

  // ---------- 日陰を調べる仕組み（メートルの平面に直して、25m の升目で探す） ----------
  const CELL = 25;
  function makeIndex(datas, lat0) {
    const kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110540;
    const X = lon => lon * kx, Y = lat => lat * ky;
    const obs = [], grid = new Map(), woods = [];
    let hmax = 0;
    const add = (o, x0, y0, x1, y1) => {
      const id = obs.push(o) - 1;
      for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++)
        for (let cy = Math.floor(y0 / CELL); cy <= Math.floor(y1 / CELL); cy++) {
          const k = cx + ',' + cy; let a = grid.get(k); if (!a) grid.set(k, a = []); a.push(id);
        }
    };
    const poly = (h, f, kind) => {
      const n = f.length / 2, xs = new Float64Array(n), ys = new Float64Array(n);
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = 0; i < n; i++) { xs[i] = X(f[2 * i]); ys[i] = Y(f[2 * i + 1]); x0 = Math.min(x0, xs[i]); x1 = Math.max(x1, xs[i]); y0 = Math.min(y0, ys[i]); y1 = Math.max(y1, ys[i]); }
      if ((x1 - x0) * (y1 - y0) > 4e6) return null;   // 2km四方を超える大きな林は升目に入れない（中にいるかだけ調べる）
      const o = {k: 'p', h, xs, ys, x0, y0, x1, y1, kind};
      add(o, x0, y0, x1, y1); hmax = Math.max(hmax, h); return o;
    };
    const seen = new Set();
    datas.forEach(d => {
      d.b.forEach(([h, f]) => { const s = f.slice(0, 4).join(); if (seen.has(s)) return; seen.add(s); poly(h, f, 'b'); });
      d.w.forEach(f => { const s = 'w' + f.slice(0, 4).join(); if (seen.has(s)) return; seen.add(s); const o = poly(10, f, 'w'); woods.push(o || polyOnly(f)); });
      d.r.forEach(f => { for (let i = 0; i + 3 < f.length; i += 2) { const a = [X(f[i]), Y(f[i + 1])], b = [X(f[i + 2]), Y(f[i + 3])], r = 3;
        add({k: 's', h: 8, a, b, r}, Math.min(a[0], b[0]) - r, Math.min(a[1], b[1]) - r, Math.max(a[0], b[0]) + r, Math.max(a[1], b[1]) + r); hmax = Math.max(hmax, 8); } });
      d.t.forEach(([lo, la]) => { const s = 't' + lo + ',' + la; if (seen.has(s)) return; seen.add(s); const c = [X(lo), Y(la)], r = 3;
        add({k: 'c', h: 8, c, r}, c[0] - r, c[1] - r, c[0] + r, c[1] + r); hmax = Math.max(hmax, 8); });
    });
    function polyOnly(f) { const n = f.length / 2, xs = new Float64Array(n), ys = new Float64Array(n); for (let i = 0; i < n; i++) { xs[i] = X(f[2 * i]); ys[i] = Y(f[2 * i + 1]); } return {k: 'p', h: 10, xs, ys, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys), kind: 'w'}; }
    return {X, Y, obs, grid, woods, hmax: Math.min(hmax, 60)};
  }
  function inPoly(o, x, y) {
    if (x < o.x0 || x > o.x1 || y < o.y0 || y > o.y1) return false;
    let c = false; const xs = o.xs, ys = o.ys, n = xs.length;
    for (let i = 0, j = n - 1; i < n; j = i++) if ((ys[i] > y) !== (ys[j] > y) && x < (xs[j] - xs[i]) * (y - ys[i]) / (ys[j] - ys[i]) + xs[i]) c = !c;
    return c;
  }
  function hit(o, x, y) {
    if (o.k === 'p') return inPoly(o, x, y);
    if (o.k === 'c') return (x - o.c[0]) ** 2 + (y - o.c[1]) ** 2 <= o.r * o.r;
    const ax = o.a[0], ay = o.a[1], dx = o.b[0] - ax, dy = o.b[1] - ay, L = dx * dx + dy * dy;
    let u = L ? ((x - ax) * dx + (y - ay) * dy) / L : 0; u = Math.max(0, Math.min(1, u));
    return (x - ax - u * dx) ** 2 + (y - ay - u * dy) ** 2 <= o.r * o.r;
  }
  // その点は日陰か（true＝日陰）
  function shaded(ix, sun, x, y) {
    for (const w of ix.woods) if (inPoly(w, x, y)) return true;
    const ta = Math.tan(sun.alt * Math.PI / 180), dx = Math.sin(sun.az), dy = Math.cos(sun.az);
    const dmax = Math.min(100, (ix.hmax - EYE) / ta);
    for (let s = STEP; s <= dmax; s += STEP) {
      const qx = x + dx * s, qy = y + dy * s, a = ix.grid.get(Math.floor(qx / CELL) + ',' + Math.floor(qy / CELL));
      if (!a) continue;
      const need = s * ta + EYE;
      for (const id of a) { const o = ix.obs[id]; if (o.h > need && hit(o, qx, qy)) return true; }
    }
    return false;
  }

  // ---------- ルートを計算する前に、道の網の線に日なたの割合を付ける ----------
  window.SUN_STATE = {k: 0, note: ''};
  const SS = window.SUN_STATE;
  let IX = null, IXkey = '', cover = null;
  function needBB() {
    const pts = [];
    const o = (typeof origin === 'function') ? origin() : null;
    if (o) pts.push(o);
    if (loopStart) pts.push(loopStart);
    if (dest && mode !== 'loop') pts.push(dest);
    vias.forEach(p => pts.push(p));
    if (!pts.length) return null;
    const m = mode === 'loop' ? Number($id('loopKm').value) * 1000 / 3.75 * 1.3 + 150 : 300 + Number($id('ext').value || 0) / 2;
    return bboxOf(pts, m);
  }
  async function sunPrep(g) {
    SS.k = 0; SS.note = ''; SS.t = 0; SUN.k = 0;
    const m = sunMode();
    if (!m || !g) return;
    const T = sunTime(), c = g.bb ? [(g.bb.w + g.bb.e) / 2, (g.bb.s + g.bb.n) / 2] : [139.38, 35.63];
    const sun = sunPos(c[0], c[1], T);
    SS.t = T; SS.alt = sun.alt;
    if (sun.alt < SUN_LOW) { SS.note = sun.alt < 0 ? `${hm(T)} は日が沈んでいるので、日差しは考えていません` : `${hm(T)} は日が低いので、日差しは考えていません（太陽の高さ ${Math.round(sun.alt)}°）`; return; }
    const bb = needBB(); if (!bb) return;
    const keys = [];
    for (let x = Math.floor(bb.w / ST); x <= Math.floor(bb.e / ST); x++) for (let y = Math.floor(bb.s / ST); y <= Math.floor(bb.n / ST); y++) keys.push(sKey(x, y));
    if (keys.length > ST_MAX) { SS.note = '範囲が広すぎるので、日差しは考えていません（建物のデータが多くなりすぎるため）'; return; }
    let done = 0, fresh = 0;
    const show = () => status(`日差しのための建物と木のデータを準備中…（${done}／${keys.length}マス${fresh ? `、うち${fresh}マスを新しく取得` : ''}）`);
    show(); await pause();
    const datas = [];
    try { await Promise.all(keys.map(k => getS(k, () => fresh++).then(v => { datas.push(v); done++; show(); }))); }
    catch (e) { SS.note = '建物のデータを取得できなかったので、日差しは考えていません'; return; }
    const ik = keys.slice().sort().join('|');
    if (ik !== IXkey) { IX = makeIndex(datas, c[1]); IXkey = ik; }
    cover = {w: Math.min(...keys.map(k => sBB(k).w)), e: Math.max(...keys.map(k => sBB(k).e)), s: Math.min(...keys.map(k => sBB(k).s)), n: Math.max(...keys.map(k => sBB(k).n))};
    const gk = ik + '|' + Math.round(T / 600000);   // 10分ごとに太陽を替える
    SS.sun = sun; SS.k = m; SUN.k = m; SS.nb = IX.obs.filter(o => o.kind === 'b').length;   // SUN は road.js の astar が見る
    if (g.sunKey === gk) return;
    status('日陰を計算しています…'); await pause();
    const ins = (lo, la) => lo >= cover.w && lo <= cover.e && la >= cover.s && la <= cover.n;
    for (const e of g.emap.values()) {
      const ax = g.lon[e.a], ay = g.lat[e.a], bx = g.lon[e.b], by = g.lat[e.b];
      if (!ins((ax + bx) / 2, (ay + by) / 2)) { e.sf = null; continue; }
      const n = Math.max(1, Math.round(e.w / SAMP)); let sunny = 0;
      for (let i = 0; i < n; i++) { const f = (i + 0.5) / n; if (!shaded(IX, sun, IX.X(ax + (bx - ax) * f), IX.Y(ay + (by - ay) * f))) sunny++; }
      e.sf = sunny / n;
    }
    g.sunKey = gk;
  }
  window.sunPrep = sunPrep;
  // 高さのデータを用意する所（目的地へ・周回・組み直し）で、続けて日差しも用意する
  const elev0 = ensureElev;
  ensureElev = async function (g) { await elev0.apply(this, arguments); try { await sunPrep(g); } catch (e) { SS.k = 0; SUN.k = 0; SS.note = '日差しの計算に失敗したので、考えていません'; } };

  // ---------- ルートの日なた・日陰（地図の色とカードの割合） ----------
  function routeSun() {
    if (!route || !IX || !SS.k || !SS.sun) return null;
    const key = SS.t + '|' + route.coords.length + '|' + route.coords[0] + '|' + route.coords[route.coords.length - 1];
    if (route._sun && route._sun.key === key) return route._sun;
    const ins = (lo, la) => cover && lo >= cover.w && lo <= cover.e && la >= cover.s && la <= cover.n;
    let sunM = 0, shM = 0, unk = 0; const bad = []; let run = null;
    const want = SS.k === 1 ? true : false;   // 色を付けるほう（日陰を選ぶ＝日なたの区間、日なたを選ぶ＝日陰の区間）
    const co = route.coords;
    for (let i = 0; i < co.length - 1; i++) {
      const a = co[i], b = co[i + 1], L = distM(a, b), n = Math.max(1, Math.round(L / 6));
      for (let k = 0; k < n; k++) {
        const f0 = k / n, f1 = (k + 1) / n, fm = (k + 0.5) / n, p = [a[0] + (b[0] - a[0]) * fm, a[1] + (b[1] - a[1]) * fm];
        const seg = L / n;
        if (!ins(p[0], p[1])) { unk += seg; run = null; continue; }
        const sunny = !shaded(IX, SS.sun, IX.X(p[0]), IX.Y(p[1]));
        if (sunny) sunM += seg; else shM += seg;
        if (sunny === want) {
          const p0 = [a[0] + (b[0] - a[0]) * f0, a[1] + (b[1] - a[1]) * f0], p1 = [a[0] + (b[0] - a[0]) * f1, a[1] + (b[1] - a[1]) * f1];
          if (run) run.push(p1); else { run = [p0, p1]; bad.push(run); }
        } else run = null;
      }
    }
    route._sun = {key, sunM, shM, unk, bad};
    return route._sun;
  }
  function drawSun() {
    const r = sunMode() ? routeSun() : null;
    try { setData('sunseg', r ? r.bad.map(c => ({type: 'Feature', properties: {k: SS.k}, geometry: {type: 'LineString', coordinates: c}})) : []); } catch (e) {}
  }
  const sum0 = showSummary;
  showSummary = function () {
    sum0.apply(this, arguments);
    drawSun();
    if (!route || !sunMode()) return;
    let h = '';
    const r = routeSun();
    if (r && r.sunM + r.shM > 0) {
      const tot = r.sunM + r.shM, sp = Math.round(r.sunM / tot * 100);
      h = `☀ 日なた ${sp}%・日陰 ${100 - sp}%（${hm(SS.t)} の太陽で計算）`;
      if (r.unk > tot) h += '　※ルートの半分以上は建物のデータの外です';
      if (SS.nb < 20) h += '　※この辺りは地図に建物がほとんど載っていません';
    } else if (SS.note) h = '☀ ' + SS.note;
    else if (!SS.k) h = '☀ 日差しは、ルートを計算し直すと考えます';
    if (h) $id('sub').insertAdjacentHTML('beforeend', '<br><span class="sunLine">' + esc(h) + '</span>');
  };

  // ---------- 選んだら計算し直す ----------
  ['sunMode', 'sunT'].forEach(id => $id(id).addEventListener('change', () => {
    $id('sunTRow').classList.toggle('ikOff', !sunMode());
    if (route || (dest && mode === 'to')) calc(); else drawSun();
  }));
  $id('sunTRow').classList.toggle('ikOff', !sunMode());
  const st = document.createElement('style');
  st.textContent = '.sunLine{color:#b9770e}body.dark .sunLine{color:#ffd27a}';
  document.head.appendChild(st);
  // 地図の色（ルートの線の下に太めに重ねる）
  function addLayer() {
    if (map.getSource('sunseg')) return;
    map.addSource('sunseg', {type: 'geojson', data: {type: 'FeatureCollection', features: []}});
    const l = {id: 'sunseg', type: 'line', source: 'sunseg', layout: {'line-cap': 'round', 'line-join': 'round'},
      paint: {'line-color': ['match', ['get', 'k'], 1, '#f39c12', '#5d6d7e'], 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 6, 17, 16], 'line-opacity': 0.6, 'line-emissive-strength': 1}};
    try { map.addLayer(l, map.getLayer('routeCasing') ? 'routeCasing' : undefined); } catch (e) { try { map.addLayer(l); } catch (e2) {} }
    drawSun();
  }
  if (map.loaded && map.loaded()) addLayer(); else map.on('load', addLayer);
  map.on('style.load', () => setTimeout(addLayer, 0));
})();

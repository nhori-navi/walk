// MichiMiru：本体（地図・追従・現在地・検索・出発地・目的地と経由地・お気に入り・ルートを出す流れ）
mapboxgl.accessToken = TOKEN;
// 初めの地図：前回の場所（約100m単位）→ なければ日本全体
const lastPos = loadJSON('walk_lastpos', 'null');
const map = new mapboxgl.Map({
  container: 'map', style: 'mapbox://styles/mapbox/standard',
  center: Array.isArray(lastPos) ? lastPos : JAPAN, zoom: Array.isArray(lastPos) ? 14 : JAPAN_Z, language: 'ja',
  config: {basemap: {lightPreset: themeState().preset}} // 版12：夜は初めから夜の地図で開く（白く光らないように）
});
map.addControl(new mapboxgl.NavigationControl(), 'top-right');

// ---------- 地図の準備 ----------
// 版48：自分で描く線・面・印には「自分で光る強さ」（emissive strength）を1に。
// Mapbox の夕方・夜の地図は照明で暗くなり、付けないと自分で描いたもの（歩いた道・踏破マス・ルートなど）まで暗く沈む
function addOwnLayer(l) {
  l.paint = Object.assign({}, l.paint || {});
  if (l.type === 'symbol') { l.paint['icon-emissive-strength'] = 1; l.paint['text-emissive-strength'] = 1; }
  else l.paint[l.type + '-emissive-strength'] = 1;
  map.addLayer(l);
}
map.on('load', () => {
  const empty = {type:'FeatureCollection', features:[]};
  map.addSource('acc', {type:'geojson', data:empty});
  addOwnLayer({id:'acc', type:'fill', source:'acc', paint:{'fill-color':['get', 'c'], 'fill-opacity':0.13, 'fill-outline-color':['get', 'c']}});
  ['mesh', 'off', 'vknown', 'walked', 'veh', 'net', 'cmp', 'route', 'poi', 'meshRem', 'tkLine', 'tkSt', 'tabiCity', 'tabiLine'].forEach(id => map.addSource(id, {type:'geojson', data:empty}));
  // 踏破マス：歩いた＝オレンジ、残り200m以下＝濃いオレンジ、完全制覇＝金色
  addOwnLayer({id:'mesh', type:'fill', source:'mesh', paint:{
    'fill-color':['match', ['get', 'c'], 'done', '#f1c40f', 'near', '#d35400', 'v', '#5dade2', '#f39c12'],
    'fill-opacity':['match', ['get', 'c'], 'done', 0.45, 'near', 0.3, 'v', 0.2, 0.22], 'fill-outline-color':['match', ['get', 'c'], 'v', '#3498db', '#e67e22']}}); // 版46：v＝乗り物で通っただけ（水色）
  addOwnLayer({id:'off', type:'line', source:'off',
    paint:{'line-color':'#888', 'line-width':2.5, 'line-dasharray':[1, 2], 'line-opacity':0.7}});
  // 版45：乗り物（電車以外）で通っただけの道（歩いた道の下に、細めの水色）
  addOwnLayer({id:'vknown', type:'line', source:'vknown', layout:{'line-cap':'round', 'line-join':'round'},
    paint:{'line-color':'#3498db', 'line-width':['interpolate', ['linear'], ['zoom'], 12, 2, 17, 7], 'line-opacity':0.45}});
  addOwnLayer({id:'walked', type:'line', source:'walked', layout:{'line-cap':'round', 'line-join':'round'},
    paint:{'line-color':'#2ecc71', 'line-width':['interpolate', ['linear'], ['zoom'], 12, 3, 17, 10], 'line-opacity':0.55}});
  addOwnLayer({id:'veh', type:'line', source:'veh', layout:{'line-cap':'round', 'line-join':'round'},
    paint:{'line-color':'#e74c3c', 'line-width':['interpolate', ['linear'], ['zoom'], 10, 2, 16, 6], 'line-opacity':0.6}});
  addOwnLayer({id:'net', type:'line', source:'net', paint:{
    'line-color':['match', ['get', 'k'], 'steps', NET_COLOR.steps, 'iso', NET_COLOR.iso, 'ng', NET_COLOR.ng, NET_COLOR.ok],
    'line-width':['match', ['get', 'k'], 'steps', 5, 2], 'line-opacity':0.85}});
  addOwnLayer({id:'cmp', type:'line', source:'cmp',
    paint:{'line-color':'#777', 'line-width':4, 'line-dasharray':[2, 1.5]}});
  addOwnLayer({id:'routeCasing', type:'line', source:'route', layout:{'line-cap':'round', 'line-join':'round'},
    paint:{'line-color':'#fff', 'line-width':9}});
  addOwnLayer({id:'route', type:'line', source:'route', layout:{'line-cap':'round', 'line-join':'round'},
    paint:{'line-color':'#1f6fd1', 'line-width':5}});
  const cv = document.createElement('canvas'); cv.width = cv.height = 24;
  const cx = cv.getContext('2d');
  cx.fillStyle = '#fff'; cx.strokeStyle = '#1f6fd1'; cx.lineWidth = 2;
  cx.beginPath(); cx.moveTo(6, 5); cx.lineTo(19, 12); cx.lineTo(6, 19); cx.closePath(); cx.fill(); cx.stroke();
  map.addImage('arrow', cx.getImageData(0, 0, 24, 24), {pixelRatio: 2});
  addOwnLayer({id:'routeArrow', type:'symbol', source:'route', layout:{
    'symbol-placement':'line', 'symbol-spacing':80, 'icon-image':'arrow',
    'icon-allow-overlap':true, 'icon-rotation-alignment':'map'}});
  addOwnLayer({id:'poi', type:'circle', source:'poi', paint:{
    'circle-radius':6, 'circle-color':['match', ['get', 'k'], 'shrine', POI.shrine.col, 'temple', POI.temple.col, POI.park.col],
    'circle-stroke-color':'#fff', 'circle-stroke-width':2}});
  // 旅の地図：歩いた市区町村は濃い色、乗り物で通っただけは薄い色。線は徒歩＝緑・電車＝紫・車＝オレンジ（直線でつないだ所は点線）
  addOwnLayer({id:'tabiCity', type:'fill', source:'tabiCity', paint:{'fill-color':['match', ['get', 'w'], 1, '#16a085', '#76d7c4'],
    'fill-opacity':['match', ['get', 'w'], 1, 0.45, 0.25], 'fill-outline-color':'#0e6655'}});
  const tabiCol = ['match', ['get', 'm'], 'train', TABI_MODE.train.col, 'car', TABI_MODE.car.col, TABI_MODE.walk.col];
  addOwnLayer({id:'tabiLine', type:'line', source:'tabiLine', filter:['==', ['get', 'g'], 0], layout:{'line-cap':'round', 'line-join':'round'},
    paint:{'line-color':tabiCol, 'line-width':3}});
  addOwnLayer({id:'tabiGap', type:'line', source:'tabiLine', filter:['==', ['get', 'g'], 1], paint:{'line-color':tabiCol, 'line-width':3, 'line-dasharray':[2, 2]}});
  // マスの中のまだ歩いていない道（赤い点線）
  addOwnLayer({id:'meshRem', type:'line', source:'meshRem', layout:{'line-cap':'round'},
    paint:{'line-color':'#c0392b', 'line-width':4, 'line-dasharray':[1, 1.5]}});
  // 東海道の地図：歩いた分はオレンジ、残りは灰色。道筋が分からない区間と七里の渡しは点線
  addOwnLayer({id:'tkLine', type:'line', source:'tkLine', filter:['==', ['get', 'g'], 0], layout:{'line-cap':'round', 'line-join':'round'},
    paint:{'line-color':['match', ['get', 'd'], 1, '#e67e22', '#7f8c8d'], 'line-width':5}});
  addOwnLayer({id:'tkGap', type:'line', source:'tkLine', filter:['==', ['get', 'g'], 1],
    paint:{'line-color':['match', ['get', 'd'], 1, '#e67e22', '#7f8c8d'], 'line-width':4, 'line-dasharray':[2, 2]}});
  addOwnLayer({id:'tkSt', type:'circle', source:'tkSt', paint:{'circle-radius':6,
    'circle-color':['match', ['get', 'd'], 1, '#e67e22', '#fff'], 'circle-stroke-color':'#a04000', 'circle-stroke-width':2}});
  addOwnLayer({id:'tkStName', type:'symbol', source:'tkSt', layout:{'text-field':['get', 'n'], 'text-size':12, 'text-offset':[0, 1.2], 'text-anchor':'top'},
    paint:{'text-color':'#6e2c00', 'text-halo-color':'#fff', 'text-halo-width':1.5}});
  map.on('click', 'poi', e => {
    if (pickMode || !e.features.length) return;
    const f = e.features[0];
    new mapboxgl.Popup({closeButton: false}).setLngLat(f.geometry.coordinates).setText(f.properties.t).addTo(map);
  });
  if (route) setData('route', line(route.coords));
  if (cmpCoords) setData('cmp', line(cmpCoords));
  drawNet(); drawTracks(); drawPois(); drawAcc();
});
// 地図の読み込みの失敗（地図の小さな画像ごとに出るので、1分に1回まで）
let mapErrAt = 0;
map.on('error', e => {
  if (Date.now() - mapErrAt < 60000) return;
  mapErrAt = Date.now(); showErr('地図の読み込みに失敗しました（' + jaErr(e.error || {}) + '）');
});
map.on('dragstart', () => { setFollow(false); touchedMap(); });
map.on('rotatestart', e => { if (e.originalEvent) { setFollow(false); touchedMap(); } });
map.on('touchstart', () => touchedMap());
map.on('mousedown', () => touchedMap());
map.on('click', e => {
  if (Date.now() - lpAt < 800) return; // 版18：長押しのあとの指を離したタップは使わない
  const p = [e.lngLat.lng, e.lngLat.lat];
  if (pickMode === 'from') { pickMode = null; setStart(p); }
  else if (pickMode === 'dest') { pickMode = null; destName = ''; setDest(p); }
  else if (pickMode === 'via') { pickMode = null; addVia(p); }
  else if (mapMode === 'tabi') tabiTap(e);
  else if (meshPopOpen()) closeMeshPop(); // 版10：マスの説明（版47 から下の帯）・赤い点線が出ているときは、ほかをタップすると消すだけ
  else if (!mapMode && $('meshChk').checked) {
    // 踏破マスを表示しているときは、タップしたマスの残りを出す（神社・寺・公園の印をタップしたときは除く）
    let onPoi = false;
    try { onPoi = map.queryRenderedFeatures(e.point, {layers: ['poi']}).length > 0; } catch (er) {}
    if (!onPoi) showMeshAt(p);
  }
});

// ---------- 版18：地図の長押し（パソコンは右クリック）で「この場所を…」 ----------
// 0.6秒、指を動かさずに押していたら枠を出す。地図を動かしたり2本指にしたら取りやめ。東海道・旅の地図・地図で場所を選んでいる間は出さない
let lpTimer = 0, lpStart = null, lpAt = 0, lpPt = null, lpMarker = null;
function lpCancel() { clearTimeout(lpTimer); lpTimer = 0; lpStart = null; }
function lpOpen(ll) {
  if (mapMode || pickMode || document.body.classList.contains('lp')) return;
  lpAt = Date.now(); lpPt = [ll.lng, ll.lat];
  if (lpMarker) lpMarker.remove();
  const el = document.createElement('div'); el.className = 'lpMk';
  lpMarker = new mapboxgl.Marker({element: el}).setLngLat(lpPt).addTo(map);
  const canVia = (dest && mode === 'to') || mode === 'loop';
  $('lpVia').style.display = canVia && vias.length < VIA_MAX ? '' : 'none';
  $('lpFrom').style.display = walk ? 'none' : '';
  document.body.classList.add('lp');
  if (CAN_VIB) { try { navigator.vibrate(30); } catch (er) {} }
}
function lpClose() { document.body.classList.remove('lp'); if (lpMarker) { lpMarker.remove(); lpMarker = null; } }
map.on('touchstart', e => {
  lpCancel();
  const t = e.originalEvent && e.originalEvent.touches;
  if (t && t.length > 1) return;
  lpStart = {x: e.point.x, y: e.point.y, ll: e.lngLat};
  lpTimer = setTimeout(() => { const s = lpStart; lpCancel(); if (s) lpOpen(s.ll); }, 600);
});
map.on('touchmove', e => { if (lpStart && Math.hypot(e.point.x - lpStart.x, e.point.y - lpStart.y) > 10) lpCancel(); });
map.on('touchend', lpCancel); map.on('touchcancel', lpCancel);
map.on('movestart', e => { if (e.originalEvent) lpCancel(); });
map.on('contextmenu', e => { lpCancel(); if (Date.now() - lpAt > 800) lpOpen(e.lngLat); }); // 右クリック（スマホの長押しでも来ることがある）
$('lpNo').onclick = lpClose;
$('lpDest').onclick = () => {
  const p = lpPt; lpClose();
  if (typeof rmSet === 'function' && $('rmode').value === 'loop') rmSet('to');
  destName = ''; setDest(p); showTab('route');
};
$('lpVia').onclick = () => { const p = lpPt; lpClose(); addVia(p); showTab('route'); };
$('lpFrom').onclick = () => { const p = lpPt; lpClose(); setStart(p); showTab('route'); };

// ---------- 追従と向き ----------
// 地図の右下の「現在地に戻る」ボタン（追従がOFFのときだけ出す）
const reBtn = document.createElement('button');
reBtn.id = 'reBtn'; reBtn.textContent = '◎ 現在地に戻る';
$('map').appendChild(reBtn);
$('map').appendChild($('mbar')); // 東海道・旅の地図の帯は、地図の下の端に置く
reBtn.onclick = () => setFollow(true);
let followTimer = null;
function setFollow(v) {
  follow = v; $('followBtn').textContent = follow ? '追従：ON' : '追従：OFF';
  reBtn.style.display = follow ? 'none' : 'block';
  if (v) { clearTimeout(followTimer); cam(); }
}
// 歩行中に地図を触ったら、最後に触ってから20秒で追従に戻す
// 版28：東海道の地図・旅の地図を開いている間は戻さない（開いた地図が20秒で今いる場所へ飛んでしまっていた）
function touchedMap() {
  if (follow) return;
  clearTimeout(followTimer);
  if (walk && $('autoFollowChk').checked) followTimer = setTimeout(() => { if (walk && !follow && !mapMode) setFollow(true); }, 20000);
}
function cam() {
  if (!follow || !pos) return;
  const o = {center: pos, duration: 600};
  if (headingUp && heading !== null) o.bearing = heading;
  lastCam = Date.now(); map.easeTo(o);
}
function maybeRotate() {
  if (!headingUp || !follow || heading === null) return;
  if (Date.now() - lastCam < 300) return;
  const d = Math.abs(((heading - map.getBearing()) % 360 + 540) % 360 - 180);
  if (d >= 3) cam();
}
function feedHeading(h, w) {
  const r = h * Math.PI / 180;
  hx = hx * (1 - w) + Math.cos(r) * w; hy = hy * (1 - w) + Math.sin(r) * w;
  heading = (Math.atan2(hy, hx) * 180 / Math.PI + 360) % 360;
  if (posMarker) { posMarker.setRotation(heading); arw.style.display = 'block'; }
  maybeRotate();
}
window.addEventListener('deviceorientationabsolute', e => {
  if (e.alpha == null) return;
  gotOri = true;
  const ang = (screen.orientation && screen.orientation.angle) || 0;
  lastCompass = Date.now();
  feedHeading((360 - e.alpha + ang) % 360, 0.15);
});
// iPhone：向きのセンサーは、ボタンを押したその場で許可を求める。方位は磁北なので、偏角の近似で真北に直す（YamaMiru と同じ式、西が正）
let oriAsked = false;
function iosHeading(e) {
  if (e.webkitCompassHeading == null || isNaN(e.webkitCompassHeading)) return;
  gotOri = true;
  const p = origin() || [139, 36], decl = 7.5 + 0.3 * (p[1] - 36) - 0.05 * (p[0] - 139);
  const ang = (screen.orientation && screen.orientation.angle) || 0;
  lastCompass = Date.now();
  feedHeading(((e.webkitCompassHeading - decl + ang) % 360 + 360) % 360, 0.15);
}
async function askOri() {
  if (oriAsked || typeof DeviceOrientationEvent === 'undefined' || typeof DeviceOrientationEvent.requestPermission !== 'function') return true;
  try {
    const r = await DeviceOrientationEvent.requestPermission();
    if (r !== 'granted') { status('向きのセンサーが許可されませんでした。歩き出すと、進む方向から向きを取ります'); return false; }
    oriAsked = true; window.addEventListener('deviceorientation', iosHeading); return true;
  } catch (e) { status('向きのセンサーの許可を確認できませんでした（' + jaErr(e) + '）'); return false; }
}
$('followBtn').onclick = () => setFollow(!follow);
$('headBtn').onclick = () => {
  if (!headingUp && noSensor()) { status('「向き：進行方向」はスマホで使えます（この端末には向きのセンサーがありません）'); return; }
  if (!headingUp) askOri(); // iPhone は押したその場で許可を求める必要がある
  headingUp = !headingUp;
  $('headBtn').textContent = headingUp ? '向き：進行方向' : '向き：北が上';
  if (headingUp) {
    if (heading === null) status('向きの情報を待っています（コンパス、または歩き出すと取得します）…');
    setFollow(true);
  } else map.easeTo({bearing: 0, duration: 500});
};

// ---------- 現在地 ----------
// 位置情報のエラーを日本語で（同じエラーは繰り返し並べない）
const GEO_MSG = {
  0: 'このブラウザは位置情報に対応していません。',
  1: '位置情報が許可されていません。アドレス欄の左のマーク →「権限」→ 位置情報を「許可」にして、読み込み直してください。',
  2: '現在地が取れません（屋内・電波の弱い場所、端末の位置情報がオフなど）。',
  3: '現在地の取得が時間切れになりました。続けて試しています。'};
function onGeoErr(e) {
  const code = e && GEO_MSG[e.code] ? e.code : 2;
  if (geoErr === code) return;
  geoErr = code;
  if (!pos) showErr(GEO_MSG[code] + '🟢 出発の「地図で選ぶ」でルートは作れます。');
  updLoc();
}
if ('geolocation' in navigator) {
  navigator.geolocation.watchPosition(onPos, onGeoErr, {enableHighAccuracy: true, maximumAge: 2000, timeout: 20000});
} else onGeoErr({code: 0});
if (!Array.isArray(lastPos)) status('地図をタップするか、目的地を検索してください。現在地が取れないときは「出発地を地図で選ぶ」で出発地を決められます。');

// 現在地の行（精度・粗いとき・エラー）
function updLoc() {
  let h;
  if (pos) {
    h = `現在地：精度 約${fmtAcc(posAcc)}（${hm(new Date(posAt))}）`;
    if (isRough()) h += '<br><span style="color:#c0392b">ずれが大きいため、ルートの出発地・到着の判定・道のデータの先読みには使っていません</span>';
  } else h = geoErr !== null ? `<span style="color:#c0392b">${esc(GEO_MSG[geoErr])}</span>` : '現在地を取得中…';
  if (startPt) h += '<br><b style="color:#1e7e34">出発地：地図で選んだ場所（緑の印）</b>';
  $('loc').innerHTML = h;
}
// 精度の円（粗いときは灰色）
function drawAcc() {
  if (!pos || posAcc === null) { setData('acc', []); return; }
  const r = Math.min(posAcc, 20000), ring = [];
  for (let i = 0; i <= 48; i++) ring.push(offsetPt(pos, i * 7.5, r));
  setData('acc', [{type:'Feature', properties:{c: isRough() ? '#888' : '#1e90ff'}, geometry:{type:'Polygon', coordinates:[ring]}}]);
}
// 前回の場所：精度100m以内の位置を約100m単位に丸めて、1分に1回まで保存
let lastPosSaved = 0;
function saveLastPos() {
  if (Date.now() - lastPosSaved < 60000) return;
  lastPosSaved = Date.now();
  lsSet('walk_lastpos', JSON.stringify([Math.round(pos[0] * 1000) / 1000, Math.round(pos[1] * 1000) / 1000]));
}
let waitCalc = false, roughOk = false;
function onPos(p) {
  const c = p.coords, first = !posMarker, wasRough = isRough();
  pos = [c.longitude, c.latitude]; posAcc = c.accuracy; posAt = Date.now(); geoErr = null;
  const rough = isRough();
  if (first) {
    const el = document.createElement('div'); el.className = 'me';
    el.innerHTML = '<div class="arw"></div><div class="dot"></div>';
    arw = el.querySelector('.arw');
    posMarker = new mapboxgl.Marker({element: el, rotationAlignment: 'map'}).setLngLat(pos).addTo(map);
    if (heading !== null) { posMarker.setRotation(heading); arw.style.display = 'block'; }
    if (!startPt) map.jumpTo({center: pos, zoom: posAcc <= ROUGH_M ? 15 : posAcc <= 1000 ? 14 : 12}); // ずれが大きいときは広めに
    // 版51：ずれが小さいときの案内は、ルートタブの緑の1行と同じなので出さない
    if (!dest && !startPt && rough) status(`現在地のずれが大きい（約${fmtAcc(posAcc)}）ので、ルートを作るときは🟢 出発の「地図で選ぶ」を使うか、精度がよくなるのを待ってください。`);
  } else posMarker.setLngLat(pos);
  posMarker.getElement().classList.toggle('rough', rough);
  drawAcc(); updLoc();
  if (!rough) {
    saveLastPos();
    if (first || wasRough) setTimeout(prefetch, 300); // 周りの道のデータを先に準備（精度がよくなってから）
    roughOk = false;
    if (waitCalc && !startPt) { waitCalc = false; calc(); } // 精度がよくなったら、待っていた計算をする
  }
  if (Date.now() - lastCompass > 3000 && c.heading != null && !isNaN(c.heading) && c.speed > 0.7 && c.accuracy <= REC_M) feedHeading(c.heading, 0.5);
  // 版20：アプリ版で裏の記録が動いているときは、裏の記録の位置（p.bg）だけを記録に使う（二重に数えない）
  if (walk && (p.bg || typeof BG === 'undefined' || !BG.on)) walkStep(c, p.bg ? p.timestamp : 0);
  if (!(startPt && !walk)) cam();
  updateRemain();
  if (typeof tripOnPos === 'function') tripOnPos(); // 版14：降りる駅に着いたら、目的地までのルートに切り替える
  if (typeof ovPos === 'function') ovPos(p);        // 版23：アプリ版で重ねたアプリ（MeguMiru）に位置を渡す
  if (typeof meguNearCheck === 'function') meguNearCheck(p); // 版27：近くのまだ行っていない場所（MeguMiru）を通知
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && 'geolocation' in navigator)
    navigator.geolocation.getCurrentPosition(onPos, () => {}, {enableHighAccuracy: true, maximumAge: 0, timeout: 15000});
});

// ---------- 出発地を地図で選ぶ ----------
function setStart(p) {
  startPt = p; loopStart = null; waitCalc = false; hideWarn();
  if (startMarker) startMarker.remove();
  startMarker = new mapboxgl.Marker({color: '#27ae60'}).setLngLat(p).addTo(map);
  $('fromClear').style.display = '';
  setFollow(false); updLoc();
  if (!graph) setTimeout(prefetch, 300);
  if (dest && mode === 'to') calc('to');
  else if (mode === 'loop' && route) calc('loop');
  else status('出発地を決めました。目的地を検索するか「地図で指定」、または「周回コースを作る」を押してください。');
}
function clearStart() {
  startPt = null; loopStart = null;
  if (startMarker) { startMarker.remove(); startMarker = null; }
  $('fromClear').style.display = 'none'; updLoc();
}
const pickFrom = () => { pickMode = 'from'; status('出発地にする場所を地図でタップしてください。'); };
$('fromBtn').onclick = pickFrom;
$('fromClear').onclick = () => { clearStart(); if (dest || route) calc(); else status('現在地から出発します。'); };
// 出発地に使えないときの黄色の帯
function showWarn(m, force) {
  $('warnText').textContent = m; $('warnForce').style.display = force ? '' : 'none'; $('warn').style.display = 'block';
}
function hideWarn() { $('warn').style.display = 'none'; }
$('warnPick').onclick = () => { hideWarn(); pickFrom(); };
$('warnForce').onclick = () => { roughOk = true; hideWarn(); calc(); };
// ルートの出発地を決める。使えなければ黄色の帯を出して null（精度がよくなったら自動で計算）
function originOrWarn() {
  if (startPt) return startPt;
  if (!pos) {
    showWarn('現在地がまだ分かりません。「出発地を地図で選ぶ」で出発地を決めると計算できます（現在地が取れたら自動で計算します）。', false);
    waitCalc = true; return null;
  }
  if (isRough() && !roughOk) {
    showWarn(`現在地のずれが大きい（約${fmtAcc(posAcc)}）ため、出発地に使っていません。「出発地を地図で選ぶ」を押すか、精度がよくなるのを待ってください（よくなったら自動で計算します）。`, true);
    waitCalc = true; return null;
  }
  return pos;
}

// ---------- 検索（名称：OpenStreetMap／住所：国土地理院） ----------
$('searchBtn').onclick = doSearch;
$('search').addEventListener('keydown', e => { if (e.key === 'Enter') doSearch(); });
let searching = false, lastNomi = 0;
async function doSearch() {
  const q = $('search').value.trim(); if (!q || searching) return;
  searching = true;
  $('hits').innerHTML = '<div class="small">検索中…</div>';
  try {
    const [a, b] = await Promise.all([searchOsm(q), searchGsi(q)]);
    const all = a.concat(b);
    $('hits').innerHTML = '';
    all.forEach(h => {
      const d = document.createElement('div'); d.className = 'hit';
      d.innerHTML = `<b>${esc(h.name)}</b><br><span class="small">${esc(h.sub)}</span>`;
      d.onclick = () => { $('hits').innerHTML = ''; destName = h.name; setDest(h.p); };
      $('hits').appendChild(d);
    });
    if (!all.length) $('hits').innerHTML = '<div class="small">見つかりませんでした。別の言い方で試すか「地図で指定」を使ってください。</div>';
  } finally { searching = false; }
}
// 名称検索（Nominatim）。1秒に1回までの決まりを守る。近くを優先する範囲の中心は約500m単位に丸める
async function searchOsm(q) {
  try {
    const wait = lastNomi + 1100 - Date.now();
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    lastNomi = Date.now();
    let vb = '';
    const c0 = origin() || (map.getZoom() >= 9 ? map.getCenter().toArray() : null);
    if (c0) { const c = round500(c0), d = 0.3; vb = `&viewbox=${(c[0] - d).toFixed(3)},${(c[1] + d).toFixed(3)},${(c[0] + d).toFixed(3)},${(c[1] - d).toFixed(3)}`; }
    const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(q)}&countrycodes=jp&accept-language=ja&limit=5${vb}`);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    return j.map(x => ({name: x.name || x.display_name.split(',')[0], sub: x.display_name, p: [Number(x.lon), Number(x.lat)]}));
  } catch (e) { showErr('名称検索：' + jaErr(e)); return []; }
}
// 住所検索（国土地理院）。検索した文字だけを送る。出発地に近い順に5件
async function searchGsi(q) {
  try {
    const r = await fetch('https://msearch.gsi.go.jp/address-search/AddressSearch?q=' + encodeURIComponent(q));
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    let list = (Array.isArray(j) ? j : []).filter(f => f && f.geometry && Array.isArray(f.geometry.coordinates))
      .map(f => ({name: (f.properties && f.properties.title) || '', sub: '住所（国土地理院）', p: f.geometry.coordinates.map(Number)}))
      .filter(h => h.name && isFinite(h.p[0]) && isFinite(h.p[1]));
    const o = origin();
    if (o) list.sort((a, b) => distM(o, a.p) - distM(o, b.p));
    return list.slice(0, 5);
  } catch (e) { showErr('住所検索：' + jaErr(e)); return []; }
}

// ---------- 目的地・経由地・周回 ----------
$('pickBtn').onclick = () => { pickMode = 'dest'; status('地図上の目的地をタップしてください。'); };
$('viaBtn').onclick = () => {
  if (!(dest && mode === 'to') && mode !== 'loop') { status('先に目的地を決めるか、周回コースを作ってください。'); return; }
  if (vias.length >= VIA_MAX) { status(`経由地は${VIA_MAX}か所までです。`); return; }
  pickMode = 'via'; status(`通りたい場所（経由地${vias.length + 1}）をタップしてください。タップした順に通ります。`);
};
// 経由地のマーク（番号付き）を描き直す
function drawVias() {
  viaMarkers.forEach(m => m.remove());
  viaMarkers = vias.map((p, i) => {
    const el = document.createElement('div'); el.className = 'vmk'; el.textContent = i + 1;
    return new mapboxgl.Marker({element: el}).setLngLat(p).addTo(map);
  });
  $('viaUndo').disabled = $('viaClear').disabled = !vias.length;
}
function clearVia() { vias = []; drawVias(); }
function setDest(p) {
  dest = p; clearVia(); if (typeof clearTrip === 'function') clearTrip(); // 版14：目的地を選び直したら、電車をはさむルートは外す
  if (destMarker) destMarker.remove();
  destMarker = new mapboxgl.Marker({color: '#c0392b'}).setLngLat(p).addTo(map);
  $('recalcBtn').disabled = false; $('favAdd').disabled = false;
  if (typeof trPrep === 'function') trPrep(); // 版15：電車をはさむときのために、駅の準備を裏で始める
  calc('to');
}
function addVia(p) {
  if (vias.length >= VIA_MAX) return;
  vias.push(p); drawVias();
  calc();
}
$('viaUndo').onclick = () => { vias.pop(); drawVias(); calc(); };
$('viaClear').onclick = () => { clearVia(); calc(); };
$('recalcBtn').onclick = () => (walk && route) ? reroute('manual') : calc(); // 版11：歩行中は「組み直す」
$('ext').onchange = () => { if (dest && mode === 'to') calc('to'); };
$('unexp').onchange = () => { if (route) calc(); };
// 版45：乗り物で通った道の扱い（未踏破のまま／半分／歩いた道と同じ）。覚えておく
{ const v = getLS('walk_vehknown'); if (v === '0' || v === '0.5' || v === '1') $('vehKnown').value = v; }
$('vehKnown').onchange = () => { lsSet('walk_vehknown', $('vehKnown').value); if (route) calc(); };
$('slope').onchange = () => { if (route) calc(); };
$('foot').onchange = () => { if (route) calc(); };
$('poiN').onchange = () => { if (route && poiKinds().length) calc(); };
$('omMixChk').checked = getLS('walk_ommix') !== '0'; // 版33
$('omMixChk').onchange = () => lsSet('walk_ommix', $('omMixChk').checked ? '1' : '0');
['poiShrine', 'poiTemple', 'poiPark', 'poiMegu', 'poiMesh'].forEach(id => $(id).onchange = () => {
  if (poiKinds().length && mode === 'to' && $('ext').value === '0') { $('ext').value = '500'; status('寄り道のため、延長を＋500mにしました（寄り道で遠回りしてよい上限です）'); }
  if (route) calc();
});
$('poiShow').onchange = () => {
  if ($('poiShow').checked && !graph) status('ルートを一度計算すると、その範囲の神社・寺・公園が表示されます。');
  drawPois();
};
$('routeClear').onclick = () => {
  clearRoute(); clearVia(); clearStart(); hideWarn(); waitCalc = false; roughOk = false; loopStart = null; mode = 'to'; clearTrip();
  dest = null; if (destMarker) { destMarker.remove(); destMarker = null; }
  $('favAdd').disabled = true; $('recalcBtn').disabled = true;
  $('rem').textContent = '行き先を決めてください'; $('calcNote').textContent = '';
  if (typeof updRc === 'function') updRc();
  status(walk ? 'ルートを消しました。記録はそのまま続けています。' : 'ルートを消しました。真ん中の「🚶 記録開始」で記録だけできます。');
  renderHud();
};
$('loopBtn').onclick = () => {
  if (typeof rmSet === 'function') rmSet('loop');
  dest = null; clearVia(); loopStart = null; clearTrip();
  if (destMarker) { destMarker.remove(); destMarker = null; }
  $('favAdd').disabled = true; $('recalcBtn').disabled = false;
  calc('loop');
};
$('altBtn').onclick = () => {
  if (cands.length < 2) return;
  candIdx = (candIdx + 1) % cands.length; showRoute();
};
$('cmpChk').addEventListener('change', () => {
  if ($('cmpChk').checked) { if (route && !route.loop) fetchCmp(route.pts); }
  else { cmpCoords = null; cmpText = ''; setData('cmp', []); showSummary(); }
});
$('netChk').onchange = () => {
  if ($('netChk').checked && !graph) status('ルートを一度計算すると、その範囲の道が表示されます。');
  drawNet();
};
// 版10：取り直す前に確かめる（道と神社・寺・公園のデータだけを消す。標高・旅の地図・東海道のデータは残す）
$('netReset').onclick = () => {
  const n = Object.keys(tileMeta).length;
  $('netAskText').textContent = `端末に保存している道のデータ（${n}マス）と神社・寺・公園のデータを消して、次の計算で取り直します。混んでいると時間がかかります。よろしいですか？`;
  $('netAsk').style.display = 'block';
};
$('netNo').onclick = () => { $('netAsk').style.display = 'none'; };
$('netYes').onclick = async () => {
  $('netAsk').style.display = 'none';
  graph = null; tileMeta = {}; saveTileMeta(); tileMem.clear();
  try { (await cacheKeys()).filter(k => /^(t2:|tp:|a\d|pa\d)/.test(String(k))).forEach(k => cacheDel(k).catch(() => {})); } catch (e) {}
  drawNet(); drawTracks();
  status('保存していた道のデータを消しました。次の計算で取り直します。');
  if (route) calc();
};

// ---------- お気に入り ----------
function saveFavs() {
  lsSet('walk_favs', JSON.stringify(favs));
  renderFavs();
}
function renderFavs() {
  $('favBar').innerHTML = favs.map((f, i) => `<button class="fav" data-go="${i}">★${esc(f.name)}</button>`).join('');
  $('favBar').querySelectorAll('button').forEach(b => b.onclick = () => {
    const f = favs[Number(b.dataset.go)]; destName = f.name; $('hits').innerHTML = ''; setDest(f.p);
  });
  $('favList').innerHTML = favs.length
    ? favs.map((f, i) => `<div>${esc(f.name)}　<button data-del="${i}">削除</button></div>`).join('')
    : '<div class="small">まだ登録がありません</div>';
  $('favList').querySelectorAll('button').forEach(b =>
    twoStep(b, '削除', () => { favs.splice(Number(b.dataset.del), 1); saveFavs(); }));
}
$('favAdd').onclick = () => {
  if (!dest) return;
  $('favName').value = destName || '';
  $('favForm').style.display = 'block'; $('favName').focus();
};
$('favCancel').onclick = () => { $('favForm').style.display = 'none'; };
$('favSave').onclick = () => {
  const name = $('favName').value.trim();
  if (!name || !dest) return;
  favs.push({name, p: dest}); saveFavs();
  $('favForm').style.display = 'none'; status(name + 'を登録しました。');
};
renderFavs();

// ---------- ルートを出す ----------
function clearRoute() {
  if ($('calcNote')) $('calcNote').textContent = '';
  if ($('candList')) $('candList').innerHTML = '';
  route = null; cands = []; candIdx = 0; lastRemain = null;
  $('altBtn').disabled = true; updWalkBtn();
  cmpCoords = null; cmpText = ''; setData('route', []); setData('cmp', []); $('sub').innerHTML = '';
  drawProf(); drawStops();
}
// 版10：計算の状態（ルートが出ないとき、ui.js がルートのカードに理由を出す）。k：idle／calc／wait／fail／ok
let calcState = {k: 'idle', msg: ''};
async function calc(m) {
  if (m) mode = m;
  if (busy) { pending = true; return; }
  if (mode === 'to' && !dest) return;
  if (!(mode === 'loop' && loopStart) && !originOrWarn()) { calcState = {k: 'wait', msg: $('warnText').textContent}; return; }
  hideWarn(); waitCalc = false;
  // 版11：歩行中に経由地を足したときなどは、もう通った経由地を外してから計算する
  if (walk && route && vias.length && !rrPlan) { const v0 = vias.length; vias = vias.filter(v => !passedOnRoute(v)); if (vias.length < v0) drawVias(); }
  busy = true; calcState = {k: 'calc', msg: ''};
  try {
    let r = null;
    if (rrPlan) await calcReroute(); else if (mode === 'loop') await calcLoop(); else r = await calcTo();
    calcState = route ? {k: 'ok', msg: ''} : r === 'far' ? {k: 'far', msg: ''} : {k: 'fail', msg: $('sub').textContent || 'ルートが見つかりませんでした'};
  }
  catch (e) { showErr(jaErr(e)); status(''); calcState = {k: 'fail', msg: jaErr(e)}; }
  finally {
    busy = false;
    if (pending) { pending = false; calc(); }
  }
}
async function calcTo() {
  // 版17：「🚃 電車をはさむ」を選んでいるときは、歩くルートは計算せず、乗る駅と降りる駅の欄を開く
  if (typeof trainOpen === 'function' && $('rmode').value === 'train' && !trip) {
    clearRoute();
    $('rem').textContent = '目的地：' + (destName || '地図で選んだ場所');
    $('sub').textContent = '下の欄で、乗る駅と降りる駅を選んでください。';
    if (!$('trainBox').classList.contains('on')) setTimeout(() => trainOpen(), 0);
    return 'far';
  }
  const from = origin().slice(), straight = distM(from, dest);
  if (straight > MAX_M) {
    clearRoute();
    $('rem').textContent = '徒歩の範囲を超えています';
    $('sub').textContent = `直線で${fmtDist(straight)}あります。「🚃 電車をはさむ」で、駅までと駅からを歩くルートにできます。`;
    if (!trip && typeof trainOpen === 'function') { if (typeof rmSet === 'function') rmSet('train'); setTimeout(() => trainOpen(), 0); } // 版14：遠いときは電車をはさむ欄を自動で開く（版17：切り替えも電車に）
    return 'far';
  }
  const kinds = vias.length ? [] : poiKinds();
  if (kinds.length && $('ext').value === '0') $('ext').value = '500'; // 寄り道の遠回りの上限
  const X = vias.length ? 0 : Number($('ext').value);
  const pts = [from].concat(vias, [dest]);
  // 自前の計算が終わるまでの目安として、Mapboxの徒歩ルートを先に表示
  cmpText = ''; cmpCoords = null; setData('cmp', []);
  if ($('cmpChk').checked) fetchCmp(pts);
  if (!walk) { const b = new mapboxgl.LngLatBounds(); pts.forEach(p => b.extend(p)); setFollow(false); map.fitBounds(b, {padding: 60, maxZoom: 16}); }
  const extra = X ? X / 2 + 300 : 0;
  await ensureGraph(bboxOf(pts, MARGIN + extra), bboxOf(pts, MARGIN + extra + 500));
  await ensureElev(graph);
  markWalked(graph); // 歩いている途中の道も「歩いた道」に含める
  status('経路を計算中…'); await pause();
  const g = graph, sn = pts.map(p => snap(g, p));
  if (sn.some(s => s.i < 0)) throw new Error('近くに歩ける道が見つかりません');
  const base = legsPath(g, sn.map(s => s.i));
  if (!base) throw new Error('ルートが見つかりませんでした');
  const baseLen = pathLen(g, base);
  const baseTotal = baseLen + sn[0].d + sn[sn.length - 1].d;
  // 版51：未踏破を優先しているときは、重みなしの本当の最短も求めて「最短より＋○m」や「最短と同じ道」を出す
  let shortTotal = X ? baseTotal : null, same = false;
  if ($('unexp').value !== '1' || SUN.k) { // 版52：日差しを考えているときも、重みなしの最短と比べる
    const u0 = $('unexp').value, k0 = SUN.k; $('unexp').value = '1'; SUN.k = 0;
    let sp = null; try { sp = legsPath(g, sn.map(s => s.i)); } finally { $('unexp').value = u0; SUN.k = k0; }
    if (sp) { shortTotal = pathLen(g, sp) + sn[0].d + sn[sn.length - 1].d; same = !k0 && !X && !kinds.length && sp.length === base.length && sp.every((v, i) => v === base[i]); }
  }
  let list = [{idx: base}], msg = '';
  if (kinds.length) {
    status('寄り道の候補を探しています…'); await pause();
    try {
      const r = await poiRouteTo(g, sn[0].i, sn[sn.length - 1].i, from, dest, baseLen, X, kinds);
      if (r.length) { list = r; msg = fewerMsg(r); } else msg = `　※延長（＋${fmtDist(X)}）の範囲で寄れる場所が見つからず、最短ルートを表示しています`;
    } catch (e) { showErr('神社・寺・公園の' + e.message + '。寄り道なしで計算します'); }
  } else if (X) {
    status('遠回りの候補を探しています…'); await pause();
    list = extendCands(g, base, baseLen, X, sn[0].i, sn[sn.length - 1].i);
    if (!list.length) { list = [{idx: base}]; msg = '　※指定の距離に近い遠回りが見つからず、最短ルートを表示しています'; }
  }
  cands = list.map(c => makeCand(g, c, [from].concat(toCoords(g, c.idx), [dest]), {pts, baseTotal: shortTotal, same, loop: false}));
  candIdx = 0; $('altBtn').disabled = cands.length < 2;
  showRoute();
  if (vias.length && Number($('ext').value)) msg += '　※経由地があるため延長は使っていません';
  if (vias.length && poiKinds().length) msg += '　※経由地があるため寄り道は使っていません';
  if (sn[0].d > 200) msg += `　※${startPt ? '出発地' : '現在地'}から最寄りの道まで${fmtDist(sn[0].d)}あります`;
  if (slopeMode() && !g.ele) msg += '　※高さのデータがないため、坂は考えずに計算しました（階段の扱いは反映済み）';
  status(`計算完了 ${nowHM()}（道のデータ：${g.from}）${msg}`);
}
function extendCands(g, base, S, X, s, t) {
  const c = toCoords(g, base), cum = cumOf(c), target = S + X;
  const h0 = Math.sqrt(Math.max(0, (target / 2) ** 2 - (S / 2) ** 2)) / 1.2;
  const brg = bearing(c[0], c[c.length - 1]);
  const tries = [];
  [0.6, 0.85, 1.1].forEach(f => [-90, 90].forEach(side => tries.push({tp: 0.5, f, side})));
  [0.3, 0.7].forEach(tp => [-90, 90].forEach(side => tries.push({tp, f: 0.85, side})));
  const out = [];
  for (const tr of tries) {
    const v = offsetPt(pointAt(c, cum, S * tr.tp), brg + tr.side, h0 * tr.f);
    const sv = snap(g, v); if (sv.i < 0) continue;
    const idx = legsPath(g, [s, sv.i, t]); if (!idx) continue;
    if (overlapRatio(g, idx) > 0.2) continue;
    out.push({idx, err: Math.abs(pathLen(g, idx) - target)});
  }
  return pickBest(out, Math.max(200, X * 0.4));
}
async function calcLoop() {
  const om = loopOm; loopOm = false; // 版19：おまかせ散歩（未踏破を強めに、向きはおまかせ、未踏破の多い順）
  loopOmMult = om ? 1.6 : 1;
  try { await calcLoop0(om); } finally { loopOmMult = 1; }
}
async function calcLoop0(om) {
  if (!loopStart) loopStart = origin().slice(); // 出発点は「周回コースを作る」を押した場所（または地図で選んだ出発地）に固定
  const pick = vias.length ? null : loopPick; loopPick = null; // 版33：今日のおすすめの「通る周回」（その場所を通る、距離の指定に合わせた輪）
  let T = Number($('loopKm').value) * 1000, msg = '';
  const from = loopStart;
  if (pick) { const need = Math.ceil(distM(from, pick.p) * 2.6 / 500) * 500; if (need > T) { T = need; msg = `　※${pick.name}まで遠いので、距離を ${fmtDist(T)} にしました`; } }
  const r = T / (3 * 1.25);
  cmpText = ''; cmpCoords = null; setData('cmp', []);
  if (vias.length) await ensureGraph(bboxOf([from, ...vias], MARGIN), bboxOf([from, ...vias], MARGIN + 500));
  else if (pick) await ensureGraph(bboxOf([from, pick.p], r * 1.3 + MARGIN), bboxOf([from, pick.p], r * 1.3 + MARGIN + 500));
  else await ensureGraph(bboxOf([from], r * 1.3 + MARGIN), bboxOf([from], r * 1.3 + MARGIN + 500));
  await ensureElev(graph);
  markWalked(graph); // 歩いている途中の道も「歩いた道」に含める
  status('周回コースを探しています…'); await pause();
  const g = graph, s0 = snap(g, from);
  if (s0.i < 0) throw new Error('近くに歩ける道が見つかりません');
  let list;
  if (pick) {
    const node = nearNode(g, pick.p, 300);
    if (node === null) throw new Error(`${pick.name}の近くに歩ける道が見つかりません`);
    const stop = Object.assign({kind: 'megu', fix: 1, visited: 0}, pick, {node});
    list = await poiLoopN(g, s0, from, T, [stop], 1);
    if (!list.length) { // 輪にならないときは、行って戻る
      const idx = legsPath(g, [s0.i, node, s0.i], true);
      if (!idx) throw new Error(`${pick.name}を通る周回コースが見つかりませんでした`);
      list = [{idx, stops: [stop]}]; msg += '　※輪にならなかったので、行って戻るコースです';
    }
  } else if (vias.length) {
    // 経由地があるときは、出発点→経由地（タップ順）→出発点。2か所以上なら逆回りも「別の案」に
    const vs = vias.map(p => snap(g, p).i);
    if (vs.some(i => i < 0)) throw new Error('経由地の近くに歩ける道が見つかりません');
    const fwd = legsPath(g, [s0.i, ...vs, s0.i], true);
    if (!fwd) throw new Error('経由地を通る周回コースが見つかりませんでした');
    list = [{idx: fwd}];
    if (vs.length >= 2) { const rev = legsPath(g, [s0.i, ...vs.slice().reverse(), s0.i], true); if (rev) list.push({idx: rev, rev: true}); }
  } else {
    const kinds = poiKinds();
    if (kinds.length) {
      status('寄り道を入れた周回コースを探しています…'); await pause();
      try {
        list = await poiRouteLoop(g, s0, from, T, kinds);
        msg = list.length ? fewerMsg(list) : '　※指定の距離で寄れる場所が見つからず、寄り道なしのコースを表示しています';
      } catch (e) { showErr('神社・寺・公園の' + e.message + '。寄り道なしで計算します'); list = []; }
    }
    if (!list || !list.length) list = loopCands(g, s0, from, T, r);
    // 版33：おまかせには、MeguMiru のまだの場所・あと少しのマスを1つ通る案を2つまで混ぜる（設定で切にできる）
    if (om && !kinds.length && getLS('walk_ommix') !== '0') {
      try { const mx = await omMix(g, s0, from, T); if (mx.length) { list = list.slice(0, 6 - mx.length).concat(mx); msg += '　※まだの場所・あと少しのマスを通る案も混ぜています'; } } catch (e) {}
    }
  }
  if (!om) list = orientLoops(g, list);
  cands = list.map(c => makeCand(g, c, [from].concat(toCoords(g, c.idx), [from]), {pts: [from], baseTotal: null, loop: true, T: vias.length ? 0 : T, dir: loopArea(g, c.idx) > 0 ? '反時計回り' : '時計回り'}));
  if (!vias.length) sortCands(om ? 'un' : null);
  if (om) { const mx = cands.filter(c => c.mix), rest = cands.filter(c => !c.mix); if (mx.length && rest.length) cands = [rest[0], ...mx, ...rest.slice(1)]; } // 混ぜた案は2番目から
  candIdx = 0; $('altBtn').disabled = cands.length < 2;
  showRoute();
  status(`周回コース 計算完了 ${nowHM()}（道のデータ：${g.from}）矢印の向きに歩いてください` +
    (vias.length ? `　※経由地${vias.length}か所を通るので、距離（km）の指定は使っていません` : '') + msg +
    (vias.length && poiKinds().length ? '　※経由地があるため寄り道は使っていません' : '') +
    (slopeMode() && !g.ele ? '　※高さのデータがないため、坂は考えずに計算しました' : ''));
}
// ルートの候補に、高さの変化・案内・寄り道先をまとめて付ける
function makeCand(g, c, coords, o) {
  const prof = makeProf(g, c.idx, coords);
  const turns = computeTurns(g, c.idx, coords, prof).concat(stopTurns(c.idx, coords, c.stops)).sort((a, b) => a.d - b.d);
  return Object.assign({idx: c.idx, coords, rev: !!c.rev, stops: c.stops || null, mix: !!c.mix, ur: unexpRatio(g, c.idx), prof, turns}, o);
}
// 距離を指定した周回コースの候補
// 版19：8方向 × 大きさ3通り（＋開き90°の案）で探し、±35%（最低400m）までの似ていない案を6つまで
function loopCands(g, s0, from, T, r) {
  const out = [];
  const tries = [];
  for (let k = 0; k < 8; k++) { [0.7, 0.9, 1.1].forEach(f => tries.push([k * 45, f, 60])); tries.push([k * 45, 0.85, 90]); }
  for (const [th, f, sp] of tries) {
    const a = snap(g, offsetPt(from, th, r * f)), b = snap(g, offsetPt(from, th + sp, r * f));
    if (a.i < 0 || b.i < 0 || a.i === b.i) continue;
    const idx = legsPath(g, [s0.i, a.i, b.i, s0.i], true); if (!idx) continue; // 版11：行きの道を帰りで使いにくく
    if (overlapRatio(g, idx) > 0.3) continue;
    out.push({idx, err: Math.abs(pathLen(g, idx) - T)});
  }
  const list = pickBest(out, Math.max(400, T * 0.35), 6);
  if (!list.length) { clearRoute(); throw new Error('条件に合う周回コースが見つかりませんでした。距離を変えて試してください'); }
  return list;
}
function showRoute() {
  const c = cands[candIdx];
  route = {coords: c.coords, cum: cumOf(c.coords), pts: c.pts, baseTotal: c.baseTotal, same: !!c.same, loop: c.loop, rev: c.rev, ur: c.ur, off: 0, prog: 0,
    prof: c.prof, turns: c.turns || [], stops: c.stops, vib: {}, a: 0, remUp: c.prof ? c.prof.up : 0, dir: c.dir,
    // 版11：組み直しのための予定（最初の全長、そのときの歩いた距離、記録の点の位置、周回の出発点）
    planTotal: cumOf(c.coords).pop(), planWalk0: walk ? walk.dist : 0, idx0: walk ? walk.track.pts.length : 0, start: c.loop ? (loopStart || c.coords[0]) : null};
  route.T = c.T || 0; route.g = graph; // 版19：周回の目安の距離、作ったときの道の網（元のルートに戻るとき使う）
  setData('route', line(c.coords));
  updWalkBtn(); drawStops(); renderCands();
  const b = new mapboxgl.LngLatBounds(); c.coords.forEach(p => b.extend(p));
  if (walk) setFollow(true);
  else { setFollow(false); map.fitBounds(b, {padding: 50, maxZoom: 17}); }
  updateRemain();
}

// ---------- 版19：案の一覧（押した案に切り替える）と並び順（周回：未踏破の多い順／距離の近い順） ----------
const candLen = c => c.coords ? cumOf(c.coords).pop() : 0;
function sortCands(how) {
  how = how || (getLS('walk_loopsort') === 'len' ? 'len' : 'un');
  const cur = cands[candIdx];
  cands.forEach(c => { c.len = c.len || candLen(c); });
  cands.sort(how === 'len' ? (a, b) => Math.abs(a.len - a.T) - Math.abs(b.len - b.T) : (a, b) => (b.ur - a.ur) || (Math.abs(a.len - a.T) - Math.abs(b.len - b.T)));
  if (cur) candIdx = Math.max(0, cands.indexOf(cur));
}
function renderCands() {
  const box = $('candList'); if (!box) return;
  if (cands.length < 2) { box.innerHTML = ''; return; }
  const hasRec = tracks.some(t => t.k !== 'veh'), loopSort = route && route.loop && cands.every(c => c.T);
  const how = getLS('walk_loopsort') === 'len' ? 'len' : 'un';
  box.innerHTML = (loopSort ? `<div class="csort">並び：<button data-s="un" class="${how === 'un' ? 'on' : ''}">未踏破が多い順</button><button data-s="len" class="${how === 'len' ? 'on' : ''}">距離が近い順</button></div>` : '') +
    cands.map((c, i) => `<button class="cand${i === candIdx ? ' on' : ''}" data-i="${i}">案${i + 1}　${fmtDist(c.len || candLen(c))}${hasRec ? `・未踏破 ${Math.round((c.ur ?? 1) * 100)}%` : ''}${c.stops && c.stops.length ? '・' + esc(c.stops.map(p => poiLabel(p).slice(0, 12)).join('・')) : c.dir && c.loop ? '・' + c.dir : ''}</button>`).join('');
  box.querySelectorAll('button.cand').forEach(b => b.onclick = () => { candIdx = Number(b.dataset.i); showRoute(); });
  box.querySelectorAll('.csort button').forEach(b => b.onclick = () => { lsSet('walk_loopsort', b.dataset.s); sortCands(b.dataset.s); showRoute(); });
}
// 版19：おまかせ散歩（いまいる所から周回。距離は前回の選択、向きはおまかせ、未踏破を強めに探して多い順）
let loopOm = false, loopPick = null; // 版33：loopPick＝{p, name, ic, kind}（今日のおすすめの「通る周回」）
// 版33：おまかせに混ぜる案（まだの場所を先に、次にあと少しのマス。違う場所を通るものを2つまで）
async function omMix(g, s0, from, T) {
  const pois = (await poisFor(g, ['megu', 'mesh'])).filter(p => distM(from, p.p) >= 50 && distM(from, p.p) <= T / 2.2);
  if (!pois.length) return [];
  pois.forEach(p => { p.visited = 0; });
  const cand = pois.sort((a, b) => ((a.kind === 'megu' ? 0 : 1) - (b.kind === 'megu' ? 0 : 1)) || (Math.abs(distM(from, a.p) - T / 5) - Math.abs(distM(from, b.p) - T / 5))).slice(0, 6);
  const out = [], seen = new Set();
  for (const c of await poiLoopN(g, s0, from, T, cand, 1)) {
    const k = c.stops && c.stops[0] ? c.stops[0].name + c.stops[0].p.join() : '';
    if (out.length < 2 && k && !seen.has(k)) { seen.add(k); out.push(Object.assign(c, {mix: 1})); }
  }
  return out;
}
$('omBtn').onclick = () => { if (typeof rmSet === 'function') rmSet('loop'); loopOm = true; $('loopBtn').click(); };

// ---------- 版11：組み直し（道を外れたとき・「組み直す」） ----------
// 引き継ぐもの：未踏破・坂・遊歩道の好み（そのまま）、経由地・寄り道先（まだ通っていない所だけ）、
// 延長と周回の距離（最初の予定の全長を目安に、歩いた分を差し引いて残りを足す）。たった今歩いてきた道は戻りにくくする
let rrPlan = null, lastRR = 0;
$('hud').addEventListener('click', () => {
  if (walk && walk.askRR) { reroute('ask'); return; }
  if (walk) { lsSet('walk_hudfull', getLS('walk_hudfull') === '1' ? '0' : '1'); renderHud(); } // 版25：小さく／詳しく
});
const RR_MODES = {auto: '自動で組み直す', ask: '聞いてから', off: 'しない'};
$('rrMode').value = RR_MODES[getLS('walk_reroute')] ? getLS('walk_reroute') : 'auto';
$('rrMode').addEventListener('change', () => lsSet('walk_reroute', $('rrMode').value));
$('loopDir').value = ['auto', 'cw', 'ccw'].includes(getLS('walk_loopdir')) ? getLS('walk_loopdir') : 'auto';
$('loopDir').addEventListener('change', () => {
  lsSet('walk_loopdir', $('loopDir').value);
  if (!route || !route.loop) return;
  if (walk && walk.dist - (route.planWalk0 || 0) > 150) { status('歩き始めてからは周回の向きを変えられません（道を外れたら組み直します）'); return; }
  calc('loop');
});
// 周回の向きをそろえる（おまかせ以外）。すでに向きが合う案を先に、合わない案は逆にたどって後ろに
function orientLoops(g, list) {
  const d = $('loopDir').value; if (d === 'auto') return list;
  const ok = c => (loopArea(g, c.idx) > 0) === (d === 'ccw');
  return list.filter(ok).concat(list.filter(c => !ok(c)).map(c => Object.assign({}, c, {idx: c.idx.slice().reverse(), stops: c.stops ? c.stops.slice().reverse() : c.stops, rev: false})));
}
// このルートになってから歩いた記録の点で、その場所を通ったか（40m以内）
function passedOnRoute(p) {
  if (!walk || !route) return false;
  const tp = walk.track.pts.slice(route.idx0 || 0);
  return tp.some(q => distM(p, q) <= 40);
}
function offRoute() {
  const m = $('rrMode').value;
  lastRR = Date.now();
  if (m === 'auto') reroute('auto');
  else if (m === 'ask') {
    walk.askRR = true; renderHud();
    if ($('vibChk').checked && CAN_VIB) { try { navigator.vibrate([150, 100, 150]); } catch (e) {} }
  }
}
function reroute(why) {
  if (!route || !walk) return;
  if (!pos || isRough()) { status('位置が粗いので、いまは組み直せません'); return; }
  if (busy) { pending = true; return; }
  let mids = [];
  if (vias.length) { vias = vias.filter(v => !passedOnRoute(v)); drawVias(); mids = vias.slice(); }
  else if (route.stops) mids = route.stops.map(s => s.p).filter(p => !passedOnRoute(p));
  rrPlan = {total: route.planTotal || route.cum[route.cum.length - 1], walk0: route.planWalk0 || 0, loop: !!route.loop,
    start: route.loop ? (route.start || loopStart || route.coords[0]) : null, mids, idx0: route.idx0 || 0, why};
  walk.offSince = 0; walk.askRR = false; lastRR = Date.now();
  if (why === 'auto' && $('vibChk').checked && CAN_VIB) { try { navigator.vibrate([200, 100, 200]); } catch (e) {} }
  calc();
}
// 今いる道（25m以内）の両端のうち、少し前にいた所から遠いほうの端（＝進んできた向きの先）
function aheadNode(g, p, tp) {
  let back = null;
  for (let i = tp.length - 1; i >= 0; i--) if (distM(tp[i], p) >= 25) { back = tp[i]; break; }
  if (!back) return null;
  let best = null;
  g.edges.forEach(e => {
    const A = [g.lon[e.a], g.lat[e.a]], B = [g.lon[e.b], g.lat[e.b]];
    if (Math.min(A[0], B[0]) > p[0] + 0.001 || Math.max(A[0], B[0]) < p[0] - 0.001 || Math.min(A[1], B[1]) > p[1] + 0.001 || Math.max(A[1], B[1]) < p[1] - 0.001) return;
    const d = segDist(p, A, B).d;
    if (d <= 25 && (!best || d < best.d)) best = {d, e, A, B};
  });
  if (!best) return null;
  const i = distM(best.A, back) > distM(best.B, back) ? best.e.a : best.e.b;
  return {i, d: distM(p, [g.lon[i], g.lat[i]])};
}
// 版19：外れた所から、元のルートのこの先（500m先まで）へ戻る道を探す。戻る道が300m以内ならその道＋元のルートの残り
const RJ_AHEAD = 500, RJ_MAX = 300;
function rejoinPlan(g, from, s0, old, mids) {
  const c = old.coords, cum = old.cum, a = old.a || 0, n = c.length;
  // 元のルートの座標を今の道の網の点に当てはめる（最初と最後は出発地・目的地なので除く）
  const nodes = c.map((p, k) => (k === 0 || k === n - 1) ? undefined : nodeOf(g, p));
  const sp = shortFrom(g, s0.i, RJ_MAX + 200);
  let best = null;
  for (let j = 1; j < n - 1; j++) {
    if (cum[j] <= a + 5 || cum[j] > a + RJ_AHEAD) continue;
    const v = nodes[j]; if (v === undefined || !isFinite(sp.d[v])) continue;
    const L = sp.len[v] + s0.d;
    if (L > RJ_MAX) continue;
    // まだ通っていない経由地・寄り道先を飛ばしてしまう合流点は使わない
    if (mids.some(m => { for (let k = 1; k <= j; k++) if (cum[k] > a && segDist(m, c[k - 1], c[k]).d <= 40) return true; return false; })) continue;
    const score = sp.d[v] + s0.d + 0.3 * (cum[j] - a);
    if (!best || score < best.score) best = {j, v, L, score};
  }
  if (!best) return null;
  const rest = nodes.slice(best.j, n - 1);
  if (rest.some(v => v === undefined)) return null;
  const idx = sp.path(best.v).concat(rest.slice(1));
  return {idx, L: best.L, goal: c[n - 1]};
}
async function calcReroute() {
  const plan = rrPlan; rrPlan = null;
  const from = pos.slice(), goal = plan.loop ? plan.start : dest, pts = [from, ...plan.mids, goal];
  const budget = plan.total - (walk.dist - plan.walk0); // 最初の予定の全長から、もう歩いた分を引いた残り
  const old = route;
  status('ルートを組み直しています…'); await pause();
  await ensureGraph(bboxOf(pts, MARGIN + 600), bboxOf(pts, MARGIN + 1100));
  await ensureElev(graph);
  markWalked(graph);
  const g = graph, sn = pts.map(p => snap(g, p));
  if (sn.some(s => s.i < 0)) throw new Error('近くに歩ける道が見つかりません');
  // 道の途中に立っているときは、進んできた向きの先の角から出る（後ろの角へ戻らないように）
  const ahead = aheadNode(g, from, walk.track.pts);
  if (ahead) sn[0] = ahead;
  // たった今歩いてきた道に印を付けて、戻りにくくする
  const marked = [];
  markWalkedPts(g, walk.track.pts.slice(Math.max(0, plan.idx0 - 1)), 'u', marked);
  marked.forEach(e => { e.u = 2; });
  // 版19：① 少しの寄り道なら、元のルートに戻る
  let rj = null;
  try { if (old && old.coords) rj = rejoinPlan(g, from, sn[0], old, plan.mids); } catch (e) { rj = null; }
  if (rj) {
    marked.forEach(e => { e.u = 0; });
    const keepStops = old.stops && old.g === g ? old.stops.filter(s => !passedOnRoute(s.p)) : null;
    cands = [makeCand(g, {idx: rj.idx, stops: keepStops && keepStops.length ? keepStops : null}, [from].concat(toCoords(g, rj.idx), [rj.goal]),
      {pts, baseTotal: null, loop: plan.loop, dir: old.dir, T: old.T})];
    candIdx = 0; $('altBtn').disabled = true;
    showRoute();
    route.planTotal = plan.total; route.planWalk0 = plan.walk0; route.rr = 'back'; if (plan.loop) route.start = plan.start;
    const msg = `元のルートに戻ります（あと ${fmtDist(rj.L)} で合流）`;
    status(msg + ` ${nowHM()}`);
    walk.note = msg; walk.noteUntil = Date.now() + 15000; renderHud(); showSummary();
    return;
  }
  // ② 大きく外れたときは、残りの距離で組み直す。元のルートのまだ歩いていない道を使いやすくする（×0.6）
  const origMarked = [];
  if (old && old.coords) {
    const oc = old.coords, a0 = old.a || 0;
    for (let k = 2; k < oc.length - 1; k++) {
      if (old.cum[k] <= a0) continue;
      const u = nodeOf(g, oc[k - 1]), v = nodeOf(g, oc[k]); if (u === undefined || v === undefined) continue;
      const e = g.emap.get(edgeKey(u, v)); if (e && !e.u) { e.u = 3; origMarked.push(e); }
    }
  }
  let list;
  try {
    const base = legsPath(g, sn.map(s => s.i), plan.loop);
    if (!base) throw new Error('ルートが見つかりませんでした');
    const baseLen = pathLen(g, base), S = baseLen + sn[0].d + sn[sn.length - 1].d, X = budget - S;
    list = [{idx: base}];
    if (X >= 150 && !plan.mids.length) { const ext = extendCands(g, base, baseLen, X, sn[0].i, sn[sn.length - 1].i); if (ext.length) list = ext; }
    if (plan.loop) list = orientLoops(g, list);
  } finally { marked.forEach(e => { e.u = 0; }); origMarked.forEach(e => { e.u = 0; }); }
  cands = list.map(c => makeCand(g, c, [from].concat(toCoords(g, c.idx), [goal]), {pts, baseTotal: null, loop: plan.loop, dir: plan.loop ? (loopArea(g, c.idx) > 0 ? '反時計回り' : '時計回り') : null}));
  candIdx = 0; $('altBtn').disabled = cands.length < 2;
  showRoute();
  route.planTotal = plan.total; route.planWalk0 = plan.walk0; route.rr = true; if (plan.loop) route.start = plan.start;
  const msg = `ルートを組み直しました（${plan.loop ? '出発点' : '目的地'}まで ${fmtDist(route.cum[route.cum.length - 1])}）`;
  status(msg + ` ${nowHM()}`);
  walk.note = msg; walk.noteUntil = Date.now() + 15000; renderHud(); showSummary();
}

// ---------- 比較用：Mapboxの徒歩ルート ----------
async function fetchCmp(pts) {
  try {
    const c = pts.map(p => p[0].toFixed(6) + ',' + p[1].toFixed(6)).join(';');
    const res = await fetch(`https://api.mapbox.com/directions/v5/mapbox/walking/${c}?geometries=geojson&overview=full&access_token=${TOKEN}`);
    const j = await res.json();
    if (!res.ok || j.code !== 'Ok' || !j.routes.length) throw new Error(`HTTP ${res.status} ${j.code || ''} ${j.message || ''}`);
    const r = j.routes[0];
    cmpCoords = r.geometry.coordinates; setData('cmp', line(cmpCoords));
    cmpText = `比較（Mapbox徒歩・最短・点線）：${fmtDist(r.distance)}・約${mins(r.distance)}分`;
  } catch (e) { showErr('比較ルートの取得に失敗：' + jaErr(e)); cmpText = ''; }
  showSummary();
}

// ---------- 残り距離の表示 ----------
function updateRemain() {
  if (!route) return;
  const c = route.coords, total = route.cum[route.cum.length - 1];
  let remain = total, a = 0;
  // 地図で選んだ出発地からのルートを見ているだけのとき（歩いていない）は、現在地で進み具合を測らない
  const track = pos && !(startPt && !walk);
  route.rough = !!(track && isRough()); // 位置が粗い間は、到着の判定・外れの注意・案内を出さない
  route.off = 0;
  if (track) {
    // 版10：今いる位置は「直前に進んだところの少し後ろから250m先まで」で探す（行きと帰りが重なる周回で、帰り道を拾わないように）。
    // その範囲で60m以内に見つからなければ、先のほうを探して40m以内なら近道したとみなす。どちらもなければルートを外れている
    const a0 = route.a || route.cum[route.prog || 0] || 0, cum = route.cum;
    const find = (lo, hi) => {
      let best = {d: 1e12, i: -1, t: 0};
      for (let i = 0; i < c.length - 1; i++) {
        if (cum[i + 1] < lo || cum[i] > hi) continue;
        const s = segDist(pos, c[i], c[i + 1]);
        if (s.d < best.d) best = {d: s.d, i, t: s.t};
      }
      return best;
    };
    let use = null;
    const near = find(a0 - 30, a0 + 250);
    if (near.i >= 0 && near.d <= 60) use = near;
    else {
      const far = find(a0 - 30, Infinity);
      if (far.i >= 0 && far.d <= 40) use = far;
      route.off = Math.min(near.d, far.d);
    }
    if (use) {
      route.off = use.d; route.prog = use.i;
      a = cum[use.i] + use.t * (cum[use.i + 1] - cum[use.i]);
    } else a = a0;
    remain = Math.max(0, total - a);
    if (route.loop && a < total * 0.7) remain = Math.max(remain, 20); // 周回は7割を過ぎるまで「戻りました」にしない
    // 版11：歩行中に40m以上外れて15秒たったら、設定に合わせて組み直す（位置の精度が30m以内のときだけ）
    if (walk && !route.rough && posAcc <= 30 && remain >= 20) {
      if (route.off > 40) {
        if (!walk.offSince) walk.offSince = Date.now();
        else if (Date.now() - walk.offSince >= 15000 && !busy && Date.now() - lastRR > 30000) offRoute();
      } else { walk.offSince = 0; walk.askRR = false; }
    }
  }
  lastRemain = remain; route.a = a;
  route.remUp = route.prof ? upFrom(route.prof, a) : 0;
  $('rem').textContent = route.rough ? `残り 約${fmtDist(remain)}（位置が粗いため目安）`
    : remain < 20 ? (route.loop ? '出発点に戻りました' : trip && trip.leg === 1 ? '乗る駅に着きました' : '目的地付近です') : `残り ${fmtDist(remain)}　約${walkMin(remain, route.remUp)}分`;
  showSummary();
  drawProf(a);
  maybeVibrate();
  renderHud();
}
function showSummary() {
  if (!route) return;
  const total = route.cum[route.cum.length - 1];
  const pf = route.prof;
  let h = (route.loop ? '周回コース ' : '') + (route.loop && route.T && !route.rr ? `（目安 約${route.T / 1000}km）` : '') + `全長 ${fmtDist(total)}・約${walkMin(total, pf ? pf.up : 0)}分（分速80m${pf ? '＋上り10mごとに1分' : ''}）`;
  if (pf) h += `<br>上り ${Math.round(pf.up)}m・下り ${Math.round(pf.down)}m・最大勾配 ${Math.round(pf.maxg * 100)}%`;
  if (route.baseTotal && total - route.baseTotal > 50) h += `<br>最短より＋${fmtDist(total - route.baseTotal)}`;
  if (route.same && !walk) h += '<br><span style="color:#b9770e">※' + ((route.ur ?? 1) >= 0.95 ? '最短の道が、もともとまだ歩いていない道でした（未踏破を優先しても同じ道です）'
    : '未踏破を優先しても、最短と同じ道になりました（近くにまだ歩いていない道が少ないか、遠回りになりすぎるため）') + '</span>';
  if (vias.length) h += `　経由地${vias.length}か所`;
  if (route.stops) h += `<br>寄り道：${route.stops.map(p => esc(poiLabel(p))).join('・')}`;
  if (cands.length > 1) h += `　案${candIdx + 1}／${cands.length}`;
  if (route.loop && route.dir) h += `　${route.dir}`;
  if (route.rr === 'back') h += '<br>元のルートに戻るルート（寄り道の分だけ変えています）';
  else if (route.rr) h += '<br>組み直したルート（最初の予定の全長に合わせています。元のルートの残りの道を使いやすくしています）';
  if (trip && !route.loop) h += '<br>' + tripLine();
  if (slopeMode()) h += slopeMode() === 1 ? '　坂・階段を避ける' : '　坂を選ぶ';
  if (tracks.some(t => t.k !== 'veh')) h += `<br>このルートの未踏破率 ${Math.round((route.ur ?? 1) * 100)}%`;
  if (cmpText && !route.loop) h += '<br>' + cmpText;
  if (route.off > 60 && !route.rough) h += '<br><span style="color:#c0392b">ルートから離れています。必要なら▲メニューのルートのカードの「🔄 組み直す」を押してください</span>';
  $('sub').innerHTML = h;
}
$('ver').textContent = '版 ' + APP_VER;
updLoc();
// 版21：歩いた記録を大きな置き場から読み込んでから、歩行の続きを再開する（ほかの js を読み終えてから）
function bootTracks() { trkLoad().catch(e => showErr('記録の読み込みに失敗しました（' + jaErr(e) + '）')).then(restoreSession); }
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootTracks); else bootTracks();

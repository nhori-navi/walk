// 版50：ルート画面の整理（seiri.js のあと、いちばん最後に読む）
// ・目的地のカードを「行き方」に：🟢 出発 → 🔵 経由地（1つずつ ✕）→ 📍 目的地 を上から順に1行ずつ
// ・道の好み：いちばん上に1回で選べる組み合わせ（ふつう・探検・らくらく・運動）。よく使う「延長・未踏破・坂・寄り道」を上に、
//   遊歩道・乗り物で通った道・おまかせに混ぜるは「細かい設定」にたたむ。「寄る数」は寄り道を選んだときだけ、「乗り物で通った道」は未踏破を優先が「なし」でないときだけ出す
// ・ルートのカード：「歩き始める」は真ん中の丸ボタンだけ、「別の案」は案の一覧、「電車をはさむ」は上の切り替え、「再計算」は歩行中の「組み直す」だけ。
//   「ルートを消す」はカードの右上の「✕ 消す」。ルートが出たら行き方と道の好みはたたみ、「条件を変える」で開く
// ・案内は1か所に：初めの案内文は緑の1行（#rhint）だけ、現在地が取れないことは出発の行（と下の現在地の行）だけ、黄色の帯はルートのカードの理由と重なるときは出さない
// 版51：探検＝未踏破を優先「最強」、周回・経由地のときは延長の行に1行の説明、見出しの1行に組み合わせの名前（ui.js の prefText から ikPreName を呼ぶ）
// 部品の id と動きはそのまま。要素を動かす・隠すだけ（保存している設定も変えない）
(function () {
  const $id = id => document.getElementById(id);
  const card = $id('search') && $id('search').closest('.card'), prefs = $id('prefs'), rc = $id('routeCard');
  if (!card || !prefs || !rc) return;

  const st = document.createElement('style');
  st.textContent = `
/* 行き方 */
.ikRow{display:flex;align-items:center;gap:6px;min-height:42px;padding:3px 0;border-bottom:1px solid #eef2ef}
.ikL{flex:0 0 auto;min-width:5.6em;font-weight:bold;font-size:14px;color:#1e5631;white-space:nowrap}
.ikV{flex:1;min-width:0;font-size:14px;line-height:1.35;overflow-wrap:anywhere}
.ikV.ng{color:#c0392b}
.ikV.mute{color:#7a877f}
#panel .ikRow button{min-height:34px;padding:3px 10px;font-size:13px;border-radius:17px;flex:0 0 auto}
#panel .ikRow button.ikX{min-width:34px;padding:0;border-radius:50%;color:#7a877f}
#ikViaAdd{border-bottom:1px solid #eef2ef}
#ikViaAdd button{margin:0}
#ikDest{border-bottom:none}
#ikDestIn{margin:2px 0 0}
#ikDestIn .acts{margin-top:6px}
#ikHid{display:none!important}
#ikExtNote{margin:0 0 4px;color:#7a5a00}
body.dark #ikExtNote{color:#ffd27a}
/* 道の好み */
#ikPreRow{margin:2px 0 6px;display:flex;align-items:center;flex-wrap:wrap;gap:6px}
#panel #ikPre button{min-height:36px;padding:4px 13px}
.ikCus{font-size:13px;color:#d35400;font-weight:bold}
.ikCus:empty{display:none}
#prefMore{margin:6px 0 0;border-top:1px solid #e3e8e4;padding-top:4px}
#prefMore > summary{cursor:pointer;font-size:14px;color:#1e5631;padding:6px 0;list-style:none}
#prefMore > summary::-webkit-details-marker{display:none}
#prefMore > summary::before{content:"▸ ";color:#1e7e34}
#prefMore[open] > summary::before{content:"▾ "}
#prefMore > summary small{color:#6b7a70;margin-left:6px;font-size:12px}
#prefMore[open] > summary small{display:none}
#prefs .omMix{margin-top:6px}
.ikOff{display:none!important}
/* ルートのカード */
#ikHead{display:flex;align-items:flex-start;gap:6px}
#ikHead #rem{flex:1;min-width:0}
#panel #ikHead #routeClear{flex:0 0 auto;min-height:34px;padding:3px 11px;border-radius:17px;font-size:13px;color:#5d6b63;margin-top:2px}
#walkBtn,#walkBtn + .qb,#altBtn,#trainBtn{display:none!important}
body:not(.walking) #recalcBtn{display:none!important}
body:not(.has-route) #rcEdit{display:none}
body.has-route:not(.rc-edit) #rmodeBar,body.has-route:not(.rc-edit) #tab-route [data-rm],body.has-route:not(.rc-edit) #prefs,body.has-route:not(.rc-edit) #rhint{display:none!important}
body:has(#routeWhy.on) #warn{display:none!important}
/* 暗い画面 */
body.dark .ikRow,body.dark #ikViaAdd,body.dark #prefMore{border-color:#3d4a45}
body.dark .ikL,body.dark #prefMore > summary{color:#a8e0b4}
body.dark .ikV.ng{color:#ffb3a8}
body.dark .ikV.mute,body.dark #panel .ikRow button.ikX,body.dark #panel #ikHead #routeClear{color:#c9d3cd}
body.dark .ikCus{color:#ffd27a}
body.dark #prefMore > summary small{color:#b9c5bd}
`;
  document.head.appendChild(st);

  // ---------- 行き方 ----------
  const ch = card.querySelector(':scope > .ch'); if (ch) ch.textContent = '行き方';
  const srow = $id('search').closest('.srow'), hits = $id('hits'), favBar = $id('favBar');
  const pick = $id('pickBtn'), pickQ = pick.nextElementSibling && pick.nextElementSibling.classList.contains('qb') ? pick.nextElementSibling : null;
  const from = $id('fromBtn'), fromClr = $id('fromClear'), via = $id('viaBtn');
  const oldActs = [...card.querySelectorAll(':scope > .acts')];
  from.textContent = '地図で選ぶ'; fromClr.textContent = '現在地に戻す';
  via.textContent = '＋ 経由地を足す';
  const mk = (tag, id, cls, html) => { const e = document.createElement(tag); if (id) e.id = id; if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };
  const rFrom = mk('div', 'ikFrom', 'ikRow', '<span class="ikL">🟢 出発</span><span class="ikV" id="ikFromV"></span>');
  rFrom.append(fromClr, from);
  const rVias = mk('div', 'ikVias');
  const rViaAdd = mk('div', 'ikViaAdd', 'ikRow'); rViaAdd.appendChild(via);
  const rDest = mk('div', 'ikDest', 'ikRow', '<span class="ikL">📍 目的地</span><span class="ikV" id="ikDestV"></span>');
  const dIn = mk('div', 'ikDestIn');
  const dActs = mk('div', '', 'acts'); dActs.appendChild(pick); if (pickQ) dActs.appendChild(pickQ);
  dIn.append(srow, hits, dActs, favBar);
  const hid = mk('div', 'ikHid'); oldActs.forEach(a => hid.appendChild(a));   // 1つ戻す・全部消す（経由地の行の ✕ に替えた）
  card.append(rFrom, rVias, rViaAdd, rDest, dIn, hid);

  function fromText() {
    if (startPt) return ['地図で選んだ場所（緑の印）', ''];
    if (pos) return [isRough() ? '現在地（ずれが大きいので計算には使いません）' : '現在地', isRough() ? 'ng' : ''];
    if (geoErr !== null) return ['現在地が取れません。「地図で選ぶ」で出発地を決めてください', 'ng'];
    return ['現在地を取得中…', 'mute'];
  }
  let viaKey = '';
  function renderVias() {
    const key = vias.map(p => p.join()).join('|');
    if (key === viaKey) return;
    viaKey = key;
    rVias.innerHTML = vias.map((p, i) => `<div class="ikRow"><span class="ikL">🔵 経由地${i + 1}</span><span class="ikV">地図で選んだ場所</span><button class="ikX" data-i="${i}" title="この経由地を消す">✕</button></div>`).join('');
    rVias.querySelectorAll('button').forEach(b => b.onclick = () => {
      vias.splice(Number(b.dataset.i), 1); drawVias(); viaKey = ''; renderVias(); calc();
    });
  }
  function renderIk() {
    const [t, c] = fromText(), fv = $id('ikFromV');
    if (fv.textContent !== t) fv.textContent = t;
    fv.className = 'ikV' + (c ? ' ' + c : '');
    renderVias();
    rViaAdd.classList.toggle('ikOff', !(dest && mode === 'to') || vias.length >= VIA_MAX);
    const dv = $id('ikDestV'), dt = dest ? (destName || '地図で選んだ場所') : '検索するか、地図で指定してください';
    if (dv.textContent !== dt) dv.textContent = dt;
    dv.className = 'ikV' + (dest ? '' : ' mute');
  }

  // ---------- 道の好み ----------
  const rowOf = id => $id(id) && $id(id).closest('.row');
  const sum = prefs.querySelector(':scope > summary');
  const preRow = mk('div', 'ikPreRow', '', '<span class="chips" id="ikPre"></span><span class="ikCus" id="ikCus"></span>');
  sum.after(preRow);
  const extNote = mk('div', 'ikExtNote', 'small');
  const more = mk('details', 'prefMore', '', '<summary>細かい設定<small>遊歩道・乗り物で通った道・おまかせに混ぜる</small></summary>');
  const mix = prefs.querySelector('.omMix');
  [rowOf('ext'), rowOf('unexp'), rowOf('slope'), rowOf('sunMode'), rowOf('sunT'), rowOf('poiShrine'), rowOf('poiN')].forEach(r => r && prefs.appendChild(r));
  if (rowOf('ext')) rowOf('ext').after(extNote);   // 版51：延長が効かないときの1行
  prefs.appendChild(more);
  [rowOf('foot'), rowOf('vehKnown'), mix].forEach(r => r && more.appendChild(r));
  more.open = getLS('walk_prefmore') === '1';
  more.addEventListener('toggle', () => lsSet('walk_prefmore', more.open ? '1' : '0'));

  // 1回で選べる組み合わせ（延長・未踏破・坂・遊歩道の4つを変える。寄り道と乗り物で通った道はそのまま）
  const PRE = [
    ['ふつう', {ext: '0', unexp: '1', slope: '0', foot: '0'}],
    ['探検', {ext: '0', unexp: '3', slope: '0', foot: '0'}],   // 版51：「強」から「最強」に（いつもの道から外れやすく）
    ['らくらく', {ext: '0', unexp: '1', slope: '1', foot: '1'}],
    ['運動', {ext: '1000', unexp: '1', slope: '2', foot: '0'}]];
  const preBox = $id('ikPre');
  // 寄り道を選んでいて延長が＋500m（寄り道のために自動で付く値）のときは、延長なしの組み合わせと同じとみなす
  const extOk = (want, now) => want === now || (want === '0' && now === '500' && poiKinds().length > 0);
  const preIdx = () => PRE.findIndex(([, v]) => Object.keys(v).every(k => k === 'ext' ? extOk(v.ext, $id('ext').value) : $id(k).value === v[k]));
  function chipSync(id) { const w = chipOf(id); if (w && w.querySelectorAll) w.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === $id(id).value)); }
  PRE.forEach(([nm, v], i) => {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = nm; b.dataset.i = i;
    b.onclick = () => {
      if (preIdx() === i) return;
      Object.keys(v).forEach(k => { $id(k).value = v[k]; chipSync(k); });
      if (poiKinds().length && mode === 'to' && $id('ext').value === '0') { $id('ext').value = '500'; chipSync('ext'); }
      if (route || (dest && mode === 'to')) calc();
      renderPre();
    };
    preBox.appendChild(b);
  });
  window.ikPreName = () => { const i = preIdx(); return i >= 0 ? PRE[i][0] : ''; };
  function renderPre() {
    const i = preIdx();
    preBox.querySelectorAll('button').forEach(b => b.classList.toggle('on', Number(b.dataset.i) === i));
    const t = i < 0 ? '（いまは自分で変えた組み合わせ）' : '';
    if ($id('ikCus').textContent !== t) $id('ikCus').textContent = t;
    const poiOn = poiKinds().length > 0;
    if (rowOf('poiN')) rowOf('poiN').classList.toggle('ikOff', !poiOn);
    if (rowOf('vehKnown')) rowOf('vehKnown').classList.toggle('ikOff', $id('unexp').value === '1');
    // 版51：周回では延長を使わない（長さは「距離」で決まる）。経由地があるときも使わない
    const loop = $id('rmode').value === 'loop', nt = loop ? '周回の長さは上の「距離」で決まります（延長は使いません）'
      : (vias.length && $id('rmode').value === 'to') ? '経由地があるときは、延長は使いません' : '';
    if (rowOf('ext')) rowOf('ext').classList.toggle('ikOff', loop);
    if (extNote.textContent !== nt) extNote.textContent = nt;
    extNote.classList.toggle('ikOff', !nt);
  }

  // ---------- ルートのカード ----------
  const head = mk('div', 'ikHead'), rem = $id('rem'), clr = $id('routeClear');
  rem.before(head); head.append(rem, clr);
  clr.textContent = '✕ 消す'; clr.title = 'ルートを消す（目的地・経由地・出発地も）';
  const acts = $id('favAdd').closest('.acts');
  const edit = mk('button', 'rcEdit'); edit.type = 'button';
  acts.appendChild(edit);
  const setEdit = on => {
    document.body.classList.toggle('rc-edit', on);
    edit.textContent = on ? '条件を閉じる ▲' : '条件を変える ▼';
  };
  setEdit(false);
  edit.onclick = () => {
    const on = !document.body.classList.contains('rc-edit'); setEdit(on);
    if (on) setTimeout(() => { const b = $id('rmodeBar'); if (b) b.scrollIntoView({block: 'start', behavior: 'smooth'}); }, 0);
  };
  // 使い方ナビ：たたんだ条件の中の部品なら「条件を変える」を光らせる
  const reach0 = window.uiReach;
  window.uiReach = el => {
    const b = document.body.classList;
    if (el && el.closest && b.contains('has-route') && !b.contains('rc-edit') && el.closest('#rmodeBar,#tab-route [data-rm],#prefs')) return edit;
    return reach0 ? reach0(el) : el;
  };

  // ---------- 案内を1か所に ----------
  const GEO = typeof GEO_MSG === 'object' ? Object.values(GEO_MSG) : [];
  const isGeo = m => GEO.some(g => String(m).includes(g));
  // 現在地のエラーは出発の行と下の現在地の行に出すので、歩いていないときは赤い欄に並べない
  const showErr0 = showErr;
  showErr = function (m) { if (!walk && isGeo(m)) { updLoc(); return; } return showErr0.apply(this, arguments); };
  for (let i = errs.length - 1; i >= 0; i--) if (isGeo(errs[i])) errs.splice(i, 1);
  $id('err').querySelectorAll(':scope > div').forEach(d => { if (isGeo(d.textContent)) d.remove(); });
  // 初めの案内文は、緑の1行（#rhint）と同じことなので消す
  if (/^地図をタップするか/.test($id('status').textContent)) $id('status').textContent = '';

  // ---------- 状態に合わせて（0.4秒ごと） ----------
  let hadRoute = !!route;
  function tick() {
    try {
      renderIk(); renderPre();
      if (hadRoute && !route) setEdit(false);   // ルートが消えたら、次に出たときはまたたたむ
      hadRoute = !!route;
      const hb = $id('homeBack');                // 🏠 家へ帰る は「✕ 消す」の横でなく、ボタンの並びに
      if (hb && hb.parentNode === head) acts.insertBefore(hb, $id('favAdd'));
    } catch (e) {}
  }
  setInterval(tick, 400);
  tick();
})();
